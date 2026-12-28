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
    corepack pnpm --filter @illamhelp/web --filter @illamhelp/admin run build
    corepack pnpm exec playwright test -c tests/playwright/playwright.language.config.ts \
      --output "$report/$sample"
  )
done
