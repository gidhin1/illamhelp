#!/usr/bin/env bash
# Exercise committed client code only. Synthetic labels must never enter a deployable tree.
set -euo pipefail
umask 077
if (( $# == 0 )); then
  exec env -i HOME="$HOME" PATH="$PATH" TMPDIR="${TMPDIR:-/tmp}" LANG="${LANG:-C}" \
    ${COREPACK_HOME:+COREPACK_HOME="$COREPACK_HOME"} COREPACK_ENABLE_NETWORK=0 NEXT_TELEMETRY_DISABLED=1 \
    NPM_CONFIG_USERCONFIG=/dev/null NPM_CONFIG_GLOBALCONFIG=/dev/null bash "$0" --isolated
fi
[[ "$#" == 1 && "$1" == --isolated ]] || exit 2
cd "$(git rev-parse --show-toplevel)"
if [[ -n ${ILLAMHELP_STAFF_FIXTURE_ID:-} ]]; then
  # Only the temporary staff_renewal stack supplies this wrapper. It verifies
  # the container label and creates and removes a different MFA user per run.
  [[ "$ILLAMHELP_STAFF_FIXTURE_ID" =~ ^[a-f0-9]{64}$ &&
     "${PW_ADMIN_API_BASE_URL:-}" =~ ^http://127\.0\.0\.1:[1-9][0-9]{0,4}/api$ &&
     -f "${STAFF_LAYOUT_WRAPPER:?}" ]] || exit 2
fi
commit=$(git rev-parse --verify HEAD)
scratch=$(mktemp -d "${TMPDIR%/}/illamhelp-language.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
mkdir -p reports/qa/private/language-layouts
report=$(mktemp -d "$PWD/reports/qa/private/language-layouts/${commit:0:8}.XXXXXXXX")
echo "Local results for $commit in $report"
for sample in english long rtl; do
  mkdir "$scratch/$sample"
  git archive "$commit" | tar -xf - -C "$scratch/$sample"
  (
    cd "$scratch/$sample"
    corepack pnpm install --offline --frozen-lockfile --ignore-scripts
    node scripts/language_messages.mjs --check
    export PW_LANGUAGE_SAMPLE="$sample"
    if [[ "$sample" != english ]]; then
      node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
import { compile, load, pseudo } from "./scripts/language_messages.mjs";
const sample = process.env.PW_LANGUAGE_SAMPLE;
const locale = sample === "rtl" ? "ur-IN" : "en-IN";
const source = load("packages/shared-types/messages/en-IN.json");
for (const [path, contents] of compile(source, pseudo(source, sample), locale)) {
  if (path.startsWith("packages/shared-types/src/messages/")) writeFileSync(path, contents);
}
for (const app of ["web", "admin"]) {
  const path = app + "/src/app/layout.tsx";
  const layout = readFileSync(path, "utf8");
  const anchor = '<html suppressHydrationWarning lang="en"';
  if (layout.split(anchor).length !== 2) throw new Error("Review the language probe root in " + app);
  const dir = sample === "rtl" ? "rtl" : "ltr";
  writeFileSync(path, layout.replace(anchor, `<html suppressHydrationWarning lang="${locale}" dir="${dir}"`));
}
JS
    fi
    if [[ -n ${ILLAMHELP_STAFF_FIXTURE_ID:-} ]]; then
      export NEXT_PUBLIC_API_BASE_URL="$PW_ADMIN_API_BASE_URL"
      # This fixture owns REST and MFA only. Exercise media recovery without
      # ever sending disposable staff credentials to a developer's proxy.
      export NEXT_PUBLIC_MEDIA_GRPC_WEB_URL=http://127.0.0.1:1
    fi
    corepack pnpm --filter @illamhelp/web --filter @illamhelp/admin run build
    corepack pnpm exec playwright test -c tests/playwright/playwright.language.config.ts \
      --output "$report/$sample"
    if [[ -n ${ILLAMHELP_STAFF_FIXTURE_ID:-} ]]; then
      for browser in chromium webkit; do
        # A browser failure can include a form value in diagnostics or an error
        # snapshot. Keep these inside scratch and retain only masked captures.
        out="$scratch/$sample-staff-$browser"
        if ! PW_LANGUAGE_STAFF=1 bash "$STAFF_LAYOUT_WRAPPER" corepack pnpm exec playwright test \
          -c tests/playwright/playwright.language.config.ts --project "staff-$browser" \
          --output "$out" >"$scratch/staff.log" 2>&1; then
          echo "Staff layout failed for $sample in $browser" >&2
          # Show source coordinates only. A matcher or stack argument can
          # include credentials or member details.
          grep -Eo 'Selected queue labels must fit at (320|1440)px on (moderation|verifications)' "$scratch/staff.log" >&2 || true
          grep -Eo '(staff-navigation\.spec|navigation-layout)\.ts:[0-9]+:[0-9]+' "$scratch/staff.log" | sort -u >&2 || true
          exit 1
        fi
        dest="$report/$sample-staff-$browser"
        mkdir "$dest"
        for scheme in light dark; do
          for width in 320 1440; do
            for screen in navigation dashboard moderation verifications audit; do
              cp "$out"/*/"staff-$screen-$scheme-$width.png" "$dest/"
            done
          done
        done
        echo "Staff navigation passed for $sample in $browser"
      done
    fi
  )
done
