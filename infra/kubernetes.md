# Local Kubernetes Workflow

Use Compose for source development and kind with the existing Helm charts for local deployment verification. For a fresh fixture that must keep its Keycloak realm across pod replacement, set `K8S_KEYCLOAK_PERSISTENCE=true` on `make k8s-up`. [Repeat the capacity rehearsal](../docs/SCALING.md#p16-mixed-member-workload)

## Prerequisites

- Docker
- kind
- kubectl
- Helm
- Python 3.10 or later for the chart tests

The local workflow reads credentials from the ignored `.env` file. Create and populate it before deploying:

```bash
make init-env
```

`make k8s-up` creates separate infrastructure and API Secrets, `illamhelp-secrets` and `illamhelp-api-runtime`, in the deployment namespace. The API receives the media account and identity-service secret. The two infrastructure bootstrap Jobs read the individual runtime keys they provision. Use independent generated secrets for `MEDIA_SECRET_KEY` and `KEYCLOAK_SERVICE_SECRET`. Keep `MEDIA_ACCESS_KEY` stable when rotating its password. For custom buckets, match the infrastructure chart’s `minio.buckets` values to the app chart’s three bucket settings.

Use a single `KEY=value` assignment per line. Duplicate recognized keys and incomplete credential pairs stop local provisioning. The script passes values through standard input and keeps them out of `kubectl` arguments. The API and workers read individual keys from the runtime Secret. Use an existing Secret for hosted installations and keep credentials out of chart files and release logs.

After changing the media and identity secrets in the protected environment file, use `make k8s-up`. The existing Helm hooks apply the credentials before the API rolls to the new Secret resource version. A pod using the previous credentials can receive an authentication error during the transition. Previously issued media tickets may need to be requested again. For rollback, restore the previous secret values and repeat provisioning and rollout.

## Commands

Confirm the selected Kubernetes context targets the intended local cluster before installing releases. Use a fresh build tag when changing images in an existing cluster. Pass the same `K8S_IMAGE_TAG` to build and deploy.

```bash
make k8s-template
make k8s-create
kubectl config current-context
export K8S_IMAGE_TAG="$(git rev-parse --short HEAD)-$(date +%s)"
make k8s-build-load
make k8s-up
make k8s-status
make k8s-smoke
make k8s-port-forward
```

Port forwarding stays in the foreground. Use `make k8s-logs` in another terminal to inspect workloads. **Destructive teardown** with `make k8s-down` uninstalls both releases and deletes the kind cluster and its data. Reserve it for a disposable cluster approved for removal.

`make k8s-up` installs two Helm releases into the `illamhelp` namespace:

- `illamhelp` runs local-only infrastructure, including PostgreSQL, Redis, Silo (S3-compatible storage), NATS, Keycloak, Mailpit, OPA and ClamAV. OpenSearch is disabled by default in chart values because it is memory-heavy.
- `illamhelp-app`: API, scanner, cleanup, web, admin, Envoy gRPC-Web, services and ingress.

### Email verification

`make k8s-up` enables `mailpit.enabled=true` on the local infrastructure chart. The bootstrap hook configures Keycloak to send to the private `illamhelp-mailpit` Service on port 1025. The capacity fixture uses the in-cluster inbox on port 8025 and follows links to `http://illamhelp-keycloak:8080`. Keep this test cluster private. Anyone with inbox access can open verification and recovery links.

For manual browser checks, use the [local HTTPS setup](../docs/IDENTITY.md#configure-the-existing-deployment) with a browser-reachable issuer origin. To view the inbox for the default release, run `kubectl port-forward --address 127.0.0.1 -n illamhelp service/illamhelp-mailpit 8025:8025` in a separate terminal and open [Mailpit](http://127.0.0.1:8025). Keep SMTP internal.

For an external relay, deploy with `mailpit.enabled=false` and provide Keycloak SMTP JSON in `KEYCLOAK_SMTP_CONFIG` through the separate Secret named by `keycloak.memberWebSecretName`. Include the relay host and sender address. The hook accepts SMTP independently of hosted web and Android settings and rejects simultaneous relay and capture configuration.

### Optional OpenSearch

Before enabling `opensearch.enabled` on kind, run `make k8s-search-load` for the chosen cluster. This builds the [same image as Compose](docker/opensearch.Dockerfile) and loads it into kind. The local chart requires the preloaded image. The normal build leaves optional search disabled. Full Compose startup builds it automatically.

The build needs the pinned OpenSearch base and a checksum-verified Kafka client from Maven Central. It keeps the security plugin and upstream user. When changing the recipe, update the local tag in Compose and the infrastructure chart using the first 16 hexadecimal characters of the Dockerfile SHA-256. Rebuild, scan both architectures and repeat the authenticated startup test. Remove the client replacement once the upstream image ships a fixed library and passes the same scans. The local build does not publish an image.

Default ingress hosts are:

- `web.illamhelp.local`
- `admin.illamhelp.local`
- `api.illamhelp.local`
- `grpc.illamhelp.local`

Map those hosts to the local ingress address used by your kind ingress setup, or port-forward services while developing.

The default kind cluster does not install an ingress controller. `make k8s-port-forward` is therefore the guaranteed local access path:

- Web: `http://localhost:3000`
- Admin: `http://localhost:3003`
- API health: `http://localhost:4000/api/health`
- gRPC-Web: `http://localhost:9091`

The web and admin `NEXT_PUBLIC_*` URLs are compiled into their Next.js images. Local images use the localhost ports above. A hosted environment must pass its public API and gRPC-Web URLs as Docker build arguments rather than expecting pod environment variables to rewrite browser bundles at runtime.

## Validation and rollback

```bash
make k8s-template
make k8s-smoke
helm history illamhelp-app -n illamhelp
```

For an authorized rollback, select the last known good application revision from that history and run `helm rollback illamhelp-app "$REVISION" -n illamhelp --wait` with `REVISION` set to that number. Repeat `make k8s-smoke`, which runs the chart’s labeled Helm test pod. Rolling back an application release does not restore database contents or secret values.

## Workload boundaries

Application pods declare non-root users, read-only roots, dropped capabilities, `RuntimeDefault` seccomp, no privilege escalation and no automatic service-account tokens. The Helm smoke test uses these settings too.

The [network policies](../charts/illamhelp-app/templates/networkpolicy.yaml) are opt-in. The default local installation **does not restrict network traffic**. For a policy-capable kind cluster, use `make k8s-template K8S_NETWORK_POLICY=true` to inspect the manifests. Set the same variable on every `make k8s-up` that should enforce them. For a direct Helm installation set `networkPolicy.enabled=true` and match `networkPolicy.infraRelease` to the infrastructure release in the same namespace. Ensure all configured endpoints refer to the selected pods. A policy plugin and effective connection tests are required.

With the policy enabled, the application release denies inbound and outbound connections by default. The following rules grant specific paths. Configured application ports replace the defaults below.

| Workload | Incoming connections | Outgoing connections |
|---|---|---|
| API | Envoy gRPC on 9090. Controller and smoke HTTP on 4000. Optional member paths below | PostgreSQL 5432, Keycloak 8080, MinIO 9000, Redis 6379, NATS 4222 and OPA 8181. OpenSearch 9200 when enabled |
| Scanner | Envoy gRPC on 9090 | PostgreSQL, Keycloak and MinIO. Configured ClamAV port when a host is set |
| Cleanup | No application callers | PostgreSQL, Keycloak, MinIO and enabled OpenSearch |
| Envoy | Controller on 9091 and optional member paths | API and scanner gRPC. Local member HTTPS adds API HTTP, web, Keycloak and the Envoy gRPC-Web listener |
| Member web | Controller and smoke on 3000. Local member HTTPS from Envoy | With hosted login, internal Keycloak, Redis, API HTTP and Envoy gRPC-Web |
| Admin | Controller and smoke on 3003 | None. The browser makes its own requests |
| Helm test | None | API HTTP, web and admin |

- Only callers with outbound routes get TCP and UDP 53 to the resolver pods. Check `dnsNamespaceLabels` and `dnsPodLabels` under `networkPolicy`. Node-local DNS, off-cluster services, different namespaces and managed databases require a separately reviewed route matrix.
- The controller must match both `ingressNamespaceLabels` and `ingressPodLabels`. Controller rules require `ingress.enabled=true`. The private member HTTPS listener uses port forwarding. Approve public and staff ingress, TLS, authentication and any second network policies independently. Policies are additive. Restrict who can create workloads and assign trusted labels.
- These policies cover application pods. They do not set an infrastructure-wide policy, restrict individual HTTP paths, or decide which user may invoke an RPC. Review direct storage, identity provider and SMTP traffic separately. See [Kubernetes network policy semantics](https://kubernetes.io/docs/concepts/services-networking/network-policies/) and the [local route test](../docs/qa/automation.md#workload-isolation).

### Runtime keys

The three Java roles currently require the database connection, media identity and profile encryption key. The API and cleanup worker also use the Keycloak service credential. Only the API receives the optional login client secret, Redis connection and NATS credentials. Enabling OpenSearch requires separate `OPENSEARCH_USERNAME` and `OPENSEARCH_PASSWORD` for API and cleanup. Provision the scoped account first. Leave both empty for PostgreSQL. The OpenSearch readiness probe uses the server’s own bootstrap setting inside the container. Keep this value aligned with the active local administrator password. Bootstrap credentials for Keycloak, storage and search stay with infrastructure.

Infrastructure pods also select individual keys. Redis and NATS receive only their own credentials. Their [shared startup script](../charts/illamhelp-local-infra/files/start-broker.sh) passes a Redis ACL through standard input and writes a private NATS configuration to the container’s memory filesystem so that reloads retain authentication. Replace broker pods to read updated environment values. A configuration reload alone keeps the previous credentials.

Operators with container access can inspect environment values. The Keycloak and storage bootstrap tools still pass some credentials to child processes as arguments. Isolate these Jobs and restrict process and debug access.

For hosted member login supply a separate `web.memberAuthSecretName`. The chart selects only the [member login settings](../docs/IDENTITY.md). When policies are enabled, set all three internal routes. Envoy mounts only `tls.crt` and `tls.key` from its separate member TLS Secret.

Per-key projection limits the environment of each process. The shared local database user, media identity, encryption key and broad identity management grant still need production separation or approval. Verify overlapping rotations, revocation, rollback, encryption at rest and effective access under the target cluster’s policies before launch.

## CI Images

GitHub Actions builds API, web, and admin images from:

- `infra/docker/api.Dockerfile`
- `infra/docker/web.Dockerfile`
- `infra/docker/admin.Dockerfile`

The quality job compares the tested JAR with a clean offline rebuild. In a private repository, it shares the verified JAR within the workflow run for one day when an API image is selected. Rerun the full workflow after the artifact expires. In a public repository, each selected API image job builds its own JAR from the same commit with Temurin 21 and Maven. In both modes the standard, speech and visual jobs check the tested SHA-256 before building and again inside each image. Local builds compile the API from source.

[CI](../.github/workflows/ci.yml) runs [image checks](../.github/workflows/images.yml) for affected builds. Pushes and pull requests have read-only permissions. Manual verification builds all five and defaults to no publication. An explicit release from private `main` can tag these images after the [publication checks](../docs/qa/automation.md#image-inventory-and-release-checks) pass. A remaining infrastructure exception or high or critical finding in the shared checks blocks the entire release, including findings without a fix. Each image must also pass its own scan. A failed image stops that upload and fails the run. Other jobs can finish independently.

- `ghcr.io/gidhin1/illamhelp/api:<sha>`
- `ghcr.io/gidhin1/illamhelp/api-speech:<sha>`
- `ghcr.io/gidhin1/illamhelp/api-visual:<sha>`
- `ghcr.io/gidhin1/illamhelp/web:<sha>`
- `ghcr.io/gidhin1/illamhelp/admin:<sha>`

For an authorized release only, select **Actions → CI → Run workflow**, choose `main` and enable **Publish scanned images**. Only that job receives package write permission. It checks the existing package's private visibility and repository association before registry login. A missing, inaccessible, public or unrelated package blocks its upload. Each job tags the local image ID verified against its CycloneDX inventory. Keep the registry manifest digest separate. Confirm all five registry digests, signatures, provenance and rollback evidence before promotion. Keep publication disabled for testing. No commit message marker is needed. Registry storage is separate from runner usage.

## Video speech screening

Use the same local kind and Helm commands to enable speech screening. Run these after `make k8s-create`.

```bash
make k8s-build-load K8S_API_TARGET=speech
make k8s-up K8S_API_TARGET=speech
make k8s-smoke
```

The local ClamAV chart uses the pinned image to seed missing databases on its volume before the daemon starts. The initializer runs as user and group 1000 and requires group write access on the claim. It leaves existing CVD and CLD databases in place. The daemon still runs FreshClam. It requests 1536 MiB and has a 3 GiB limit for [concurrent signature reloads](https://docs.clamav.net/manual/Installing/Docker.html#memory-ram-requirements). Its readiness check confirms that the daemon responds, so check signature age and update connectivity separately. See the [offline startup tests](../docs/qa/automation.md#workload-isolation).

The local deployment selects the speech API tag and the ClamAV service from the infrastructure release. For a hosted Helm deployment, use `images.api.repository=ghcr.io/gidhin1/illamhelp/api-speech`, set `images.api.tag` to the CI build SHA and `config.clamavHost` to your ClamAV service. `config.clamavPort` defaults to 3310. The image includes FFmpeg, English and Malayalam OCR, whisper.cpp v1.9.5, and the pinned multilingual tiny model. Speech results are evidence for staff review.

Use the existing Helm rollback command to restore a prior release. For local kind, running the standard build and up commands selects the standard API image again.

## Visual screening

The visual API image includes the speech and OCR tools plus the pinned Falconsai model. It runs the model locally and records its findings for staff review.

```bash
make k8s-build-load K8S_API_TARGET=visual
make k8s-up K8S_API_TARGET=visual
make k8s-smoke
```

For hosted Helm deployments, use `charts/illamhelp-app/values-visual.yaml` with `images.api.repository=ghcr.io/gidhin1/illamhelp/api-visual`, the CI build SHA as `images.api.tag`, and the reachable ClamAV service as `config.clamavHost`. The visual overlay requests 1 CPU and 1 GiB of memory and sets limits of 2 CPU and 2 GiB for initial evaluation. Use the existing Helm rollback command or select the speech image to disable the visual model.

## Interactive overload

The API deployment exposes three probes. Startup completes after Spring is ready, liveness measures process health and readiness requires a recent successful database check. A database outage should take the API out of the Service endpoints while its processes stay live. If every replica loses readiness for two consecutive checks, inspect PostgreSQL availability, Hikari waiters and database locks before restarting application pods.

Set `api.databaseBudget.serverConnections` from the actual database limit. Set `reservedConnections` to cover recovery, operations and independently deployed database clients. The chart requires

```text
(replicas + 1 surge + max(replicas, drainingPods)) × poolPerPod
  + 24 worker connections + reservedConnections ≤ serverConnections
```

Count additional releases or overlapping rollouts in the same database budget. The chart checks its own deployment. Keep the reserve available at the database and avoid starting a second rollout while the first is draining. The default API pool is 18. Each API admits seven general calls, three applications, three booking or applicant decisions, one contact decision, one refresh and one moderation RPC concurrently. A separate slot admits one logout directly to the issuer even when refresh is busy. It adds no database work. The remaining two connections provide headroom. The worker allowance covers one active and one terminating pod for each of the two six-connection worker roles. Jobs running in the process share the database pool. The API waits up to 750 ms for a connection. PostgreSQL defaults to a one-second lock timeout and a five-second statement timeout for API connections. HTTP/gRPC shutdown phases each have 15 seconds within the pod’s 45-second termination allowance.

Inspect `/actuator/metrics/illamhelp.admission.rejected`, `/actuator/metrics/illamhelp.admission.available` and Hikari metrics with an authorized staff session. Alert on sustained rejection increases over five minutes or loss of all ready replicas. Break admission counts down by traffic class and transport. If general traffic saturates, preserve booking and recovery capacity, inspect the slow dependency and compare actual database connections with the rollout budget before increasing replicas. Reuse the original command key for a retry after an uncertain write. The API logs the first rejection in each one-minute interval. Delivery to an external receiver requires a configured monitoring destination. Rehearse missed acknowledgements and recovery with the [local receiver](../docs/qa/automation.md#operational-alerts) and [incident playbook](../docs/qa/incident-drill.md). Treat absent or incomplete metrics as unknown. Do not count HTTP quota responses as admission refusals.

### Request quotas

When `TRUSTED_PROXY_CIDRS` is empty, use the direct peer. Set it only to the addresses of controlled proxies that append or overwrite the observed client address. Check the actual ingress configuration before enabling trust. The API combines repeated forwarding headers and reads from the trusted end to the first untrusted numeric address. It falls back to the peer on a malformed trusted suffix, an all-trusted chain or more than 16 entries or 1,024 characters. It never resolves forwarded names.

Use the staff metrics endpoint `/actuator/metrics/illamhelp.quota.decisions`. Compare per-process increases by group, store (`redis`, `local`, `fallback`) and outcome (`allowed`, `limited`, `capacity`). The latter means all 10,000 local keys are in use. Existing windows remain enforced. No user, address or raw path belongs in a metric label.

- **Fallback traffic** indicates an unavailable Redis operation. Check connectivity, timeouts, memory pressure and credentials. Each process can independently admit a full additional window. Never multiply a shared quota by adding replicas as a response to throttling.
- **Recovery** requires counters returning to the shared store and a repeated request using the unexpired quota. Avoid clearing keys. Local attempts are neither merged nor replayed. Check each API process before declaring recovery.
- **Coverage** includes the guard’s matching HTTP operations and three authenticated member media writes. Identity broker entry points, direct object storage and the edge have separate controls. Inspect these at the deployed boundary. Follow the [local checks](../docs/qa/automation.md#request-quotas-and-operator-access) before an environment exercise.

### Operator evidence

Treat dashboard coverage as open until the deployed series, access policy and response test are attached. The table assigns the collection work to a role. Name the primary and backup responders before the alert exercise.

| Owner | Signal and source | Verification still required |
|---|---|---|
| API and Platform | HTTP outcome and latency, `/api/health/live`, readiness, available and refused admission slots by lane and protocol, quota groups by store | Compare service counters to ingress requests and gRPC-Web outcomes. Measure errors rejected before handler dispatch. Demonstrate the five-minute alert and the distinct zero-ready-replicas alarm. |
| Platform and Data | Hikari pool state, PostgreSQL locks and statement timeouts, Redis errors and fallback, issuer latency | Reconcile pool and server observations during combined dependency delays. Quota fallback alone cannot describe Redis or issuer health. |
| Marketplace and Messaging | `illamhelp.discover.*`, unavailable job counts, `illamhelp.outbox.delivery` and oldest pending seconds when enabled | Compare each transport with committed rows, pending age and consumer lag after interruption. |
| Trust and Privacy | Pending scan, retry and deletion ages, worker failures, confined object storage and download expiry | Establish bounded queue and storage series. Check workers and access against authoritative state without exposing names, subjects or object keys. |
| Operations and Finance | Certificate expiry, backup age and last tested restore, actual storage and transfer cost | Obtain private provider evidence, thresholds and accountable approval. The API cannot attest to a provider invoice or successful restore. |

Verify staff revocation on the service and again through the configured ingress. Test routing, acknowledgement, missed acknowledgement, escalation and recovery on an isolated receiver before sending any real alerts.

At the web origin, allow immutable caching of content-hashed assets under `/_next/static/`. Bypass shared caches for member API responses and sign-in callbacks. Verify with two distinct accounts through the configured edge after changing its rules.

## Media workers and quarantine

The API, scanner and cleanup Deployments use the same API image. Only the scanner schedules screening and handles the staff processing RPC. Envoy sends that exact RPC to the scanner Service. Other media calls reach the API. One scanner admits one automated scan at a time, including staff-triggered work. The visual image resource override applies to the scanner. Its scratch volume is limited to 1 GiB. Cleanup has its own CPU, memory and six database connections. A single-process developer API runs both schedulers by default.

A signed PUT fixes the byte count, SHA-256 checksum and create-only condition for 15 minutes. The 10 MiB image and 100 MiB video ceilings apply before issuing a ticket. Each member can hold 16 unconfirmed tickets. Successfully completing an upload clears its temporary storage tag and schedules one technical check. Clients may retry completion after a lost response. A signed read URL expires after 60 seconds.

Admission reserves space for a submitted file from the time its ticket is issued. Admission pauses at 64 outstanding job/profile uploads per member, with a separate 64-item allowance for private verification documents. A staff decision frees a review slot. Incomplete tickets become eligible for cleanup after 24 hours. Cleanup also erases object versions. The quarantine lifecycle rule expires objects still tagged `illamhelp-upload=unconfirmed` after two days, including uploads that finish after database cleanup. Lifecycle expiry runs on the storage server’s schedule. A missing or disabled rule should be investigated before accepting uploads. Account erasure processes at most 16 targets per claim and 32 versions per object request. The second pass starts after previously issued tickets expire. Watch pending deletion age, recurring storage errors and remaining moderation work when investigating delays.

## Production Notes

The charts keep image repositories, tags, service URLs, and secrets configurable. Production Kubernetes is intentionally not wired in this phase; future cloud deployments should use managed Postgres, Redis, object storage, and search where available.
