---
title: 'NFS Data Connector Deployment Guide'
sidebar_label: 'Deployment Guide'
description: 'Operating guide for the NFS data connector in production: server exports, identity, network, recovery, sizing, observability, and known limitations.'
sidebar_position: 10
pagination_prev: null
pagination_next: null
tags:
  - data-connectors
  - observability
---

Production operating guide for the [NFS data connector](./index.md) covering server exports, identity, network, recovery, sizing, observability, and known limitations. For the full parameter list, see [`params`](./index.md#params).

Accelerate NFS datasets in production. A query on an accelerated dataset does not contact the server, so it keeps answering while the server is slow or down:

```yaml
datasets:
  - from: nfs://nfs-server.example.com/exports/data/sales/
    name: sales
    params:
      file_format: parquet
    acceleration:
      enabled: true
      engine: cayenne
      refresh_check_interval: 1h
```

## Exports & Identity

NFS has no login. The server decides what Spice can read from the address of its host and from the user ID that Spice sends.

- **Host.** Export the directory to the address of each host that runs Spice, and to no one else.
- **User.** Spice sends the user ID and group ID of its own process. Give that user read access to every file below the path in `from`, and read and execute access to every directory. The server cannot verify the ID, so the list of hosts is what protects the data.
- **Port.** Unless Spice runs as root, it connects from a port above 1023, which Linux servers refuse by default. There are two ways to handle this:
  - On a Linux host, give the Spice binary the `cap_net_bind_service` capability, and keep the server's default. See `ROOT vs NON-ROOT` in the [libnfs README](https://github.com/sahlberg/libnfs/blob/master/README).
  - Add the [`insecure`](https://man7.org/linux/man-pages/man5/exports.5.html) option to the export. Any user of an exported host can then connect and claim any user ID. Use it only for a host that runs nothing but Spice, and never for a whole subnet.
- **Read-only.** Export with `ro`. Spice never writes to the server.
- **One audience for each export.** When `from` itself names a symbolic link, Spice follows it to any path in the same export. Keep data for different audiences in different exports.

On a Linux NFS server, an export in `/etc/exports` for a dedicated Spice host at `192.0.2.10`, where Spice does not run as root and does not have the capability:

```text
/exports/data    192.0.2.10(ro,sync,no_subtree_check,insecure)
```

Spice finds the export that holds the path in `from` by itself. It asks the server for its list of exports first. When the server gives no list, Spice tries the directory in `from`, and then each directory above it.

## Network

- **No encryption.** The data crosses the network in plain text. Keep Spice and the server on a private network or a VPN, and never expose the server to the internet.
- **Ports.** Open TCP port 2049 (NFS) and port 111 (portmapper) from Spice to the server, and the port of the server's mount service. Linux picks that last port at random unless `port` is set under `[mountd]` in `/etc/nfs.conf`.
- **Protocol.** Spice asks for NFS version 3. A server that offers only version 4 has not been tested.

## Timeouts

The connector has no timeout setting, and `client_timeout` has no effect. What happens depends on how the server fails:

- **The server refuses connections.** A query fails at once with `cannot connect to the server`.
- **The server accepts connections but does not answer.** A query waits. In a test, one was still waiting after 140 seconds.

Set [`runtime.query.timeout`](../../../reference/spicepod/runtime.md#runtimequerytimeout) to end such queries. It applies to every client query, so choose a value above your longest one. It does not apply to refreshes:

```yaml
runtime:
  query:
    timeout: 5m
```

## Failures & Recovery

| Failure | Not accelerated | Accelerated |
| ------- | --------------- | ----------- |
| The server is down when Spice starts | Loads once the server is up | Loads once the server is up |
| The server goes down | Queries fail at once, then work again when it is back | Answers with the rows of the last refresh, and the next refreshes work again |
| The server stops answering | Queries wait, then work again when it answers | Answers with the rows of the last refresh. The refresh waits |

Spice does not retry a failed query. No restart is needed in any of these cases.

While refreshes fail, `GET /v1/datasets?status=true` shows the accelerated dataset as `Error`, although it still answers queries. `GET /v1/ready` keeps answering `ready`, so a readiness probe does not take the instance out of service, and does not report the outage either.

## Capacity & Sizing

- **Connections.** Spice mounts the export again for each listing and each read, and keeps no connection open. One query on a dataset of two CSV files mounted it 5 times and opened 10 connections to port 2049. 20 such queries at once opened about 200. Accelerate datasets that are queried often.
- **Listing.** Every query on a dataset that is not accelerated lists every directory under `from` again. Point `from` at the narrowest directory that holds the data.
- **Partitioning.** Set `hive_partitioning_enabled: true` for a `key=value/` directory layout, so that a filter on a partition column reads only the matching files.
- **File format.** Parquet lets a query read only the columns and row groups it needs. CSV and JSON files are read whole.
- **Memory.** Each read is held in memory until it is complete. In a test, a query on one CSV file of 282 MiB raised the memory of Spice by about 580 MiB. Prefer Parquet, or several files of moderate size, to one large CSV or JSON file.

## Metrics

The connector registers no metrics of its own. Monitor:

- The server: on Linux, `nfsstat -s` counts requests, and the log of `mountd` lists refused mounts.
- Spice's query metrics, and refresh metrics for accelerated datasets. See [Component Metrics](../../../features/observability/component_metrics.md).
- Dataset status, with `GET /v1/datasets?status=true`.

## Known Limitations

- **Symbolic links are left out without a warning.** A link to a file under `from` adds no rows. Compare the row count with the server's files when you first load a dataset.
- **File names.** A dataset fails to load when the name of a file under `from` holds `#`, `%` or a letter outside ASCII, such as `é`. Spaces work. Rename such files, or keep them out of `from`.
- **Unreadable directories and files.** A dataset does not load when Spice's user cannot list one of its directories. A CSV dataset did not load either when one file was unreadable.
- **Hidden files.** Files and directories whose names start with a dot are read like any other. Files with another extension than `file_format` are left out.

The connector's page lists its other [limitations](./index.md#limitations).

## Troubleshooting

| Symptom | Likely cause | Resolution |
| ------- | ------------ | ---------- |
| `cannot connect to the server '<host>' on port 2049 or 111` | The server is down, or a firewall blocks the ports. | Check the server, and open the ports in [Network](#network). |
| `did not allow Spice to mount '<path>' or any directory above it` | The server does not export the path to this host, refuses ports above 1023, or stopped answering. | Check the host in the export and the port that Spice connects from, as in [Exports & Identity](#exports--identity), then the server's log. |
| `NFS3ERR_ACCES` | Spice's user cannot list a directory under `from`. | Give the user read and execute access to it, or narrow `from`. |
| `Error when processing CSV file <path>` while the dataset loads | Spice's user cannot read the file, or it is not valid CSV. | Check the file's permissions, then its content. |
| `NFS3ERR_NOENT` for a name that holds `%23`, `%25` or `%C3` | The name of a file holds `#`, `%` or a letter outside ASCII. | Rename the file. |
| A query does not finish | The server accepts connections but does not answer. | Set `runtime.query.timeout`, and check the server. |
| Fewer rows than expected | The directory holds symbolic links. | Replace the links with files, or point `from` at the files they lead to. |
