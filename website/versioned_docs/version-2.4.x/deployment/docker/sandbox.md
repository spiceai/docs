---
title: 'Docker Sandbox Guide'
description: 'How the Spice Docker image runs as a sandbox user, and what custom images and Kubernetes deployments need'
sidebar_label: 'Sandbox Guide'
sidebar_position: 1
tags:
  - deployment
  - docker
  - sandbox
---

## Docker Sandbox

The sandboxing logic is built into the `spiceai/spiceai` Docker image, and the image starts as a sandbox user with restricted permissions. The image includes no standard Linux tools like `bash`.

Most deployments need no action. A custom image that installs additional dependencies, and a Kubernetes deployment that does not use the Spice Helm chart, need the changes described below.

### Building a custom Docker image

A custom Docker image that installs additional dependencies requires copying the `spiced` binary from the `spiceai/spiceai` image into an image whose glibc is 2.39 or later, such as `debian:trixie-slim`, the Debian release the `spiceai/spiceai` image copies its system libraries from. The image itself is built `FROM scratch`, so it has no shell or package manager to install into. Debian 12 (`bookworm`) ships an older glibc and cannot run it. See [System Requirements](../../reference/system_requirements.md#linux-distribution-support). An image built this way can also include standard Linux tools like `bash`.

```dockerfile
FROM debian:trixie-slim

# Copy the spiced binary, and the PDFium library it loads to parse PDF documents,
# from the spiceai/spiceai image into the custom image.
COPY --from=spiceai/spiceai:2.4.5 /usr/local/bin/spiced /usr/local/bin/spiced
COPY --from=spiceai/spiceai:2.4.5 /usr/local/bin/libpdfium.so /usr/local/bin/libpdfium.so

# Install the packages the spiceai/spiceai image includes (TLS root certificates,
# OpenSSL, and time zone data), and any additional dependencies needed for the image.
RUN apt update && apt install -y --no-install-recommends ca-certificates libssl3 tzdata <your-dependencies>

# Any other customizations needed for the image.

WORKDIR /app

ENTRYPOINT ["/usr/local/bin/spiced"]
```

An image built this way starts as the root user and includes standard Linux tools, like `bash`.

#### Running as a non-root user

Spice recommends that custom Docker images based on Spice run as a non-root user. i.e.

```dockerfile
RUN groupadd --system --gid 1001 sandboxgroup && useradd --system --uid 1001 --gid sandboxgroup --home-dir /app sandbox
# Spice writes file-mode accelerations under the working directory (/app/.spice/data by default),
# and caches downloaded models under $HOME.
RUN mkdir -p /app/.spice && chown -R sandbox:sandboxgroup /app
ENV HOME=/app
USER sandbox
```

This may require additional configuration of mounted volumes to ensure that the sandbox user has access to the necessary files. i.e. in Kubernetes, this requires adding a `securityContext` to the pod spec.

```yaml
securityContext:
  runAsUser: 1001
  runAsGroup: 1001
  # Tells Kubernetes to set the group of the files in the volume to sandboxgroup, 
  # which allows the sandbox user to access the files.
  fsGroup: 1001
```

:::note

The `fsGroup` directive does not work for all Kubernetes storage types. For example, it does not work for `hostPath` volumes. In this case, an init container can be used to set the group of the files in the volume.

:::

### Custom Kubernetes deployments

Kubernetes deployments that do not use the Spice Helm chart need to add the following `securityContext` to their pod spec:

```yaml
securityContext:
  runAsUser: 65534
  runAsGroup: 65534
  fsGroup: 65534
```

### Debugging sandbox container

To debug issues with the sandbox container, see the [Debugging Sandbox Container](../../troubleshooting#debugging-sandbox-container) section of the troubleshooting guide.
