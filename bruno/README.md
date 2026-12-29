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

The [wrapper](../scripts/run-with-e2e-admin-env.sh) provisions temporary staff credentials and attempts cleanup on exit. Confirm cleanup after an interruption. The [runner](../scripts/run-bruno-e2e.sh) selects `BRUNO_ENV=local` and `BRUNO_TAGS=e2e` by default. It registers a seeker and provider when no identities are supplied. Member records and uploaded files can remain after the staff fixture is removed.

Generated members use the local API, the `illamhelp` realm and a private Mailpit inbox. Set `P12_MAILPIT` to its loopback origin (default `http://127.0.0.1:8025`) and `P12_KC` to the exact issuer origin used in the email (default `KEYCLOAK_URL` or `http://localhost:8080`). Configure Keycloak to send only to this local inbox. The [verification helper](../tests/fixtures/verify-email.mjs) uses Node 24 to confirm the delivered link before login. Keep the inbox and its contents private.

## What the run covers

- Health, member identity, job posting, filtered search, application, private shortlist and removal, assignment, booking, payment acknowledgements and close.
- Connections, profile visibility, field requests, approval, permission checks before and after revocation and blocking.
- Verification submission, staff review, member alerts and the staff timeline. Check [ClamAV readiness](../infra/README.md#diagnose-and-restart) and enable the local moderation worker before running. With the `e2e` tag and no `MEDIA_ID`, the helper requests a ticket, uploads the [synthetic PNG](../tests/playwright/fixtures/verification-document.png) and waits up to two minutes for its screened private copy. Supplying a screened document ID owned by the test member skips this setup.

Use manual requests 09a and 09b on separate pending requests from 09. The owner can decline and the requester can withdraw. Both actions close the selected request. Create a fresh request before testing a grant. When simulating a lost response, keep the original `Idempotency-Key` and payload for the retry.

Requests 16–18 carry the `manual` tag. They exercise the gRPC ticket, signed PUT, completion and document list separately. The ticket length and SHA-256 must match the embedded PNG. Use [media tests](../docs/qa/automation.md#browser-rpc-and-device-runs) for job video, playback permissions and moderation.

## Optional test identities

Supply both members' username and password pairs through a private test environment (`SEEKER_USERNAME`, `SEEKER_PASSWORD`, `PROVIDER_USERNAME`, `PROVIDER_PASSWORD`) or provide `SEEKER_ACCESS_TOKEN` and `PROVIDER_ACCESS_TOKEN`. The runner caches credentials in the ignored `.cache/bruno-e2e-users.env`. Keep the file local. Leave `BRUNO_PRINT_EXPORTS` disabled to avoid printing credentials. `BRUNO_LOGIN_ONLY=true` exits before media upload and collection execution.

For interactive use, open `bruno/illamhelp-api`, select `local` and set the environment's private test values. The separate registration and login requests use the `auth` tag. Registration needs `registerUsername`, `registerEmail`, `registerPassword` and `registerFirstName`. Set `registerLastName` and `registerPhone` if used. Request 14 must return HTTP 202 with only `EMAIL_VERIFICATION_REQUIRED`. Open the matching email in the local inbox and confirm the address on Keycloak. Then run request 15 with the same credentials in `loginUsername` and `loginPassword`. A correct password before confirmation returns HTTP 403 and requests another verification email. Do not save secrets to the collection.
