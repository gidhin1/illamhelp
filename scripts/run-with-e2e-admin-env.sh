#!/bin/bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ROOT_DIR}/.env"

if [[ "$#" -eq 0 ]]; then
  echo "Usage: $0 <command> [args...]"
  exit 1
fi

if [[ -n "${ILLAMHELP_STAFF_FIXTURE_ID:-}" ]]; then
  if [[ ! "$ILLAMHELP_STAFF_FIXTURE_ID" =~ ^[0-9a-f]{64}$ ||
        "${KEYCLOAK_CONTAINER_NAME:-}" != "$ILLAMHELP_STAFF_FIXTURE_ID" || -e "$ENV_FILE" ]]; then
    echo "Expected an isolated staff renewal fixture without an environment file." >&2
    exit 1
  fi
elif [[ -f "$ENV_FILE" ]]; then
  set -a
  source "$ENV_FILE"
  set +a
fi

# Setup owns its receipt and cleanup trap. Never overwrite .env for a wrapped run.
exec bash "${ROOT_DIR}/scripts/e2e-admin-setup.sh" --run "$@"
