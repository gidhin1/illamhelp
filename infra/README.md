# Local infrastructure

Use [Docker Compose](docker-compose.yml) for source development and [kind and Helm](kubernetes.md) for deployment checks. Run commands from the repository root. See the [quick start](../README.md#start-locally) for application commands.

## Configure local services

Run `make init-env` once. Complete the ignored `.env` with the names from [.env.example](../.env.example). Keep independent secrets for each service and for bootstrap and application access.

| Area | Settings and checks |
| --- | --- |
| Database and private fields | Set `POSTGRES_USER`, `POSTGRES_PASSWORD` and `POSTGRES_DB`. For Compose, set `DATABASE_URL` to a JDBC address such as `jdbc:postgresql://localhost:5432/illamhelp` using the selected database name. Keep `PROFILE_PII_ENCRYPTION_KEY` stable for the same data. |
| Redis and NATS | Set `REDIS_PASSWORD`, `NATS_USER` and `NATS_PASSWORD`. Check that the API URLs reach these services. Use a dedicated Redis for tests. |
| Storage | The Compose service named `minio` runs Silo. The initializer provisions the buckets and the API account. Set `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD`, `MEDIA_ACCESS_KEY` and `MEDIA_SECRET_KEY`. Keep the last two distinct from the root credentials. |
| Keycloak | Set `KEYCLOAK_ADMIN`, `KEYCLOAK_ADMIN_PASSWORD` and an independent `KEYCLOAK_SERVICE_SECRET`. Local bootstrap configures the application realm, [hosted login wording](../docs/IDENTITY.md#hosted-login-wording), API roles, staff client and scoped identity client. Compose mounts the same English resources as the infrastructure chart. |
| Search | Set `OPENSEARCH_INITIAL_ADMIN_PASSWORD` to a strong password with upper and lower case, digits and a special character. Preflight requires this bootstrap setting even for core startup. The template uses PostgreSQL. To enable the optional index, first provision a scoped account and set `OPENSEARCH_USERNAME`, `OPENSEARCH_PASSWORD` and `OPENSEARCH_ENABLED=true`. The local container checks its own health independently of application credentials. |
| Media safety | The local launcher defaults to Compose ClamAV at `127.0.0.1:3310`. Override `CLAMAV_HOST` and `CLAMAV_PORT` only for a trusted private scanner. For video, install FFmpeg and ffprobe on the host PATH or set `VIDEO_FFMPEG_EXECUTABLE` and `VIDEO_FFPROBE_EXECUTABLE` to absolute paths. An explicitly empty setting disables that tool. See [screening tools and image targets](../docs/SEARCH_MODERATION.md#scanner-configuration). |

Run `make backend-preflight` before starting. The [API launcher](../scripts/run-api.py) reads settings declared in [application.yml](../api-java/src/main/resources/application.yml) and excludes bootstrap credentials. Existing process values take precedence over the local file. Test the [single schema baseline](db/README.md) on a fresh, isolated database.

`make init-env` preserves an existing file. If preflight reports missing names, compare the key names with the template. Restore the intended credentials for an existing environment. For a new environment use the template's media account name and generate independent secrets for the media and identity clients. Avoid copying bootstrap passwords into either field.

## Lightweight local services

Use a local Docker context with `DOCKER_HOST` unset. Keep the original project stopped while using the same ports. Check `make backend-preflight` and fill missing entries in the ignored `.env` without changing existing secrets. The API needs its own `KEYCLOAK_SERVICE_SECRET`, `MEDIA_ACCESS_KEY` and `MEDIA_SECRET_KEY`. Keep these stable and independent from bootstrap credentials. The lightweight project uses the file's credentials and actual loopback port bindings. Other projects' exported credentials and API URLs are ignored.

1. On first use, run `make prepare-lite`. It checks for existing containers and volumes before provisioning the separate `illamhelp-lite` project. It leaves the default project alone.
2. Run `make backend-lite` for each session, then `make health`. Starting existing containers does not rebuild the issuer or rewrite its credentials. Avoid running another backend on these ports.
3. Stop the foreground API before `make dev-lite-stop`. This preserves containers and volumes, and leaves the issuer and its in-memory mail inbox running. The scanner can take 30 seconds to stop.

If first setup was interrupted, inspect the project before retrying. Run these from the repository root in a local shell with the same settings as first setup.

```sh
lite() {
  env -i PATH="$PATH" HOME="$HOME" DOCKER_CONTEXT="${DOCKER_CONTEXT:-}" DOCKER_CONFIG="${DOCKER_CONFIG:-$HOME/.docker}" \
    docker compose --project-name illamhelp-lite --env-file .env \
    -f infra/docker-compose.yml -f infra/docker-compose.lite.yml "$@"
}
lite ps -a
```

Only for a known, newly created project with unchanged credentials, resume from the first unfinished step. Skip completed steps. If ownership or credentials are uncertain, stop and recover the original settings first.

```sh
lite up --no-recreate --wait --wait-timeout 300 postgres redis minio nats opa media-grpc-web clamav keycloak mailpit
lite up --no-deps --no-recreate --exit-code-from minio-init minio-init
bash scripts/keycloak-dev-bootstrap.sh --lite
```

## Service sets

| Command | Services and default host ports |
| --- | --- |
| `make up-core` | PostgreSQL 5432, Redis 6379, Silo 9000 and 9001, storage initializer, NATS 4222 and monitoring 8222, Keycloak 8080, Mailpit 8025, OPA 8181, Envoy gRPC-Web 9091 and ClamAV 3310 |
| `make up` | Core plus OpenSearch 9200 and 9600 |
| `make api-dev` | Spring Boot in the foreground on 4000 after infrastructure is ready |

Compose publishes these ports on loopback. Changing the storage port requires matching `MINIO_HOST_PORT` and `MINIO_ENDPOINT`. The database, object store and message broker have named volumes. Compose Keycloak has **no persistent realm volume**. Avoid `make up-auth` for a routine restart because it force-recreates that container. Local Keycloak bootstrap relaxes HTTPS requirements for development only.

### Confirm a test email

`make up`, `make up-core` and `make up-auth` start Mailpit with Keycloak. SMTP listens on `127.0.0.1:1025` inside their shared container network namespace. Only the inbox is published on host loopback. No additional environment settings are needed for local mail.

Use a unique synthetic address for each registration. Open [Mailpit](http://127.0.0.1:8025) on the development machine, select the matching message, open the link and confirm the address on [local Keycloak](http://localhost:8080). Return to the app and sign in. Keep the inbox and action links private. They can grant access to local test accounts. Never forward the inbox to a shared network.

## Diagnose and restart

- Before uploading, run `docker compose --project-name illamhelp --env-file .env -f infra/docker-compose.yml ps clamav` and wait for `healthy`. The first signature download can take several minutes. Core startup can continue if the scanner fails. Leave affected uploads private, restore the scanner and let the worker retry. API readiness alone does not establish that media can be reviewed.
- For a port conflict, check `make health` and inspect the listener first. On macOS use `lsof -nP -iTCP:4000 -sTCP:LISTEN`. Reuse a healthy instance of the intended API. Starting a second copy on that port will fail.
- Inspect container status with the command below. A successful one-shot storage initializer exits with status zero. Use `make logs` for service errors. Keep raw logs and environment values private.
- For a local realm or client mismatch, verify the configured URL, realm and credentials, then run `make keycloak-bootstrap` against the intended local container. Hosted identity configuration has [separate checks](../docs/IDENTITY.md#release-checks).
- If Docker is short on memory, use core services. Compose exposes `OPENSEARCH_JAVA_OPTS` for the full stack. The current manifest sets no fixed ClamAV architecture.

```sh
docker compose --project-name illamhelp --env-file .env -f infra/docker-compose.yml ps -a
```

For a routine shutdown use [Compose stop](../README.md#stop-without-deleting-data). Start the same service set again with `make up-core` or `make up`. Volume removal needs separate authorization.

## Release checks

The packaged API omits Swagger UI and the OpenAPI generator. Before public deployment, repeat the [documentation exposure checks](../api-java/src/test/java/com/illamhelp/api/DocumentationExposureHttpTest.java) through the staging ingress as an anonymous visitor and a member. Confirm that no route or redirect exposes documentation. Check the [pinned image exceptions](trivy-image-exceptions.txt) against the exact build. The [publication check](../scripts/check_release_exceptions.py) requires the exact checked-out policy with no entries. Resolve all outstanding image exceptions and high and critical findings before release. Record evidence in the [release register](../docs/brd/acceptance.md#release-register).
