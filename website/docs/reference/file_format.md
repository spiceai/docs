---
title: 'File Formats'
sidebar_label: 'File Formats'
sidebar_position: 7
pagination_prev: 'reference/index'
pagination_next: null
---

File-based [data connectors](../components/data-connectors/index.md) — including [`s3://`](../components/data-connectors/s3), [`abfs://`](../components/data-connectors/abfs), [`file://`](../components/data-connectors/file), [`ftp://`](../components/data-connectors/ftp), [`sftp://`](../components/data-connectors/ftp), and others — support multiple structured and document file formats. This page details the format-specific parameters available for each.

## Common Parameters

These parameters apply across multiple file formats.

| Parameter                   | Type    | Default        | Description                                                                                                                   |
| --------------------------- | ------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `file_format`               | String  | Inferred       | Selects the file reader. If omitted, format is inferred from the file extension. See [Supported Formats](#supported-formats). |
| `file_extension`            | String  | Derived        | Overrides the file extension filter used when listing files. Defaults to the extension matching the resolved format. Compound extensions like `.csv.gz` set both format and compression at once. |
| `schema_infer_max_records`  | Integer | `1000`         | Maximum number of records scanned to infer the schema.                                                                        |
| `file_compression_type`     | String  | Inferred       | File-level compression for CSV, TSV, and JSON files. Valid values: `GZIP`, `BZIP2`, `XZ`, `ZSTD`, `UNCOMPRESSED`. If unset, Spice infers compression from compound file extensions such as `.gz`, `.bz2`, `.xz`, and `.zst` (see [Compressed File Extensions](#compressed-file-extensions)). |
| `hive_partitioning_enabled` | Boolean | `false`        | Enables Hive-style partition discovery from directory structure.                                                              |

## Supported Formats {#supported-formats}

The `file_format` parameter accepts these values:

| Value     | Reader              | Default Extension | Notes                                       |
| --------- | ------------------- | ----------------- | ------------------------------------------- |
| `parquet` | Apache Parquet      | `.parquet`        |                                             |
| `orc`     | Apache ORC          | `.orc`            | Columnar format. Read-only.                 |
| `vortex`  | Vortex              | `.vortex`         | Columnar format.                            |
| `csv`     | CSV                 | `.csv`            | Uses `csv_*` parameters.                    |
| `tsv`     | TSV (tab-delimited) | `.tsv`            | Uses `tsv_*` parameters. Delimiter is tab.  |
| `json`    | JSON                | `.json`           | Auto-detects format. Uses `json_format` to control parsing mode. |
| `jsonl`   | JSON Lines          | `.jsonl`          | Line-delimited JSON.                        |

When `file_format` is omitted, Spice infers the format from the dataset path extension. If the extension does not match one of the values above, a configuration error is returned.

## Compressed File Extensions {#compressed-file-extensions}

For CSV, TSV, JSON, and JSONL files, Spice auto-detects both the file format and the compression codec from compound file extensions. Files matching one of the recognized format extensions followed by a recognized compression suffix are read transparently — no `file_compression_type` parameter is required.

Recognized compression suffixes: `.gz` (GZIP), `.bz2` (BZIP2), `.xz` (XZ), `.zst` (ZSTD).

A compressed file made of several concatenated compressed members, such as the output of `cat a.csv.zst b.csv.zst`, is read in full, whether it is on local disk or on an object store (S3, Azure Blob Storage, Google Cloud Storage, or HTTP). In v2.4.x and earlier, a BZIP2, XZ, or ZSTD file of several members on an object store returned only the first member's rows, with no error, and a JSON array file of several members failed with `Truncated record whilst reading string`.

| Path / extension       | Format inferred | Compression inferred |
| ---------------------- | --------------- | -------------------- |
| `data.csv.gz`          | `csv`           | `GZIP`               |
| `events.jsonl.zst`     | `jsonl`         | `ZSTD`               |
| `report.tsv.xz`        | `tsv`           | `XZ`                 |
| `data.json.bz2`        | `json`          | `BZIP2`              |
| `data.csv`             | `csv`           | `UNCOMPRESSED`       |

The `.ndjson` and `.ldjson` extensions are also accepted as JSON Lines aliases — `events.ndjson.gz` is read as JSONL with GZIP compression.

Auto-detection works the same way when reading a single file or listing a directory: object-store listings are filtered by the compound extension, and the same compression codec is applied to every file matched.

To override auto-detection — for example, to force a specific compression codec — set `file_compression_type` explicitly. Explicit values always take precedence over the inferred value.

```yaml
datasets:
  - from: s3://my-bucket/exports/
    name: exports
    params:
      file_format: csv          # Listing only includes matching files
      file_extension: .csv.gz   # Reads gzipped CSVs in the directory
```

Auto-detection applies to listing data connectors (S3, ABFS, GCS, HTTP/HTTPS, FTP, SFTP, SMB, NFS, file) and to the HTTPS connector's auto-format detection. Parquet handles compression internally and is not affected by this setting — see [Parquet](#parquet) for the codecs Parquet supports natively.

## Parquet

Spice reads any Parquet file regardless of the compression codec or data encoding.

To bound memory use, Spice rejects a data page whose header declares an uncompressed size larger than 64 MiB or 1,000 times the page's compressed size, whichever is larger. A query that reads such a page fails with an error that contains `exceeds the maximum allowed`. Pages of 64 MiB or less are not affected.

Spice also checks the list lengths a file's footer metadata declares, such as its number of schema elements or row groups, against the bytes left in the footer. Each list entry takes at least one byte, so a declared length larger than the remaining bytes marks the footer as malformed, and the read fails before memory is reserved for the list. Reading such a file, including inferring its schema when the dataset loads, fails with an error such as `Parquet error: Thrift list declares 2147483647 elements, which is more than the 1 bytes of input remaining`, where the two numbers come from the file.

A file's schema may nest fields, such as structs and lists inside one another, at most 100 levels below its root. Loading a file whose footer schema nests deeper fails with `Parquet schema nesting depth exceeds the maximum of 100`. In v2.4.x and earlier, such a file could exhaust the stack and stop the runtime while the dataset loaded or refreshed.

Supported compression codecs:

- [`UNCOMPRESSED`](https://parquet.apache.org/docs/file-format/data-pages/compression/#uncompressed)
- [`SNAPPY`](https://parquet.apache.org/docs/file-format/data-pages/compression/#snappy)
- [`GZIP`](https://parquet.apache.org/docs/file-format/data-pages/compression/#gzip)
- [`LZO`](https://parquet.apache.org/docs/file-format/data-pages/compression/#lzo)
- [`BROTLI`](https://parquet.apache.org/docs/file-format/data-pages/compression/#brotli)
- [`LZ4`](https://parquet.apache.org/docs/file-format/data-pages/compression/#lz4) (deprecated in favor of `LZ4_RAW`)
- [`LZ4_RAW`](https://parquet.apache.org/docs/file-format/data-pages/compression/#lz4_raw)
- [`ZSTD`](https://parquet.apache.org/docs/file-format/data-pages/compression/#zstd)

Supported data encodings:

- [`PLAIN`](https://parquet.apache.org/docs/file-format/data-pages/encodings/#plain-plain--0)
- [`PLAIN_DICTIONARY` / `RLE_DICTIONARY`](https://parquet.apache.org/docs/file-format/data-pages/encodings/#dictionary-encoding-plain_dictionary--2-and-rle_dictionary--8)
- [`RLE`](https://parquet.apache.org/docs/file-format/data-pages/encodings/#run-length-encoding--bit-packing-hybrid-rle--3)
- [`BIT_PACKED`](https://parquet.apache.org/docs/file-format/data-pages/encodings/#bit-packed-deprecated-bit_packed--4) (deprecated in favor of `RLE`)
- [`DELTA_BINARY_PACKED`](https://parquet.apache.org/docs/file-format/data-pages/encodings/#delta-binary-packing-delta_binary_packed--5)
- [`DELTA_LENGTH_BYTE_ARRAY`](https://parquet.apache.org/docs/file-format/data-pages/encodings/#delta-length-byte-array-delta_length_byte_array--6)
- [`DELTA_BYTE_ARRAY`](https://parquet.apache.org/docs/file-format/data-pages/encodings/#delta-strings-delta_byte_array--7)
- [`BYTE_STREAM_SPLIT`](https://parquet.apache.org/docs/file-format/data-pages/encodings/#byte-stream-split-byte_stream_split--9)

## ORC

[Apache ORC](https://orc.apache.org/) objects are read by the listing connectors: S3, GCS, ABFS, file, FTP/SFTP, SMB and NFS. Set `file_format: orc` or use a `.orc` path extension (auto-detection also resolves `.orc` when `file_format` is omitted or set to `auto`).

The HTTP/HTTPS connector does not read ORC. With `file_format: orc`, an HTTP dataset returns the raw response body in a `content` column instead of the file's rows.

ORC has no format-specific parameters, and the reader is read-only: `INSERT INTO` an ORC dataset is not supported.

The reader limits how far a compressed ORC metadata stream, such as the file footer, a stripe footer, a row index, or a bloom filter, may expand: to 64 MiB or 100 times its compressed size, whichever is larger. A file whose metadata exceeds the limit fails to load with `ORC metadata stream exceeds the decompression limit of <n> bytes`. Column data streams are not limited.

The ORC footer describes a file's schema as a tree of types. A dataset fails to load when that tree nests more than 100 levels deep, with an error that contains `type tree nests more than 100 levels`, or when one footer type appears more than once in the tree, with an error such as `type 1 appears more than once in the type tree`. In v2.4.x and earlier, such a file could exhaust the stack and stop the runtime while the dataset loaded or refreshed.

### Collection schema inference

When the dataset points at a directory rather than a single object, Spice merges the footers of **every** matching ORC object to infer the schema, not just the most recently modified one — a column that appears only in older files would otherwise be dropped, and a later scan reads every object. Columns absent from an individual file are filled with NULLs at scan time.

Two consequences:

- Inference reads the scan path (`from`), so a narrower `schema_source_path` prefix cannot be used to speed it up on an ORC collection — a prefix that omits columns would publish an incomplete schema for the full scan.
- More than **10,000** matching objects is a hard error rather than a silent truncation:

  ```
  ORC schema inference found more than 10000 matching objects, so the collection is too large for automatic ORC footer merge. A later scan reads every matching object, and a truncated inferred schema would omit columns or incompatible types that first appear after the cap.
  ```

## Vortex

[Vortex](https://github.com/vortex-data/vortex) is a columnar file format read everywhere Parquet is, including the S3, ABFS, GCS, file, and HTTPS connectors. Set `file_format: vortex` or use a `.vortex` file extension (auto-detection also resolves `.vortex` files when `file_format` is omitted or set to `auto`).

Vortex has no format-specific parameters.

## CSV

### Parameters {#csv}

| Parameter                      | Type    | Default | Description                                                                                           |
| ------------------------------ | ------- | ------- | ----------------------------------------------------------------------------------------------------- |
| `csv_has_header`               | Boolean | `true`  | Whether the first row contains column headers.                                                        |
| `csv_quote`                    | Char    | `"`     | Character used to quote fields containing special characters.                                         |
| `csv_escape`                   | Char    | _none_  | Character used to escape special characters within a field.                                           |
| `csv_delimiter`                | Char    | `,`     | Character used to separate fields.                                                                    |
| `csv_schema_infer_max_records` | Integer | `1000`  | **Deprecated.** Use `schema_infer_max_records` instead. Maximum records scanned for schema inference. |

When `csv_has_header` is `true`, Spice matches each file's columns to the dataset's columns by header name, so a file that lists the same columns in a different order returns each value under its own column. A registered column that no file header names is handled as described in [File datasets: missing columns](../components/data-connectors#file-missing-columns). When `csv_has_header` is `false`, columns are matched by position. In v2.4.x and earlier, columns are matched by position even when the file has a header, so a reordered file returns values under the wrong column names.

When `csv_has_header` is `true`, the header record must end within the first 1 MiB of each file's decoded bytes, after decompression. Reading a file with a longer header fails with an error that names the file. When that file is the one read for schema inference, the dataset fails to load; when it is another file of the dataset, a query or refresh that reads it fails:

```text
Failed to read the header of CSV file '<file>': the header record does not end within the first 1048576 decoded bytes, the header size limit. Check that the file's delimiter, quote, and escape characters match the dataset's parameters.
```

A header that never ends usually means the `csv_delimiter`, `csv_quote`, or `csv_escape` parameter does not match the file. The limit applies to files read through a listing connector, such as `file:`, `s3:`, `gs:`, `abfs:`, `http(s):`, and Hugging Face, and to TSV files when `tsv_has_header` is `true`. A Hugging Face dataset reports the limit with its own error, which says the file's first record is longer than 1048576 bytes. v2.4.x and earlier read the header with no size limit.

A quoted value may hold a line break, as a line feed or a carriage return and line feed, and reads as one value. To read such values correctly, Spice reads each CSV or TSV file from its start in a single scan: the files of one dataset are still read side by side, but one large uncompressed file is no longer split across several cores, so a scan of one large file is slower than in earlier releases. In v2.5.0-rc.1 and earlier, a file over 10 MB is read as several byte ranges, and when a range starts inside a quoted value that holds a line break, the query returns extra rows and cut values with no error. Spice reads CSV and TSV files this way through every listing connector, such as `file:`, `s3:`, `gs:`, `abfs:`, and `http(s):`. See [spiceai/spiceai#18426](https://github.com/spiceai/spiceai/pull/18426).

## TSV

TSV (tab-separated values) is a first-class format. Set `file_format: tsv` or use a `.tsv` file extension. The delimiter is always tab and cannot be changed.

### Parameters

| Parameter                      | Type    | Default | Description                                                                                           |
| ------------------------------ | ------- | ------- | ----------------------------------------------------------------------------------------------------- |
| `tsv_has_header`               | Boolean | `true`  | Whether the first row contains column headers.                                                        |
| `tsv_quote`                    | Char    | `"`     | Character used to quote fields containing special characters.                                         |
| `tsv_escape`                   | Char    | _none_  | Character used to escape special characters within a field.                                           |
| `tsv_schema_infer_max_records` | Integer | `1000`  | **Deprecated.** Use `schema_infer_max_records` instead. Maximum records scanned for schema inference. |

TSV files match columns by header name or by position under the same rules as [CSV](#csv), controlled by `tsv_has_header`.

## JSON

Set `file_format: json` for JSON files. Use the `json_format` parameter to select the parsing mode.

### Parsing Modes {#json-parsing-modes}

The `json_format` parameter controls how JSON content is interpreted.

| Value                          | Description                                                                                                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auto`                         | Default. Auto-detects the format by inspecting content. Detects SODA responses, JSON arrays, single objects, and line-delimited JSON.                                             |
| `json`                         | Auto-detects array vs line-delimited JSON by peeking at the first byte, but does not perform SODA auto-detection. Used implicitly when `file_format: json` is set explicitly. |
| `jsonl`, `ndjson`, `ldjson`    | Line-delimited JSON. Each line contains one JSON value.                                                                                                                           |
| `array`                        | The file contains a single top-level JSON array. Each element becomes a row.                                                                                                      |
| `object`                       | The file contains a single JSON object, producing one row.                                                                                                                        |
| `soda`, `socrata`              | [Socrata Open Data API (SODA)](https://dev.socrata.com/docs/endpoints.html) format. Schema is derived from `meta.view.columns` in the response. Cannot be combined with `json_pointer`.    |

When `file_format` is omitted and the file extension is `.json`, the default parsing mode is `auto`, which includes SODA auto-detection. When `file_format: json` is set explicitly, the default mode is `json`, which skips SODA auto-detection.

### Parameters

| Parameter       | Type    | Default    | Description                                                                                                                                      |
| --------------- | ------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `json_format`   | String  | `auto`     | Parsing mode. See [Parsing Modes](#json-parsing-modes).                                                                                          |
| `json_pointer`  | String  | _none_     | Extracts a sub-value from the document before parsing. Alias: `json_path`. Cannot be used with `soda` format. |
| `flatten_json`  | Boolean | `false`    | When `true`, nested JSON objects are flattened with `.` as a separator (e.g., `address.city`).                                                   |
| `soda_metadata` | String  | `disabled` | When `enabled`, includes Socrata metadata columns (`:sid`, `:id`, `:position`, `:created_at`, `:created_meta`, `:updated_at`, `:updated_meta`, `:meta`) in the output. Only applies when parsing SODA format data. |

Setting `file_format: jsonl` (or `ndjson` / `ldjson`) normally uses the DataFusion JSON Lines reader directly, so `json_format` and `flatten_json` are ignored. Setting a non-empty `json_pointer` (or its `json_path` alias) routes the dataset through Spice's JSON reader instead: the pointer is applied, and `json_format` and `flatten_json` take effect. On that path the parsing mode starts at `auto` — the extracted sub-value is re-detected as an array, a single object, or line-delimited JSON — rather than being forced to JSON Lines, so set `json_format: jsonl` explicitly if the sub-value must be read line-delimited. See the [format dispatch in `listing/connector.rs`](https://github.com/spiceai/spiceai/blob/dd85b6510b216a4d4682e6de7d60a765930903df/crates/data-connector-api/src/listing/connector.rs#L703).

### Schema inference {#json-schema-inference}

JSON and NDJSON schema inference reads the first [`schema_infer_max_records`](#common-parameters) records of the file used for inference. The default is 1,000. A column whose sampled values are all `null` is inferred as `Null`. A later record that holds a non-null value in that column then fails the load or refresh, with an error such as `Json error: whilst decoding field 'domain': expected null got "late.example"`.

On this release, a [`columns[].type`](../reference/spicepod/datasets#columnstype) declaration is applied when a sampled column was inferred as `Null`, so later non-null values load. v2.4.x and earlier keep the inferred `Null` type even when the column type is declared.

For a production JSON or NDJSON dataset, set [`schema_source_path`](../components/data-connectors/file) to a small representative NDJSON file that contains a concrete non-null value for every column. Inference then uses that file instead of sampling the data path. When a separate schema file is not practical, raise `schema_infer_max_records` so inference reads far enough to see a non-null value in every column.

The schema registered at startup stays in force for the lifetime of the runtime process. A later refresh whose source schema no longer fits that registered schema fails until the runtime restarts, unless [`on_schema_change`](../reference/spicepod/datasets#on_schema_change) is set to accept the change. See [Schema Inference](../components/data-connectors#schema-inference).

```yaml
datasets:
  - from: s3://my-bucket/events/
    name: events
    params:
      file_format: ndjson
      schema_source_path: s3://my-bucket/schemas/events.ndjson
```

### Examples

Extract a nested value from a JSON document using `json_pointer`:

```yaml
datasets:
  - from: s3://my-bucket/data/
    name: events
    params:
      file_format: json
      json_pointer: /results/events
```

Read a SODA response with metadata columns included:

```bash
curl -sL "https://data.ct.gov/api/views/kf98-j89e/rows.json?accessType=DOWNLOAD" -o house_price_index.json
```

```yaml
datasets:
  - from: file:house_price_index.json
    name: house_price_index
    params:
      json_format: soda
      soda_metadata: enabled
```

```sql
sql> select * from house_price_index limit 5;

+--------------------+--------------------------------------+-----------+-------------+---------------+-------------+---------------+-------+---------------------+---------+
|        :sid        |                  :id                 | :position | :created_at | :created_meta | :updated_at | :updated_meta | :meta |   observation_date  | ctsthpi |
|       varchar      |                varchar               |   int64   |    int64    |    varchar    |    int64    |    varchar    |varchar|     timestamp[s]    | float64 |
+--------------------+--------------------------------------+-----------+-------------+---------------+-------------+---------------+-------+---------------------+---------+
| row-r4ag~gfrd~dqcz | 00000000-0000-0000-6A52-5730E0309BF7 | 0         | 1768216213  |               | 1768216213  |               | { }   | 1975-01-01T00:00:00 | 62.9    |
| row-65s5_stm6-jbjc | 00000000-0000-0000-3B25-D45DF23837A7 | 0         | 1768216213  |               | 1768216213  |               | { }   | 1975-04-01T00:00:00 | 62.94   |
| row-buhc_mzb7.95pa | 00000000-0000-0000-A414-989C0238E96F | 0         | 1768216213  |               | 1768216213  |               | { }   | 1975-07-01T00:00:00 | 61.93   |
| row-3fp4~bx38-mwgi | 00000000-0000-0000-58CE-D4AF76C589B0 | 0         | 1768216213  |               | 1768216213  |               | { }   | 1975-10-01T00:00:00 | 61.85   |
| row-khut~7dd3-vi9e | 00000000-0000-0000-A274-646F4876CC81 | 0         | 1768216213  |               | 1768216213  |               | { }   | 1976-01-01T00:00:00 | 64.83   |
+--------------------+--------------------------------------+-----------+-------------+---------------+-------------+---------------+-------+---------------------+---------+

Time: 0.0028895 seconds. 5 rows.
```
