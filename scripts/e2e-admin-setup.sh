#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ROOT_DIR}/.env"
STATE_DIR="${ROOT_DIR}/.cache"
STATE_FILE="${E2E_ADMIN_STATE_FILE:-${STATE_DIR}/e2e-admin-state.env}"
CONTAINER_NAME="${KEYCLOAK_CONTAINER_NAME:-illamhelp-keycloak}"

if [[ "${1:-}" == "--run" && ( "$#" -lt 2 || "${ILLAMHELP_STAFF_FIXTURE_ID:-}" != "$CONTAINER_NAME" ) ]]; then
  echo "Expected a staff fixture and a test command." >&2
  exit 1
fi

mkdir -p "${STATE_DIR}"

read_env_value() {
  local key="$1"
  local file="$2"
  if [[ ! -f "${file}" ]]; then
    return 0
  fi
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

upsert_env_value() {
  local key="$1"
  local value="$2"
  local file="$3"
  local tmp_file

  tmp_file="$(mktemp)"
  if [[ -f "${file}" ]]; then
    awk -v k="${key}" -v v="${value}" '
      BEGIN { updated = 0 }
      $0 ~ ("^" k "=") { print k "=" v; updated = 1; next }
      { print }
      END { if (!updated) print k "=" v }
    ' "${file}" >"${tmp_file}"
  else
    printf "%s=%s\n" "${key}" "${value}" >"${tmp_file}"
  fi
  mv "${tmp_file}" "${file}"
}

kc() {
  docker exec "${CONTAINER_NAME}" /opt/keycloak/bin/kcadm.sh "$@"
}

if [[ "$(docker inspect -f '{{.State.Running}}' "${CONTAINER_NAME}" 2>/dev/null || true)" != "true" ]]; then
  echo "${CONTAINER_NAME} is not running. Start it with: make up-auth"
  exit 1
fi

KEYCLOAK_REALM="${KEYCLOAK_REALM:-$(read_env_value "KEYCLOAK_REALM" "${ENV_FILE}")}"
KEYCLOAK_REALM="${KEYCLOAK_REALM:-illamhelp}"
KEYCLOAK_CLIENT_ID="${KEYCLOAK_CLIENT_ID:-$(read_env_value "KEYCLOAK_CLIENT_ID" "${ENV_FILE}")}"
KEYCLOAK_CLIENT_ID="${KEYCLOAK_CLIENT_ID:-illamhelp-api}"

KEYCLOAK_ADMIN_USER="$(docker exec "${CONTAINER_NAME}" printenv KC_BOOTSTRAP_ADMIN_USERNAME 2>/dev/null ||
  docker exec "${CONTAINER_NAME}" printenv KEYCLOAK_ADMIN 2>/dev/null || true)"
KEYCLOAK_ADMIN_PASSWORD="$(docker exec "${CONTAINER_NAME}" printenv KC_BOOTSTRAP_ADMIN_PASSWORD 2>/dev/null ||
  docker exec "${CONTAINER_NAME}" printenv KEYCLOAK_ADMIN_PASSWORD 2>/dev/null || true)"

if [[ -z "${KEYCLOAK_ADMIN_USER}" || -z "${KEYCLOAK_ADMIN_PASSWORD}" ]]; then
  echo "KEYCLOAK_ADMIN / KEYCLOAK_ADMIN_PASSWORD are missing in ${CONTAINER_NAME}."
  exit 1
fi

for _ in {1..45}; do
  if kc config credentials \
    --server "http://localhost:8080" \
    --realm "master" \
    --user "${KEYCLOAK_ADMIN_USER}" \
    --password "${KEYCLOAK_ADMIN_PASSWORD}" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

if ! kc config credentials \
  --server "http://localhost:8080" \
  --realm "master" \
  --user "${KEYCLOAK_ADMIN_USER}" \
  --password "${KEYCLOAK_ADMIN_PASSWORD}" >/dev/null 2>&1; then
  echo "Failed to authenticate against Keycloak admin API."
  exit 1
fi

username="ops_admin_$(printf '%s' "${RANDOM}$(date +%s%N)" | tr -dc 'a-z0-9' | tail -c 10)"
password="Adm!$(printf '%s' "${RANDOM}$(date +%s%N)" | tr -dc '0-9' | tail -c 8)aZ"

email="${username}@illamhelp-e2e.local"

export E2E_ADMIN_OTP_SECRET
E2E_ADMIN_OTP_SECRET="$(openssl rand -hex 24)"
node -e '
  const [username,email] = process.argv.slice(1);
  process.stdout.write(JSON.stringify({username,email,emailVerified:true,enabled:true,firstName:"E2E",lastName:"Admin",
    credentials:[{type:"otp",userLabel:"E2E authenticator",
      secretData: JSON.stringify({value:process.env.E2E_ADMIN_OTP_SECRET}),
      credentialData: JSON.stringify({subType:"totp",digits:6,period:30,algorithm:"HmacSHA1",counter:0})}]}));
' "${username}" "${email}" | docker exec -i "${CONTAINER_NAME}" /opt/keycloak/bin/kcadm.sh create users -r "${KEYCLOAK_REALM}" -f - >/dev/null

kc set-password \
  -r "${KEYCLOAK_REALM}" \
  --username "${username}" \
  --new-password "${password}" >/dev/null

kc add-roles -r "${KEYCLOAK_REALM}" --uusername "${username}" --cclientid "${KEYCLOAK_CLIENT_ID}" --rolename "admin" >/dev/null

umask 077
cat >"${STATE_FILE}" <<EOF
E2E_ADMIN_CREATED_USERNAME=${username}
E2E_ADMIN_CREATED_REALM=${KEYCLOAK_REALM}
EOF

if [[ "${1:-}" == "--run" ]]; then
  shift
  export E2E_ADMIN_USERNAME="$username" E2E_ADMIN_PASSWORD="$password"
  exec "$@"
fi

upsert_env_value "E2E_ADMIN_OTP_SECRET" "${E2E_ADMIN_OTP_SECRET}" "${ENV_FILE}"
upsert_env_value "E2E_ADMIN_USERNAME" "${username}" "${ENV_FILE}"
upsert_env_value "E2E_ADMIN_PASSWORD" "${password}" "${ENV_FILE}"

echo "E2E admin account prepared: ${username}"
echo "Updated env file: ${ENV_FILE}"
