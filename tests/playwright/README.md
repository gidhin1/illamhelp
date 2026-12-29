# Playwright UI E2E

## Suites

- `playwright.web.config.ts`: Web app UI flow on desktop Chromium.
- `playwright.admin.config.ts`: Admin portal UI flow on desktop Chromium.
- `playwright.mobile.config.ts`: Mobile React Native UI rendered through Expo Web at a phone viewport.
- `playwright.recovery.config.ts` runs the opt-in [recovery matrix](#recovery-matrix) against isolated production builds.
- `playwright.migration.config.ts`: Browser and viewport regressions for the member web app and admin portal across Chromium, WebKit, and Firefox.

## Flows covered

- Register, verify email through the private Mailpit inbox and Keycloak, then sign in
- Jobs create + list
- Job apply + accept + booking start + complete
- Final withdrawal, prevention of reapplication on the same job, and pre-assignment cancellation
- Connection request + accept
- Consent request + grant + revoke + can-view checks
- Admin moderation queue review
- Admin consent + audit timeline lookup
- Verification from member submission through supervisor assignment, verifier decision and member notification
- Mobile account validation, registration, authenticated navigation, job creation, profile editing, and sign out

## Commands

Run from the repository root against isolated test services with the current fresh-install schema. The Make targets use a temporary verifier and a separate supervisor. They can create or change accounts, connections, jobs, uploads and verification decisions.

The verifier has explicit verification, moderation and badge grants. The supervisor can assign requests and cannot view their evidence. Each signs in through a separate browser context with a separate authenticator. Playwright removes both fixture identities and credentials from the environment of each server it starts. Keep the test runner and its reports private.

Video decisions require real playback and a checked acknowledgement. For the private-document and approved-profile tests, set `ILLAMHELP_E2E_VIDEO_FIXTURE` to a short synthetic silent MP4 from the isolated harness. Without that path the tests use local FFmpeg to generate a two-second silent colour clip in memory. Never supply a real identity recording.

Use a disposable realm with SMTP delivering only to its private Mailpit inbox.
For sign-up journeys, set `PW_MAILPIT_BASE_URL` to the loopback inbox origin
(default `http://127.0.0.1:8025`) and `KEYCLOAK_URL` to the loopback origin in
the email links (default `http://localhost:8080`). The test realm defaults to
`illamhelp` and can be set with `KEYCLOAK_REALM`. Use loopback app and API
origins. Keep traces and video off when exercising email links. Dispose of
the inbox, realm and database together after the run.

```bash
make ui-install
make ui-test-web
make ui-test-admin
make ui-test-mobile
```

The separate browser and viewport suite starts production builds on 3200 and 3203. Build both apps first. Signed-in cases require the local backend and fixture credentials.

```bash
corepack pnpm --filter @illamhelp/web build
corepack pnpm --filter @illamhelp/admin build
corepack pnpm exec playwright install chromium webkit firefox
corepack pnpm run test:ui:migration
```

Set `PW_MIGRATION_AUTH=true` to include member workflows with real UI
registration. Use an isolated loopback origin for authenticated staff checks. Set `PW_MIGRATION_ADMIN=true` and supply the temporary staff
fixture credentials to include the authenticated admin display sweep. The
browser suite can also use existing test deployments of production builds with
`PW_AUDIT_EXTERNAL=true`, `PW_AUDIT_MEMBER_ORIGIN`, and
`PW_AUDIT_ADMIN_ORIGIN`. Set `PW_FIREFOX_WS_ENDPOINT` when using a matching
Playwright Firefox server for local browser coverage. Set
`PW_CAPTURE_DISPLAY=true` to save screenshots for passing display cases as well.

The smoke tests create their own members, job posts, and alerts. Authenticated
browser checks use visible sign-in, sign-out, and consent controls.

## Assigned safety reports

The ordinary verifier and supervisor must be denied access to `/safety`. Run
the [safety journey](admin/safety.spec.ts) separately against a fresh disposable
stack. The temporary `E2E_SUPERVISOR_*` login needs only the `safety_lead`
duty for reports and the separate `E2E_ADMIN_*` login needs only `safety`.
The standard staff wrapper alone does not supply these duties. Start with no
assigned reports. Use explicit `127.0.0.1` origins for `PW_ADMIN_BASE_URL`,
`PW_WEB_BASE_URL` and `PW_ADMIN_API_BASE_ORIGIN`. Set `PW_ADMIN_API_BASE_URL`
to the same API origin with `/api` appended. Use the private inbox and
disposable realm above.

```bash
PW_DISPOSABLE_SIGNUP=true PW_SAFETY_REVIEW=1 PW_HEADLESS=true PW_VIDEO=off \
  corepack pnpm exec playwright test -c tests/playwright/playwright.admin.config.ts \
  tests/playwright/admin/safety.spec.ts --retries=0
```

The four Chromium cases each register a member and file a synthetic report.
They check assignment, private review, confirmation and member status at
1366 and 390 px in both themes. Two cases close and two remain escalated.
Keep failure reports private and retire the disposable accounts after the run.

## Staff queue and preview checks

The opt-in `staff backlog` group runs four cases at 1366 and 390 px in light
and dark themes, for 16 Chromium checks. The dashboard case takes the browser
offline on Back, reconnects and retries. The remaining cases exercise 108
uploads (106 pending), 102 verifications (101 pending), protected previews and
three independent histories with 101 entries each. The safe job photo and
private document use synthetic JPEGs with distinct quarantine and review bytes.

Use an isolated local test stack with Keycloak, Redis and the media gRPC-Web
proxy pointing at the test API. Confirm the test realm has the `illamhelp-staff`
client and staff MFA from the [development bootstrap](../../scripts/keycloak-dev-bootstrap.sh).
Prepare a **fresh disposable PostgreSQL container** with automatic removal enabled, the PostgreSQL port bound only to loopback, database `staff_review_fixture`, user `postgres` and an empty user table after Flyway runs. Export `STAFF_FIXTURE_DB_CONTAINER` with its container name or ID. Complete schema provisioning before invoking the staff wrapper. Start the shell from the repository root with both temporary MFA accounts and a disposable versioned store.

```bash
bash scripts/run-with-e2e-admin-env.sh bash scripts/with-media-storage-fixture.sh bash
```

In this shell, set `DATABASE_URL`, `POSTGRES_USER` and `POSTGRES_PASSWORD` for
that database, plus explicit loopback test origins. Export
`MINIO_ENDPOINT="$P12_S3"` and retain the storage credentials supplied by the
wrapper. Start the test API with these settings. Keep the API and store running for the whole suite. The seed checks that the two accounts from the wrapper are the only users and that their four grants match. It assigns all 102 synthetic requests to the verifier. Provision the data once outside Playwright, then run the UI-only cases.

```bash
python3 tests/fixtures/staff_review.py
PW_STAFF_REVIEW_FIXTURE=true PW_HEADLESS=true PW_VIDEO=off \
  corepack pnpm exec playwright test -c tests/playwright/playwright.admin.config.ts \
  --grep 'staff backlog' --retries=0
```

Stop the test API before exiting the shell. The wrappers retire both temporary
accounts and stop the disposable store. Dispose of the test database container
separately. Keep credentials and traces private.

## Recovery matrix

Use the [staff fixture](#staff-queue-and-preview-checks) above, with both
production web builds already serving the same disposable stack. This suite
creates 12 synthetic member accounts. It never starts servers. Confirm that
the app builds point at the test API, media proxy and realm before running.
Set `PW_WEB_BASE_URL` and `PW_ADMIN_BASE_URL` to the respective origins on
`http://127.0.0.1`. Set `PW_API_BASE_URL` and `PW_ADMIN_API_BASE_URL` to the
same loopback API including its `/api` path. Use the temporary staff credentials
from the wrapper above. Start in a fresh authenticator window.

```bash
PW_DISPOSABLE_SIGNUP=true PW_STAFF_REVIEW_FIXTURE=true \
  corepack pnpm exec playwright test -c tests/playwright/playwright.recovery.config.ts
```

Expect 12 job recovery checks at 390 and 1440 px and 48 staff checks at
390 and 1366 px across both themes, Chromium, WebKit and Firefox. Use
`--project 'member-*'` or `--project 'staff-*'` to repeat a group. If local
Firefox cannot launch, set `PW_FIREFOX_WS_ENDPOINT` to a trusted, matching
Playwright server on `ws://127.0.0.1` inside the same isolated test setup.
Only that browser uses the connection. Stop it after the run. Keep console
logs, error contexts and optional captures private.

## Environment overrides

The [server selector](server-targets.ts) probes the API on port 4000. It checks member web on 3000, admin on 3003 and Expo Web on 3002. To reuse the member server from `make dev-web`, set `PW_WEB_BASE_URL` to the printed URL, normally `http://127.0.0.1:3001`.

| Suite | API origin override and fallback port | Client overrides and fallback ports |
| --- | --- | --- |
| [Web](playwright.web.config.ts) | `PW_API_BASE_ORIGIN` 4010 | `PW_WEB_BASE_URL` 3100 and `PW_ADMIN_BASE_URL` 3103 |
| [Admin](playwright.admin.config.ts) | `PW_ADMIN_API_BASE_ORIGIN` 4011 | `PW_ADMIN_BASE_URL` 3103 and `PW_WEB_BASE_URL` 3100 |
| [Expo Web](playwright.mobile.config.ts) | `PW_MOBILE_API_BASE_ORIGIN` 4012 | `PW_MOBILE_BASE_URL` 3102 |

The API URL defaults to the selected origin plus `/api`. Override it with `PW_API_BASE_URL`, `PW_ADMIN_API_BASE_URL` or `PW_MOBILE_API_BASE_URL`. A reachable API can select development ports even if the client has yet to start. `PW_REUSE_EXISTING_SERVERS=false` alone cannot isolate a run because each configuration also honors a reachable selected target. Set explicit unused origins for isolated servers and verify the database and test realm separately.

- `PW_AUTH_RATE_LIMIT_MAX` (default: `2000` for Playwright-started API server)
- `PW_HEADLESS` (`false` by default so tests are visible; set `true` for headless)
- `PW_BROWSER_CHANNEL` (optional installed browser channel, such as `chrome`)
- `PW_VIDEO` (set to `off` when running with an installed browser without Playwright video helpers)
