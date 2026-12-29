# Bruno API collection

Run the [collection](illamhelp-api) against a disposable local test environment. It creates members, jobs, relationships, private media and verification records. It can block the test relationship. Use fresh test users when repeating the full journey.

## Run the E2E collection

1. Complete [local setup](../README.md#start-locally). Run `make backend-start` in a separate terminal. Check `make health`. The API defaults to `http://localhost:4000/api`. The [verification helper](../scripts/create-bruno-verification-media.mjs) connects to gRPC on `localhost:9090` and needs working object storage.
2. Install the Bruno CLI and its gRPC helpers under the local tools directory if missing. A global `bru` command alone does not supply the helper's local imports.
3. Run the suite from the repository root.

```sh
npm install --prefix .tools/bruno @usebruno/cli @grpc/grpc-js @grpc/proto-loader
make bruno-e2e
```

The [wrapper](../scripts/run-with-e2e-admin-env.sh) creates a temporary supervisor and reviewer after the API provisions the database. On exit it removes their Keycloak logins and checks that neither account retains a staff role, a duty or an assignment. It keeps the inactive database rows for audit references. If cleanup fails, keep the same local services running and retry with `make e2e-admin-cleanup`.

The [runner](../scripts/run-bruno-e2e.sh) selects `BRUNO_ENV=local` and `BRUNO_TAGS=e2e` by default. It registers a seeker and provider when no identities are supplied. Member records and uploaded files can remain after the staff fixture is removed.

The runner accepts only `http://localhost:<port>/api` or `http://127.0.0.1:<port>/api` for `BRUNO_BASE_URL`, with a port from 1 to 65535. It checks this before contacting the API, including in login-only mode and when you supply tokens or `MEDIA_ID`. The runner bypasses proxies for API calls. The [collection](illamhelp-api/collection.bru) checks the resolved API address and disables HTTP redirects so credentials and identity approvals stay on the local test service.

Generated members use the local API, the `illamhelp` realm and a private Mailpit inbox. Set `P12_MAILPIT` to its loopback origin (default `http://127.0.0.1:8025`) and `P12_KC` to the exact issuer origin used in the email (default `KEYCLOAK_URL` or `http://localhost:8080`). Configure Keycloak to send only to this local inbox. The [verification helper](../tests/fixtures/verify-email.mjs) uses Node 24 to confirm the delivered link before login. Keep the inbox and its contents private.

## What the run covers

- Health, member identity, job posting, filtered search, application, private shortlist and removal, assignment, booking, payment acknowledgements and close.
- Connections, profile visibility, field requests, approval, permission checks before and after revocation and blocking.
- After the provider applies and the poster removes the shortlist mark, requests 22–28 submit the provider’s government ID and check the provider’s alerts. The supervisor assigns that request to the reviewer, who checks the provider, document and current assignment before approval. The collection then returns to 03d for job assignment and 03e for Start.
- Request 29 checks the provider’s staff timeline for verification submission and approval events. The timeline omits private case references and free text. A manual badge event may include its boolean `verified` flag.

Check [ClamAV readiness](../infra/README.md#diagnose-and-restart) and enable the local moderation worker before running. With the `e2e` tag and no `MEDIA_ID`, the helper requests a ticket as the provider, uploads the [synthetic PNG](../tests/playwright/fixtures/verification-document.png) and waits up to two minutes for its screened private copy. Supplying a screened verification document ID owned by the provider skips this setup.

To resume a pending review, set `MEDIA_ID` to the synthetic document from the original submission. The runner stops before approval if the provider, document type or attached file differs.

Use manual requests 09a and 09b on separate pending requests from 09. The owner can decline and the requester can withdraw. Both actions close the selected request. Create a fresh request before testing a grant. When simulating a lost response, keep the original `Idempotency-Key` and payload for the retry.

Requests 16–18 carry the `manual` tag. They exercise the gRPC ticket, signed PUT, completion and document list separately. The ticket length and SHA-256 must match the embedded PNG. Use [media tests](../docs/qa/automation.md#browser-rpc-and-device-runs) for job video, playback permissions and moderation.

## Optional test identities

Supply both members' username and password pairs through a private test environment (`SEEKER_USERNAME`, `SEEKER_PASSWORD`, `PROVIDER_USERNAME`, `PROVIDER_PASSWORD`) or provide `SEEKER_ACCESS_TOKEN` and `PROVIDER_ACCESS_TOKEN`. The runner caches member credentials in the ignored `.cache/bruno-e2e-users.env`. Keep the file local. `BRUNO_LOGIN_ONLY=true` exits before media upload and collection execution.

For interactive use, open `bruno/illamhelp-api`, select `local` and set the environment's private test values. The separate registration and login requests use the `auth` tag. Registration needs `registerUsername`, `registerEmail`, `registerPassword` and `registerFirstName`. Set `registerLastName` and `registerPhone` if used. Request 14 must return HTTP 202 with only `EMAIL_VERIFICATION_REQUIRED`. Open the matching email in the local inbox and confirm the address on Keycloak. Then run request 15 with the same credentials in `loginUsername` and `loginPassword`. A correct password before confirmation returns HTTP 403 and requests another verification email. Do not save secrets to the collection.

### Review staff

For direct runs supply separate `ADMIN_ACCESS_TOKEN` and `SUPERVISOR_ACCESS_TOKEN` values plus the verifier’s `E2E_ADMIN_USERNAME` through a private test environment. The supervisor needs the assignment duty. The reviewer needs the verification duty. A request assigned to another verifier stops the run.

The [local environment](illamhelp-api/environments/local.bru) reads all four bearer tokens from the Bruno process environment. Keep the same `{{process.env.NAME}}` references in any custom environment. The runner sends authentication data to curl through standard input and keeps passwords, authenticator secrets and token values out of Bruno’s command arguments. Avoid shell tracing and sharing process dumps.
