#!/usr/bin/env bash
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
if git config --get core.hooksPath >/dev/null; then
  echo 'A custom core.hooksPath is active. Integrate scripts/git-hooks/pre-push with the existing hooks.' >&2
  exit 1
fi
source_hook=scripts/git-hooks/pre-push
target=$(git rev-parse --git-path hooks/pre-push)
if [[ -L "$target" || -e "$target" ]]; then
  if [[ -L "$target" || ! -f "$target" ]] || ! cmp -s "$source_hook" "$target"; then
    echo 'An existing pre-push hook was left untouched. Integrate both checks before pushing.' >&2
    exit 1
  fi
else
  mkdir -p "$(dirname "$target")"
  (set -C; cat "$source_hook" > "$target")
fi
chmod u+x "$target"
echo "IllamHelp pre-push validation enabled at $target"
