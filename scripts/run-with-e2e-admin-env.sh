#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ROOT_DIR}/.env"

if [[ "$#" -eq 0 ]]; then
  echo "Usage: $0 <command> [args...]"
  exit 1
fi

if [[ -n "${ILLAMHELP_STAFF_FIXTURE_ID:-}" ]]; then
  if [[ ! "$ILLAMHELP_STAFF_FIXTURE_ID" =~ ^[0-9a-f]{64}$ ]] ||
     [[ "${KEYCLOAK_CONTAINER_NAME:-}" != "$ILLAMHELP_STAFF_FIXTURE_ID" || -e "$ENV_FILE" ]] ||
     [[ "$(docker inspect --type container -f '{{.HostConfig.AutoRemove}} {{index .Config.Labels "illamhelp.fixture"}}' "$ILLAMHELP_STAFF_FIXTURE_ID")" != "true staff-renewal" ]]; then
    echo "Expected an isolated staff renewal fixture without an environment file." >&2
    exit 1
  fi
fi

cleanup() {
  local exit_code="$?"
  trap - EXIT INT TERM
  bash "${ROOT_DIR}/scripts/e2e-admin-cleanup.sh" || true
  exit "${exit_code}"
}
trap cleanup EXIT INT TERM

if [[ -n "${ILLAMHELP_STAFF_FIXTURE_ID:-}" ]]; then
  # Keep the cleanup trap in this parent. The child passes the generated
  # credentials straight to the test without creating or sourcing .env.
  bash "${ROOT_DIR}/scripts/e2e-admin-setup.sh" --run "$@"
  exit 0
fi

bash "${ROOT_DIR}/scripts/e2e-admin-setup.sh"

set -a
source "${ENV_FILE}"
set +a

"$@"
