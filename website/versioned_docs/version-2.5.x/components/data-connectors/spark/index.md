---
title: 'Apache Spark Connector'
sidebar_label: 'Apache Spark Connector'
description: 'Apache Spark Connector Documentation'
pagination_prev: null
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

Apache Spark as a connector for federated SQL query against a Spark Cluster using [Spark Connect](https://spark.apache.org/docs/latest/spark-connect-overview.html).

For production use, see the [Deployment Guide](./deployment.md).

```yaml
datasets:
  - from: spark:spiceai.datasets.my_awesome_table
    name: my_table
    params:
      spark_remote: sc://localhost:15002
```

:::info
Unquoted identifiers are normalized to lowercase. To reference a table with mixed-case characters, wrap each case-sensitive part in double quotes: `spark:my_catalog."MySchema"."MyTable"`. See [Identifier Case Sensitivity](../index.md#identifier-case-sensitivity-and-quoting).
:::

## Configuration

- `spark_remote`: Required. The [Spark Connect connection string](https://github.com/apache/spark/blob/master/sql/connect/docs/client-connection-string.md) of the server: `sc://<host>:<port>/`, followed by options separated by semicolons, for example `sc://spark.example.com:443/;use_ssl=true;token=<token>`. The port is required. Store the string, or its token, as a [secret](#auth-examples).

Spice reads these options of the connection string:

| Option | Description |
| ------ | ----------- |
| `token` | Bearer token to sign in with. It does not turn on TLS, as it does in Spark's own clients. Set `use_ssl=true` as well. |
| `use_ssl` | `true` connects with TLS. Defaults to `false`. |
| `user_id` | User name to send to Spark. Defaults to the `USER` environment variable of the Spice process. |
| `user_agent` | Client name to send to Spark. |

Options whose names start with `x-`, such as `x-databricks-cluster-id`, are sent as request headers. Other options, including `session_id` and `grpc_max_message_size`, have no effect.

The dataset name cannot be a [reserved keyword](../../../reference/spicepod/keywords.md).

### Auth Examples

Spark clusters configured to accept authenticated requests should not set `spark_remote` as an inline dataset param, as it will contain sensitive data. For this case, use the [secret replacement syntax](../../secret-stores/index.md) to load the secret from a secret store, e.g. `${secrets:my_spark_remote}`.

Check [Secrets Stores](../../secret-stores/index.md) for more details.

<Tabs>
  <TabItem value="env" label="Env">
    ```bash
    SPICE_SPARK_REMOTE="<spark-remote>" \
    spice run
    # Or using the CLI to configure the secrets into an `.env` file
    spice login spark --spark_remote "<spark-remote>"
    ```

    `.env`
    ```bash
    SPICE_SPARK_REMOTE="<spark-remote>"
    ```

    `spicepod.yaml`
    ```yaml
    version: v1
    kind: Spicepod
    name: spice-app

    secrets:
      - from: env
        name: env

    datasets:
      - from: spark:spiceai.datasets.my_awesome_table
        name: my_table
        params:
          spark_remote: ${env:SPICE_SPARK_REMOTE}
    ```

    Learn more about [Env Secret Store](../../secret-stores/env/index.md).

  </TabItem>
  <TabItem value="k8s" label="Kubernetes">
    ```bash
    kubectl create secret generic spark \
      --from-literal=spark_remote='<spark-remote>'
    ```

    `spicepod.yaml`
    ```yaml
    version: v1
    kind: Spicepod
    name: spice-app

    secrets:
      - from: kubernetes:spark
        name: spark

    datasets:
      - from: spark:spiceai.datasets.my_awesome_table
        name: my_table
        params:
          spark_remote: ${spark:spark_remote}
    ```

    Learn more about [Kubernetes Secret Store](../../secret-stores/kubernetes/index.md).

  </TabItem>
  <TabItem value="keyring" label="Keyring">
    Add new keychain entry (macOS) with the spark remote:

    ```bash
    security add-generic-password -l "Spark Remote" \
    -a spiced -s spice_spark_remote \
    -w "<spark-remote>"
    ```

    `spicepod.yaml`
    ```yaml
    version: v1
    kind: Spicepod
    name: spice-app

    secrets:
      - from: keyring
        name: keyring

    datasets:
      - from: spark:spiceai.datasets.my_awesome_table
        name: my_table
        params:
          spark_remote: ${keyring:spice_spark_remote}
    ```

    Learn more about [Keyring Secret Store](../../secret-stores/keyring/index.md).

  </TabItem>
</Tabs>

## Data Types

The table shows how Spice reads each Spark type:

| Spark Type | Arrow Type |
| ---------- | ---------- |
| `BOOLEAN` | `Boolean` |
| `TINYINT` | `Int8` |
| `SMALLINT` | `Int16` |
| `INT` | `Int32` |
| `BIGINT` | `Int64` |
| `FLOAT` | `Float32` |
| `DOUBLE` | `Float64` |
| `DECIMAL(p, s)` | `Decimal128(p, s)` |
| `STRING`, `CHAR`, `VARCHAR` | `Utf8` |
| `BINARY` | `Binary` |
| `DATE` | `Date32` |
| `TIMESTAMP` | `Timestamp(Microsecond)` with the time zone of the Spark session, `spark.sql.session.timeZone` |
| `TIMESTAMP_NTZ` | `Timestamp(Microsecond)` without a time zone |
| `INTERVAL DAY TO SECOND` | `Duration(Microsecond)` |
| `INTERVAL YEAR TO MONTH` | `Interval(YearMonth)` |
| `ARRAY<T>` | `List(T)` |
| `STRUCT<...>` | `Struct` |
| `MAP<K, V>` | `Map` |
| `VARIANT` | `Struct` of two `Binary` fields, `value` and `metadata`, in Spark's [variant encoding](https://github.com/apache/parquet-format/blob/master/VariantEncoding.md). To read it as text, select `to_json(...)` of the column in a Spark view. |

## Limitations

- **Some queries return wrong values without an error.** Spice sends these to Spark, which gives them another meaning:

  | Expression | Spark's behavior |
  | --- | --- |
  | `a / b` on integers, in a filter | Keeps the fraction, so `5 / 2 = 2` is false. |
  | `log(x)` | Returns the natural logarithm, not base 10. |
  | `substr` from position 0 or a negative position, `left` with a negative length | Counts from the end of the string, or returns an empty string. |
  | `initcap`, `regexp_replace` | `initcap` capitalizes only after a space. `regexp_replace` replaces every match, not the first one. |
  | `ltrim(s, chars)`, `rtrim(s, chars)` | Reads the arguments in the other order. |
  | `date_part('dow', d)` | Counts Sunday as 1, not 0. |
  | `array[n]` | Counts from 0, not 1. |

  To get the right values, [accelerate](../../../features/data-acceleration/index.md) the dataset and query the accelerated copy. Leave these expressions out of `refresh_sql`, which also runs in Spark.

- `strpos`, `regexp_match`, and window functions such as `row_number` and `lag`, fail with a Spark analysis error. They work on an accelerated dataset.

- When the Spark server stops responding, many queries waiting on it can stop every other query, including queries on other datasets. They may not recover after the server returns. Restart Spice if queries keep timing out. `/health` still reports success in this state.

- Correlated scalar subqueries are only supported in filters, aggregations, projections, and UPDATE/MERGE/DELETE commands. [Spark Docs](https://spark.apache.org/docs/latest/sql-error-conditions-unsupported-subquery-expression-category-error-class.html#unsupported_correlated_scalar_subquery)

- The Spark connector does not yet support streaming query results from Spark.

- A query fails when Spark answers with a message larger than 4 MiB, which rows of about 420 bytes can reach. A server setting avoids it when no row is larger than about 1 MiB. See [Known Limitations](./deployment.md#known-limitations).

- Spice-specific functions, such as the [JSON functions](../../../reference/sql/json.md) and user-defined functions, are evaluated in Spice, not sent to Spark. For a query such as `WHERE json_get_str(doc, 'id') = 'a'`, Spark still reads the table, and Spice applies the filter. See [Federation and Pushdown](../../../reference/sql/json.md#federation-and-pushdown).

## Cookbook

- A cookbook recipe to configure Spark as a data connector in Spice. [Apache Spark Data Connector](https://github.com/spiceai/cookbook/tree/trunk/spark#readme)
