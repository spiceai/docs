---
title: 'IMAP Data Connector'
sidebar_label: 'IMAP Data Connector'
description: 'IMAP Data Connector Documentation'
pagination_prev: null
---

The IMAP Data Connector enables federated SQL query across emails stored in an IMAP email server.

```yaml
datasets:
  - from: imap:myawesomeemail@example.com
    name: emails
    params:
      imap_host: mail.example.com
      imap_password: ${secrets:IMAP_PASSWORD}
```

## Schema

| Field Name    | Data Type    | Nullable | Description                                                                      |
| ------------- | ------------ | -------- | -------------------------------------------------------------------------------- |
| `date`        | `Timestamp(Millisecond, None)` | No       | The date and time in UTC when the email was sent, from its `Date` header. When the header is missing or holds no date, the date and time when the server received the message. |
| `subject`     | `Utf8`       | Yes      | The subject line of the email.                                                   |
| `from`        | `List<Utf8>` | Yes      | The sender(s) of the email.                                                      |
| `to`          | `List<Utf8>` | Yes      | The primary recipient(s) of the email. For a group address, the members of the group, so `undisclosed-recipients:;` is an empty list. |
| `cc`          | `List<Utf8>` | Yes      | The carbon copy recipient(s) of the email.                                       |
| `bcc`         | `List<Utf8>` | Yes      | The blind carbon copy recipient(s) of the email.                                 |
| `reply_to`    | `List<Utf8>` | Yes      | The email address(es) to which replies should be sent.                           |
| `message_id`  | `Utf8`       | Yes      | A unique identifier for the email message.                                       |
| `in_reply_to` | `Utf8`       | Yes      | The `message_id` of the email this message is replying to, if applicable.        |
| `content`     | `Utf8`       | Yes      | The decoded text of the message. The column exists only when acceleration is enabled. See [Retrieving email body contents](#retrieving-email-body-contents). |

A MIME-encoded header value, such as a `subject` with non-ASCII characters, is returned as it was sent, without decoding.

Most fields are optional, and depend on the implementation of the specific IMAP server being connected to. For example, the IMAP RFC specifies the `message_id` field SHOULD be supplied but the field is an optional field.

For more information, refer to the [IMAP RFC 2822 - Section 3.6](https://www.rfc-editor.org/rfc/rfc2822#section-3.6).

## Retrieving email body contents

When the IMAP Data Connector is used without acceleration, the email body will not be retrieved - only header/subject values. To load the email body contents, specify an acceleration:

```yaml
datasets:
  - from: imap:myawesomeemail@example.com
    name: emails
    params:
      imap_host: mail.example.com
      imap_password: ${secrets:IMAP_PASSWORD}
    acceleration:
      enabled: true
```

With an acceleration enabled, the `content` field holds the text of the message, with its transfer encoding (base64 or quoted-printable) and character set decoded. In a message with several parts, it is the first `text/plain` part, or the first `text/html` part when there is no plain text. Custom headers cannot be queried.

:::warning[Limitations]

- Email attachments have no columns of their own.
- The text of an attached `text/plain` file can take the place of the message in `content`. This happens when the message itself is only HTML, or when the file comes before it.

:::

## Query performance

Filters on the `date` column are pushed down to the IMAP server as a `SEARCH` command, so a query or refresh transfers only the matching messages instead of the whole mailbox.

- **Supported filter shapes.** A comparison of `date` against a timestamp or date literal (`>`, `>=`, `<`, `<=`, `=`, with the column on either side) and conjunctions (`AND`) of those. Each bound matches a message by its `Date` header (`SENTSINCE`, `SENTBEFORE`) or by the date the server received it (`SINCE`, `BEFORE`), so messages without a readable `Date` header are found too.
- **Everything else scans the full mailbox.** A filter on any other column, a disjunction (`OR`), `!=`, or a non-temporal literal contributes no `SEARCH` criteria, and the connector fetches every message and filters locally, exactly as before.
- **Server-side matching is a superset.** IMAP `SEARCH` compares calendar days, disregarding time and timezone ([RFC 3501 §6.4.4](https://www.rfc-editor.org/rfc/rfc3501#section-6.4.4)), so each bound is widened by a day and Spice re-applies the predicate exactly on the returned rows. Results are identical to an unpushed scan; only the bytes transferred change. When mail was imported without its original received dates, a filter on recent dates can also transfer the imported messages.
- **Very large match sets fall back to a full fetch.** When the set of matching messages is too large to express compactly as an IMAP identifier set, the connector fetches the whole mailbox instead. The filters are applied above the scan either way, so results are unaffected.

To make an [acceleration](../../../features/data-acceleration/index.md) refresh incremental rather than re-reading the mailbox each cycle, set `time_column: date` so that `refresh_mode: append` and [`refresh_data_window`](../../../reference/spicepod/datasets.md#accelerationrefresh_data_window) generate a `date` predicate for the connector to push down:

```yaml
datasets:
  - from: imap:jsmith@example.com
    name: emails
    time_column: date
    params:
      imap_host: mail.example.com
      imap_password: ${secrets:IMAP_PASSWORD}
    acceleration:
      enabled: true
      refresh_mode: append
      refresh_check_interval: 10m
      refresh_append_overlap: 7d
```

The `date` column holds the time that the sender wrote in the message, when its `Date` header is readable, so a message can arrive after another one that has a later date. An `append` refresh loads such a message only when it is within [`refresh_append_overlap`](../../../reference/spicepod/datasets.md#accelerationrefresh_append_overlap).

Scans also only request the raw message body when it is needed to populate `content` — that is, when acceleration is enabled (see [Retrieving email body contents](#retrieving-email-body-contents)). A dataset without acceleration transfers envelopes only, and never the MIME parts and attachments of every message. Every body section is requested with `.PEEK`, so querying a dataset never marks messages as read (`\Seen`) on the server.

## Configuration

### `from`

The `from` field must contain the email address for the mailbox to connect to. For example, `me@outlook.com`, or `jsmith@example.com`.

### `name`

The dataset name. This will be used as the table name within Spice.

Example:

```yaml
datasets:
  - from: imap:jsmith@example.com
    name: emails
    params: ...
```

```sql
SELECT COUNT(*) FROM emails;
```

```shell
+----------+
| count(*) |
+----------+
| 1234     |
+----------+
```

The dataset name cannot be a [reserved keyword](../../../reference/spicepod/keywords.md).

### `params`

The IMAP connector supports the following connection and authentication parameters:

| Parameter Name  | Description                                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `imap_username` | Optional. The username to use for the IMAP connection. Defaults to the value of the `from:` mailbox field.                   |
| `imap_password` | Required. The password to use for the IMAP connection, in plaintext authentication mode.                                     |
| `imap_host`     | The host or IP address of the IMAP server to connect to. Required unless the address in `from` ends in `@gmail.com` or `@outlook.com`. Other domains, including custom domains hosted by Google or Microsoft, need it. |
| `imap_port`     | Optional. The port of the IMAP server to connect to. Defaults to `993`.                                                                         |
| `imap_mailbox`  | Optional. The mailbox to read mail from. Defaults to `INBOX`, the standard email inbox.                                      |
| `imap_ssl_mode` | Optional. The IMAP SSL mode to use: `tls`, `starttls`, `disabled` or `auto`, the default. On a port other than `993`, `auto` sends the password in plain text when the server does not offer `STARTTLS`, so set `tls` or `starttls`. |

## Examples

### Basic example

```yaml
datasets:
  - from: imap:jsmith@example.com
    name: emails
    params:
      imap_host: mail.example.com
      imap_password: ${ secrets:IMAP_PASSWORD }
```

## Deployment

For authentication, encryption, refreshes, recovery and sizing in production, see the [Deployment Guide](./deployment.md).

## Secrets

Spice integrates with multiple secret stores to help manage sensitive data securely. For detailed information on supported secret stores, refer to the [secret stores documentation](../../secret-stores/index.md). Additionally, learn how to use referenced secrets in component parameters by visiting the [using referenced secrets guide](../../secret-stores/index.md#using-secrets).

## Cookbook

- A cookbook recipe to configure IMAP as a data connector in Spice. [IMAP Data Connector](https://github.com/spiceai/cookbook/tree/trunk/imap/#readme)
