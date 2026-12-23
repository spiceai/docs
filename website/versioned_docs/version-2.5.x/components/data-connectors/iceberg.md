---
title: 'Iceberg Data Connector'
sidebar_label: 'Iceberg Data Connector'
description: 'Connect to and query Apache Iceberg tables'
tags:
  - data-connectors
  - iceberg
  - write
---

The Iceberg Data Connector helps query [Apache Iceberg](https://iceberg.apache.org/) tables using federated SQL. Iceberg table format versions V1, V2, and V3 are supported. Iceberg datasets typically read through an Iceberg catalog that provides table metadata and manages access. A table on object storage or the local filesystem can also be read without a catalog, as described in [Read a table without a catalog](#read-a-table-without-a-catalog).

When working with multiple datasets, it is recommended to use a catalog connector (instead of a data connector), such as the [Iceberg Catalog Connector](../catalogs/iceberg) or [AWS Glue Catalog Connector](../catalogs/glue) instead of configuring individual datasets.

Iceberg tables can be read in several ways:

- **Iceberg REST Catalog**: The most common and recommended approach. REST Catalogs expose Iceberg tables over HTTP(S) endpoints and are compatible with most managed Iceberg services and cloud providers.
- **AWS Glue Catalog**: Integrates with AWS Glue as a catalog provider, supporting Iceberg tables stored in S3. This is the preferred method for AWS environments.
- **Hadoop-style Catalogs or no catalog**: Reads a table directly from its root directory on object storage or the local filesystem (`file://`, `s3://`, `s3a://`, `gs://`, `gcs://`). This works for Hadoop-style tables and for tables written by other catalogs, such as AWS Glue, Athena, and REST catalogs.

:::warning[Reading without a catalog]

For production and cloud environments, REST and AWS Glue catalogs are recommended. Without a catalog, Spice finds the current metadata file from the table's files, and can read a commit that is in progress or that failed. For tables with concurrent writers, read through a catalog or pin a metadata file with `iceberg_metadata_path`.

:::

```yaml
datasets:
  - from: iceberg:https://iceberg-catalog-host.com/v1/namespaces/my_namespace/tables/my_table
    name: my_table
```

## Configuration

### `from`

The `from` field specifies the Iceberg table to connect to, in the format `iceberg:<table_path>`. The `table_path` is the URL to the Iceberg table in the catalog provider.
For REST Catalogs, use the format `http[s]://<iceberg_catalog_host>/v1/{prefix}/namespaces/<namespace_name>/tables/<table_name>`.
For AWS Glue catalogs, the URL format is `https://glue.<region>.amazonaws.com/iceberg/v1/catalogs/<account_id>/namespaces`, where `<account_id>` is the AWS account ID. While possible to connect to Iceberg tables hosted by Glue using this generic connector, it is recommended to instead use the [AWS Glue Data Connector](./glue) for connecting to Iceberg tables managed by Glue for a better experience.

Example (REST Catalog):

```yaml
datasets:
  - from: iceberg:https://iceberg-catalog-host.com/v1/namespaces/my_namespace/tables/my_table
    name: my_table
```

Example (AWS Glue Catalog):

```yaml
datasets:
  - from: iceberg:https://glue.us-east-1.amazonaws.com/iceberg/v1/catalogs/123456789012/namespaces/my_namespace/tables/my_table
    name: glue_table
```

To read a table without a catalog, set `from` to the table root, the directory that contains `metadata/`, under the `file://`, `s3://`, `s3a://`, `gs://`, or `gcs://` scheme. The table root needs no particular directory layout. See [Read a table without a catalog](#read-a-table-without-a-catalog).

Example (Hadoop Catalog, local):

```yaml
datasets:
  - from: iceberg:file:///tmp/hadoop_warehouse/test/my_table_1
    name: local_hadoop
```

Example (Hadoop Catalog, S3):

```yaml
datasets:
  - from: iceberg:s3a://my-bucket/hadoop_warehouse/test/my_table_2
    name: s3_hadoop
```

### `name`

The `name` field sets the table name within Spice. This name is used to reference the dataset in SQL queries. The name cannot be a [reserved keyword](../../reference/spicepod/keywords).

Example:

```yaml
datasets:
  - from: iceberg:https://iceberg-catalog-host.com/v1/namespaces/my_namespace/tables/my_table
    name: transactions
    params:
      iceberg_token: ${secrets:iceberg_token}
```

```sql
SELECT COUNT(*) FROM transactions;
```

```shell
+----------+
| count(*) |
+----------+
| 1234567  |
+----------+
```

### `params`

| Parameter Name                 | Description                                                                                                                                                                                    |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `iceberg_token`                | Bearer token value to use for Authorization header.                                                                                                                                            |
| `iceberg_oauth2_credential`    | Credential to use for OAuth2 client credential flow when connecting to the table. Format: `<client_id>:<client_secret>`                                                                        |
| `iceberg_oauth2_scope`         | Scope to use for OAuth2 client credential flow when connecting to the table. Default: `catalog`                                                                                                |
| `iceberg_oauth2_server_url`    | URL of the OAuth2 server tokens endpoint for the client credential flow.                                                                                                                       |
| `iceberg_s3_endpoint`          | S3-compatible endpoint where the Iceberg table data is stored.                                                                                                                                 |
| `iceberg_s3_region`            | Region of the S3-compatible endpoint.                                                                                                                                                          |
| `iceberg_s3_access_key_id`     | The AWS access key ID to use for S3 storage. If not provided, credentials will be loaded from environment variables or IAM roles.                                                              |
| `iceberg_s3_secret_access_key` | The AWS secret access key to use for S3 storage. If not provided, credentials will be loaded from environment variables or IAM roles.                                                          |
| `iceberg_s3_session_token`     | Session token for the S3-compatible endpoint.                                                                                                                                                  |
| `iceberg_s3_role_arn`          | ARN of the IAM role to assume when accessing the S3-compatible endpoint.                                                                                                                       |
| `iceberg_s3_role_session_name` | Session name to use when assuming the IAM role.                                                                                                                                                |
| `iceberg_s3_iam_role_source`   | Optional. IAM role credential source. `auto` (default) uses the default AWS credential chain, `metadata` uses only instance/container metadata (IMDS, ECS, EKS/IRSA), `env` uses only environment variables. |
| `iceberg_s3_connect_timeout`   | Connection timeout in seconds for the S3-compatible endpoint. Default: `60`. **Note:** This parameter is currently accepted but has no effect — it is not consumed by any code path.            |
| `iceberg_s3_path_style_access` | Controls S3 addressing style. `true` (default) uses path-style (`endpoint/bucket`), required for object stores such as MinIO; `false` uses virtual-hosted-style (`bucket.endpoint`).            |
| `iceberg_sigv4_enabled`        | Enable SigV4 (AWS Signature Version 4) authentication when connecting to the catalog. Automatically enabled if the URL in `from` is an AWS Glue catalog. Default: `false`                      |
| `iceberg_signing_region`       | Region to use for SigV4 authentication. Extracted from the URL in `from` if not specified.                                                                                                     |
| `iceberg_signing_name`         | Service name to use for SigV4 authentication. Default: `glue`.                                                                                                                                 |
| `iceberg_warehouse`            | Name of the Iceberg warehouse. Used for catalog types that support it (e.g. Lakekeeper).                                                                                                       |
| `iceberg_gcs_project_id`      | The Google Cloud project ID for GCS storage.                                                                                                                                                   |
| `iceberg_gcs_credentials`     | Base64-encoded Google Cloud service account credentials JSON for GCS storage.                                                                                                                  |
| `iceberg_gcs_token`           | OAuth2 token to use for GCS authentication.                                                                                                                                                    |
| `iceberg_gcs_service_path`    | Custom endpoint URL for GCS (for emulators or custom endpoints).                                                                                                                               |
| `iceberg_gcs_no_auth`         | Set to `true` to allow anonymous access to GCS (for public buckets).                                                                                                                           |
| `iceberg_metadata_path`        | The Iceberg metadata file to read the table from, as a path relative to the table root in `from` (for example, `/metadata/00003-8f2c.metadata.json`) or as a full URL. When set, the table is read from exactly this file. A version hint file, such as `/metadata/version-hint.text`, is read on every query instead and is used to find the current metadata file, as described in [Find the current metadata file](#find-the-current-metadata-file). Applies only when `from` is a `file://`, `s3://`, `s3a://`, `gs://`, or `gcs://` table root. See [Pin a metadata file](#pin-a-metadata-file). |
| `metadata_path`                | Deprecated. Use `iceberg_metadata_path`. Still accepted with its earlier meaning: the value is used as given, so it must be the full path to the metadata file, and a deprecation warning is logged. |

## When the S3 endpoint cannot be reached

When `iceberg_s3_endpoint` is set, Spice checks that its host resolves and accepts a connection before it sets up the dataset's table. When the check fails, for example during a network outage or while the object store restarts, Spice treats it as a connection failure and retries:

- A dataset that starts during the outage retries its setup and becomes ready once the endpoint answers, without a restart.
- An accelerated dataset whose refresh fails during the outage keeps serving its existing acceleration and logs a warning that it failed to connect to the source, then refreshes once the endpoint answers.

A value that is not a URL, or that names no host, is a configuration error, and the dataset does not load until the value is fixed.

In v2.4.x and earlier, an unreachable endpoint was reported as a configuration error too: a dataset that started during an outage stayed unavailable until Spice restarted, and an accelerated dataset logged an error saying it would not refresh until its configuration was fixed.

## Authentication

Authentication to the Iceberg catalog. Supported methods include:

- **Bearer Token**: Use `iceberg_token` for Authorization header.
- **OAuth2 Client Credentials**: Use `iceberg_oauth2_credential`, `iceberg_oauth2_scope`, and `iceberg_oauth2_server_url`.
- **AWS SigV4**: For AWS Glue, set `iceberg_sigv4_enabled: true` (or use a Glue URL).
- **S3 Authentication**: Use `iceberg_s3_*` parameters for S3 data access.

### AWS Authentication

If AWS credentials are not explicitly provided in the configuration, the connector will automatically load credentials from the following sources in order. These credentials will be used to connect to the S3 bucket as well as the Glue catalog (if configured).

1. **Environment Variables**:
   - `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`
   - `AWS_SESSION_TOKEN` (if using temporary credentials)

2. **Shared AWS Config/Credentials Files**:
   - Config file: `~/.aws/config` (Linux/Mac) or `%UserProfile%\.aws\config` (Windows)
   - Credentials file: `~/.aws/credentials` (Linux/Mac) or `%UserProfile%\.aws\credentials` (Windows)
   - The `AWS_PROFILE` environment variable can be used to specify a named profile, otherwise the `[default]` profile is used.
   - Supports both static credentials and SSO sessions
   - Example credentials file:

     ```ini
     # Static credentials
     [default]
     aws_access_key_id = YOUR_ACCESS_KEY
     aws_secret_access_key = YOUR_SECRET_KEY

     # SSO profile
     [profile sso-profile]
     sso_start_url = https://my-sso-portal.awsapps.com/start
     sso_region = us-west-2
     sso_account_id = 123456789012
     sso_role_name = MyRole
     region = us-west-2
     ```

   :::tip
   To set up SSO authentication:
   1. Run `aws configure sso` to configure a new SSO profile
   2. Use the profile by setting `AWS_PROFILE=sso-profile`
   3. Run `aws sso login --profile sso-profile` to start a new SSO session
   :::

3. **AWS STS Web Identity Token Credentials**:
   - Used primarily with OpenID Connect (OIDC) and OAuth
   - Common in Kubernetes environments using IAM roles for service accounts (IRSA)

4. **ECS Container Credentials**:
   - Used when running in Amazon ECS containers
   - Automatically uses the task's IAM role
   - Retrieved from the ECS credential provider endpoint
   - Relies on the environment variable `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI` or `AWS_CONTAINER_CREDENTIALS_FULL_URI` which are automatically injected by ECS.

5. **AWS EC2 Instance Metadata Service (IMDSv2)**:
   - Used when running on EC2 instances.
   - Automatically uses the instance's IAM role.
   - Retrieved securely using [IMDSv2](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/configuring-instance-metadata-service.html).

The connector will try each source in order until valid credentials are found. If no valid credentials are found, an authentication error will be returned.

:::note[IAM Permissions]
Regardless of the credential source, the IAM role or user must have appropriate S3/Glue permissions (e.g., `s3:ListBucket`, `s3:GetObject`) to access the tables. If the Spicepod connects to multiple different AWS services, the permissions should cover all of them.
:::

### Required IAM Permissions

Scope each policy to the Glue catalog, database, and table ARNs and the S3 prefixes of the tables the Spicepod uses. Keep `glue:UpdateTable` and `s3:PutObject` out of the read policy, and attach the write policy only to a role that runs a Spicepod with `access: read_write`.

#### Read IAM Permissions

The following policy grants read access to the `my_table` table in the `my_database` database, stored under the `my_database/my_table/` prefix of the `company-bucketname-datasets` bucket. Replace the region, account ID, bucket, prefix, database, and table with the values for each table the Spicepod queries. To read every table in a database, use `table/my_database/*` as the table ARN and the database's S3 prefix for `s3:GetObject`.

```json
{
    "Version": "2012-10-17",
    "Statement": [
      {
        "Effect": "Allow",
        "Action": ["s3:ListBucket"],
        "Resource": "arn:aws:s3:::company-bucketname-datasets"
      },
      {
        "Effect": "Allow",
        "Action": ["s3:GetObject"],
        "Resource": "arn:aws:s3:::company-bucketname-datasets/my_database/my_table/*"
      },
      {
        "Effect": "Allow",
        "Action": [
          "glue:GetCatalog",
          "glue:GetDatabases",
          "glue:GetDatabase",
          "glue:GetTable",
          "glue:GetTables"
        ],
        "Resource": [
          "arn:aws:glue:us-east-1:123456789012:catalog",
          "arn:aws:glue:us-east-1:123456789012:database/my_database",
          "arn:aws:glue:us-east-1:123456789012:table/my_database/my_table"
        ]
      }
    ]
}
```

#### Write IAM Permissions

Writes need the following policy in addition to the read policy. It permits new snapshot commits for `my_table` only, and object writes only under that table's S3 prefix. List each table that accepts writes by its own table ARN and S3 prefix. A wildcard such as `table/my_database/*`, `company-bucketname-datasets/*`, or `"Resource": "*"` gives the role write access to every matching table.

```json
{
    "Version": "2012-10-17",
    "Statement": [
      {
        "Effect": "Allow",
        "Action": ["s3:PutObject"],
        "Resource": "arn:aws:s3:::company-bucketname-datasets/my_database/my_table/*"
      },
      {
        "Effect": "Allow",
        "Action": ["glue:UpdateTable"],
        "Resource": [
          "arn:aws:glue:us-east-1:123456789012:catalog",
          "arn:aws:glue:us-east-1:123456789012:database/my_database",
          "arn:aws:glue:us-east-1:123456789012:table/my_database/my_table"
        ]
      }
    ]
}
```

### Permission Details

| Permission          | Purpose                                                        |
| ------------------- | -------------------------------------------------------------- |
| `s3:ListBucket`     | Required. Allows scanning all objects from the bucket          |
| `s3:GetObject`      | Required. Allows fetching objects                              |
| `s3:PutObject`      | Write policy only. Writes objects under the table prefix.      |
| `glue:GetCatalog`   | Required. Retrieve metadata about the specified catalog.       |
| `glue:GetDatabases` | Required. List the databases available in the current catalog. |
| `glue:GetDatabase`  | Required. Retrieve metadata about the specified database.      |
| `glue:GetTable`     | Required. Retrieve metadata about the specified table.         |
| `glue:GetTables`    | Required. List the tables available in the current database.   |
| `glue:UpdateTable`  | Write policy only. Commits new table snapshots.                |

## Storage endpoints supplied by a REST catalog

An Iceberg REST catalog can return storage settings with a table, such as `s3.endpoint` or `client.region`. Spice does not send storage requests, or the credentials that go with them, to a private, loopback, or link-local address only because the catalog named it. Before reading a table, Spice checks each storage endpoint the catalog returns (`s3.endpoint`, `gcs.service.host`, `adls.authority-host`, `oss.endpoint`, and `hf.endpoint`) and the S3 region, using the host the S3 client actually connects to after the bucket and region are applied. A literal internal address is refused before any storage request is sent. A host name is resolved when Spice connects to it, with a 5-second limit, and Spice connects only to the addresses that passed the check. A request to a host that resolves to an internal address, or that cannot be resolved, is not sent, and the query fails with an error such as:

```text
The Iceberg catalog for dataset 'my_table' directs storage requests to a host that is not allowed: "<host>" is or resolves to a private, loopback, or link-local address, so the request is not sent and the table cannot be read. If this endpoint is trusted, set the `s3_endpoint` parameter to it, or set `SPICE_URL_TABLE_ALLOW_PRIVATE_HOSTS=true`. See: https://spiceai.org/docs/components/data-connectors/iceberg
```

When storage redirects a request from a catalog-supplied endpoint, Spice refuses a redirect to an internal address, and drops the `Authorization`, `Cookie`, and `Proxy-Authorization` headers when the redirect changes origin. Because every such request is signed, Spice also refuses a redirect chain that continues on a host it moved to: storage can redirect a request to another host once, but a further redirect on that host fails with an error that contains `continues a redirect chain on another host`. In v2.4.3 and earlier, such a chain was followed.

An endpoint or region is checked only when its value differs from the one set in the Spicepod. A private S3-compatible store, such as MinIO served alongside a local REST catalog, keeps working when the Spicepod sets its endpoint and region:

```yaml
datasets:
  - from: iceberg:http://localhost:8181/v1/namespaces/my_namespace/tables/my_table
    name: my_table
    params:
      iceberg_s3_endpoint: http://localhost:9000
      iceberg_s3_region: us-east-1
```

The same applies when a catalog returns only a region and S3 resolves to private addresses, for example through a VPC interface endpoint with private DNS: set `iceberg_s3_endpoint` to the regional S3 endpoint. A refused table fails with an error that names the setting and its value. For a catalog that returns `s3.endpoint` as `http://localhost:9000` to a dataset that does not set `iceberg_s3_endpoint`, the error reads:

```text
The Iceberg catalog for dataset 'my_table' set `s3.endpoint` to "http://localhost:9000", a private, loopback, or link-local address, so no storage request is sent to it and the table cannot be read. If this endpoint is trusted, set the `s3_endpoint` parameter to it, or set `SPICE_URL_TABLE_ALLOW_PRIVATE_HOSTS=true`. See: https://spiceai.org/docs/components/data-connectors/iceberg
```

In the Spicepod, the `s3_endpoint` and `s3_region` parameters the message names are written `iceberg_s3_endpoint` and `iceberg_s3_region`. Setting the `SPICE_URL_TABLE_ALLOW_PRIVATE_HOSTS` environment variable to `1`, `true`, `yes`, or `on` turns these checks off for every Iceberg dataset and catalog in the runtime, as it does for [URL tables](../../features/query-federation/url-tables.md).

## Catalog endpoints supplied by a REST catalog

A REST catalog's `GET /v1/config` response can replace the catalog URL (`uri`) or the OAuth2 token endpoint (`oauth2-server-uri`), through its `overrides`, or through its `defaults` for a setting the Spicepod leaves unset. Every later catalog request, and the bearer token or client credentials that go with it, then goes to the replacement. Spice refuses a replacement that is a private, loopback, or link-local address, a host name that resolves to one, or a value that is not an `http` or `https` URL. The dataset or catalog fails to load with an error such as:

```text
The Iceberg catalog for dataset 'my_table' answered `GET /v1/config` with `uri` set to an endpoint on "http://10.0.0.5:8181", but it is a private, loopback, or link-local address, so no catalog request or credential is sent to it and the catalog cannot be read. If this endpoint is trusted, make its full URL the part before `/v1/` in the Spicepod's catalog URL, or set `SPICE_URL_TABLE_ALLOW_PRIVATE_HOSTS=true`. See: https://spiceai.org/docs/components/data-connectors/iceberg
```

The error names only the origin of the refused endpoint. A replacement on the same scheme, host, and port as the configured catalog URL or `iceberg_oauth2_server_url` is accepted, so a catalog on an internal host that moves to a sub-path of itself keeps working. To trust a refused token endpoint, set `iceberg_oauth2_server_url` to its full URL. Setting `SPICE_URL_TABLE_ALLOW_PRIVATE_HOSTS` to `1`, `true`, `yes`, or `on` turns this check off too. In v2.4.3 and earlier, Spice used the replacement without a check.

## Read a table without a catalog

An Iceberg table on object storage or the local filesystem can be read without a catalog. Set `from` to the table root, the directory that contains `metadata/`:

```yaml
datasets:
  - from: iceberg:s3://my-bucket/warehouse/db/taxis
    name: taxis
    params:
      iceberg_s3_region: us-east-1
```

The table's schema, snapshots, and data files are read from its Iceberg metadata, so no catalog service is contacted. This reads tables that have no `version-hint.text`, such as tables written by AWS Glue, Athena, or a REST catalog. A `gcs://` location is read as `gs://`. Object-storage credentials use the same `iceberg_s3_*` and `iceberg_gcs_*` parameters as catalog-backed tables.

### Find the current metadata file

Spice finds the current metadata file on every query and every acceleration refresh, so new commits are read without a restart. The dataset's columns are the exception: they are fixed when the dataset registers, so a column added, renamed, or dropped while Spice is running is not reflected until the runtime restarts (see [Limitations](#limitations)). A query answered from the [SQL results cache](../../features/caching) can return a result from before the latest commit until the cache entry expires (`item_ttl`, 1 second by default).

The current metadata file is found as follows:

1. If `metadata/version-hint.text` exists, Spice reads it. The hint holds a version number, such as `3`, or a file name without its suffix, such as `00003-8f2c`.
   - A file name names exactly one metadata file, which is read.
   - A version number is where the search starts. Spice looks for `v3` and then `3`, each with the metadata file suffixes listed below, then checks for the next versions (`v4`, `v5`, and so on, named the same way as the hinted file) and reads the newest of the consecutive versions it finds. A Hadoop writer creates `v<N+1>.metadata.json` before it updates the hint, and the hint update can fail, so the hint can name an older version than the current one. Iceberg's Java Hadoop tables find the current version the same way. If the hinted version does not exist, Spice returns an error that names the files it looked for.
2. Otherwise, Spice lists `metadata/` and reads the file with the highest version number. The version is the leading digits of the file name, compared as numbers, so `v10` is newer than `v9`. Leading zeros are padding, and the rest of the name is ignored. If two files share the highest version, the one with the greater `last-updated-ms` is read.

| File name                                                   | Written by                         |
| ----------------------------------------------------------- | ---------------------------------- |
| `<N>-<uuid>.metadata.json`                                  | REST catalogs, AWS Glue, PyIceberg |
| `v<N>.metadata.json`                                        | Hadoop catalogs                    |
| `<N>-<uuid>.gz.metadata.json`, `v<N>.gz.metadata.json`      | The above, gzip-compressed         |
| `<N>-<uuid>.metadata.json.gz`, `v<N>.metadata.json.gz`      | The above, older gzip naming       |

More generally, a file is read as a metadata file when its name is an optional `v`, the version number, and optionally `-` followed by any text, ending in one of the suffixes above. Other files are ignored. A file named only by a UUID, such as `12345678-abcd-4abc-8abc-123456789abc.metadata.json`, has no version even when the UUID starts with digits: a Hadoop writer writes new metadata under that name before it commits it as `v<N>.metadata.json`. When Spice finds the file by listing, it logs a warning when the dataset loads, because without a catalog a commit that is in progress or that failed can be read as the current table:

```text
Dataset 'taxis' has no 'metadata/version-hint.text', so each query reads the Iceberg table at 's3://my-bucket/warehouse/db/taxis' from the metadata file with the highest version number (now 's3://my-bucket/warehouse/db/taxis/metadata/00003-8f2c.metadata.json'). Without a catalog, a commit that is in progress or that failed can be read as the current table. To read a fixed snapshot, set `iceberg_metadata_path`. See: https://spiceai.org/docs/components/data-connectors/iceberg
```

If `from` does not point at a table root, for example `s3://my-bucket/warehouse/db/taxis/metadata`, the dataset fails to load with an error that includes:

```text
No Iceberg metadata file was found in 's3://my-bucket/warehouse/db/taxis/metadata/metadata/'. The table root must contain a 'metadata/' directory with files named 'v<N>.metadata.json' or '<N>-<uuid>.metadata.json'. Verify `from` is the table root, the directory that contains 'metadata/', or set `iceberg_metadata_path` to the metadata file to read.
```

### Pin a metadata file

To read a fixed snapshot, set `iceberg_metadata_path` to the metadata file:

```yaml
datasets:
  - from: iceberg:s3://my-bucket/warehouse/db/taxis
    name: taxis
    params:
      iceberg_s3_region: us-east-1
      iceberg_metadata_path: /metadata/00003-8f2c.metadata.json
```

Spice reads the table from exactly that file and does not list the table's `metadata/` directory, so every query reads the same snapshot.

`iceberg_metadata_path` takes one of two forms:

- A path relative to the table root in `from`. The leading `/` is optional and refers to the table root, not the bucket or filesystem root. A path that contains any `..` segment is refused, even one such as `metadata/archive/../v1.metadata.json` that stays inside the table root.
- A full URL, such as `s3://my-bucket/other/location/metadata/00003-8f2c.metadata.json`, which is used as given and does not need to be under `from`.

`iceberg_metadata_path` can also name a version hint file, such as `/metadata/version-hint.text`. The hint is read on every query, and the metadata file to read is found from it in the same directory, as described in [Find the current metadata file](#find-the-current-metadata-file). DuckDB's `version => 'version-hint.text'` option reads the same hint file.

If `from` names the metadata file itself instead of the table root, the dataset fails to load. When the file sits in a `metadata/` directory, the error gives the exact `from` and `iceberg_metadata_path` values to use; otherwise it asks for `from` to be set to the table's root directory and `iceberg_metadata_path` to the file relative to that root. When `from` is a REST catalog URL, `iceberg_metadata_path` has no effect and Spice logs a warning.

### Read-only access

A table read without a catalog has no catalog to commit writes to, so it is read-only. With `access: read_write`, a dataset that sets `iceberg_metadata_path` (or `metadata_path`) fails to load, and a dataset without it loads but rejects each `INSERT INTO`. The load error is:

```text
An Iceberg table read from its metadata file (`iceberg_metadata_path`) has no catalog to commit to, so it is read-only. Remove `access: read_write`, keep writes in the acceleration with `acceleration.write_mode: acceleration`, or read the table through an Iceberg catalog to write to it. See: https://spiceai.org/docs/components/data-connectors/iceberg
```

Writes kept in the acceleration with [`acceleration.write_mode: acceleration`](../../reference/spicepod/datasets#accelerationwrite_mode) never reach the table and are still accepted.

### Migrate from `metadata_path`

`iceberg_metadata_path` replaces `metadata_path`. The earlier name is still accepted, logs a deprecation warning, and keeps its earlier meaning: its value is used as given rather than resolved against `from`. To migrate, rename the parameter. A full URL works unchanged under the new name, and can be shortened to a path relative to `from`. If both are set, `iceberg_metadata_path` is used. When `from` is an object-storage or local-filesystem table root, a dataset that sets `metadata_path` with `access: read_write` now fails to load, as described above; such writes could not commit before this change.

## Write Support

This connector supports writing data to Iceberg tables using SQL [`INSERT INTO`](../../reference/sql/dml#insert) statements. Writes are currently append-only — inserted data is added as new data files and registered through a new Iceberg table snapshot. Schema validation ensures inserted data matches the target table schema.

To enable writes, set `access: read_write` on the dataset:

```yaml
datasets:
  - from: iceberg:https://iceberg-catalog-host.com/v1/namespaces/my_namespace/tables/my_table
    name: my_table
    access: read_write
    params:
      iceberg_token: ${secrets:iceberg_token}
```

```sql
-- Insert with values
INSERT INTO my_table (id, name, amount)
VALUES (1, 'Alice', 100.0), (2, 'Bob', 200.0);

-- Insert from another table
INSERT INTO my_table
SELECT * FROM source_table;
```

Inserting into partitioned Iceberg tables is supported. `UPDATE` operations are not currently supported. A table read without a catalog is read-only; see [Read-only access](#read-only-access).

Write operations require `s3:PutObject` on the target table's S3 prefix in addition to the read permissions listed above. When the catalog is AWS Glue, writes also require `glue:UpdateTable` on the target table, its database, and the catalog to commit the new table snapshot. See [Write IAM Permissions](#write-iam-permissions). For more details, see [Data Ingestion](../../features/data-ingestion).

### Deleting rows

`DELETE FROM` is supported on **Iceberg v2+ tables only** — a v1 table is refused, because a v1 snapshot has no delete files to write into.

A delete is written as an Iceberg **equality delete file**: "remove rows whose key columns equal these values". The columns that key can carry are every top-level column of the table **except**:

- **Floating-point columns** (`float`, `double`) — equality is not well defined for them (`NaN` is not equal to itself, and `-0.0` equals `0.0`).
- **Nested columns** (`struct`, `list`, `map`).
- **Any column without a Parquet field ID** — the reader resolves delete columns by ID, never by name.

Because the key covers only a subset of the row, a `WHERE` condition that reads a column outside it cannot be expressed exactly: two rows that differ only in an excluded column are indistinguishable to the delete file, so honoring the condition would delete the row beside the one selected. Spice **refuses** those statements rather than deleting more than the condition asked for:

| Statement | Result |
| --- | --- |
| `DELETE FROM t WHERE <keyable columns only>` | Deletes exactly the matching rows. |
| `DELETE FROM t` (no condition) | Deletes every row. |
| `DELETE FROM t WHERE <float or nested column>` | Refused, naming the offending column and the columns the delete *can* match on. |
| `DELETE FROM t WHERE id IN (SELECT ...)` | Refused — a subquery cannot be checked against the columns the delete matches on. Run the subquery first and delete by the values it returns. |
| `DELETE FROM t WHERE <volatile function>` | Refused — a non-deterministic condition such as `random()` is not a function of the row, so no key reproduces it. `now()` and other stable functions are fine. |
| `DELETE FROM t WHERE ...` on a table with **no** keyable column | Refused — an equality delete with no key columns imposes no condition and would empty the table. |

Row-level deletes that address rows by position, which can reproduce any predicate exactly, are a planned follow-up.

## Delete files on federated reads

Federated Iceberg scans apply Iceberg v2 **position and equality delete files** during table scan (via [iceberg-rust](https://github.com/apache/iceberg-rust)). A federated `SELECT` therefore omits rows that a delete file has removed.

The same apply-on-scan path is how [`refresh_mode: full`](../../features/data-acceleration/refresh-modes/full) stays consistent with the table: each refresh re-reads the current snapshot, so delete files that appeared since the last refresh retract those rows from the acceleration.

[`refresh_mode: append`](../../features/data-acceleration/refresh-modes/append) does **not** retract rows when delete files appear. It reads the data files that new snapshots added and skips snapshots that only delete rows, so a delete of an already-accelerated row is never seen.

[`refresh_mode: changes`](../../features/data-acceleration/refresh-modes/changes) is for database CDC feeds — PostgreSQL WAL, MySQL binlog, Debezium, and the other [CDC connectors](../../features/cdc) — not for applying Iceberg delete files. Iceberg snapshot-diff into `changes` acceleration is not available yet.

Until that path exists, a workaround is **soft deletes** in the Iceberg table (a `deleted` or `deleted_at` column) plus a Spice [view](../../features/views) that filters tombstones (`WHERE deleted = false` or `WHERE deleted_at IS NULL`). The workaround is subject to change. It still lets you get fast queries by applying the soft-delete filter when creating the view. See [Current state from an append-only log](#current-state-from-an-append-only-log).

## Append refresh and table layout

An accelerated Iceberg dataset with [`refresh_mode: append`](../../features/data-acceleration/refresh-modes/append.md) and a [`time_column`](../../reference/spicepod/datasets.md#time_column) follows the table's snapshots: each refresh reads the data files that the snapshots committed since the last refresh added, whatever their `time_column` values, so rows committed out of time order are loaded. See [Iceberg sources follow table snapshots](../../features/data-acceleration/refresh-modes/append.md#iceberg-sources-follow-table-snapshots) for how each snapshot operation is handled and when a refresh reads by time instead.

The first refresh, and a refresh that cannot follow the table's snapshots, polls with a filter on the `time_column`. [`refresh_append_overlap`](../../reference/spicepod/datasets.md#accelerationrefresh_append_overlap) widens the window. The scan skips data files whose partition values or column metrics cannot match the filter, and by default it skips Parquet row groups whose statistics cannot match. Page-level statistics inside a row group are not consulted.

How much of each poll is skipped depends on how the table is laid out:

- Partitioning on a time transform of the time column drops whole partitions that fall outside the window.
- Compaction that sorts by the time column keeps each file's and each row group's minimum and maximum close together, so files and row groups of older data are skipped.
- Bin-pack compaction on an unpartitioned table does not order rows by time, so it can put old and new rows in the same file. A file or row group whose minimum is old and whose maximum is new cannot be skipped, and each poll reads it to find a few new rows.

A sort order applies within each partition, so the two combine. Benchmark a time partition, a sort order, or both on the table's real data.

## Current state from an append-only log

For an Iceberg table that records inserts and soft deletes as an append-only log:

1. Accelerate the log **once** with `refresh_mode: append`, a `time_column`, and a `primary_key`. See [End-to-End Incremental Ingestion](../../features/data-acceleration/data-refresh#end-to-end-incremental-ingestion-example).
2. Optionally accelerate a Spice view that applies the soft-delete filter (`WHERE deleted = false` or `WHERE deleted_at IS NULL`) so "current state" is a first-class dataset. The view's store sits on top of the log — roughly twice the disk if it keeps a full filtered copy — and does **not** compact history by itself. Bound disk with [`retention_period`](../../reference/spicepod/datasets#accelerationretention_period) / [`retention_sql`](../../reference/spicepod/datasets#accelerationretention_sql) on the **log** acceleration.

The [end-to-end example](../../features/data-acceleration/data-refresh.md#end-to-end-incremental-ingestion-example) uses [Spice Cayenne](../data-accelerators/cayenne/index.md#duplicate-primary-keys-in-one-write), which keeps the newest version of each key by `time_column`, including when one refresh contains several versions of a key, because the `time_column` (`updated_at`) is not part of the `primary_key`.

A log appended without a `primary_key` keeps every version, so the view must take the latest row for each key first and apply the soft-delete filter second. Filtering first removes the delete event, and the key's previous live version comes back as current:

```sql
SELECT *
FROM (
  SELECT *
  FROM events
  QUALIFY ROW_NUMBER() OVER (PARTITION BY id ORDER BY event_time DESC) = 1
)
WHERE deleted = false
```

[Cluster acceleration](../../deployment/architectures/cluster-sidecar) plus a sidecar [SQL results cache](../../features/caching) addresses a different problem. The cache stores query results; it does not apply the soft-delete filter. It moves hot point lookups closer to the application, and it splits the deployment: the cluster holds the accelerated log, and each sidecar keeps its own result cache instead of another filtered copy of that log.

To keep the filtered copy sorted by the columns queries filter on, set Spice Cayenne [`sort_columns`](../data-accelerators/cayenne/performance#sorted-data-and-segment-pruning) on its acceleration.

## Examples

### Basic Example (REST Catalog)

Connect to an Iceberg table with token authentication:

```yaml
datasets:
  - from: iceberg:https://iceberg-catalog-host.com/v1/namespaces/my_namespace/tables/my_table
    name: my_table
    params:
      iceberg_token: ${secrets:iceberg_token}
```

### AWS Glue Catalog Example

Connect to an Iceberg table in AWS Glue catalog:

```yaml
datasets:
  - from: iceberg:https://glue.us-east-1.amazonaws.com/iceberg/v1/catalogs/123456789012/namespaces/my_namespace/tables/my_table
    name: glue_table
    params:
      iceberg_sigv4_enabled: true
```

### OAuth2 Authentication Example

Connect to an Iceberg table using OAuth2 authentication:

```yaml
datasets:
  - from: iceberg:https://iceberg-catalog-host.com/v1/namespaces/my_namespace/tables/my_table
    name: oauth_table
    params:
      iceberg_oauth2_credential: ${secrets:client_id}:${secrets:client_secret}
      iceberg_oauth2_scope: catalog
      iceberg_oauth2_server_url: https://iceberg-catalog-host.com/oauth2/token
```

### S3 Storage Example

Connect to an Iceberg table with custom S3 storage configuration:

```yaml
datasets:
  - from: iceberg:https://iceberg-catalog-host.com/v1/namespaces/my_namespace/tables/my_table
    name: s3_table
    params:
      iceberg_token: ${secrets:iceberg_token}
      iceberg_s3_endpoint: http://localhost:9000
      iceberg_s3_region: us-west-2
      iceberg_s3_access_key_id: ${secrets:aws_access_key_id}
      iceberg_s3_secret_access_key: ${secrets:aws_secret_access_key}
```

### Hadoop Catalog Example

Connect to an Iceberg table using Hadoop Catalog with a local warehouse:

```yaml
datasets:
  - from: iceberg:file:///tmp/hadoop_warehouse/test/my_table_1
    name: local_hadoop
```

Connect to an Iceberg table using Hadoop Catalog with S3:

```yaml
datasets:
  - from: iceberg:s3a://my-bucket/hadoop_warehouse/test/my_table_2
    name: s3_hadoop
```

### Table Without a Catalog Example

Read an Iceberg table from S3 without a catalog. See [Read a table without a catalog](#read-a-table-without-a-catalog).

```yaml
datasets:
  - from: iceberg:s3://my-bucket/warehouse/db/taxis
    name: taxis
    params:
      iceberg_s3_region: us-east-1
      iceberg_s3_access_key_id: ${secrets:aws_access_key_id}
      iceberg_s3_secret_access_key: ${secrets:aws_secret_access_key}
```

### Pinned Metadata File Example

Read a local Iceberg table from a pinned metadata file. Every query reads the same snapshot. See [Pin a metadata file](#pin-a-metadata-file).

```yaml
datasets:
  - from: iceberg:file:///tmp/hadoop_warehouse/test/my_table_1
    name: local_pinned
    params:
      iceberg_metadata_path: /metadata/v1.metadata.json
```

Follow the table's version hint instead of listing `metadata/`:

```yaml
datasets:
  - from: iceberg:file:///tmp/hadoop_warehouse/test/my_table_1
    name: local_hint
    params:
      iceberg_metadata_path: /metadata/version-hint.text
```

## Cookbook

A cookbook recipe to configure Iceberg as a catalog connector in Spice, including write operations: [Iceberg Catalog Connector](https://github.com/spiceai/cookbook/tree/trunk/catalogs/iceberg#readme).

## Secrets

Spice integrates with multiple secret stores to help manage sensitive data securely. For detailed information on supported secret stores, refer to the [secret stores documentation](../secret-stores/). Additionally, learn how to use referenced secrets in component parameters by visiting the [using referenced secrets guide](../secret-stores/#using-secrets).

## Limitations

:::warning[Performance Considerations]

When querying Iceberg tables, performance depends on the size of the table, the complexity of the query, and the underlying storage system. For large tables, consider using appropriate filtering to limit the amount of data scanned.

The connector needs to access both the Iceberg catalog metadata and the underlying data files (typically stored in S3 or a compatible object store). Ensure proper network connectivity and authentication for both systems.

:::

**Schema changes while running.** An Iceberg dataset, read through a catalog or without one, keeps the columns of the table's current schema at the time it registers. A column added while Spice is running stays hidden until the runtime restarts, and a column renamed or dropped while running leaves the dataset's columns out of step with the table ([spiceai/spiceai#15333](https://github.com/spiceai/spiceai/issues/15333)).

A table whose last commit changed only its schema, such as `ADD COLUMN` or `RENAME COLUMN` with no write since, is read with its current schema. In v2.4.0-rc.2 and earlier, every query on such a table failed with `Column <column> not found in table`.

Tables read without a catalog have these additional limitations:

- **Concurrent writers.** Without `iceberg_metadata_path` or a `version-hint.text`, a writer that failed or lost a commit race can leave a metadata file with the highest version, and Spice may read it. Read such tables through their catalog, for AWS Glue the [AWS Glue Data Connector](./glue), or pin a metadata file.
- **Listing cost.** Each query on a table without `iceberg_metadata_path` or a `version-hint.text` lists `metadata/`, so query latency grows with the number of objects in that directory. For large or frequently written tables, pin a metadata file or read through the catalog.
- **Moved tables.** Iceberg metadata stores absolute file paths, so a copied or moved table still reads its files from the original location.
