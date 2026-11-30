# IllamHelp Spring Boot API

Spring Boot + Maven backend for IllamHelp.

## Local Commands

```bash
mvn test
mvn package
```

From the repo root, the Make targets load the API settings from the local environment. Set separate values for `KEYCLOAK_SERVICE_SECRET`, `MEDIA_ACCESS_KEY` and `MEDIA_SECRET_KEY` in `.env` before starting the backend.

```bash
make api-dev
make api-build
make api-start
```

## HTTP authentication

Send access tokens in the `Authorization: Bearer` header on protected API routes. The member web server owns its browser session cookie and forwards the access token to the API. Native clients send their access token directly.

The four public POST endpoints under `/api/auth` for registration, login, refresh and logout accept `application/json`. They read credentials from the request body. Cross-origin browser calls must pass the configured CORS allowlist. Spring Security enforces CSRF protection on other unsafe requests that lack a bearer token.

## Persistence Notes

- Spring Boot runs Flyway migrations embedded from `../infra/db/migrations` at application startup.
- Hibernate is configured with `ddl-auto=validate`; it validates the Flyway-managed schema rather than mutating it.
- Edit the canonical pre-production baseline directly. Verify fresh installation using the existing Flyway startup path.
- Repositories use Spring Data JPA and JDBC, including PostgreSQL queries for bounded discovery, conditional writes and leased work. Collection queries join public identifiers, and list endpoints use scoped cursors or keyset pages. [Request and data paths](../docs/ARCHITECTURE.md#request-and-data-paths)

Lifecycle and consent mutations use conditional writes. PostgreSQL enforces one active grant per owner, recipient and connection. Audit writes for committed transitions join the caller transaction. The scale plan tracks the remaining measurements for query cost, concurrency and geographic retrieval. Retention horizons for historical media and consent lists, and the policy for recording failed attempts alongside committed changes, still require explicit decisions. [Scale tasks](../docs/PRODUCTION_SCALE_TASKS.md)

## Overload controls

HTTP requests and unary media RPCs share per-process admission limits. HTTP 413 means the request body exceeded 256 KiB. HTTP 429 carries the rate-limit retry interval. HTTP 503 with `Retry-After` signals temporary saturation. File uploads use the signed object-storage URL. The database pool requires at least six connections per process, one for each admission class at the minimum setting. [Probe behavior, pool sizing and operational metrics](../infra/kubernetes.md#interactive-overload)

## Retrying member commands

Send `Idempotency-Key` on every authenticated POST to the jobs and connections endpoints. Generate the key once per user action as Unix time in seconds, a dot and a lowercase UUID. Preserve it through timeouts, temporary service errors, rate limiting and token renewal. Retry the original target and request body with the current credentials. After an acknowledged success, a deliberate new post uses a new key.

Keys are scoped to the signed-in member and operation and expire after 24 hours. A successful replay returns HTTP 201 with the current authorized resource. A missing or malformed header returns 400. HTTP 409 with `COMMAND_KEY_CONFLICT` means the input changed, `COMMAND_EXPIRED` means the key is outside its time window, and `COMMAND_SUPERSEDED` means the application decision has since changed. Refresh the resource before submitting another action. An unavailable resource or replaced invitation can return 404.

Use the connection response's `invitationId` when accepting, declining or withdrawing an invitation. Use its stable `id` to block the relationship or refer to a consent grant. A member may receive 30 new or renewed invitations per UTC clock hour. A 429 response leaves the invitation uncreated and permits retry with the same key. [Actors, states and concurrent outcomes](../docs/PRODUCTION_SCALE_PLAN.md#p11-command-verification)
