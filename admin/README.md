# IllamHelp staff console

Staff use this Next.js application to review uploads, verify members, handle safety reports and audit contact sharing. The [shared MUI components](../packages/ui-web/README.md) follow system appearance. Navigation changes from a sidebar to a bottom bar at compact widths.

## Run locally

Complete [workspace setup](../README.md). From the repository root, run `make backend-start` in a separate terminal if needed. For legal and Help links, use the running member web origin.

```bash
NEXT_PUBLIC_WEB_APP_URL=http://127.0.0.1:3001 make dev-admin
```

Open the reported address, normally `http://127.0.0.1:3003`. The [Make target](../Makefile) stops an existing process holding the admin development lock and searches for a free port starting at `ADMIN_PORT` or 3003. Include the actual console origin in the API allowlist.

| Browser setting | Default | Purpose |
|---|---|---|
| `NEXT_PUBLIC_WEB_APP_URL` | `http://localhost:3000` | Member Help and legal links |
| `NEXT_PUBLIC_API_BASE_URL` | `http://localhost:4000/api` | Staff login, verification, safety reports and audit |
| `NEXT_PUBLIC_MEDIA_GRPC_WEB_URL` | `http://localhost:9091` | Media review and private previews |

Set public values before building. Staff sign in at `/auth/login` with username or email, password and a six-digit authenticator code. Use the [identity setup](../docs/IDENTITY.md) to provision the dedicated staff client, assign `admin` or `support` on the API client and enroll the authenticator.

## Review work

An active API staff role and MFA open the redacted timeline. A role alone grants no review duty. The service checks the current [staff grants](../infra/db/migrations/V0001__baseline.sql) for every protected operation. Use the existing controlled database provisioning process for approved duties. A reviewer cannot grant permissions from this console.

| Route | Access and work |
|---|---|
| `/` | Shows permitted destinations. Moderators see independent queue totals and the oldest five pending uploads. |
| `/moderation` | The `moderation` duty permits ordinary media review. Search across matching uploads, page by 100 and run checks in batches of up to 20. |
| `/verifications` | The `assignment` duty allows a supervisor to select an active case reference and assign it to another verifier by username. The `verification` duty permits searching assigned requests and opening the active case’s cleared evidence. The server filters before paging. |
| `/safety` | A `safety_lead` can assign or transfer an open case to another responder by username. A responder with the `safety` duty sees only their assigned cases. Staff with both duties switch between separate queues. |
| `/audit` | Staff can inspect a redacted timeline with independent pages of 100 per section. A manual badge change through the API requires the separate `badge` duty. |

Grant both verification duties only when explicitly approved. Never assign a case to its applicant or to the assigning supervisor. To transfer a case, refresh its current assignment and choose a different verifier. Changing staff role removes grants. Removing verification access clears assignments. New previews and decisions require fresh permission. Direct links already issued expire within 60 seconds.

Open each cleared file in an active case. For video, play the clip and confirm review after playback advances. A load event or seek alone cannot confirm it. Expired or failed previews need a fresh check. A supervisor cannot view private documents through the assignment list.

Safety queues place threats and private information disclosures first. The assignment list omits the reported ID, report text and reporter identity. Only the assigned responder can open the private report. Each opening is audited. Treat the report as unverified and potentially identifying. Do not copy it, forward it or follow links in it.

Open the case, choose a decision and review the reference before confirming. Escalation releases the case for assignment to a different responder. Resolved, referred, duplicate and insufficient information close the case. If the result is uncertain, check the refreshed queue before taking another action. Member receipts omit staff identities and private text.

Treat these bounds as limits on what the screen can show. See [review requirements](../docs/brd/trust-operations.md) and [moderation checks](../docs/SEARCH_MODERATION.md).

## Check changes

```bash
corepack pnpm --filter @illamhelp/admin lint
corepack pnpm --filter @illamhelp/admin typecheck
corepack pnpm --filter @illamhelp/admin test
corepack pnpm --filter @illamhelp/admin build
make ui-install
make ui-test-admin
```

Vitest covers client and session behavior. Install Chromium once. The [Playwright guide](../tests/playwright/README.md) describes temporary staff fixtures, browser settings and the separate desktop and compact display checks.
