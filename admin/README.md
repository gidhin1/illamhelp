# IllamHelp staff console

Staff use this Next.js application to review uploads, verify members and audit contact sharing. The [shared MUI components](../packages/ui-web/README.md) follow system appearance. Navigation changes from a sidebar to a bottom bar at compact widths.

## Run locally

Complete [workspace setup](../README.md). From the repository root, run `make backend-start` in a separate terminal if needed. For legal and Help links, use the running member web origin.

```bash
NEXT_PUBLIC_WEB_APP_URL=http://127.0.0.1:3001 make dev-admin
```

Open the reported address, normally `http://127.0.0.1:3003`. The [Make target](../Makefile) stops an existing process holding the admin development lock and searches for a free port starting at `ADMIN_PORT` or 3003. Include the actual console origin in the API allowlist.

| Browser setting | Default | Purpose |
|---|---|---|
| `NEXT_PUBLIC_WEB_APP_URL` | `http://localhost:3000` | Member Help and legal links |
| `NEXT_PUBLIC_API_BASE_URL` | `http://localhost:4000/api` | Staff login, verification and audit |
| `NEXT_PUBLIC_MEDIA_GRPC_WEB_URL` | `http://localhost:9091` | Media review and private previews |

Set public values before building. Staff sign in at `/auth/login` with username or email, password and a six-digit authenticator code. Use the [identity setup](../docs/IDENTITY.md) to provision the dedicated staff client, assign `admin` or `support` on the API client and enroll the authenticator.

## Review work

| Route | Scope |
|---|---|
| `/` | Dashboard counts derive from up to 100 queue items. The preview shows up to five pending uploads. |
| `/moderation` | Search and filter up to 100 matching uploads, run pending checks in batches of 20 and review evidence, appeals and decisions. |
| `/verifications` | Load up to 100 requests at a time. Search and sorting operate on loaded results. Private documents stay separate from public media. |
| `/audit` | Find a public member ID and inspect requests, grants and audit events. The timeline request specifies a limit of 100. |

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
