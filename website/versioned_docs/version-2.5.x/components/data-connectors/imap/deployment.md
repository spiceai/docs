---
title: 'IMAP Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the IMAP data connector in production: authentication, encryption, refreshes, server connection limits, recovery, sizing, observability, and known limitations.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - observability
---

Production operating guide for the [IMAP data connector](./index.md) covering authentication, encryption, refreshes, server connection limits, recovery, sizing, observability, and known limitations. For the full parameter list, see [`params`](./index.md#params).

Accelerate IMAP datasets in production. A query on an accelerated dataset does not contact the mail server, so it keeps answering while the server is slow or refuses connections. Only an accelerated dataset has the `content` column:

```yaml
datasets:
  - from: imap:reports@example.com
    name: emails
    params:
      imap_host: mail.example.com
      imap_ssl_mode: tls
      imap_password: ${secrets:IMAP_PASSWORD}
    acceleration:
      enabled: true
      engine: cayenne
      refresh_check_interval: 10m
```

## Authentication & Secrets

- The connector signs in with a user name and a password. It does not support OAuth 2.0, so it cannot read a mailbox on a service that requires it. Microsoft has [disabled password sign-in for IMAP in Exchange Online](https://learn.microsoft.com/en-us/exchange/clients-and-mobile-in-exchange-online/deprecation-of-basic-authentication-exchange-online), and [Outlook.com requires OAuth 2.0](https://support.microsoft.com/en-us/office/pop-imap-and-smtp-settings-for-outlook-com-d088b986-291d-42b8-9564-9c414e2aa040).
- For Gmail, create an [app password](https://support.google.com/accounts/answer/185833), which needs 2-Step Verification on the account.
- Use a mailbox that exists for this purpose, or an account that can read only the folder in `imap_mailbox`. Spice opens the folder read-only and does not mark messages as read.
- Keep the password in a [secret store](../../secret-stores/index.md).

## Encryption

Set `imap_ssl_mode` to `tls` (usually port 993) or `starttls` (usually port 143). Each of them fails the connection when the server does not offer encryption.

Do not rely on the default, `auto`, on a port other than 993. There, `auto` uses `STARTTLS` when the server offers it. When the server does not offer it, `auto` sends the password and the mail in plain text, without a warning. Someone who can change the traffic between Spice and the server can remove the offer.

## Refreshes

A refresh with `refresh_mode: full`, the default, downloads every message in the folder each time, with its attachments. For a large mailbox, append only new messages instead:

```yaml
datasets:
  - from: imap:reports@example.com
    name: emails
    time_column: date
    params:
      imap_host: mail.example.com
      imap_ssl_mode: tls
      imap_password: ${secrets:IMAP_PASSWORD}
    acceleration:
      enabled: true
      engine: cayenne
      refresh_mode: append
      refresh_check_interval: 10m
      refresh_append_overlap: 7d
```

The `date` column holds the time that the sender wrote in the message, not the time that the message arrived. A message can arrive after another one that has a later date. Without [`refresh_append_overlap`](../../../reference/spicepod/datasets.md#accelerationrefresh_append_overlap), an `append` refresh never loads such a message. With it, each refresh reads the messages of that period again and adds the ones that are missing. Set it to longer than the latest message you expect.

An `append` refresh does not remove messages that were deleted or moved on the server. A `full` refresh does.

## Server Connection Limits

Each query on a dataset that is not accelerated, and each refresh, opens one connection with its own login, and closes it at the end. The connector has no setting that limits them: in a test, 12 queries at once had 12 connections open together. Mail servers often limit the connections of one account, so accelerate a dataset that several clients query.

## Failures & Recovery

- **Server down.** A query on a dataset that is not accelerated fails with `Failed to connect to the IMAP server`. The next query opens a new connection, so queries work again as soon as the server does.
- **Acceleration.** When a refresh fails, the accelerated table keeps its rows, and a later refresh tries again. If the server is down when Spice starts, `/v1/ready` returns `503` until the first load succeeds, unless [`ready_state`](../../../reference/spicepod/datasets.md#ready_state) says otherwise.
- **Wrong password.** Spice keeps trying to load an accelerated dataset whose login is refused: 7 times in the first 35 seconds of a test, with longer waits in between. A server that locks accounts after failed logins can lock this one. Test a new password with another mail client first.
- **Server that accepts connections and does not answer.** The connector sets no time limit, and [`runtime.query.timeout`](../../../reference/spicepod/runtime.md#runtimequerytimeout) does not end such a query. Each one holds a thread that runs queries, about one for each CPU core. When all of them are held, no query on any dataset is answered, while `/health` still returns `200`. The queries continue when the server answers or closes the connections. If it does neither, restart Spice. To detect this state, monitor the time of a simple query such as `SELECT 1`, not only `/health`.

## Capacity & Sizing

- **Memory.** A refresh holds everything it downloads in memory, attachments included. In a test, the first load of 150 messages with 300 MB of encoded attachments took Spice to 1.3 GB at its peak. Plan for four to five times the size of the mail that one refresh reads, and use `append` refreshes for a large mailbox.
- **Datasets that are not accelerated.** A query reads only the message headers, but of every message in the folder unless it filters on `date`. See [Query performance](./index.md#query-performance).
- **Folders.** One dataset reads one folder. Move the messages that Spice needs to a folder of their own with a rule on the mail server, and set `imap_mailbox` to it.

## Metrics

The connector registers no metrics of its own. Monitor:

- The mail server: open connections and failed logins of the account.
- Spice's query metrics, and refresh metrics for accelerated datasets. See [Component Metrics](../../../features/observability/component_metrics.md).
- Dataset status, with `GET /v1/datasets?status=true`.

## Known Limitations

- **One message can stop the whole dataset from loading.** This happens when a message has no `Date` header, or is addressed to a group, such as `To: undisclosed-recipients:;`. Move such messages out of the folder.
- **Dates.** A `Date` header that holds no date, such as `yesterday`, is read as 1970-01-01. One that leaves out the seconds is read with a wrong time.
- **Attachments** are downloaded, but have no columns of their own. The text of an attached `text/plain` file can take the place of the message in `content`, when the message itself is only HTML or when the file comes before it.

## Troubleshooting

| Symptom | Likely cause | Resolution |
| ------- | ------------ | ---------- |
| `Failed to login. Verify the username and password` | The password is wrong, or the service does not accept passwords for IMAP. | Check the secret, then see [Authentication & Secrets](#authentication--secrets). |
| `Failed to connect to the IMAP server: Connection refused` | The server is down, or the port is wrong. | Check the server, `imap_host` and `imap_port`. |
| `Failed to connect to the IMAP server: record overflow` | `imap_ssl_mode: tls` on a port that starts in plain text, such as 143. | Set `imap_ssl_mode: starttls`, or use port 993. |
| `Could not find envelope segment` | A message has no `Date` header, or is addressed to a group. | See [Known Limitations](#known-limitations). |
| `No field named content` | The dataset is not accelerated. | Enable [acceleration](./index.md#retrieving-email-body-contents). |
| No query is answered, but `/health` returns `200` | The mail server accepts connections and does not answer. | Restart Spice, and check the mail server. |
| A message is missing from an accelerated dataset | It arrived with an earlier date than the newest one loaded. | Set `refresh_append_overlap`, and run a `full` refresh once. |
