# IllamHelp

IllamHelp is a pre-production household-services marketplace for India. Members can post jobs, apply for work, find local workers and control who sees their contact details. Staff handle verification and media review in a separate web console.

The [business requirements document](BUSINESS_REQUIREMENTS.md) maps current behavior, open requirements, operating standards and release checks across all clients and services.

The [master test plan](TEST_PLAN.md) links test designs, [requirements traceability](docs/qa/traceability.csv), [standards coverage](docs/qa/standards.csv), fixtures and execution templates. Run `python3 -B scripts/qa_catalogue.py --check` to validate these mappings.

[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/gidhin1/illamhelp)

## Start locally

Run commands from the repository root. Use JDK 21, Maven, Node.js 24 with Corepack, Python 3, Make and Docker with Compose. On macOS, start the Docker daemon and check that your terminal uses the intended Java and Node installations. The workspace pins pnpm in [package.json](package.json).

```sh
make doctor
make init-env
```

Fill in the local `.env` using the [infrastructure checklist](infra/README.md#configure-local-services). Keep credentials out of Git. Then install workspace dependencies and start the backend in one terminal.

```sh
make deps
make backend-start
```

Wait for the API to start. Run `make health` in another terminal. Launch each client you need in a separate terminal.

| Surface | Command | Default development address |
| --- | --- | --- |
| [Spring Boot API](api-java/README.md) with core services | `make backend-start` | [Readiness](http://localhost:4000/api/health) · [API contracts](docs/brd/contracts.md) |
| [Member web](web/README.md) | `make dev-web` | [localhost:3001](http://localhost:3001) |
| [Staff web](admin/README.md) | `NEXT_PUBLIC_WEB_APP_URL=http://localhost:3001 make dev-admin` | [localhost:3003](http://localhost:3003) |
| [Android and iPhone](mobile/README.md) | `make dev-mobile` | Expo prints the development URL. Follow the device networking instructions. |

For local sign-up, use a disposable address and open the confirmation link in [Mailpit](http://127.0.0.1:8025). Then sign in. No member action is available before confirmation. Keep the inbox on loopback. See [identity setup](docs/IDENTITY.md) for hosted email.

The standalone web commands can restart a running Next development server in this checkout and select a free port. Use the address they print. Keep browser origins, hosted sign-in redirects and the API allowlist aligned. The gRPC-Web proxy listens on port 9091.

For a combined session, run `make dev` **instead of** starting the API and member web individually. It runs preflight, Maven tests and workspace tests, starts the full Compose services and launches those two processes. Use `DEV_PROFILE=core make dev` for the smaller service set. Full Compose adds OpenSearch.

Both service sets start ClamAV for uploads. Wait for its health check before testing media or identity verification. Local video review also needs FFmpeg and ffprobe on your PATH. If a safety check is unavailable, affected files stay private. See [local media setup](infra/README.md#configure-local-services).

### Lightweight development on Mac

For signed-out screen work, run `make dev-mobile-ui` with the existing Android and iPhone debug apps. It brings both simulators forward and runs one Metro worker without starting Docker. See [paired simulator setup](mobile/README.md#paired-simulators-on-mac) for device selection, local API access and session persistence.

For API work, use the [isolated lightweight stack](infra/README.md#lightweight-local-services). Run `make prepare-lite` **once** after configuring `.env` and freeing the local ports. It starts a separate project with its own database, accounts and media. Existing development logins and records stay in the original project.

Run `make backend-lite` to start or resume the API. It waits for core services including ClamAV, uses PostgreSQL search and limits Java to two processors and a 512 MiB heap. Normal retention jobs apply inside the lightweight project. Keep OpenSearch, Kubernetes, native builds and full test runs separate.

On a memory-constrained Mac, start `make dev-mobile-ui` first and wait for both apps to render. Then run `make backend-lite` in a second terminal and check `make health`. Keep the existing Metro running. If the API is already up and Metro is stopped, use the live command below.

After `make health` passes, use just the client you need in a second terminal.

| Task | Command |
|---|---|
| Android and iPhone with the local API | `make dev-mobile-live` |
| Member web with the local API | `make dev-web` |
| Staff web with the local API | `make dev-admin` |

Stop the foreground API and client before running `make dev-lite-stop`. This stops the lightweight services except Keycloak and Mailpit, which share networking. Stopping Mailpit clears its in-memory inbox. Docker Desktop can enter Resource Saver when all containers are stopped.

## Verify changes

| Check | Entry point |
| --- | --- |
| Unit and integration checks | `make unit-test` for Maven test and workspace suites. See [automation](docs/qa/automation.md) for isolated dependencies and coverage gates. |
| Browser and API journeys | [Playwright](tests/playwright/README.md) · [Bruno](bruno/README.md). The Expo Web suite needs separate native device checks. |
| Local push checks | Install once per clone with `make install-hooks`. See [local validation](docs/qa/automation.md#local-push-validation) for prerequisites and `make validate-push`. |
| Pull request workflow | `make ci-local` uses act. Select a job with `make ci-local ACT_JOB=quality`. See [CI scope and visibility](docs/qa/automation.md#ci-scope-and-visibility) and [private image publication](infra/kubernetes.md). |
| Deployment rehearsal | Follow the [kind and Helm guide](infra/kubernetes.md). Port forwarding serves member web on 3000. |

## Stop without deleting data

Stop foreground processes in their own terminals. To stop the default Compose services and retain their containers and volumes, run

```sh
docker compose --project-name illamhelp --env-file .env -f infra/docker-compose.yml stop
```

**Destructive commands** include `make down` and `make reset-backend` (local volumes) and `make k8s-down` (kind cluster and data). Never use them to resolve a port conflict or a failed sign-in. `make clean` removes generated files including local Playwright reports. Save required evidence first.

## Project guides

| Topic | Read |
| --- | --- |
| Product and release decisions | [Scope](docs/PROJECT_SCOPE.md) · [Project rules](docs/PROJECT_RULES.md) · [Release gates](docs/brd/acceptance.md) |
| System boundaries | [Architecture](docs/ARCHITECTURE.md) · [Fresh database schema](infra/db/README.md) · [Events and recovery](docs/PROTOBUF_INTERNAL_EVENTS.md) |
| Member and staff access | [Identity and account recovery](docs/IDENTITY.md) · [Contact sharing](docs/PII_CONSENT_POLICY.md) · [Media policy](docs/MEDIA_MODERATION_POLICY.md) |
| Search, screening and capacity | [Search and moderation](docs/SEARCH_MODERATION.md) · [Measured workload](docs/SCALING.md#p16-mixed-member-workload) · [Open qualification work](docs/SCALING.md#open-qualification-work) |
| Design and interaction | [Product intent](PRODUCT.md) · [Design](DESIGN.md) · [UI standard](docs/UI_STANDARD.md) · [Tokens](packages/ui-tokens/README.md) · [Web components](packages/ui-web/README.md) |
