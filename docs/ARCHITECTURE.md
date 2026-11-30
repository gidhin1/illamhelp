# IllamHelp architecture

Member web, Android and iPhone use the same marketplace API. Staff use a separate Next.js application for verification, media review and audit. Spring Boot owns the business transactions. The Helm application chart deploys the API, scanner and cleanup workloads separately so a backlog of video scans or account erasures has its own resource budget.

## Request and data paths

| Operation | Path and source of truth |
| --- | --- |
| Sign in | Keycloak issues credentials. Hosted web sessions use a secure HttpOnly cookie with server-side session state in Redis. Staff use a dedicated client, an enrolled authenticator and a current staff role. The API checks onboarding and account deletion before granting member access. |
| Browse jobs | Discover reads bounded candidate sets from indexed PostgreSQL postings, then checks current eligibility. Newest uses creation time and job ID. Recommended can be enabled separately and uses a bounded ranked window. Posted jobs, applications and assigned jobs have their own paged endpoints. The separate keyword-search endpoint supports a configurable PostgreSQL provider and optional OpenSearch. |
| Find people | Exact member lookup, worker discovery, connections and incoming invitations have separate query paths. Public directory fields supply matches. A cursor is scoped to its viewer and query. Subsequent pages recheck access. |
| Apply or assign | PostgreSQL checks the actor and current state in the write transaction. A caller-scoped command key lets a client retry after a lost response. Assignment selects one applicant. Audit records for committed changes participate in the transaction. |
| Share contact details | An accepted connection can request selected fields. The owner chooses which to grant. The API checks the current relationship and grant, then uses OPA for contact disclosure. Verification documents stay outside peer sharing. |
| Upload or play media | Web and native clients use the media RPCs through Envoy gRPC-Web. The API issues a signed upload ticket and checks the stored object on completion. Bytes flow directly between the client and private S3-compatible storage (Silo). Authorized playback uses a short-lived signed GET and supports range reads. |
| Deliver committed changes | PostgreSQL stores an outbox record with the business change. A lease-based relay publishes to NATS JetStream. Consumers tolerate redelivery. The job-search consumer reconciles its projection against current PostgreSQL state. |
| Delete an account | The API requires recent sign-in and confirmation and checks for active bookings. The database records a deletion marker to deny old sessions. A durable worker resumes removal of the identity, search data and stored object versions after interruptions. |

[Event delivery and recovery](PROTOBUF_INTERNAL_EVENTS.md) · [Consent policy](PII_CONSENT_POLICY.md) · [Media policy](MEDIA_MODERATION_POLICY.md) · [API retry contract](../api-java/README.md#retrying-member-commands)

## Who can see a result

Blocking hides each member’s public jobs from the other and prevents new applications. Participants retain access to work already assigned to them. Withdrawal and rejection are final for that job. Discover cards and exact job links both check eligibility. Profile contact fields require a current grant, even if the profile itself is visible.

Media approval and audience are separate decisions. Approval makes an item eligible for its existing audience. A block or revocation stops new playback links on the next authorized read. A link already issued can serve bytes until its 60-second expiry. Staff review and private verification use separate authorized paths. [Revocation checks](PRODUCTION_SCALE_PLAN.md#p12-identity-and-revocation-verification)

## Running and measuring the system

Compose supports source development. The existing kind and Helm workflow builds the same application images for local deployment rehearsals. The API receives scoped Keycloak and storage credentials. HTTP and gRPC share admission limits, with separate capacity for booking, Apply, consent and recovery. Startup and liveness check the process. Readiness includes a bounded PostgreSQL check. [Deployment, probes and pool sizing](../infra/kubernetes.md#interactive-overload)

On 30 November 2026 the local Helm fixture completed all 1,280 scheduled member journeys against 4,000 market jobs. With one API replica available it sustained four journeys per second for one minute, with p95 of 33 ms and p99 of 95 ms. This was a backend measurement on a shared development host. Production capacity, device rendering under load and recovery objectives remain open. [Workload, measurements and raw samples](PRODUCTION_SCALE_PLAN.md#p16-mixed-member-workload) · [Task register](PRODUCTION_SCALE_TASKS.md)
