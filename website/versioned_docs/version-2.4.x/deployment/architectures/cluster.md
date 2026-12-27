---
title: 'Cluster-Based Deployment (Spice.ai Enterprise)'
sidebar_label: 'Cluster'
description: 'Deploying Spice as a cluster'
sidebar_position: 7
pagination_prev: null
pagination_next: null
---

import Content from '@site/src/partials/deployment/architectures/_cluster.mdx';

<Content />

:::note[Distributed query in open source]
Spice open source runs distributed query without a license: a scheduler and its executors are `spiced` started with `--role scheduler` and `--role executor`. See [Distributed Query](../../features/distributed-query/index.md). Distributing accelerated datasets across executors is a Spice.ai Enterprise feature.
:::
