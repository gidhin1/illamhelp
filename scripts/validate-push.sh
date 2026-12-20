#!/usr/bin/env bash
# Run at the repository root for the checked-out commit validated by the hook.
set -euo pipefail
umask 077

# Do not inherit application secrets, service endpoints, deployment credentials
# or Git hook variables into tests (some create their own temporary repository).
if (( $# == 0 )); then
  exec env -i HOME="$HOME" PATH="$PATH" TMPDIR="${TMPDIR:-/tmp}" LANG="${LANG:-C}" \
    ${JAVA_HOME:+JAVA_HOME="$JAVA_HOME"} ${COREPACK_HOME:+COREPACK_HOME="$COREPACK_HOME"} \
    ILLAMHELP_DOCS_ONLY="${ILLAMHELP_DOCS_ONLY:-0}" COREPACK_ENABLE_NETWORK=0 \
    NPM_CONFIG_USERCONFIG=/dev/null NPM_CONFIG_GLOBALCONFIG=/dev/null NEXT_TELEMETRY_DISABLED=1 \
    bash "$0" --isolated
fi
[[ $# == 1 && "$1" == --isolated ]] || exit 2

# The provenance and dependency checks require the real Git index and installed
# patches. The package tests exercise the frozen lock in a disposable workspace.
python3 -B scripts/qa_catalogue.py --check
python3 -B scripts/privacy_register.py
for suite in qa media capacity; do
  python3 -B -m unittest discover -s "tests/$suite" -p 'test_*.py'
done
if [[ "$ILLAMHELP_DOCS_ONLY" == 1 ]]; then
  echo "Documentation and QA checks passed."
  exit 0
fi

endpoint=$(docker context inspect --format '{{(index .Endpoints "docker").Host}}')
if [[ "$endpoint" != unix://* ]]; then
  echo "Select a local Docker context for disposable tests." >&2
  exit 1
fi
docker info >/dev/null

# Use only committed inputs. Never reuse a developer's .env, target, Next build,
# coverage data or running services. The trap removes only this invocation's tree.
workspace=$(mktemp -d "${TMPDIR%/}/illamhelp-push.XXXXXXXX")
trap 'rm -rf -- "$workspace"' EXIT
git archive --format=tar HEAD | tar -xf - -C "$workspace"
cd "$workspace"
corepack pnpm install --offline --frozen-lockfile --ignore-scripts || {
  echo "Check the lockfile and warm the pnpm cache with a frozen install." >&2
  exit 1
}
corepack pnpm lint
corepack pnpm typecheck
MAVEN_ARGS=-o bash scripts/with-workspace-fixtures.sh corepack pnpm test
python3 -B tests/qa/check_api_rebuild.py --tested-jar api-java/target/*.jar
