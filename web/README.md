# Web App

Next.js user-facing web application for IllamHelp seekers and providers.

## Tech Stack

- **Framework**: Next.js 16 (App Router, Turbopack)
- **UI**: MUI components from the shared `@illamhelp/ui-web` package and `@illamhelp/ui-tokens`
- **Data tables**: `@tanstack/react-table` for high-volume tabular views
- **Typography**: Inter (body), Space Grotosk (display)
- **Theme**: Purple-Blue brand (`#6A5ACD`)

## Start

```bash
make dev-web
```

Default URL: `http://localhost:3001`

### Environment Overrides

```bash
# Custom port
make dev-web WEB_PORT=3000

# Custom API base
NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api make dev-web
```

If the selected port is busy, `make dev-web` auto-picks the next free port.
If a stale Next.js lock file exists, it is removed automatically.

## Pages

| Route | Description |
|-------|-------------|
| `/` | Signed-out landing page or member home |
| `/auth/login`, `/auth/register`, `/auth/onboarding` | Member sign-in, registration and onboarding |
| `/jobs/discover`, `/jobs/[id]` | Search open jobs, read one listing and apply |
| `/jobs/posted`, `/jobs/applications`, `/jobs/assigned` | Manage personal work and booking actions |
| `/connections`, `/consent` | Find people, respond to invitations and manage contact sharing |
| `/profile`, `/profile/[userId]`, `/verification` | Manage a profile and media, view another member or submit private documents |
| `/notifications`, `/settings`, `/delete-account` | Alerts, preferences and account deletion |

## Sessions and media

The hosted login uses the web server to exchange Keycloak codes and renew sessions. Google and Facebook appear when configured. Member media uses the shared gRPC-Web client to obtain upload and playback URLs. The browser transfers file bytes directly to storage. [Authentication setup](../docs/SOCIAL_LOGIN_PLAN.md) · [Media and access rules](../docs/ARCHITECTURE.md#who-can-see-a-result)

## Build

```bash
pnpm --filter @illamhelp/web build
```

## Lint

```bash
pnpm --filter @illamhelp/web lint
```

## E2E Tests (Playwright)

From repo root:

```bash
make ui-install      # Install Chromium (first time)
make ui-test-web     # Run web E2E suite
```

See `tests/playwright/README.md` for environment overrides and debug options.
