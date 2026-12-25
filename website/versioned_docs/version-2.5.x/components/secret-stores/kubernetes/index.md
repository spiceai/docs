---
title: 'Kubernetes Secret Store'
sidebar_label: 'Kubernetes Secret Store'
sidebar_position: 3
description: 'Kubernetes Secret Store Documentation'
---

The `kubernetes` store supports reading specific secrets using a selector with the secret's name.

## Example

```yaml
secrets:
  - from: kubernetes:my_secret
    name: k8s
```

And the secret can be referenced in parameters:

```yaml
datasets:
  - from: spice.ai/spiceai/quickstart/datasets/taxi_trips
    name: taxi_trips
    params:
      spiceai_api_key: ${k8s:spiceai_api_key} # ${secrets:spiceai_api_key} can also be used to fallback to other secret stores
```

Load secrets from multiple Kubernetes secrets by defining multiple Kubernetes secret stores with the appropriate selectors for the secrets to read:

```yaml
secrets:
  - from: kubernetes:my_secret
    name: k8s
  - from: kubernetes:my_other_secret
    name: k8s_other
```

## Parameters

| Parameter Name | Description                                                                                                      |
| -------------- | ---------------------------------------------------------------------------------------------------------------- |
| `namespace`    | Optional. The Kubernetes namespace to read the secret from. Defaults to the namespace of the running pod's service account. |

```yaml
secrets:
  - from: kubernetes:my_secret
    name: k8s
    params:
      namespace: spice
```

:::note
Unknown parameters are rejected with an error listing the supported parameter names.
:::

## Errors

The store reads every key from the one Kubernetes secret its selector names. A response from the Kubernetes API that is not a success, such as `401`, `403`, `404` for a secret that does not exist, or a `5xx` error, is reported as a store error that names the secret and the namespace. For `401`, `403`, and `404`, the error adds: `Check that the secret exists and that the pod's service account can get secrets in that namespace.` A [reference that does not resolve](../index.md#unresolved-secret-references) because of a store error fails the dataset or catalog that uses it, and the load is retried. In v2.4.x and earlier, such an error read as a missing key, so `${ secrets:KEY }` resolved from a lower-precedence store with no warning.

## Kubernetes Secret Store Configuration

Note: This method requires the Kubernetes service account, which is running the `spiced` pod, to have extended roles for secrets API access. Configure this service account with the necessary permissions to read secrets from the Kubernetes API.

Example of Kubernetes role configuration for a custom service account:

```yaml
kind: Role
apiVersion: rbac.authorization.k8s.io/v1
metadata:
  name: spiced-account-role
rules:
  - apiGroups: ['']
    resources: ['secrets']
    verbs: ['get']
```
