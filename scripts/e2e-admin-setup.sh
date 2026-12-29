#!/bin/bash
set +x
set -euo pipefail
umask 077

# Do not forward inherited staff secrets to Docker or temporary test clients.
unset ADMIN_ACCESS_TOKEN SUPERVISOR_ACCESS_TOKEN ADMIN_PASSWORD SUPERVISOR_PASSWORD
export -n E2E_{ADMIN,SUPERVISOR}_{USERNAME,PASSWORD,OTP_SECRET,USER_ID}

if [[ "${1:-}" == "--run" && "$#" -lt 2 ]]; then
  echo "Expected a test command." >&2
  exit 1
fi
source "$(dirname "${BASH_SOURCE[0]}")/e2e-staff-fixture.sh"
if [[ -n "${ILLAMHELP_STAFF_FIXTURE_ID:-}" && ( "${1:-}" != "--run" || -e "$ENV_FILE" ) ]] || ! staff_targets; then
  echo "Expected an isolated staff fixture or local Compose services bound to loopback." >&2
  exit 1
fi

realm="${KEYCLOAK_REALM:-$(read_env_value KEYCLOAK_REALM "$ENV_FILE")}"
realm="${realm:-illamhelp}"
client="${KEYCLOAK_CLIENT_ID:-$(read_env_value KEYCLOAK_CLIENT_ID "$ENV_FILE")}"
client="${client:-illamhelp-api}"
[[ "$realm" =~ ^[a-zA-Z0-9_-]+$ && "$client" =~ ^[a-zA-Z0-9_-]+$ ]] || exit 1
staff_sql -c 'SELECT user_id, duty FROM staff_review_grants LIMIT 0'
mkdir -p "$(dirname "$STATE_FILE")"
if ! (set -C; printf 'ISSUER=%s\nDATABASE=%s\nDB_NAME=%s\nREALM=%s\n' \
      "$STAFF_ISSUER" "$STAFF_DB" "$STAFF_DB_NAME" "$realm" >"$STATE_FILE"); then
  echo "A staff fixture receipt already exists. Complete its cleanup first." >&2
  exit 1
fi

cleanup() {
  local status="$?"
  trap - EXIT INT TERM
  bash "${ROOT_DIR}/scripts/e2e-admin-cleanup.sh" || status=1
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

for attempt in {1..45}; do
  if staff_login; then break; fi
  if (( attempt == 45 )); then echo "Failed to authenticate the staff fixture." >&2; exit 1; fi
  sleep 2
done

create_staff() {
  local key="$1" label="$2" username="$3" user_id
  local password="E2E_${key}_PASSWORD" secret="E2E_${key}_OTP_SECRET"
  # Persist the identity before creation so a lost response can be reconciled.
  printf '%s_USERNAME=%s\n' "$key" "$username" >>"$STATE_FILE" || return 1
  user_id="$(
    CREATION_TAG="$creation_tag" PASSWORD="${!password}" OTP_SECRET="${!secret}" node -e '
      const [label, username] = process.argv.slice(1);
      process.stdout.write(JSON.stringify({
        username, email: username + "+" + process.env.CREATION_TAG + "@illamhelp-e2e.local", emailVerified: true, enabled: true,
        firstName: "E2E", lastName: label,
        credentials: [
          {type: "password", value: process.env.PASSWORD, temporary: false},
          {type: "otp", userLabel: "E2E authenticator", secretData: JSON.stringify({value: process.env.OTP_SECRET}),
            credentialData: JSON.stringify({subType: "totp", digits: 6, period: 30, algorithm: "HmacSHA1", counter: 0})}
        ]
      }));
    ' "$label" "$username" | docker exec -i "$STAFF_ISSUER" /opt/keycloak/bin/kcadm.sh create users -r "$realm" -i -f - 2>/dev/null
  )" || { echo "Could not create the synthetic $label account." >&2; return 1; }
  [[ "$user_id" =~ $UUID_PATTERN ]] || return 1
  printf '%s_ID=%s\n' "$key" "$user_id" >>"$STATE_FILE" || return 1
  kc add-roles -r "$realm" --uid "$user_id" --cclientid "$client" --rolename admin >/dev/null || return 1
  printf '%s' "$user_id"
}

creation_tag="$(openssl rand -hex 12)"
echo "CREATION_TAG=$creation_tag" >>"$STATE_FILE"
E2E_ADMIN_USERNAME="ops_admin_$(openssl rand -hex 8)"
E2E_ADMIN_PASSWORD="Adm!$(openssl rand -hex 18)9aZ"
E2E_ADMIN_OTP_SECRET="$(openssl rand -hex 24)"
E2E_SUPERVISOR_USERNAME="ops_supervisor_$(openssl rand -hex 8)"
E2E_SUPERVISOR_PASSWORD="Sup!$(openssl rand -hex 18)9aZ"
E2E_SUPERVISOR_OTP_SECRET="$(openssl rand -hex 24)"
E2E_ADMIN_USER_ID="$(create_staff ADMIN Admin "$E2E_ADMIN_USERNAME")"
E2E_SUPERVISOR_USER_ID="$(create_staff SUPERVISOR Supervisor "$E2E_SUPERVISOR_USERNAME")"
[[ "$E2E_ADMIN_USER_ID" != "$E2E_SUPERVISOR_USER_ID" ]]

# Record intent before the write. A lost COMMIT reply must still trigger reconciliation.
echo "GRANT_STARTED=yes" >>"$STATE_FILE"
staff_sql -v verifier="$E2E_ADMIN_USER_ID" -v verifier_name="$E2E_ADMIN_USERNAME" \
  -v supervisor="$E2E_SUPERVISOR_USER_ID" -v supervisor_name="$E2E_SUPERVISOR_USERNAME" <<'SQL'
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended(:'verifier', 41)) AS fixture_lock \gset
INSERT INTO users(id, username, role) VALUES
  (:'verifier', :'verifier_name', 'admin'), (:'supervisor', :'supervisor_name', 'admin');
INSERT INTO staff_review_grants(user_id, duty) VALUES
  (:'verifier', 'verification'), (:'verifier', 'moderation'), (:'verifier', 'badge'), (:'supervisor', 'assignment');
COMMIT;
SQL
echo "GRANTED=yes" >>"$STATE_FILE"

if [[ "${1:-}" == "--run" ]]; then
  shift
  (
    export E2E_{ADMIN,SUPERVISOR}_{USERNAME,PASSWORD,OTP_SECRET,USER_ID}
    exec "$@"
  )
  exit 0
fi

# Manual setup is the only mode that persists the two local logins.
echo "DOTENV=yes" >>"$STATE_FILE"
tmp="$(mktemp "${ENV_FILE}.XXXXXXXX")"
if [[ -f "$ENV_FILE" ]]; then
  awk '!/^E2E_(ADMIN|SUPERVISOR)_(USERNAME|PASSWORD|OTP_SECRET|USER_ID)=/' "$ENV_FILE" >"$tmp"
fi
for key in E2E_{ADMIN,SUPERVISOR}_{USERNAME,PASSWORD,OTP_SECRET,USER_ID}; do
  printf '%s=%s\n' "$key" "${!key}" >>"$tmp"
done
mv "$tmp" "$ENV_FILE"
trap - EXIT INT TERM
echo "Prepared a local reviewer and supervisor. Run make e2e-admin-cleanup when finished."
