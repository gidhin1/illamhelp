#!/usr/bin/env bash
set +ax
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." >/dev/null 2>&1 && pwd)"
ENV_FILE="${ENV_FILE:-${ROOT_DIR}/.env}"
NAMESPACE="${K8S_NAMESPACE:-illamhelp}"
SECRET_NAME="${K8S_SECRET_NAME:-illamhelp-secrets}"
API_SECRET_NAME="${K8S_API_SECRET_NAME:-illamhelp-api-runtime}"
if [[ "$SECRET_NAME" == "$API_SECRET_NAME" ]]; then
  echo "Infrastructure and API Secrets need distinct names." >&2
  exit 1
fi
INFRA_RELEASE="${K8S_INFRA_RELEASE:-illamhelp}"

# Parse only the keys used by this deployment. Never source the developer's
# file or inherit exported credentials as substitutes for missing values.
infra=(
  POSTGRES_DB POSTGRES_USER POSTGRES_PASSWORD REDIS_PASSWORD
  MINIO_ROOT_USER MINIO_ROOT_PASSWORD KEYCLOAK_ADMIN KEYCLOAK_ADMIN_PASSWORD
  NATS_USER NATS_PASSWORD OPENSEARCH_INITIAL_ADMIN_PASSWORD
)
runtime=(
  POSTGRES_USER POSTGRES_PASSWORD NATS_USER NATS_PASSWORD
  PROFILE_PII_ENCRYPTION_KEY KEYCLOAK_SERVICE_SECRET MEDIA_ACCESS_KEY MEDIA_SECRET_KEY
)
required=("${infra[@]}" "${runtime[@]}")
optional=(KEYCLOAK_CLIENT_SECRET OPENSEARCH_USERNAME OPENSEARCH_PASSWORD)
unset "${required[@]}" "${optional[@]}" DATABASE_URL REDIS_URL NATS_URL

load_values() {
  local line key value quote
  local allowed=" ${required[*]} ${optional[*]} "
  if [[ ! -f "$ENV_FILE" || ! -r "$ENV_FILE" ]]; then
    echo "Missing or unreadable environment file. Run 'make init-env' and fill the required values." >&2
    exit 1
  fi
  if IFS= read -r -d '' line < "$ENV_FILE"; then
    echo "Environment entries cannot contain NUL bytes." >&2
    exit 1
  fi
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    if [[ "$line" =~ ^[[:blank:]]*(#|$) ]]; then continue; fi
    if [[ "$line" == *$'\r'* || "$line" != *=* ]]; then
      echo "Expected one KEY=value assignment per line." >&2
      exit 1
    fi
    # Preserve unrelated settings, including custom keys, without expanding them.
    if [[ ! "$line" =~ ^[[:blank:]]*([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]]; then continue; fi
    key="${BASH_REMATCH[1]}"
    if [[ "$allowed" != *" $key "* ]]; then continue; fi
    value="${BASH_REMATCH[2]}"
    quote="${value:0:1}"
    if [[ "$quote" == '"' || "$quote" == "'" ]]; then
      if [[ ${#value} -lt 2 || "${value: -1}" != "$quote" ]]; then
        echo "Unterminated quoted value. Use a single line for each setting." >&2
        exit 1
      fi
      value="${value:1:${#value}-2}"
    fi
    if [[ -n "${!key+x}" ]]; then
      echo "Duplicate assignment for $key." >&2
      exit 1
    fi
    printf -v "$key" '%s' "$value"
  done < "$ENV_FILE"
  for key in "${required[@]}"; do
    if [[ ! "${!key:-}" =~ [^[:space:]] ]]; then
      echo "Missing required $key in the environment file." >&2
      exit 1
    fi
  done
  for key in "${optional[@]}"; do
    if [[ -z "${!key+x}" ]]; then printf -v "$key" '%s' ""; fi
  done
}

url_encode() {
  local LC_ALL=C value="$1"
  local encoded=""
  local char
  local hex
  local i
  for ((i = 0; i < ${#value}; i++)); do
    char="${value:i:1}"
    case "$char" in
      [a-zA-Z0-9.~_-]) encoded+="$char" ;;
      *)
        # Bash 3 on macOS sign-extends UTF-8 bytes.
        printf -v hex '%02X' "'$char"
        encoded+="%${hex: -2}"
        ;;
    esac
  done
  printf "%s" "$encoded"
}

load_values
if [[ ! "$INFRA_RELEASE" =~ ^[a-z0-9][-a-z0-9]*$ ]]; then
  echo "Use a valid local infrastructure release name." >&2
  exit 1
fi
DATABASE_URL="jdbc:postgresql://${INFRA_RELEASE}-postgres:5432/${POSTGRES_DB}"
REDIS_URL="redis://:$(url_encode "$REDIS_PASSWORD")@${INFRA_RELEASE}-redis:6379"
NATS_URL="nats://${INFRA_RELEASE}-nats:4222"
runtime+=(DATABASE_URL REDIS_URL NATS_URL KEYCLOAK_CLIENT_SECRET)

if [[ "$MEDIA_ACCESS_KEY" == "$MINIO_ROOT_USER" || "$MEDIA_SECRET_KEY" == "$MINIO_ROOT_PASSWORD" ||
      "$KEYCLOAK_SERVICE_SECRET" == "$KEYCLOAK_ADMIN_PASSWORD" || "$KEYCLOAK_CLIENT_SECRET" == "$KEYCLOAK_ADMIN_PASSWORD" ]]; then
  echo "Use dedicated media and identity credentials for the application." >&2
  exit 1
fi

# PostgreSQL needs neither key. When supplied, require a separate runtime account.
if [[ -n "$OPENSEARCH_PASSWORD" || -n "$OPENSEARCH_USERNAME" ]]; then
  if [[ -z "$OPENSEARCH_USERNAME" || "$OPENSEARCH_USERNAME" == *[[:space:]]* ||
        "$OPENSEARCH_USERNAME" == [aA][dD][mM][iI][nN] || ! "$OPENSEARCH_PASSWORD" =~ [^[:space:]] ||
        "$OPENSEARCH_PASSWORD" == "$OPENSEARCH_INITIAL_ADMIN_PASSWORD" ]]; then
    echo "Use a scoped OPENSEARCH_USERNAME and independent OPENSEARCH_PASSWORD, or omit both." >&2
    exit 1
  fi
  runtime+=(OPENSEARCH_USERNAME OPENSEARCH_PASSWORD)
fi

apply_secret() {
  local name=$1 key
  shift
  # Only identifiers are passed as arguments. Keep the plaintext entries and
  # rendered Secret on pipes between processes, never in temporary files.
  for key in "$@"; do
    printf '%s=%s\n' "$key" "${!key}"
  done | kubectl create secret generic "$name" --namespace "$NAMESPACE" \
    --from-env-file=/dev/stdin --dry-run=client -o yaml |
    kubectl apply -f - >/dev/null
}
apply_secret "$SECRET_NAME" "${infra[@]}"
apply_secret "$API_SECRET_NAME" "${runtime[@]}"
echo "Applied infrastructure and API Secrets in ${NAMESPACE}."
