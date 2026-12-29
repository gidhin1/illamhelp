#!/bin/bash
set +x
set -euo pipefail
umask 077
unset ADMIN_ACCESS_TOKEN SUPERVISOR_ACCESS_TOKEN ADMIN_PASSWORD SUPERVISOR_PASSWORD
unset E2E_{ADMIN,SUPERVISOR}_{PASSWORD,OTP_SECRET}
source "$(dirname "${BASH_SOURCE[0]}")/e2e-staff-fixture.sh"
[[ -f "$STATE_FILE" ]] || exit 0

receipt() { read_env_value "$1" "$STATE_FILE"; }
realm="$(receipt REALM)"
if ! staff_targets || [[ "$STAFF_ISSUER" != "$(receipt ISSUER)" || "$STAFF_DB" != "$(receipt DATABASE)" ||
                         "$STAFF_DB_NAME" != "$(receipt DB_NAME)" || ! "$realm" =~ ^[a-zA-Z0-9_-]+$ ]]; then
  echo "Staff fixture targets changed. Cleanup receipt retained." >&2
  exit 1
fi

creation_tag="$(receipt CREATION_TAG)"
verifier="$(receipt ADMIN_ID)"
supervisor="$(receipt SUPERVISOR_ID)"
verifier_name="$(receipt ADMIN_USERNAME)"
supervisor_name="$(receipt SUPERVISOR_USERNAME)"
[[ -z "$verifier_name" || "$verifier_name" =~ ^ops_admin_[a-f0-9]{16}$ ]]
[[ -z "$supervisor_name" || "$supervisor_name" =~ ^ops_supervisor_[a-f0-9]{16}$ ]]
[[ -z "$verifier" || ( "$verifier" =~ $UUID_PATTERN && -n "$verifier_name" ) ]]
[[ -z "$supervisor" || ( "$supervisor" =~ $UUID_PATTERN && -n "$supervisor_name" ) ]]

status=0
granted="$(receipt GRANTED)"
if [[ "$(receipt GRANT_STARTED)" == yes && "$granted" != yes ]]; then
  [[ -n "$verifier" && -n "$supervisor" && "$verifier" != "$supervisor" ]]
  # Wait for the provisioning transaction, then distinguish a rollback from a
  # lost COMMIT reply. Never withdraw access based on just one matching ID.
  outcome="$(staff_sql -v verifier="$verifier" -v verifier_name="$verifier_name" \
    -v supervisor="$supervisor" -v supervisor_name="$supervisor_name" <<'SQL'
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended(:'verifier', 41)) AS fixture_lock \gset
WITH pair AS (
  SELECT u.id, u.username, u.role,
         ARRAY(SELECT duty FROM staff_review_grants WHERE user_id=u.id ORDER BY duty) AS duties
  FROM users u WHERE u.id IN (:'verifier', :'supervisor')
)
SELECT CASE
  WHEN count(*) = 0 THEN 'rolled_back'
  WHEN count(*) = 2 AND bool_and(role='admin' AND (
    (id=:'verifier' AND username=:'verifier_name' AND duties=ARRAY['badge','moderation','verification']) OR
    (id=:'supervisor' AND username=:'supervisor_name' AND duties=ARRAY['assignment'])
  )) THEN 'committed'
  ELSE 'unconfirmed'
END FROM pair;
COMMIT;
SQL
  )" || status=1
  if [[ "$status" == 0 && "$outcome" == committed ]]; then
    echo "GRANTED=yes" >>"$STATE_FILE" || status=1
    granted=yes
  elif [[ "$outcome" != rolled_back ]]; then
    status=1
  fi
fi
if [[ "$granted" == yes ]]; then
  [[ -n "$verifier" && -n "$supervisor" && "$verifier" != "$supervisor" ]]
  if [[ "$(receipt DOTENV)" == yes && -f "$ENV_FILE" &&
        "$(read_env_value E2E_ADMIN_USER_ID "$ENV_FILE")" == "$verifier" &&
        "$(read_env_value E2E_SUPERVISOR_USER_ID "$ENV_FILE")" == "$supervisor" ]]; then
    tmp="$(mktemp "${ENV_FILE}.XXXXXXXX")"
    awk '!/^E2E_(ADMIN|SUPERVISOR)_(USERNAME|PASSWORD|OTP_SECRET|USER_ID)=/' "$ENV_FILE" >"$tmp"
    mv "$tmp" "$ENV_FILE"
  fi
  # Preserve reviewer references. Role withdrawal revokes duties and existing staff bearers.
  retired="$(staff_sql -v verifier="$verifier" -v verifier_name="$verifier_name" \
    -v supervisor="$supervisor" -v supervisor_name="$supervisor_name" <<'SQL'
UPDATE users SET role='pending_email', updated_at=now() WHERE role IN ('admin','both') AND (
  (id=:'verifier' AND username=:'verifier_name') OR
  (id=:'supervisor' AND username=:'supervisor_name'));
SELECT count(*) FROM users u WHERE u.role='pending_email' AND (
  (u.id=:'verifier' AND u.username=:'verifier_name') OR
  (u.id=:'supervisor' AND u.username=:'supervisor_name'))
  AND NOT EXISTS (SELECT FROM staff_review_grants WHERE user_id=u.id)
  AND NOT EXISTS (SELECT FROM verification_requests WHERE assigned_verifier_user_id=u.id);
SQL
  )" || status=1
  [[ "$retired" == 2 ]] || status=1
fi

remove_staff() {
  local id="$1" name="$2" match
  [[ -n "$name" ]] || return 0
  [[ "$creation_tag" =~ ^[a-f0-9]{24}$ ]] || return 1
  match="$(kc get users -r "$realm" -q "username=$name" -q exact=true --fields id,username,email | node -e '
    const [id, name, tag] = process.argv.slice(1);
    const users = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    if (!Array.isArray(users)) process.exit(1);
    if (users.length === 0) process.exit(id ? 0 : 1);
    if (users.length !== 1 || !users[0].id || (id && users[0].id !== id) || users[0].username !== name ||
        users[0].email !== name + "+" + tag + "@illamhelp-e2e.local") process.exit(1);
    process.stdout.write(users[0].id);
  ' "$id" "$name" "$creation_tag")" || return 1
  [[ -n "$match" ]] || return 0
  [[ "$match" =~ $UUID_PATTERN ]] || return 1
  if [[ -z "$id" ]]; then
    printf '%s_ID=%s\n' "$3" "$match" >>"$STATE_FILE" || return 1
  fi
  kc delete "users/$match" -r "$realm" >/dev/null
}

if [[ -n "$verifier_name" || -n "$supervisor_name" ]]; then
  if staff_login; then
    remove_staff "$verifier" "$verifier_name" ADMIN || status=1
    remove_staff "$supervisor" "$supervisor_name" SUPERVISOR || status=1
  else
    status=1
  fi
fi
if ((status)); then
  echo "Staff cleanup incomplete. Retry with the same fixture targets." >&2
  exit 1
fi
rm -f "$STATE_FILE"
