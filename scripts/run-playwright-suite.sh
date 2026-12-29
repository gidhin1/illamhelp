#!/bin/bash
set -euo pipefail

ROOT_DIR="$(
  cd "$(dirname "${BASH_SOURCE[0]}")/.." >/dev/null 2>&1
  pwd
)"
COMPOSE_PROJECT="${COMPOSE_PROJECT:-illamhelp}"

if [[ "$#" -lt 1 ]]; then
  echo "Usage: $0 <playwright-config> [extra playwright args...]"
  exit 1
fi

CONFIG_PATH="$1"
shift

cd "${ROOT_DIR}"

unset E2E_{ADMIN,SUPERVISOR}_{USERNAME,PASSWORD,OTP_SECRET,USER_ID} ADMIN_ACCESS_TOKEN SUPERVISOR_ACCESS_TOKEN
if [[ -z "${ILLAMHELP_STAFF_FIXTURE_ID:-}" ]]; then
  bash ./scripts/preflight.sh
  make up-core COMPOSE_PROJECT="${COMPOSE_PROJECT}"
fi

export COREPACK_HOME="${COREPACK_HOME:-$(pwd)/.tools/corepack}"
exec bash ./scripts/run-with-e2e-admin-env.sh corepack pnpm exec playwright test -c "${CONFIG_PATH}" "$@"
