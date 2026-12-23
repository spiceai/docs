---
title: 'Model Context Protocol Tools'
sidebar_label: 'MCP Tools'
---

Spice integrates with tools and services using the [Model Context Protocol](https://modelcontextprotocol.io/) (MCP). MCP tools can be configured to run internally or connect to external servers over HTTP using the [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports#streamable-http) transport.

## Overview

MCP helps extend the capabilities of the Spice runtime by enabling integration with external tools and services. This includes:

1. Running stdio-based MCP servers internally.
2. Connecting to external MCP servers over Streamable HTTP.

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

`GET /v1/mcp` (the server-to-client SSE stream) and `DELETE /v1/mcp` (session teardown) are legacy-era only — both act on an `Mcp-Session-Id`. Spice does not serve `subscriptions/listen`, the `2026-07-28` notification stream: the request returns HTTP `404` with JSON-RPC `-32601` (method not found).

When Spice connects _to_ another MCP server (`from: mcp:<url>`, or a stdio server), it negotiates the same two eras automatically: it prefers `server/discover` at `2026-07-28` and falls back to `initialize` at `2025-03-26` when the peer answers `server/discover` with an error or does not answer it within 10 seconds. A peer that never answers `server/discover` therefore delays runtime startup by 10 seconds. Liveness is probed with `ping`, and — because `2026-07-28` has no `ping` — a failed ping is retried as an uncached `tools/list` before the connection is treated as dead.

## Configuring MCP Tools

To configure MCP tools, define them in the `tools` section of your `spicepod.yaml` file. The `from` field specifies the transport mechanism, such as `mcp:npx` for stdio-based tools or an HTTP URL for Streamable HTTP-based tools.

### Example: Adding an MCP Tool (Stdio)

The following example demonstrates how to configure an MCP tool using `npx` to run a Google Maps MCP server:

```yaml
tools:
  - name: google_maps
    from: mcp:npx
    params:
      mcp_args: -y @modelcontextprotocol/server-google-maps
```

### Example: Connecting to an External MCP Server (Streamable HTTP)

This example shows how to connect to an external MCP server over Streamable HTTP:

```yaml
tools:
  - name: external_mcp_server
    from: mcp:https://example.com/v1/mcp
```

### Plaintext HTTP to a Remote Server

Spice connects to an MCP server over plaintext `http://` only when the host is loopback: `localhost`, a name ending in `.localhost`, or a loopback address such as `127.0.0.1` or `[::1]`. Spice decides this from the host as written in `from`, without a DNS lookup. Any other host needs `https://`, so that the tool's credentials and results are not sent unencrypted. A tool whose `from` is `http://` to another host fails to load, and Spice does not retry it:

```text
Failed to load tool 'external_mcp_server': MCP server URL 'http://example.com/v1/mcp' uses plaintext HTTP to a host that is not loopback, which would send the tool's credentials and results unencrypted. Use https://, or set `mcp_transport_security: allow_plaintext` on the tool if the network already encrypts this connection. See: https://spiceai.org/docs/components/tools/mcp
```

A wildcard address such as `0.0.0.0` or `::` is not loopback either, and the error suggests the loopback URL to use instead, such as `http://127.0.0.1:8090/v1/mcp`.

When the network below HTTP already encrypts the connection, such as a service mesh with mutual TLS or a VPN, set `mcp_transport_security: allow_plaintext` to connect over `http://` to any host:

```yaml
tools:
  - name: mesh_mcp_server
    from: mcp:http://mcp.internal:8080/v1/mcp
    params:
      mcp_transport_security: allow_plaintext
```

`mcp_transport_security` takes `require_tls`, the default, or `allow_plaintext`. Any other value, or the parameter on a stdio tool, fails the tool's load. In v2.4.5 and earlier, Spice connects over `http://` to any host and has no `mcp_transport_security` parameter.

### Example: Connecting to an Auth-Enabled MCP Server (Streamable HTTP)

Streamable HTTP MCP tools support sending an `Authorization: Bearer` token via `mcp_auth_token`, or arbitrary HTTP headers via `mcp_headers`. Both parameters resolve [secret references](../secret-stores/) before the MCP client is constructed.

Sending a bearer token:

```yaml
tools:
  - name: remote_spice
    from: mcp:https://my-spice.example.com/v1/mcp
    params:
      # Sends: Authorization: Bearer <expanded secret value>
      mcp_auth_token: ${ secrets:MCP_SERVER_API_KEY }
```

Sending a custom header (e.g., API key):

```yaml
tools:
  - name: remote_spice
    from: mcp:https://my-spice.example.com/v1/mcp
    params:
      # Sends: X-API-Key: <expanded secret value>
      mcp_headers: 'X-API-Key: ${ secrets:MCP_SERVER_API_KEY }'
```

If both `mcp_auth_token` and a custom `Authorization` header in `mcp_headers` are set, `mcp_auth_token` wins and a warning is logged.

## Tool Result Size Limit

A tool call to an MCP server that Spice connects to fails when the server's result is larger than 16 MiB. The limit is fixed and has no setting. Spice copies a tool result several times on its way to the caller, so the limit bounds the memory one call can use.

The limit applies to each call. For every transport, including stdio, Spice checks the result's `content` and `structuredContent` together, measured as serialized JSON. Over Streamable HTTP, Spice also limits the whole response to one request: it refuses a response whose `Content-Length` is over the limit before reading it, and stops reading any other response once it crosses the limit. When that response is an SSE stream, its progress notifications and its result count toward the limit together. The server-to-client `GET` stream is limited to 16 MiB per event.

The call fails with a tool error, and Spice logs a `WARN` line that names the MCP server or tool and does not include the result. Other calls on the same server are not affected. For example, for a tool named `github` over Streamable HTTP:

```text
MCP server 'github' sent a response larger than the 16 MiB limit, so the request failed and the response was discarded. Make the MCP tool return a smaller result, for example by paginating it. See https://spiceai.org/docs/components/tools/mcp
```

To stay under the limit, make the tool return a smaller result, for example by paginating it.

## Timeouts

Spice bounds each request to an MCP server, so a server that stops answering does not hold up the runtime:

| Request                                       | Timeout                                     |
| --------------------------------------------- | ------------------------------------------- |
| Connecting to a Streamable HTTP server        | 30 seconds                                  |
| The initialization handshake                  | 2 minutes                                   |
| `tools/list` and `ping`                       | 60 seconds                                  |
| `tools/call`                                  | 10 minutes, set with `mcp_call_timeout`     |

Only the `tools/call` timeout has a setting. `mcp_call_timeout` takes a duration such as `30s`, `30m`, or `2h`, and applies to every tool of the server:

```yaml
tools:
  - name: warehouse
    from: mcp:https://mcp.example.com/mcp
    params:
      mcp_call_timeout: 30m
```

A value of `0`, `inf`, or `infinity`, or a value that is not a duration, fails the tool's load, and Spice does not retry it:

```text
Invalid param 'mcp_call_timeout': '0' is zero, so every call would time out. Use a duration such as `30s`, `10m` or `1h`, or remove the param to use the default of 10 minutes.
```

When Spice stops waiting for a `tools/call` it sent to an MCP server, it [cancels](https://modelcontextprotocol.io/specification/2025-03-26/basic/utilities/cancellation) the request on that server, so the server can stop running the tool. Spice stops waiting when the call times out, when the chat request that called the tool ends, and when a client of `/v1/mcp` cancels its own call. A client cancels a call the way its protocol era defines: a modern (`2026-07-28`) client closes the response stream, and a legacy-session client sends `notifications/cancelled`. A legacy-session client that only disconnects does not cancel the call, because its session outlives the connection, so the call keeps running and a retry can run the tool a second time. The cancellation is best effort: Spice does not wait for it, and a server can ignore it. In v2.4.5 and earlier, the `tools/call` timeout is fixed at 10 minutes, and Spice does not cancel a call on the server, which can keep running it.

Errors from the HTTP client do not include the server URL.

## Using MCP Tools with Models

Once configured, MCP tools can be assigned to models via the `tools` parameter. For example:

```yaml
models:
  - name: model_with_mcp
    from: openai:gpt-4o
    params:
      tools: google_maps
```

## Spice as an MCP Server

Spice can also act as an MCP server, exposing its tools over Streamable HTTP. This enables other Spice instances or external systems to connect and use the tools.

### Example: Connecting to Another Spice Instance via MCP

```yaml
tools:
  - name: spice_instance
    from: mcp:http://localhost:8090/v1/mcp
```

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

## Configuration Options

### `from`

The `from` field specifies the transport mechanism for the MCP tool:

- **Streamable HTTP**: Use an HTTP URL pointing to the MCP endpoint (e.g., `http://localhost:8090/v1/mcp`).
- **Stdio**: Use commands like `mcp:npx` or `mcp:docker`. Additional arguments can be passed via `params.mcp_args`.

### `access` and `read_only_tools`

Spice treats every tool of an MCP server as [read-write](../../api/auth/index.md#tools-that-need-a-read-write-key), because it cannot verify what the server's tools do, so only callers with write access may call them. When the server's tools only read, declare it so that read-only callers can call them too:

- `access: read` declares that every tool of the server only reads.
- `read_only_tools` lists the server's tools that only read, by the names the server reports, on a tool with `access: read_write`, the default. `*` matches any run of characters. A tool the list does not match stays read-write.

```yaml
tools:
  - name: docs
    from: mcp:https://docs.example.com/mcp
    access: read
  - name: tickets
    from: mcp:https://tickets.example.com/mcp
    read_only_tools: [search_*, get_ticket]
```

Spice does not verify the declaration, so declare a tool read-only only when it changes nothing. The tool fails to load when `access` is `read_write_create`, when `read_only_tools` is set beside `access: read`, or when either field is set on a built-in tool, whose access is fixed:

```text
Failed to load tool 'docs' (mcp): `read_only_tools` lists the read-only exceptions to `access: read_write`, and tool 'docs' sets `access: read`, so every tool already only reads. Remove `read_only_tools` or set `access: read_write`. See: https://spiceai.org/docs/components/tools
```

A `read_only_tools` entry that matches no tool the server reports logs a warning:

```text
Tool 'tickets' (mcp): `read_only_tools` entry 'get_ticket' matches no tool the server reports, so it has no effect. Check the server's tool names. See: https://spiceai.org/docs/components/tools
```

### `params`

The `params` field provides additional configuration for MCP tools.

For stdio-based tools, use `mcp_args` to specify command-line arguments:

```yaml
tools:
  - name: custom_tool
    from: mcp:npx
    params:
      mcp_args: -y @custom/tool
```

For Streamable HTTP tools, the following parameters are supported:

- `mcp_auth_token` — Sends `Authorization: Bearer <token>` on every request to the MCP server.
- `mcp_headers` — Sends additional HTTP headers using the same `Header: Value` comma- or semicolon-delimited format as the [HTTP data connector's `http_headers`](../data-connectors/https). Header values are marked sensitive.
- `mcp_transport_security` — `require_tls` (default) or `allow_plaintext`. See [Plaintext HTTP to a Remote Server](#plaintext-http-to-a-remote-server).

For every MCP tool, `mcp_call_timeout` sets the longest wait for one `tools/call`. See [Timeouts](#timeouts).

Both parameters support [secret expansion](../secret-stores/). When `mcp_auth_token` is set, an `Authorization` header in `mcp_headers` is ignored and a warning is logged to avoid duplicate auth headers.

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

This is the same set the [MCP Python SDK](https://github.com/modelcontextprotocol/python-sdk) passes to stdio servers. A variable in `env` overrides an inherited variable of the same name. Pass any other variable the server needs through `env`, for example from a [secret store](../secret-stores/):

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

### `description`

The `description` field provides a textual description of the tool. This description is passed to any language model that uses the tool.

```yaml
tools:
  - name: google_maps
    from: mcp:npx
    description: Provides geocoding and mapping capabilities.
```

For a tool that proxies an MCP server, Spice adds the `description` before the description of each tool the server provides, separated by a blank line. A proxied tool without an upstream description uses the `description` alone. The combined description appears to models, in `GET /v1/tools`, and in the `/v1/mcp` `tools/list` response.

For more details, see the [MCP Tools Reference](../../reference/spicepod/tools).
