---
title: 'Model Context Protocol (MCP)'
sidebar_label: 'MCP'
description: 'Learn how to use the Model Context Protocol (MCP) with Spice.'
sidebar_position: 2
pagination_prev: null
pagination_next: null
tags:
  - models
  - tools
  - mcp
---

The Model Context Protocol (MCP) helps integrate external tools and services into the Spice runtime. MCP tools can be run internally or connected over HTTP using the [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports#streamable-http) transport.

![Spice.ai Open Source Model-Context-Protocol (MCP) support](/img/features/mcp.png)

## Overview

MCP enables Spice to:

1. Run stdio-based MCP servers internally.
2. Connect to external MCP servers over Streamable HTTP.

This flexibility helps extend the capabilities of language models by providing access to external tools and services.

## Protocol Versions

Spice is dual-era. It serves the [`2026-07-28`](https://modelcontextprotocol.io/specification/2026-07-28/) revision and still answers the legacy `initialize` handshake, so existing clients on earlier revisions — including [`2025-03-26`](https://modelcontextprotocol.io/specification/2025-03-26/) — keep working unchanged.

| Era | How a client talks to Spice | Session |
| --- | --- | --- |
| **Modern** (`2026-07-28`) | `server/discover`, then `tools/list` and `tools/call` with per-request `_meta` — no `initialize` first | Sessionless. No `Mcp-Session-Id`. |
| **Legacy** (`2025-11-25` and earlier, including `2025-03-26`) | `initialize`, then `notifications/initialized` | Spice mints an `Mcp-Session-Id` and requires it on subsequent requests. |

Spice advertises `2026-07-28` and accepts `2024-11-05`, `2025-03-26`, `2025-06-18`, `2025-11-25`, and `2026-07-28`, the list `server/discover` returns in `supportedVersions`. A legacy client negotiates the revision it requests in `initialize`. An `initialize` that requests `2026-07-28`, or a revision Spice does not support, is answered with `2025-11-25`, the newest legacy revision.

Modern clients send the `MCP-Protocol-Version`, `Mcp-Method`, and — for `tools/call` — `Mcp-Name` Streamable HTTP headers. A tool argument annotated with `x-mcp-header` additionally requires a matching `Mcp-Param-<name>` header whose value equals that argument in the JSON-RPC body.

| Condition | Response |
| --- | --- |
| A modern request whose protocol version this runtime does not support | HTTP `400` with JSON-RPC `-32022`; `data.supported` lists the revisions it accepts |
| A Streamable HTTP header that disagrees with the JSON-RPC body | HTTP `400` with JSON-RPC `-32020` |

`GET /v1/mcp` (the server-to-client SSE stream) and `DELETE /v1/mcp` (session teardown) are legacy-era only — both act on an `Mcp-Session-Id`. A legacy session answers only the principal that created it. A request from another API key that sends the session's `Mcp-Session-Id` gets the same `404 Not Found` an unknown session id gets, for `GET`, `POST`, and `DELETE` alike. A client that changes its API key during a legacy session therefore gets `404` and, as the MCP Streamable HTTP transport requires after a `404`, starts a new session with `initialize`. In v2.4.x and earlier, any authenticated API key that sent a session's id could use or end that session. Spice does not serve `subscriptions/listen`, the `2026-07-28` notification stream: the request returns HTTP `404` with JSON-RPC `-32601` (method not found).

When Spice connects _to_ another MCP server (`from: mcp:<url>`, or a stdio server), it negotiates the same two eras automatically: it prefers `server/discover` at `2026-07-28` and falls back to `initialize` at `2025-03-26` when the peer answers `server/discover` with an error or does not answer it within 10 seconds. A peer that never answers `server/discover` therefore delays runtime startup by 10 seconds. Liveness is probed with `ping`, and — because `2026-07-28` has no `ping` — a failed ping is retried as an uncached `tools/list` before the connection is treated as dead.

## Configuring MCP Tools

To configure MCP tools, define them in the `tools` section of your `spicepod.yaml` file. The `from` field specifies the transport mechanism (e.g., `mcp:npx` for stdio or an HTTP URL for Streamable HTTP).

### Example: Adding an MCP Tool

```yaml
tools:
  - name: google_maps
    from: mcp:npx
    params:
      mcp_args: -y @modelcontextprotocol/server-google-maps
```

### Example: Connecting to an External MCP Server

```yaml
tools:
  - name: external_mcp_server
    from: mcp:https://example.com/v1/mcp
```

## Using MCP Tools with Models

Once configured, MCP tools can be assigned to models via the `tools` parameter.

```yaml
models:
  - name: model_with_mcp
    from: openai:gpt-4o
    params:
      tools: google_maps
```

## Spice as an MCP Server

Spice can also act as an MCP server, exposing its tools over Streamable HTTP. This enables other Spice instances or external systems to connect and use the tools.

### Authentication

The `/v1/mcp` endpoint requires [`runtime.auth`](../../reference/spicepod/runtime#runtimeauth) to be configured. Without it, every request is rejected with `401 Unauthorized`, including requests from local clients:

```yaml
runtime:
  auth:
    api_key:
      enabled: true
      keys:
        - ${secrets:SPICE_API_KEY}
```

Clients then authenticate with an `X-API-KEY` header.

Each `tools/call` runs as the API key on its own request, on both protocol eras. A read-only key, one configured without the `:rw` or `:admin` suffix, cannot write through the `sql` tool, and cannot call the `store_memory` tool or the tools of an MCP server that Spice passes through. See [Tools that need a read-write key](../../api/auth/index.md#tools-that-need-a-read-write-key). A refused call is reported in the tool result with `isError: true`, not as a JSON-RPC error. A refused `store_memory` call returns:

```json
{"jsonrpc":"2.0","id":3,"result":{"content":[{"type":"text","text":"Failed to call tool 'store_memory': the tool can change data or act outside Spice, and the credentials on this request do not allow write access. Retry with a read-write API key (a `runtime.auth.api-key.keys` entry ending in `:rw`). See https://spiceai.org/docs/api/auth"}],"isError":true}}
```

### Example: Connecting to another Spice instance via MCP

Because the remote endpoint requires authentication, pass credentials with `mcp_headers` — or `mcp_auth_token` to send `Authorization: Bearer`. See [Connecting to an Auth-Enabled MCP Server](../../components/tools/mcp#example-connecting-to-an-auth-enabled-mcp-server-streamable-http).

```yaml
tools:
  - name: spice_instance
    from: mcp:http://localhost:8090/v1/mcp
    params:
      mcp_headers: 'X-API-KEY: ${secrets:SPICE_API_KEY}'
```

The remote instance runs every proxied tool call as that key. A read-only key can run queries through the remote `sql` tool, but the remote refuses writes. The remote also refuses a read-only key for the tools of its own MCP servers, because an MCP server's tool is [read-write](../../api/auth/index.md#tools-that-need-a-read-write-key) even when it only reads. Use a key with the `:rw` suffix for the remote when the proxied tools write, or when they include tools of the remote's MCP servers. On the local runtime, every tool of `spice_instance` is an MCP server's tool, so it is read-write too. When the local runtime has `runtime.auth`, a caller needs a read-write key, or a verified client certificate when client certificates identify callers, to call any of them, including the remote `sql` tool.

### Allowed Hosts

`/v1/mcp` follows the HTTP API's [`runtime.allowed_hosts`](../../reference/spicepod/runtime#allowed_hosts) rule, which defends against DNS rebinding. Because the endpoint requires `runtime.auth`, it answers to any `Host` until `runtime.allowed_hosts` is set. Once it is set, the endpoint answers only to IP addresses, local names, and the listed names:

```yaml
runtime:
  allowed_hosts:
    - my-host.internal:8090
```

`runtime.mcp.allowed_hosts` is deprecated, and Spice uses it as `runtime.allowed_hosts` when that is not set. In v2.4.3 and earlier, `/v1/mcp` accepted only `localhost`, `127.0.0.1`, and `::1` unless `runtime.mcp.allowed_hosts` listed more.

### Allowed Origins

Separately from the `Host` check, `/v1/mcp` validates the browser `Origin` header against [`runtime.cors.allowed_origins`](../../reference/spicepod/runtime#runtimecorsallowed_origins) — there is no MCP-specific origin setting.

| `runtime.cors.allowed_origins` | Effect on `/v1/mcp` |
| --- | --- |
| **Default** (`["*"]`) or an empty list | Expands to the localhost origins `http://localhost:*`, `http://127.0.0.1:*`, `http://[::1]:*` and their `https://` forms. The `:*` suffix matches any port on those hosts. |
| **Explicit list** | Only the listed origins are accepted. A request whose `Origin` is not on the list receives `403 Forbidden`. An entry without a port, such as `https://app.example.com`, matches only the scheme's default port (443 for `https`). Append `:*`, as in `https://app.example.com:*`, to match any port. |

Spice v2.4.3 and earlier do not recognize the `:*` suffix, so do not use it in an `allowed_origins` list for those releases. Their localhost defaults are written without a port and match any port.

A request that sends no `Origin` header at all is accepted in every case, which is why MCP clients such as Cursor and Claude Desktop are unaffected.

:::warning

`["*"]` does **not** accept every `Origin` on `/v1/mcp`. `*` is not a valid [RFC 6454](https://datatracker.ietf.org/doc/html/rfc6454) origin, so it expands to the localhost defaults above rather than disabling the check — unlike [`runtime.mcp.allowed_hosts`](../../reference/spicepod/runtime#runtimemcpallowed_hosts), where `["*"]` does disable the `Host` check. A remote browser-based MCP client must be given a concrete `runtime.cors.allowed_origins` list:

```yaml
runtime:
  cors:
    allowed_origins:
      - https://app.example.com
```

:::

This affects only MCP `Origin` validation. Browser CORS on the other HTTP endpoints is unchanged: `allowed_origins: ["*"]` remains allow-all there.

## Additional Configuration Options

### `from`

The `from` field specifies the transport mechanism for the MCP tool:

- **Streamable HTTP**: Use an HTTP URL pointing to the MCP endpoint (e.g., `http://localhost:8090/v1/mcp`).
- **Stdio**: Use commands like `mcp:npx` or `mcp:docker`. Additional arguments can be passed via `params.mcp_args`.

### `params`

The `params` field provides additional configuration for MCP tools. For stdio-based tools, use `mcp_args` to specify command-line arguments.

```yaml
tools:
  - name: custom_tool
    from: mcp:npx
    params:
      mcp_args: -y @custom/tool
```

### `env`

For stdio-based MCP tools, environment variables can be set using the `env` field.

```yaml
tools:
  - name: tool_with_env
    from: mcp:docker
    env:
      API_KEY: your_api_key
```

A stdio MCP server does not inherit the `spiced` environment, so secrets in that environment do not reach the server. The server process starts with only these variables from the `spiced` environment, when they are set, plus the variables in `env`: `HOME`, `LOGNAME`, `PATH`, `SHELL`, `TERM`, and `USER`.

This is the same set the [MCP Python SDK](https://github.com/modelcontextprotocol/python-sdk) passes to stdio servers. A variable in `env` overrides an inherited variable of the same name. Pass any other variable the server needs through `env`, for example from a [secret store](../../components/secret-stores/):

```yaml
tools:
  - name: github
    from: mcp:npx
    params:
      mcp_args: -y @modelcontextprotocol/server-github
    env:
      GITHUB_PERSONAL_ACCESS_TOKEN: ${secrets:GITHUB_PERSONAL_ACCESS_TOKEN}
```

:::note

In `v2.4.0-rc.1`, a stdio MCP server inherited the full `spiced` environment. A server that relied on that, for example to read a token, now needs the variable set in `env`.

:::

For more details, see the [MCP Tools Reference](../../components/tools/mcp).

## Example: Spice as an MCP gateway for GitHub and Jira

Spice can act as a unified MCP gateway, proxying multiple external MCP servers alongside its own built-in tools. Clients connect to a single `/v1/mcp` endpoint and see one combined tool catalog.

```yaml
version: v1
kind: Spicepod
name: mcp-gateway

# Required — /v1/mcp returns 401 to every request without runtime.auth.
# The :rw suffix lets callers use the GitHub and Jira MCP tools, which need a read-write key;
# clients send only the value of SPICE_API_KEY.
runtime:
  auth:
    api_key:
      enabled: true
      keys:
        - ${secrets:SPICE_API_KEY}:rw

# GitHub issues and PRs accelerated in-memory for fast SQL queries
datasets:
  - from: github:github.com/your-org/your-repo/issues
    name: github_issues
    description: GitHub issues — filterable by state, label, assignee, or milestone
    params:
      github_token: ${secrets:GITHUB_PERSONAL_ACCESS_TOKEN}
      github_query_mode: search
    time_column: updated_at
    acceleration:
      enabled: true
      refresh_check_interval: 5m

  - from: github:github.com/your-org/your-repo/pulls
    name: github_pulls
    description: GitHub pull requests — open, merged, or closed
    params:
      github_token: ${secrets:GITHUB_PERSONAL_ACCESS_TOKEN}
      github_query_mode: search
    time_column: updated_at
    acceleration:
      enabled: true
      refresh_check_interval: 5m

# MCP servers proxied through Spice's /v1/mcp endpoint
tools:
  - name: github
    from: mcp:npx
    description: GitHub tools — create issues, review PRs, search code
    params:
      mcp_args: -y @modelcontextprotocol/server-github
    env:
      GITHUB_PERSONAL_ACCESS_TOKEN: ${secrets:GITHUB_PERSONAL_ACCESS_TOKEN}

  - name: jira
    from: mcp:uvx
    description: Jira and Confluence tools — query tickets, update status, search projects
    params:
      mcp_args: mcp-atlassian
    env:
      JIRA_URL: ${secrets:JIRA_URL}
      JIRA_USERNAME: ${secrets:JIRA_USERNAME}
      JIRA_API_TOKEN: ${secrets:JIRA_API_TOKEN}
```

With this configuration, clients connecting to `/v1/mcp` see a single catalog that includes:

- Spice built-in tools: `sql`, `list_datasets`, `table_schema`, `search`, and more
- GitHub MCP tools: `github__create_issue`, `github__list_pull_requests`, `github__search_code`, and more
- Jira MCP tools: `jira__jira_get_issue`, `jira__jira_search`, `jira__jira_create_issue`, and more

### Proxied tool names

A proxied tool is exposed as `<tool-name>__<upstream-tool-name>`, joined by a **double underscore**. The `tool-name` is the `name` given in the `tools` section, so renaming the tool renames every tool it proxies.

The separator is not a `/`, because MCP clients such as Claude and Cursor reject any tool name that does not match `^[a-zA-Z0-9_-]{1,64}$`.

Where an upstream server already namespaces its own tools, the prefix appears doubled — `mcp-atlassian` exposes `jira_get_issue`, so a tool named `jira` yields `jira__jira_get_issue`. This is expected.

### Jira credentials

The `jira` tool contributes **no tools at all** unless all three `JIRA_*` values resolve. `mcp-atlassian` starts successfully without them, registers nothing, and Spice logs no tool-loading error — the runtime reports healthy with Jira silently missing from the catalog. Check the startup log for `runtime_secrets` errors if `jira__*` tools do not appear.

`JIRA_URL` depends on which kind of API token is used, and a mismatch is the most common cause of an empty Jira catalog:

| Token type | `JIRA_URL` |
| --- | --- |
| Classic (unscoped) API token | `https://your-org.atlassian.net` |
| Scoped API token | `https://api.atlassian.com/ex/jira/<cloud-id>` |

Scoped tokens authenticate only against the `api.atlassian.com` gateway and return `401` against the site URL. Retrieve the cloud ID for a site from `https://your-org.atlassian.net/_edge/tenant_info`, which requires no authentication. Both token types use `JIRA_USERNAME` (the account email address) with HTTP basic auth.

### Connecting a client

Connect Claude Code to this gateway with a single command, using a key from `runtime.auth`:

```bash
claude mcp add --transport http spice http://localhost:8090/v1/mcp --header "X-API-KEY: <key>"
```

:::warning Large tool catalogs

The two servers above expose close to 100 tools between them, which degrades tool selection in most MCP clients. Restrict each server to the tools actually needed — for `mcp-atlassian`, set `TOOLSETS` in its `env` block.

:::

See the [mcp-server cookbook](https://github.com/spiceai/cookbook/tree/trunk/mcp-server) for a complete runnable example.

## Troubleshooting

### A tool is missing from the catalog

A failing MCP server does not stop the runtime. Spice logs a warning and retries the connection in the background. The tool is absent from `tools/list`, the built-in tools and the other tools stay available, and `/v1/ready` reports not ready until the tool loads. A tool whose configuration is invalid, such as an `mcp_args` value that cannot be parsed, is not retried. Verify the runtime log at startup:

```bash
grep "Unable to load tool" "<log>"
```

A server that starts but authenticates with empty or invalid credentials is harder to spot: it registers zero tools without producing that warning. Check for `runtime_secrets` errors, which indicate a `${secrets:...}` reference that did not resolve.

### Every request returns `401`

`/v1/mcp` requires [`runtime.auth`](#authentication). The response body names the missing configuration:

```json
{ "message": "MCP endpoint (/v1/mcp) requires `runtime.auth` to be configured. ..." }
```

### Every request returns `403`

The `Host` header names a host that is not in [`runtime.allowed_hosts`](#allowed-hosts). This is the DNS-rebinding guard. When `runtime.allowed_hosts` is set, it applies to any host other than an IP address, a local name, or a listed name.

### Listing the catalog directly

To confirm what a client actually sees, call `tools/list` over the Streamable HTTP transport. The `Accept` header must offer both content types, and the session ID returned by `initialize` is required on subsequent requests:

```bash
curl -sS -D headers.txt -X POST http://localhost:8090/v1/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'X-API-KEY: <key>' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'

SID=$(grep -i mcp-session-id headers.txt | tr -d '\r' | awk '{print $2}')

curl -sS -X POST http://localhost:8090/v1/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'X-API-KEY: <key>' \
  -H "Mcp-Session-Id: $SID" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'
```

Responses are returned as SSE frames prefixed with `data:`.

## Cookbook

- A cookbook recipe to connect to MCP servers and use MCP tools with Spice. [Model Context Protocol with Spice](https://github.com/spiceai/cookbook/tree/trunk/mcp#readme)
- A cookbook recipe to run Spice as an MCP server and connect an AI assistant to it. [Spice as MCP Server](https://github.com/spiceai/cookbook/tree/trunk/mcp-server#readme)
