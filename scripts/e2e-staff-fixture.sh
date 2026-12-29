# Shared by setup and cleanup. Pin both targets to container IDs before any mutation.
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ROOT_DIR}/.env"
STATE_FILE="${E2E_ADMIN_STATE_FILE:-${ROOT_DIR}/.cache/e2e-admin-state.env}"
UUID_PATTERN='^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'

read_env_value() {
  local raw
  [[ -f "$2" ]] || return 0
  raw="$(grep -E "^$1=" "$2" | tail -n1 | cut -d= -f2- || true)"
  raw="${raw%$'\r'}"
  if [[ "$raw" =~ ^\".*\"$ || "$raw" =~ ^\'.*\'$ ]]; then
    raw="${raw:1:${#raw}-2}"
  fi
  printf '%s' "$raw"
}

inspect_staff_container() {
  docker inspect --type container -f "$2" "$1"
}

staff_targets() {
  local issuer="${KEYCLOAK_CONTAINER_NAME:-illamhelp-keycloak}" db project
  local disposable='{{.State.Running}} {{.HostConfig.AutoRemove}} {{index .Config.Labels "illamhelp.fixture"}}'
  local compose='{{.State.Running}} {{index .Config.Labels "com.docker.compose.service"}} {{index .Config.Labels "com.docker.compose.project"}}'
  [[ "${DOCKER_HOST:-unix://}" == unix://* &&
     "$(docker context inspect --format '{{(index .Endpoints "docker").Host}}')" == unix://* ]] || return 1

  if [[ -n "${ILLAMHELP_STAFF_FIXTURE_ID:-}" ]]; then
    [[ "$issuer" =~ ^[a-f0-9]{64}$ && "$issuer" == "$ILLAMHELP_STAFF_FIXTURE_ID" && ! -e "$ENV_FILE" &&
       "$(inspect_staff_container "$issuer" "$disposable")" == 'true true staff-renewal' ]] || return 1
    STAFF_ISSUER="$issuer"
  else
    [[ "$issuer" == illamhelp-keycloak ]] || return 1
    STAFF_ISSUER="$(inspect_staff_container "$issuer" '{{.Id}}')" || return 1
    project="$(inspect_staff_container "$STAFF_ISSUER" '{{index .Config.Labels "com.docker.compose.project"}}')" || return 1
    [[ "$project" =~ ^[a-z0-9_-]+$ &&
       "$(inspect_staff_container "$STAFF_ISSUER" "$compose")" == "true keycloak $project" ]] || return 1
  fi
  [[ "$STAFF_ISSUER" =~ ^[a-f0-9]{64}$ &&
     "$(docker port "$STAFF_ISSUER" 8080/tcp)" =~ ^127\.0\.0\.1:[0-9]+$ ]] || return 1

  STAFF_DB_USER=postgres
  if [[ -n "${STAFF_FIXTURE_DB_CONTAINER:-}" ]]; then
    [[ "$STAFF_FIXTURE_DB_CONTAINER" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || return 1
    db="$(inspect_staff_container "$STAFF_FIXTURE_DB_CONTAINER" '{{.Id}}')" || return 1
    [[ "$(inspect_staff_container "$db" '{{.State.Running}} {{.HostConfig.AutoRemove}}')" == 'true true' ]] || return 1
    STAFF_DB_NAME=staff_review_fixture
  elif [[ -n "${STAFF_POSTGRES_ID:-}" ]]; then
    db="$STAFF_POSTGRES_ID"
    [[ -n "${ILLAMHELP_STAFF_FIXTURE_ID:-}" && -z "${P13_DB:-}" && "$db" =~ ^[a-f0-9]{64}$ &&
       "$(inspect_staff_container "$db" "$disposable {{index .Config.Labels \"illamhelp.staff-issuer\"}}")" == "true true staff-renewal $STAFF_ISSUER" ]] || return 1
    STAFF_DB_NAME=postgres
  elif [[ -n "${P13_DB:-}" ]]; then
    db="$P13_DB"
    [[ -n "${ILLAMHELP_STAFF_FIXTURE_ID:-}" && "$db" =~ ^[a-f0-9]{64}$ &&
       "$(inspect_staff_container "$db" "$disposable")" == 'true true workspace-postgres' ]] || return 1
    STAFF_DB_NAME=people_contract
  else
    [[ -z "${ILLAMHELP_STAFF_FIXTURE_ID:-}" ]] || return 1
    db="$(inspect_staff_container illamhelp-postgres '{{.Id}}')" || return 1
    [[ "$(inspect_staff_container "$db" "$compose")" == "true postgres $project" ]] || return 1
    STAFF_DB_USER="$(docker exec "$db" printenv POSTGRES_USER)" || return 1
    STAFF_DB_NAME="$(docker exec "$db" printenv POSTGRES_DB)" || return 1
    [[ "$STAFF_DB_USER" =~ ^[a-zA-Z0-9_-]+$ && "$STAFF_DB_NAME" =~ ^[a-zA-Z0-9_-]+$ ]] || return 1
  fi
  [[ "$db" =~ ^[a-f0-9]{64}$ && "$db" != "$STAFF_ISSUER" &&
     "$(docker port "$db" 5432/tcp)" =~ ^127\.0\.0\.1:[0-9]+$ ]] || return 1
  STAFF_DB="$db"
}

staff_sql() {
  docker exec -i "$STAFF_DB" psql -XqAt -U "$STAFF_DB_USER" -d "$STAFF_DB_NAME" -v ON_ERROR_STOP=1 "$@"
}

kc() {
  docker exec "$STAFF_ISSUER" /opt/keycloak/bin/kcadm.sh "$@"
}

staff_login() {
  docker exec "$STAFF_ISSUER" /bin/bash -ec '
    /opt/keycloak/bin/kcadm.sh config credentials --server http://localhost:8080 --realm master \
      --user "${KC_BOOTSTRAP_ADMIN_USERNAME:-$KEYCLOAK_ADMIN}" \
      --password "${KC_BOOTSTRAP_ADMIN_PASSWORD:-$KEYCLOAK_ADMIN_PASSWORD}"
  ' >/dev/null 2>&1
}
