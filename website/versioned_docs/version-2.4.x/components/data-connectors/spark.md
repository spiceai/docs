---
title: 'Apache Spark Connector'
sidebar_label: 'Apache Spark Connector'
description: 'Apache Spark Connector Documentation'
pagination_prev: null
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

Apache Spark as a connector for federated SQL query against a Spark Cluster using [Spark Connect](https://spark.apache.org/docs/latest/spark-connect-overview.html)

```yaml
datasets:
  - from: spark:spiceai.datasets.my_awesome_table
    name: my_table
    params:
      spark_remote: sc://localhost:15002
```

:::info
Unquoted identifiers are normalized to lowercase. To reference a table with mixed-case characters, wrap each case-sensitive part in double quotes: `spark:my_catalog."MySchema"."MyTable"`. See [Identifier Case Sensitivity](./index.md#identifier-case-sensitivity-and-quoting).
:::

## Configuration

- `spark_remote`: Required. A [spark remote](https://spark.apache.org/docs/latest/spark-connect-overview.html#set-sparkremote-environment-variable) connection URI. Refer to [spark connect client connection string](https://github.com/apache/spark/blob/master/connector/connect/docs/client-connection-string) for parameters in URI.

The dataset name cannot be a [reserved keyword](../../reference/spicepod/keywords).

### Auth Examples

Spark clusters configured to accept authenticated requests should not set `spark_remote` as an inline dataset param, as it will contain sensitive data. For this case, use the [secret replacement syntax](../secret-stores/) to load the secret from a secret store, e.g. `${secrets:my_spark_remote}`.

Check [Secrets Stores](../secret-stores/) for more details.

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

    Learn more about [Env Secret Store](../secret-stores/env/).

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

    Learn more about [Kubernetes Secret Store](../secret-stores/kubernetes/).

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

    Learn more about [Keyring Secret Store](../secret-stores/keyring/).

  </TabItem>
</Tabs>

## Limitations

- **Some queries return wrong values without an error.** Spice sends these to Spark, which gives them another meaning:

  | Expression | Spark's behavior |
  | --- | --- |
  | `a / b` on integers, in a filter | Keeps the fraction, so `5 / 2 = 2` is false. |
  | `concat(...)` with a `NULL` argument | Returns `NULL`. Spice skips the `NULL`. |
  | `log(x)` | Returns the natural logarithm, not base 10. |
  | `substr` from position 0 or a negative position, `left` with a negative length | Counts from the end of the string, or returns an empty string. |
  | `initcap`, `regexp_replace` | `initcap` capitalizes only after a space. `regexp_replace` replaces every match, not the first one. |
  | `ltrim(s, chars)`, `rtrim(s, chars)` | Reads the arguments in the other order. |
  | `date_part('dow', d)` | Counts Sunday as 1, not 0. |
  | `array[n]` | Counts from 0, not 1. |

  To get the right values, [accelerate](../../features/data-acceleration) the dataset and query the accelerated copy.

- `strpos`, and window functions such as `row_number` and `lag`, fail with a Spark analysis error. They work on an accelerated dataset.

- When the Spark server stops responding, many queries waiting on it can stop every other query, including queries on other datasets. They may not recover after the server returns. Restart Spice if queries keep timing out. `/health` still reports success in this state.

- Correlated scalar subqueries are only supported in filters, aggregations, projections, and UPDATE/MERGE/DELETE commands. [Spark Docs](https://spark.apache.org/docs/latest/sql-error-conditions-unsupported-subquery-expression-category-error-class.html#unsupported_correlated_scalar_subquery)

- The Spark connector does not yet support streaming query results from Spark.

- Spice-specific functions, such as the [JSON functions](../../reference/sql/json) and user-defined functions, are evaluated in Spice, not sent to Spark. For a query such as `WHERE json_get_str(doc, 'id') = 'a'`, Spark still reads the table, and Spice applies the filter. See [Federation and Pushdown](../../reference/sql/json#federation-and-pushdown).

## Cookbook

- A cookbook recipe to configure Spark as a data connector in Spice. [Apache Spark Data Connector](https://github.com/spiceai/cookbook/tree/trunk/spark#readme)
