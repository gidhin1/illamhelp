#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ROOT_DIR}/.env"
CONTAINER_NAME="illamhelp-keycloak"
# Never take an arbitrary environment's container name as a provisioning target.
if [[ "$#" == 1 && "$1" == --lite ]]; then
  if [[ -n "${ILLAMHELP_STAFF_FIXTURE_ID:-}" || -n "${DOCKER_HOST:-}" ||
        "$(docker context inspect --format '{{(index .Endpoints "docker").Host}}')" != unix://* ]]; then
    echo "Expected a local lightweight project." >&2
    exit 1
  fi
  CONTAINER_NAME="$(docker inspect --type container -f '{{.Id}}' illamhelp-lite-keycloak)"
  labels='{{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "com.docker.compose.service"}}'
  if [[ ! "$CONTAINER_NAME" =~ ^[0-9a-f]{64}$ ||
        "$(docker inspect --type container -f "$labels" "$CONTAINER_NAME")" != "illamhelp-lite keycloak" ]]; then
    echo "Expected the lightweight Keycloak container." >&2
    exit 1
  fi
  # Match the lightweight Compose and API settings, even on a direct retry.
  unset KEYCLOAK_REALM KEYCLOAK_CLIENT_ID KEYCLOAK_CLIENT_SECRET KEYCLOAK_SERVICE_SECRET
elif [[ "$#" != 0 ]]; then
  echo "Usage: keycloak-dev-bootstrap.sh [--lite]" >&2
  exit 1
elif [[ -n "${ILLAMHELP_STAFF_FIXTURE_ID:-}" ]]; then
  if [[ ! "$ILLAMHELP_STAFF_FIXTURE_ID" =~ ^[0-9a-f]{64}$ ]] ||
     [[ "$(docker inspect --type container -f '{{.HostConfig.AutoRemove}} {{index .Config.Labels "illamhelp.fixture"}}' "$ILLAMHELP_STAFF_FIXTURE_ID")" != "true staff-renewal" ]]; then
    echo "Expected a disposable staff renewal container." >&2
    exit 1
  fi
  CONTAINER_NAME="$ILLAMHELP_STAFF_FIXTURE_ID"
  : "${KEYCLOAK_SERVICE_SECRET:?The disposable fixture requires an in-memory identity secret}"
fi

read_env_value() {
  local key="$1"
  local file="$2"
  local raw
  raw="$(grep -E "^${key}=" "${file}" | tail -n1 | cut -d= -f2- || true)"
  raw="${raw%$'\r'}"

  if [[ "${raw}" =~ ^\".*\"$ ]]; then
    raw="${raw:1:${#raw}-2}"
  elif [[ "${raw}" =~ ^\'.*\'$ ]]; then
    raw="${raw:1:${#raw}-2}"
  fi

  printf "%s" "${raw}"
}

get_client_internal_id() {
  local realm="$1"
  local client_id="$2"
  local clients_json
  clients_json="$(
    docker exec "${CONTAINER_NAME}" /opt/keycloak/bin/kcadm.sh get clients \
      -r "${realm}" \
      -q "clientId=${client_id}" \
      --fields "id,clientId" 2>/dev/null || true
  )"

  echo "${clients_json}" |
    sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' |
    head -n1
}

ensure_client_role() {
  local realm="$1"
  local client_internal_id="$2"
  local role_name="$3"

  if docker exec "${CONTAINER_NAME}" /opt/keycloak/bin/kcadm.sh get "clients/${client_internal_id}/roles/${role_name}" \
    -r "${realm}" >/dev/null 2>&1; then
    return 0
  fi

  docker exec "${CONTAINER_NAME}" /opt/keycloak/bin/kcadm.sh create "clients/${client_internal_id}/roles" \
    -r "${realm}" \
    -s name="${role_name}" \
    -s "description=IllamHelp application role: ${role_name}" >/dev/null
}

if [[ "$(docker inspect -f '{{.State.Running}}' "${CONTAINER_NAME}" 2>/dev/null || true)" != "true" ]]; then
  echo "The selected Keycloak container is stopped. Start it in its own Compose project."
  exit 1
fi

KEYCLOAK_REALM="${KEYCLOAK_REALM:-}"
if [[ -z "${KEYCLOAK_REALM}" && -f "${ENV_FILE}" ]]; then
  KEYCLOAK_REALM="$(read_env_value "KEYCLOAK_REALM" "${ENV_FILE}")"
fi
KEYCLOAK_REALM="${KEYCLOAK_REALM:-illamhelp}"

KEYCLOAK_CLIENT_ID="${KEYCLOAK_CLIENT_ID:-}"
if [[ -z "${KEYCLOAK_CLIENT_ID}" && -f "${ENV_FILE}" ]]; then
  KEYCLOAK_CLIENT_ID="$(read_env_value "KEYCLOAK_CLIENT_ID" "${ENV_FILE}")"
fi
KEYCLOAK_CLIENT_ID="${KEYCLOAK_CLIENT_ID:-illamhelp-api}"

KEYCLOAK_CLIENT_SECRET="${KEYCLOAK_CLIENT_SECRET:-}"
if [[ -z "${KEYCLOAK_CLIENT_SECRET}" && -f "${ENV_FILE}" ]]; then
  KEYCLOAK_CLIENT_SECRET="$(read_env_value "KEYCLOAK_CLIENT_SECRET" "${ENV_FILE}")"
fi

KEYCLOAK_ADMIN_USER="$(docker exec "${CONTAINER_NAME}" printenv KC_BOOTSTRAP_ADMIN_USERNAME 2>/dev/null ||
  docker exec "${CONTAINER_NAME}" printenv KEYCLOAK_ADMIN 2>/dev/null || true)"
KEYCLOAK_ADMIN_PASSWORD="$(docker exec "${CONTAINER_NAME}" printenv KC_BOOTSTRAP_ADMIN_PASSWORD 2>/dev/null ||
  docker exec "${CONTAINER_NAME}" printenv KEYCLOAK_ADMIN_PASSWORD 2>/dev/null || true)"

if [[ -z "${KEYCLOAK_ADMIN_USER}" || -z "${KEYCLOAK_ADMIN_PASSWORD}" ]]; then
  echo "Bootstrap admin credentials are missing in the running Keycloak container."
  echo "Check the selected project's bootstrap settings. Preserve the container and its data."
  exit 1
fi

echo "Waiting for Keycloak admin API..."
for _ in {1..45}; do
  if docker exec "${CONTAINER_NAME}" /opt/keycloak/bin/kcadm.sh config credentials \
    --server "http://localhost:8080" \
    --realm "master" \
    --user "${KEYCLOAK_ADMIN_USER}" \
    --password "${KEYCLOAK_ADMIN_PASSWORD}" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

if ! docker exec "${CONTAINER_NAME}" /opt/keycloak/bin/kcadm.sh config credentials \
  --server "http://localhost:8080" \
  --realm "master" \
  --user "${KEYCLOAK_ADMIN_USER}" \
  --password "${KEYCLOAK_ADMIN_PASSWORD}" >/dev/null 2>&1; then
  echo "Failed to authenticate to Keycloak admin API."
  exit 1
fi

echo "Ensuring master admin client 'admin-cli'..."
ADMIN_CLI_INTERNAL_ID="$(get_client_internal_id "master" "admin-cli")"
if [[ -z "${ADMIN_CLI_INTERNAL_ID}" ]]; then
  docker exec "${CONTAINER_NAME}" /opt/keycloak/bin/kcadm.sh create clients \
    -r "master" \
    -s clientId="admin-cli" \
    -s protocol=openid-connect \
    -s enabled=true \
    -s publicClient=true \
    -s directAccessGrantsEnabled=true \
    -s standardFlowEnabled=false \
    -s serviceAccountsEnabled=false >/dev/null
  ADMIN_CLI_INTERNAL_ID="$(get_client_internal_id "master" "admin-cli")"
fi

if [[ -z "${ADMIN_CLI_INTERNAL_ID}" ]]; then
  echo "Failed to resolve admin-cli client in master realm."
  exit 1
fi

docker exec "${CONTAINER_NAME}" /opt/keycloak/bin/kcadm.sh update "clients/${ADMIN_CLI_INTERNAL_ID}" \
  -r "master" \
  -s clientId="admin-cli" \
  -s protocol=openid-connect \
  -s enabled=true \
  -s publicClient=true \
  -s directAccessGrantsEnabled=true \
  -s standardFlowEnabled=false \
  -s serviceAccountsEnabled=false >/dev/null

echo "Applying local dev realm SSL policy..."
docker exec "${CONTAINER_NAME}" /opt/keycloak/bin/kcadm.sh update realms/master \
  -s sslRequired=NONE >/dev/null

if docker exec "${CONTAINER_NAME}" /opt/keycloak/bin/kcadm.sh get "realms/${KEYCLOAK_REALM}" >/dev/null 2>&1; then
  docker exec "${CONTAINER_NAME}" /opt/keycloak/bin/kcadm.sh update "realms/${KEYCLOAK_REALM}" \
    -s enabled=true \
    -s sslRequired=NONE >/dev/null
else
  docker exec "${CONTAINER_NAME}" /opt/keycloak/bin/kcadm.sh create realms \
    -s realm="${KEYCLOAK_REALM}" \
    -s enabled=true \
    -s sslRequired=NONE >/dev/null
fi

if [[ -z "${ILLAMHELP_STAFF_FIXTURE_ID:-}" ]]; then
  # Development mail stays inside the Compose issuer's network namespace.
  # Disposable staff rehearsals provision their own isolated SMTP receiver.
  docker exec "${CONTAINER_NAME}" /opt/keycloak/bin/kcadm.sh update "realms/${KEYCLOAK_REALM}" \
    -s 'smtpServer={"from":"noreply@example.test","host":"127.0.0.1","port":"1025","ssl":"false","starttls":"false","auth":"false"}' >/dev/null
fi

echo "Ensuring Keycloak client '${KEYCLOAK_CLIENT_ID}' in realm '${KEYCLOAK_REALM}'..."
CLIENT_INTERNAL_ID="$(get_client_internal_id "${KEYCLOAK_REALM}" "${KEYCLOAK_CLIENT_ID}")"
if [[ -z "${CLIENT_INTERNAL_ID}" ]]; then
  docker exec "${CONTAINER_NAME}" /opt/keycloak/bin/kcadm.sh create clients \
    -r "${KEYCLOAK_REALM}" \
    -s clientId="${KEYCLOAK_CLIENT_ID}" \
    -s protocol=openid-connect \
    -s enabled=true \
    -s publicClient=true \
    -s directAccessGrantsEnabled=true \
    -s standardFlowEnabled=true \
    -s serviceAccountsEnabled=false >/dev/null
  CLIENT_INTERNAL_ID="$(get_client_internal_id "${KEYCLOAK_REALM}" "${KEYCLOAK_CLIENT_ID}")"
fi

if [[ -z "${CLIENT_INTERNAL_ID}" ]]; then
  echo "Failed to resolve Keycloak client '${KEYCLOAK_CLIENT_ID}'."
  exit 1
fi

docker exec "${CONTAINER_NAME}" /opt/keycloak/bin/kcadm.sh update "clients/${CLIENT_INTERNAL_ID}" \
  -r "${KEYCLOAK_REALM}" \
  -s clientId="${KEYCLOAK_CLIENT_ID}" \
  -s protocol=openid-connect \
  -s enabled=true \
  -s publicClient=true \
  -s directAccessGrantsEnabled=true \
  -s standardFlowEnabled=true \
  -s serviceAccountsEnabled=false >/dev/null

echo "Ensuring application client roles for '${KEYCLOAK_CLIENT_ID}'..."
for role_name in both seeker provider admin support; do
  ensure_client_role "${KEYCLOAK_REALM}" "${CLIENT_INTERNAL_ID}" "${role_name}"
done

echo "Keycloak dev bootstrap complete (realms: master, ${KEYCLOAK_REALM}; sslRequired=NONE, role client=${KEYCLOAK_CLIENT_ID})."

docker exec -i "${CONTAINER_NAME}" /bin/bash -s -- "${KEYCLOAK_REALM}" < "${ROOT_DIR}/charts/illamhelp-local-infra/files/configure-staff.sh"

export KEYCLOAK_SERVICE_SECRET
if [[ -z "${ILLAMHELP_STAFF_FIXTURE_ID:-}" ]]; then
  KEYCLOAK_SERVICE_SECRET="$(read_env_value KEYCLOAK_SERVICE_SECRET "$ENV_FILE")"
fi
docker exec -i -e KEYCLOAK_SERVICE_SECRET "$CONTAINER_NAME" /bin/bash -s -- "$KEYCLOAK_REALM" "$KEYCLOAK_CLIENT_ID" < "$ROOT_DIR/charts/illamhelp-local-infra/files/configure-identity-service.sh"
