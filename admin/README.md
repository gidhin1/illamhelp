# Admin Portal

Next.js operations console for IllamHelp staff with `admin` and `support` roles.

## Tech Stack

- **Framework**: Next.js 16 (App Router, Turbopack)
- **UI**: MUI components from the shared `@illamhelp/ui-web` package and `@illamhelp/ui-tokens`
- **Data tables**: `@tanstack/react-table` for high-volume operational views
- **Navigation**: Responsive sidebar (desktop) + bottom tab bar (mobile)
- **Theme**: Purple-Blue brand (`#6A5ACD`)

## Start

```bash
make dev-admin
```

Default URL: `http://localhost:3003`

### Environment Overrides

```bash
# Custom port
ADMIN_PORT=3010 make dev-admin

# Custom API base
NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api make dev-admin
```

When the API has an explicit CORS allowlist, include the admin origin in `CORS_ORIGINS`.

## Pages

| Route | Description |
|-------|-------------|
| `/` | Dashboard with KPI cards for pending workflows |
| `/moderation` | Review job/profile media, inspect scanner evidence and decide owner appeals |
| `/verifications` | Identity verification review and approval |
| `/audit` | Consent and audit event log viewer |

## Access Control

Staff sign in with their username or email, password and six-digit authenticator code. Enroll the account’s authenticator in Keycloak before first use. Grant `admin` or `support` on the IllamHelp API client and provision the dedicated `illamhelp-staff` client with the existing identity bootstrap. The API checks the issuing client, audience and current application role on protected requests.

## Build

```bash
pnpm --filter @illamhelp/admin build
```

## Lint

```bash
pnpm --filter @illamhelp/admin lint
```

## E2E Tests (Playwright)

From repo root:

```bash
make ui-install       # Install Chromium (first time)
make ui-test-admin    # Run admin E2E suite
```

See `tests/playwright/README.md` for environment overrides and debug options.
