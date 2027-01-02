---
title: 'Azure Deployment Options'
description: 'Guide to deploying Spice.ai applications on Microsoft Azure'
sidebar_label: 'Azure'
sidebar_position: 2
pagination_next: null
keywords:
  [
    spice.ai,
    azure,
    aks,
    azure container apps,
    azure container instances,
    azure virtual machines,
    azure kubernetes service,
    arm,
    bicep,
    terraform,
  ]
---

Spice.ai provides multiple deployment options on Microsoft Azure, enabling data and AI applications to run on Azure's global infrastructure. Whether using virtual machines, container orchestration, or serverless containers, Spice deploys to meet requirements for performance, scalability, and cost efficiency.

For a complete list of Azure-compatible data connectors, AI models, and integrations, see [Azure Integrations](azure/integrations).

## Benefits of Deploying on Azure

- **Scalability**: Scale Spice.ai workloads with [virtual machine scale sets](https://learn.microsoft.com/azure/virtual-machine-scale-sets/), [AKS](https://azure.microsoft.com/products/kubernetes-service), and [Container Apps](https://azure.microsoft.com/products/container-apps).
- **Global Reach**: Deploy across Azure's [worldwide regions](https://azure.microsoft.com/explore/global-infrastructure/geographies/) for low-latency access.
- **Integration**: Connect to other Azure services such as [Azure Blob Storage](https://azure.microsoft.com/products/storage/blobs), [Azure SQL Database](https://azure.microsoft.com/products/azure-sql/database/), [Azure Database for PostgreSQL](https://azure.microsoft.com/products/postgresql/), and [Azure Key Vault](https://azure.microsoft.com/products/key-vault).
- **Cost Control**: Choose from [VM sizes](https://learn.microsoft.com/azure/virtual-machines/sizes), [reserved instances](https://azure.microsoft.com/pricing/reserved-vm-instances/), and [spot pricing](https://azure.microsoft.com/products/virtual-machines/spot/) to match workload requirements.
- **Security and Compliance**: Run Spice.ai inside an Azure security perimeter using [Virtual Networks](https://azure.microsoft.com/products/virtual-network), [private endpoints](https://learn.microsoft.com/azure/private-link/private-endpoint-overview), [Microsoft Entra ID](https://learn.microsoft.com/entra/fundamentals/), and [managed identities](https://learn.microsoft.com/entra/identity/managed-identities-azure-resources/overview).

## Deployment Options

### Azure Kubernetes Service (AKS)

Run Spice.ai on [Azure Kubernetes Service](https://azure.microsoft.com/products/kubernetes-service) when the workload benefits from Kubernetes orchestration, multi-replica scale, declarative configuration, or shared cluster tenancy. AKS pairs well with the [Spice Helm chart](https://spiceai.org/docs/deployment/kubernetes/helm) and the [Argo CD](https://spiceai.org/docs/deployment/kubernetes/argocd) or [Flux](https://spiceai.org/docs/deployment/kubernetes/flux) GitOps workflows.

#### 1. Provision the cluster

Provision an AKS cluster with [workload identity](https://learn.microsoft.com/azure/aks/workload-identity-overview) and the [OIDC issuer](https://learn.microsoft.com/azure/aks/cluster-configuration#oidc-issuer) enabled — both are required for federated credentials to Azure services.

```bash
RG=spiceai-rg
CLUSTER=spiceai-prod
LOCATION=eastus

az group create --name $RG --location $LOCATION

az aks create \
  --resource-group $RG \
  --name $CLUSTER \
  --location $LOCATION \
  --kubernetes-version 1.31 \
  --node-count 3 \
  --node-vm-size Standard_D4s_v5 \
  --enable-cluster-autoscaler --min-count 2 --max-count 6 \
  --enable-oidc-issuer \
  --enable-workload-identity \
  --network-plugin azure \
  --generate-ssh-keys

az aks get-credentials --resource-group $RG --name $CLUSTER
```

For burst or low-utilization workloads, attach [virtual nodes](https://learn.microsoft.com/azure/aks/virtual-nodes) backed by Azure Container Instances. For production, prefer Bicep or Terraform for repeatable provisioning — the [Azure Verified Modules](https://azure.github.io/Azure-Verified-Modules/) library publishes a maintained AKS module.

#### 2. Configure workload identity for Azure access

The ABFS connector, the `azure_keyvault` secret store, and Azure OpenAI models and embeddings can authenticate with an Azure identity instead of a static secret. Use [workload identity](https://learn.microsoft.com/azure/aks/workload-identity-overview) so pods receive scoped, federated tokens without static secrets:

```bash
# 1. Create a user-assigned managed identity
az identity create --resource-group $RG --name spiceai-identity
CLIENT_ID=$(az identity show -g $RG -n spiceai-identity --query clientId -o tsv)
PRINCIPAL_ID=$(az identity show -g $RG -n spiceai-identity --query principalId -o tsv)

# 2. Grant the identity access to Azure resources the Spicepod needs, such as
#    "Cognitive Services OpenAI User" on an Azure OpenAI resource
az role assignment create \
  --assignee-object-id $PRINCIPAL_ID --assignee-principal-type ServicePrincipal \
  --role "Storage Blob Data Reader" \
  --scope "/subscriptions/<sub>/resourceGroups/$RG/providers/Microsoft.Storage/storageAccounts/<acct>"

# 3. Federate the identity with the Kubernetes ServiceAccount
ISSUER=$(az aks show -g $RG -n $CLUSTER --query oidcIssuerProfile.issuerUrl -o tsv)
az identity federated-credential create \
  --name spiceai-fed \
  --identity-name spiceai-identity \
  --resource-group $RG \
  --issuer "$ISSUER" \
  --subject system:serviceaccount:spiceai:spiceai \
  --audiences api://AzureADTokenExchange
```

Reference the identity from the Helm release. Workload identity then injects `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, and `AZURE_FEDERATED_TOKEN_FILE` into the pod. The ABFS connector reads them automatically, an Azure OpenAI model or embedding model reads them when it sets no `azure_api_key` or `azure_entra_token`, and the `azure_keyvault` secret store uses them when `auth_method` is `workload_identity` (see [Authentication](#authentication)):

```yaml
# values.yaml
serviceAccount:
  create: true
  name: spiceai
  annotations:
    azure.workload.identity/client-id: "<CLIENT_ID>"
additionalLabels:
  azure.workload.identity/use: "true"
```

#### 3. Install Spice.ai

```bash
helm repo add spiceai https://helm.spiceai.org
helm repo update

helm upgrade --install spiceai spiceai/spiceai \
  --namespace spiceai --create-namespace \
  --version 2.4.5 \
  -f values.yaml
```

Chart 2.4.5 deploys Spice v2.4.5. Azure OpenAI models and embeddings authenticate with workload identity from v2.5.0, so use chart 2.5.0 or later for them. The ABFS connector and the `azure_keyvault` secret store use workload identity in v2.4.5 too.

For declarative GitOps, swap this command for an Argo CD `Application` or a Flux `HelmRelease` pointing at the same chart. See the [Argo CD](https://spiceai.org/docs/deployment/kubernetes/argocd) or [Flux](https://spiceai.org/docs/deployment/kubernetes/flux) guides for full manifests.

#### 4. Storage and ingress

For stateful acceleration with Cayenne:

- **Local NVMe (recommended)** — Spice acceleration is latency- and IOPS-sensitive, so the lowest-latency option is a node-local NVMe SSD on an instance family with attached NVMe ([Lsv3 / Lasv3](https://learn.microsoft.com/azure/virtual-machines/lsv3-series), [Ddsv5 / Ddsv6](https://learn.microsoft.com/azure/virtual-machines/ddv5-ddsv5-series), [Edsv5 / Edsv6](https://learn.microsoft.com/azure/virtual-machines/edv5-edsv5-series)). Expose the local NVMe through the [Local Volume Static Provisioner](https://github.com/kubernetes-sigs/sig-storage-local-static-provisioner) as a `local-storage` StorageClass, or through [Azure Container Storage](https://learn.microsoft.com/azure/storage/container-storage/use-container-storage-with-local-disk)'s `local-csi` class. Local NVMe does not survive node replacement, so pair with a refresh strategy or a re-hydration source. [Local NVMe Storage](kubernetes/local-nvme) walks through the AKS setup step by step — VM sizes, mounting the disks, the provisioner, the chart values, and verification.
- **Premium SSD v2** — when shared / replica-attachable persistence is required, [Premium SSD v2](https://learn.microsoft.com/azure/virtual-machines/disks-types#premium-ssd-v2) delivers up to 80,000 IOPS and sub-millisecond latency with independently configurable IOPS and throughput. Use the [Azure Disks CSI driver](https://learn.microsoft.com/azure/aks/azure-disk-csi) with a custom StorageClass (`skuName: PremiumV2_LRS`).
- **Premium SSD (`managed-csi-premium`)** — use the built-in `managed-csi-premium` storage class only when Premium SSD v2 is unavailable in a region.
- **Azure Files (`azurefile-csi`) — not recommended for acceleration** — use only for stateless shared artefacts that need `ReadWriteMany`. SMB/NFS latency negates the benefit of using a local accelerator.
- Set `stateful.enabled: true` and `stateful.storageClass: <chosen-class>` in `values.yaml`.

:::tip[Spice.ai Enterprise]
For production stateful workloads, the [Spice.ai Enterprise](https://spice.ai) Operator's [`SpicepodSet`](https://docs.spice.ai/docs/enterprise/kubernetes-operator/spicepodset) provides per-replica `StatefulSet`s with automatic PVC resizing, workload-identity-aware ServiceAccount annotations, and configurable update strategies. For distributed query execution across scheduler/executor tiers backed by Azure Blob Storage, see [`SpicepodCluster`](https://docs.spice.ai/docs/enterprise/kubernetes-operator/spicepodcluster).
:::

To expose Spice externally, install the [Application Gateway Ingress Controller (AGIC)](https://learn.microsoft.com/azure/application-gateway/ingress-controller-overview) or use a [Standard public Load Balancer](https://learn.microsoft.com/azure/aks/load-balancer-standard):

```yaml
# values.yaml
service:
  type: LoadBalancer
  additionalAnnotations:
    service.beta.kubernetes.io/azure-load-balancer-internal: "true" # internal only
```

For internal-only deployments, set `azure-load-balancer-internal: "true"` to bind to the cluster's VNet rather than a public IP.

#### 5. Observability

The Spice Helm chart ships a `PodMonitor` resource for the [Prometheus Operator](https://prometheus-operator.dev/). On AKS, the [Azure Monitor managed service for Prometheus](https://learn.microsoft.com/azure/azure-monitor/essentials/prometheus-metrics-overview) and [Container insights](https://learn.microsoft.com/azure/azure-monitor/containers/container-insights-overview) are the common targets. Set `monitoring.podMonitor.enabled: true` and import the [Spice Grafana dashboard](../monitoring/grafana) into [Azure Managed Grafana](https://azure.microsoft.com/products/managed-grafana).

For comprehensive guidance, refer to the [Azure Kubernetes Service documentation](https://learn.microsoft.com/azure/aks/), the [AKS baseline architecture](https://learn.microsoft.com/azure/architecture/reference-architectures/containers/aks/baseline-aks), and the [Spice.ai Kubernetes Deployment Guide](https://spiceai.org/docs/deployment/kubernetes).

### Azure Container Apps

[Azure Container Apps](https://azure.microsoft.com/products/container-apps) is a serverless container platform suitable for HTTP-driven Spice.ai workloads that benefit from scale-to-zero and request-based autoscaling. Use it when a single managed container is sufficient and operating Kubernetes is not desired.

#### 1. Create the environment

The environment is the security and networking boundary that hosts one or more container apps:

```bash
RG=spiceai-rg
ENV=spiceai-env
LOCATION=eastus

az group create --name $RG --location $LOCATION

az containerapp env create \
  --name $ENV \
  --resource-group $RG \
  --location $LOCATION \
  --logs-destination log-analytics
```

To reach Azure SQL, Storage, or Key Vault behind private endpoints, attach the environment to a [VNet-injected subnet](https://learn.microsoft.com/azure/container-apps/networking) by adding `--infrastructure-subnet-resource-id` and `--internal-only true`.

#### 2. Configure managed identity

Container Apps support both [system-assigned and user-assigned managed identities](https://learn.microsoft.com/azure/container-apps/managed-identity). A user-assigned identity is preferred so role assignments survive app recreation:

```bash
az identity create --resource-group $RG --name spiceai-identity
IDENTITY_ID=$(az identity show -g $RG -n spiceai-identity --query id -o tsv)
PRINCIPAL_ID=$(az identity show -g $RG -n spiceai-identity --query principalId -o tsv)

# Grant access to the resources the Spicepod connects to
az role assignment create \
  --assignee-object-id $PRINCIPAL_ID --assignee-principal-type ServicePrincipal \
  --role "Storage Blob Data Reader" \
  --scope "/subscriptions/<sub>/resourceGroups/$RG/providers/Microsoft.Storage/storageAccounts/<acct>"
```

#### 3. Deploy Spice.ai

Mount [Azure Files](https://learn.microsoft.com/azure/container-apps/storage-mounts-azure-files) for stateful acceleration, inject secrets from [Key Vault](https://learn.microsoft.com/azure/container-apps/manage-secrets#reference-secret-from-key-vault), and configure HTTP ingress on port `8090`:

```bash
az containerapp create \
  --name spiceai \
  --resource-group $RG \
  --environment $ENV \
  --image spiceai/spiceai:2.4.5 \
  --target-port 8090 \
  --ingress external \
  --transport http \
  --user-assigned $IDENTITY_ID \
  --min-replicas 1 --max-replicas 5 \
  --cpu 1.0 --memory 2.0Gi \
  --env-vars \
      SPICED_LOG=INFO \
      AZURE_CLIENT_ID=$(az identity show -g $RG -n spiceai-identity --query clientId -o tsv) \
  --secrets spiceai-key=keyvaultref:https://my-vault.vault.azure.net/secrets/spiceai-key,identityref:$IDENTITY_ID \
  --secret-volume-mount /mnt/secrets
```

The `spiceai/spiceai` image starts `spiced` with no arguments, and `spiced` then listens only on `127.0.0.1` (port `8090` for HTTP and `50051` for Arrow Flight), which ingress cannot reach. The Azure CLI parses values that begin with `--` as its own options, so set the container's arguments in the app's YAML instead of with `--args`. Export the app:

```bash
az containerapp show --name spiceai --resource-group $RG --output yaml > spiceai.yaml
```

In `spiceai.yaml`, add an `args` list to the container under `properties.template.containers`:

```yaml
args:
  - --http
  - 0.0.0.0:8090
  - --flight
  - 0.0.0.0:50051
```

Then apply it, which creates a new revision:

```bash
az containerapp update --name spiceai --resource-group $RG --yaml spiceai.yaml
```

Add `--metrics` and `0.0.0.0:9090` to the list to serve Prometheus metrics.

With `--ingress external`, the app is reachable from the internet. Before deploying, configure [API key authentication](../../api/auth/index.md) (`runtime.auth`) in the Spicepod, or use private networking instead. Without `runtime.auth`, a runtime that listens beyond loopback serves callers without credentials read-only: any caller that reaches it can query its data, and its state-changing routes are refused. It also answers an HTTP request only when the request addresses it by IP address, a `localhost` name, or a name in [`runtime.allowed_hosts`](../../reference/spicepod/runtime.md#allowed_hosts), so a request to the app's host name is refused until that name is listed. See [Runtimes without authentication](../../api/auth/index.md#runtimes-without-authentication).

To run multiple replicas, give each replica its own acceleration on local storage. Do not point Cayenne at an [Azure Files storage mount](https://learn.microsoft.com/azure/container-apps/storage-mounts-azure-files) shared between replicas: its metastore is a SQLite database, and [SQLite locking is unreliable on network file systems](https://www.sqlite.org/useovernet.html) such as SMB, so replicas that share the mount can corrupt it (see [Metastore location](../components/data-accelerators/cayenne#metastore-location)). To start new replicas from a shared copy, use [acceleration snapshots](../features/data-acceleration/snapshots).

#### 4. Scaling rules

Spice.ai is HTTP-driven, so the default [HTTP scale rule](https://learn.microsoft.com/azure/container-apps/scale-app) (concurrent requests per replica) is usually sufficient. For background workloads (refresh schedules, ingestion) that should not scale to zero, set `--min-replicas 1` and add a [custom scale rule](https://learn.microsoft.com/azure/container-apps/scale-app#custom) backed by a CPU or queue metric:

```bash
az containerapp update \
  --name spiceai --resource-group $RG \
  --scale-rule-name http-rule \
  --scale-rule-type http \
  --scale-rule-http-concurrency 50
```

#### 5. Health probes and revisions

Configure the [liveness and readiness probes](https://learn.microsoft.com/azure/container-apps/health-probes) to use `/health` and `/v1/ready`. Container Apps creates a new [revision](https://learn.microsoft.com/azure/container-apps/revisions) on each `update`, supporting traffic splitting between revisions for canary upgrades:

```bash
az containerapp revision set-mode --name spiceai --resource-group $RG --mode multiple
az containerapp ingress traffic set --name spiceai --resource-group $RG \
  --revision-weight latest=90 spiceai--prev=10
```

For more details, see the [Azure Container Apps documentation](https://learn.microsoft.com/azure/container-apps/) and the [Spice.ai Docker Deployment Guide](https://spiceai.org/docs/deployment/docker).

### Azure Container Instances (ACI)

Run Spice.ai as a single container without provisioning a cluster using [Azure Container Instances](https://azure.microsoft.com/products/container-instances). Suitable for development environments, scheduled jobs, and low-traffic deployments.

```bash
az container create \
  --resource-group my-rg \
  --name spiceai \
  --image spiceai/spiceai:latest \
  --cpu 2 --memory 4 \
  --ports 8090 50051 \
  --ip-address public \
  --environment-variables SPICED_LOG=INFO \
  --azure-file-volume-share-name spice-data \
  --azure-file-volume-account-name mystorageacct \
  --azure-file-volume-account-key "<key>" \
  --azure-file-volume-mount-path /data \
  --command-line "/usr/local/bin/spiced --http 0.0.0.0:8090 --flight 0.0.0.0:50051"
```

The `--command-line` replaces the image's start command, so it names `/usr/local/bin/spiced` before its arguments. Without `--http 0.0.0.0:8090` and `--flight 0.0.0.0:50051`, `spiced` listens only on `127.0.0.1`, which the container's public IP address cannot reach.

With `--ip-address public`, the container is reachable from the internet. Before deploying, configure [API key authentication](../../api/auth/index.md) (`runtime.auth`) in the Spicepod, or use private networking instead. Without `runtime.auth`, a runtime that listens beyond loopback serves callers without credentials read-only: any caller that reaches it can query its data, and its state-changing routes are refused. It also answers an HTTP request only when the request addresses it by IP address, a `localhost` name, or a name in [`runtime.allowed_hosts`](../../reference/spicepod/runtime.md#allowed_hosts), so a request to the app's host name is refused until that name is listed. See [Runtimes without authentication](../../api/auth/index.md#runtimes-without-authentication).

Refer to the [Azure Container Instances documentation](https://learn.microsoft.com/azure/container-instances/) for advanced networking, [virtual network integration](https://learn.microsoft.com/azure/container-instances/container-instances-virtual-network-concepts), and [managed identity](https://learn.microsoft.com/azure/container-instances/container-instances-managed-identity) configuration.

### Azure Virtual Machines

Deploy Spice.ai directly on [Azure Virtual Machines](https://azure.microsoft.com/products/virtual-machines) for maximum control over the environment, GPU access, or large-memory instance types.

1. **Manual VM deployment**:
   - Provision a Linux VM (Ubuntu, Debian, or Azure Linux) with an appropriate [VM size](https://learn.microsoft.com/azure/virtual-machines/sizes).
   - Install [Docker Engine](https://docs.docker.com/engine/install/) and run [Spice.ai as a Docker container](https://spiceai.org/docs/deployment/docker), or install the `spice` binary directly. See the [installation guide](https://spiceai.org/docs/installation).
   - Attach a [managed identity](https://learn.microsoft.com/entra/identity/managed-identities-azure-resources/overview) so Spice can read from Blob Storage, Azure SQL, and Key Vault without static credentials.

2. **Automated deployment with Bicep or Terraform**:
   - Define infrastructure in a [Bicep template](https://learn.microsoft.com/azure/azure-resource-manager/bicep/) or [Terraform configuration](https://registry.terraform.io/providers/hashicorp/azurerm/latest), including the VM, NIC, NSG, virtual network, and managed identity.
   - Use [cloud-init](https://learn.microsoft.com/azure/virtual-machines/linux/using-cloud-init) or a [custom script extension](https://learn.microsoft.com/azure/virtual-machines/extensions/custom-script-linux) to install Docker, pull the [Spice.ai image](https://hub.docker.com/r/spiceai/spiceai), retrieve secrets from [Key Vault](https://azure.microsoft.com/products/key-vault), and start the runtime.
   - Use [VM scale sets](https://learn.microsoft.com/azure/virtual-machine-scale-sets/) for horizontally scaled deployments fronted by an [Azure Load Balancer](https://azure.microsoft.com/products/load-balancer) or [Application Gateway](https://azure.microsoft.com/products/application-gateway).

For detailed guidance, refer to the [Linux on Azure documentation](https://learn.microsoft.com/azure/virtual-machines/linux/), [Bicep documentation](https://learn.microsoft.com/azure/azure-resource-manager/bicep/), and [Azure provider for Terraform](https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs).

## Authentication

Most Azure services that Spice connects to accept explicit credentials through component parameters (for example, an `abfs_access_key` on the [ABFS connector](../components/data-connectors/abfs)). Spice does not use the Azure Identity [`DefaultAzureCredential`](https://learn.microsoft.com/dotnet/api/azure.identity.defaultazurecredential) chain. Each component resolves Azure credentials on its own.

**Azure Blob Storage and ADLS Gen2.** The ABFS connector first validates its explicit `abfs_*` authentication parameters, whether set in the Spicepod or loaded from a secret store under the same name. They must name at most one method: `abfs_access_key`, `abfs_bearer_token`, `abfs_sas_string`, client credentials, `abfs_use_cli: true`, `abfs_msi_endpoint`, `abfs_federated_token_file`, or `abfs_skip_signature: true`. Client credentials need all three of `abfs_client_id`, `abfs_client_secret`, and `abfs_tenant_id`. Otherwise the dataset fails to load with `Multiple authentication methods were provided` or `Incomplete client credentials`. The check reads only `abfs_*` parameters, so `abfs_client_id` with the tenant ID and secret in `AZURE_*` environment variables fails as incomplete.

After validation, the connector starts from the `AZURE_*` environment variables, such as `AZURE_STORAGE_ACCOUNT_KEY`, `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_CLIENT_SECRET`, and `AZURE_FEDERATED_TOKEN_FILE`, and lets each `abfs_*` parameter override the matching value. With no `abfs_*` authentication parameters, the environment alone supplies the credential, as with AKS workload identity. It uses the first credential that is fully configured, in this order:

1. A bearer token.
2. An account access key.
3. Workload identity: a client ID, a tenant ID, and a federated token file, which [Workload Identity for AKS](https://learn.microsoft.com/azure/aks/workload-identity-overview) injects.
4. A service principal: a client ID, a client secret, and a tenant ID.
5. A SAS token.
6. The Azure CLI login from `az login`, only when `abfs_use_cli` is `true`.
7. A [managed identity](https://learn.microsoft.com/entra/identity/managed-identities-azure-resources/overview) through the Azure Instance Metadata Service. A client ID, such as `AZURE_CLIENT_ID`, selects a user-assigned identity.

The ABFS connector does not use certificate credentials (`AZURE_CLIENT_CERTIFICATE_PATH`), a username and password, the Azure Developer CLI, or Azure PowerShell.

**Azure Key Vault.** The [`azure_keyvault`](../components/secret-stores/azure-keyvault) secret store chooses its credential with the `auth_method` parameter. The default, `default`, uses a service principal when `client_secret` is set, and otherwise the Azure CLI or Azure Developer CLI login. The store uses a managed identity or workload identity only when `auth_method` is `managed_identity` or `workload_identity`. With `managed_identity`, set the store's `client_id` parameter to the client ID of a user-assigned identity; without `client_id`, the store uses the system-assigned identity.

**Azure OpenAI.** [Azure OpenAI models](../components/models/azure) and embedding models authenticate with `azure_api_key`, `azure_entra_token`, or [workload identity federation](../components/models/azure#workload-identity-federation). A model that sets none of them uses the workload identity in `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, and `AZURE_FEDERATED_TOKEN_FILE`, which AKS workload identity injects. When the environment has no workload identity, the model uses a managed identity, such as on an Azure VM, App Service, Container Apps, or Functions, user-assigned when `AZURE_CLIENT_ID` names one, and then the Azure CLI login. A configured workload identity whose token exchange fails stops the model from loading; Spice does not fall back to the other identities. A model with `azure_api_key` or `azure_entra_token` never uses an identity from the environment.

**Azure SQL.** The [MSSQL connector](../components/data-connectors/mssql) authenticates with a SQL Server login, and does not read an Azure identity from the environment.

:::note[Role assignments]
Regardless of the credential source, the principal must have the appropriate Azure role assignments (for example, `Storage Blob Data Reader` on a storage account, or `Key Vault Secrets User` on a key vault). When a Spicepod connects to multiple Azure services, the principal must have permissions across all of them.
:::

## Resources

### Documentation

- [Azure Integrations](azure/integrations) — complete list of Azure data connectors, AI models, and supported services
- [Spice.ai Kubernetes Deployment Guide](../deployment/kubernetes) — Helm, Argo CD, and Flux options for AKS

### Azure Marketplace

Spice.ai is not yet published to the [Microsoft Azure Marketplace](https://azuremarketplace.microsoft.com/) (coming soon). In the meantime, deploy using the [`spiceai/spiceai`](https://hub.docker.com/r/spiceai/spiceai) container image or the [Spice Helm chart](https://helm.spiceai.org).
