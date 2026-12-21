# IllamHelp Spring Boot API

The Spring Boot service owns member, staff and media transactions. Use JDK 21 and Maven. See [local setup](../README.md#start-locally) and the [API and RPC inventory](../docs/brd/contracts.md).

## Local commands

From `api-java/`, run `mvn test` for the test phase or `mvn verify` for the coverage gate. Integration fixtures can require Docker.

From the repository root, use `make backend-start` to provision core services and run the API. With the services already available, use `make api-dev` for source development or `make api-build` followed by `make api-start` for the packaged jar. Both launchers use the [scoped runtime credentials](../infra/README.md#configure-local-services).

The API package omits Swagger UI and the OpenAPI generator. Use the [reviewed signatures](../docs/qa/interface-shapes.md) alongside the API inventory. Only the [isolated contract test](src/test/java/com/illamhelp/api/ApiBoundaryHttpTest.java) enables schema generation on loopback, with an authenticated test identity.

## Checking the API package

Start from a clean checkout without earlier compiler output. From the repository root, after Maven verification, run `python3 -B tests/qa/check_api_rebuild.py --tested-jar api-java/target/*.jar`. It compares the tested JAR with an offline build in a new temporary directory. Both JARs must match byte for byte and contain the Protobuf contracts from the API and internal events directories without changes. Omit the flag to compare two clean builds and repeat packaging in the second temporary directory with the code generator cache retained and the previous class output set aside. This uses the same local toolchain and populated Maven cache. The fixed archive timestamp is packaging metadata. Use the Git commit and CI run to identify a build. See [release checks](../docs/qa/automation.md#dependency-and-package-checks) for the remaining evidence.

## HTTP authentication

Send access tokens in the `Authorization: Bearer` header on protected API routes. Hosted web sign-in keeps session state in Redis and forwards access tokens from the server. Direct member sign-in and native clients have different credential storage. See [sign-in paths](../docs/IDENTITY.md#sign-in-paths).

The four public POST endpoints under `/api/auth` for registration, login, refresh and logout accept `application/json`. They read credentials from the request body. The credential and client context must match. The [session recovery tests](src/test/java/com/illamhelp/api/AuthRecoveryHttpTest.java) cover competing requests.

During renewal, a temporary refusal before exchange (429 or 503 `SERVICE_BUSY`) permits a bounded retry for the same login. A timeout, lost reply or 503 `REFRESH_UNCONFIRMED` can follow rotation. Use a verified concurrent result or sign in again. Clear the local login immediately on sign-out. A 201 logout confirms issuer logout for that session. A 503 `LOGOUT_UNCONFIRMED` leaves remote status unknown. Neither result promises immediate invalidation of a signed access token.

Cross-origin browser calls must pass the configured CORS allowlist. Spring Security enforces CSRF protection on other unsafe requests that lack a bearer token.

## Persistence Notes

- Spring Boot runs Flyway migrations embedded from `../infra/db/migrations` at application startup.
- Hibernate is configured with `ddl-auto=validate` to check the Flyway-managed schema.
- Edit the canonical pre-production baseline directly. Verify fresh installation using the existing Flyway startup path.
- Repositories use Spring Data JPA and JDBC, including PostgreSQL queries for bounded discovery, conditional writes and leased work. Collection queries join public identifiers, and list endpoints use scoped cursors or keyset pages. [Request and data paths](../docs/ARCHITECTURE.md#request-and-data-paths)

Lifecycle and consent mutations use conditional writes. PostgreSQL enforces one active grant per owner, recipient and connection. Audit writes for committed transitions join the caller transaction. The scaling guide tracks the remaining measurements for query cost, concurrency and geographic retrieval. Retention horizons for historical media and consent lists, and the policy for recording failed attempts alongside committed changes, still require explicit decisions. [Open qualification work](../docs/SCALING.md#open-qualification-work)

## Overload controls

HTTP requests and unary media RPCs share per-process admission limits. HTTP 413 means the request body exceeded 256 KiB. HTTP 429 carries the rate-limit retry interval. HTTP 503 with `Retry-After` signals temporary saturation. The signed URL carries file bytes directly to storage. Each member has separate fixed windows for upload tickets, completion and appeals. The default per action is 20 requests in 60 seconds, configured by `MEDIA_WRITE_RATE_LIMIT_MAX` and `MEDIA_WRITE_RATE_LIMIT_WINDOW_MS`. gRPC returns `RESOURCE_EXHAUSTED` when a window is full. The shared gRPC-Web client presents 429. Read the current state after a lost reply before retrying a write. The database pool requires at least six connections per process, one for each admission class at the minimum setting. [Probe behavior, pool sizing and operational metrics](../infra/kubernetes.md#interactive-overload)

## Retrying member and staff commands

Send `Idempotency-Key` on jobs and connections POSTs, direct blocks, safety filings, the five contact writes (request, grant, decline, withdraw and revoke) and the staff badge PATCH. The read-only `/consent/can-view` check takes no key. Generate the key once per user action as Unix time in seconds, a dot and a lowercase UUID. Preserve it through timeouts, temporary service errors, rate limiting and token renewal. Retry the original target and request body with the current credentials. After an acknowledged success, a deliberate new action uses a new key.

For `PATCH /api/admin/oversight/members/{userId}/verify`, use the public username. Retain the key with the original staff login and verified flag. A repeat checks the resolved member and current badge. A different account now using that username or a changed setting with the original key returns 409. When a later decision supersedes yours, refresh the timeline and check the member before considering a new action. The receipt contains only `verified`.

Keys are scoped to the signed-in member and operation and expire after 24 hours. A successful replay returns the current authorized resource with the original success status, 200 for contact decline and withdrawal or 201 for the other commands. A missing or malformed header returns 400. HTTP 409 with `COMMAND_KEY_CONFLICT` means the input changed, `COMMAND_EXPIRED` means the key is outside its time window, and `COMMAND_SUPERSEDED` means the application or booking decision has since changed. Refresh the resource before submitting another action. An unavailable resource or replaced invitation can return 404.

Only the poster can use `shortlistedOnly=true` on the applicant list or send `POST /jobs/applications/{applicationId}/shortlist` and `/unshortlist`. Restart filtered paging when the selection changes. Applicants keep their original submission time and `applied` status. No notification is sent for either private action. See the [applicant contracts](../docs/brd/contracts.md#jobs-and-applications).

For booking revocation, send `applicationId` from the accepted application shown at confirmation. For cancellation, send that ID when assigned and null on an open post. An optional `reason` is 2–240 characters. Refresh after a 409. The server checks the assignment under lock and enforces the inclusive revoke deadline. The owner’s accepted job detail supplies `assignmentRevokeUntil` and `serverNow`. Cancelling an open post ends each active application as `cancelled` and preserves earlier final decisions.

In-app [alert delivery](../docs/brd/alert-delivery.md) follows committed transitions. List, unread count and read actions use the same rolling 90-day inbox. A bad ID or cursor returns 400. A missing, expired or foreign alert returns 404 on read.

Use the connection response's `invitationId` when accepting, declining or withdrawing an invitation. Use its stable `id` to block the relationship or refer to a consent grant. A member may receive 30 new or renewed invitations per UTC clock hour. A 429 response leaves the invitation uncreated and permits retry with the same key. [Actors, states and concurrent outcomes](../docs/SCALING.md#p11-command-verification)
