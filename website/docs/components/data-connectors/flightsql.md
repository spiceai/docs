---
title: 'Flight SQL Data Connector'
sidebar_label: 'Flight SQL Data Connector'
description: 'Flight SQL Data Connector Documentation'
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

Connect to any Flight SQL compatible server (e.g. Influx 3.0, CnosDB, other Spice runtimes!) as a connector for federated SQL queries.

```yaml
- from: flightsql:my_catalog.good_schemas.cool_dataset
  name: cool_dataset
  params:
    flightsql_endpoint: http://127.0.0.1:50051
    flightsql_username: spicy
    flightsql_password: ${secrets:my_flightsql_pass}
```

## Configuration

### `from`

The `from` field takes the form `flightsql:dataset` where `dataset` is the fully qualified name of the dataset to read from.

:::info
Unquoted identifiers are normalized to lowercase. To reference a dataset with mixed-case characters, wrap each case-sensitive part in double quotes: `flightsql:my_catalog."MySchema"."MyTable"`. See [Identifier Case Sensitivity](./index.md#identifier-case-sensitivity-and-quoting).
:::

### `name`

The dataset name. This will be used as the table name within Spice. The dataset name cannot be a [reserved keyword](../../reference/spicepod/keywords).

### `params`

| Parameter name       | Description                                                                                                                                                                                                                                          |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flightsql_endpoint` | Required. The Apache Flight endpoint used to connect to the Flight SQL server.                                                                                                                                                                                 |
| `flightsql_username` | Optional. The username to use in the underlying Apache flight Handshake Request to authenticate to the server (see [reference](https://arrow.apache.org/docs/format/Flight.html#authentication)).                                                    |
| `flightsql_password` | Optional. The password to use in the underlying Apache flight Handshake Request to authenticate to the server. Use the [secret replacement syntax](../secret-stores/) to load the password from a secret store, e.g. `${secrets:my_flightsql_pass}`. |
| `flightsql_tls_ca_certificate_file` | Optional. Path to a CA certificate file (PEM format) to use for TLS verification instead of system certificates. |
| `flightsql_tls_client_certificate_file` | Optional. Path to a PEM client certificate chain for mutual TLS (mTLS). Must be set together with `flightsql_tls_client_key_file`. Mutually exclusive with `flightsql_tls_client_certificate`. |
| `flightsql_tls_client_key_file` | Optional. Path to the PEM private key matching `flightsql_tls_client_certificate_file`. Must be set together with `flightsql_tls_client_certificate_file`. Mutually exclusive with `flightsql_tls_client_key`. |
| `flightsql_tls_client_certificate` | Optional. Inline PEM client certificate chain for mutual TLS (mTLS). Use the [secret replacement syntax](../secret-stores/) to load from a secret store, e.g. `${secrets:my_cert}`. Must be set together with `flightsql_tls_client_key`. Mutually exclusive with `flightsql_tls_client_certificate_file`. |
| `flightsql_tls_client_key` | Optional. Inline PEM private key for mutual TLS (mTLS). Use the [secret replacement syntax](../secret-stores/) to load from a secret store, e.g. `${secrets:my_key}`. Must be set together with `flightsql_tls_client_certificate`. Mutually exclusive with `flightsql_tls_client_key_file`. |

## Session tokens

With `flightsql_username` and `flightsql_password`, the connector logs in with the Flight `Handshake` call and sends the bearer token the server issues on every later call. A server can stop accepting that token: a Spice server issues a session ID that it holds in memory, so the token stops working when that server restarts or the session expires or is evicted.

When the server rejects a call as `Unauthenticated`, the connector logs in again and retries the call once. It retries only before any rows or errors of the query have been returned, so a query never returns rows twice; a rejection after that fails the query. Concurrent calls that the server rejects share one new login. In v2.4.3 and earlier, the connector logged in only when the dataset loaded, so every query failed after the server restarted until the dataset was recreated, for example by restarting Spice.

## Endpoint locations

A Flight SQL server can answer a query with endpoint locations, the addresses to read each part of the result from. Spice sends the connection's credentials to a location it connects to, so it checks each location first:

- A location with the `arrow-flight-reuse-connection` scheme is read over the configured connection.
- A `grpc`, `grpc+tcp`, `grpc+tls`, `http`, or `https` location on the host of `flightsql_endpoint` is connected to as the server names it, on any port.
- A `grpc`, `grpc+tcp`, `grpc+tls`, `http`, or `https` location on another host is connected to only when the host is not a well-known internal name, such as `localhost`, and does not resolve to a private, loopback, or link-local address. Spice then connects only to the addresses it checked.
- A location with any other scheme, or one whose host cannot be resolved, is read over the configured connection.

When a location is refused, Spice requests that endpoint's data from the configured endpoint instead and logs a warning. The query fails if the configured endpoint cannot serve that data:

```text
Flight SQL table "sales"."orders" did not connect to '10.0.0.5', an endpoint location the server returned, so it requests that endpoint's data from the configured endpoint instead, and the query fails if that endpoint cannot serve it. Cause: '10.0.0.5' is, or resolves to, a private, loopback, or link-local address. If the server intentionally serves data from an internal address, set `SPICE_URL_TABLE_ALLOW_PRIVATE_HOSTS=true`. See: https://spiceai.org/docs/components/data-connectors/flightsql
```

A server that names workers on a private network as locations can still serve their data through the configured endpoint, and those queries then succeed with the check on. Only when the configured endpoint cannot serve that data, and Spice must read from the private workers directly, set the `SPICE_URL_TABLE_ALLOW_PRIVATE_HOSTS` environment variable to `true`. It turns the internal-address checks off for the whole runtime, including [URL tables](../../features/query-federation/url-tables.md) and the other connectors that read it, and every location is then followed as the server names it. Set it only where network egress controls already keep the runtime from reaching internal hosts it should not. Spice v2.4.3 and earlier followed every location.

## Secrets

Spice integrates with multiple secret stores to help manage sensitive data securely. For detailed information on supported secret stores, refer to the [secret stores documentation](../secret-stores/). Additionally, learn how to use referenced secrets in component parameters by visiting the [using referenced secrets guide](../secret-stores/#using-secrets).
