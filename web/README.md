# IllamHelp member web

The Next.js App Router serves the public site and signed-in member workspace. Desktop and compact layouts share [MUI components](../packages/ui-web/README.md) and [design tokens](../packages/ui-tokens/README.md). See the [screen matrix](../docs/brd/screens.md) for individual routes, controls and failure states.

## Run locally

Complete [workspace setup](../README.md) first. Run commands from the repository root. Start `make backend-start` in a separate terminal if the local API is down, then run `make dev-web`.

Open the reported address, normally `http://127.0.0.1:3001`. To choose the starting port, run `make dev-web WEB_PORT=3010`. The [Make target](../Makefile) stops an existing process holding this app’s development lock and searches for a free port. The package’s standalone dev and start scripts default to port 3000.

## Connections and identity

- The browser uses `NEXT_PUBLIC_API_BASE_URL` (default `http://localhost:4000/api`) and `NEXT_PUBLIC_MEDIA_GRPC_WEB_URL` (default `http://localhost:9091`). Set public values before building. The selected origin must match the API’s allowed origins and any registered sign-in callback.
- Username or email and password remain available. [Hosted sign-in](src/lib/server/member-auth.ts) requires server-only `WEB_AUTH_ORIGIN`, `WEB_AUTH_ISSUER`, `WEB_AUTH_CLIENT_SECRET` and `WEB_AUTH_REDIS_URL`. Hosted sessions use Redis and forward authenticated requests through `/api/member`. Direct password registration still calls the API separately.
- Enable Google, Facebook or reset individually only after configuring the issuer and return flow. See [identity setup](../docs/IDENTITY.md) for the remaining checks. Keep `NEXT_PUBLIC_E2E_ANALYTICS_CONSENT` restricted to test runs.
- The [media client](src/lib/media-client.ts) requests upload and read links through gRPC-Web. File bytes move between the browser and object storage. Check [media access](../docs/ARCHITECTURE.md#who-can-see-a-result) and [search and moderation](../docs/SEARCH_MODERATION.md) when diagnosing missing or restricted results.

## Check changes

```bash
corepack pnpm --filter @illamhelp/web lint
corepack pnpm --filter @illamhelp/web typecheck
corepack pnpm --filter @illamhelp/web test
corepack pnpm --filter @illamhelp/web build
make ui-install
make ui-test-web
```

The package test runs Vitest with coverage. Install Chromium once with `make ui-install`. The optional [populated list checks](../docs/SCALING.md#rehearsals) also require a designated member, a peer and WebKit for the compact layout. The [Playwright guide](../tests/playwright/README.md) covers the member suite, cross-browser checks and signed-in fixtures. Use the [screen cases](../docs/qa/cases/screens.md) for checks beyond the automated flows.
