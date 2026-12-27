#!/usr/bin/env bash
# Build only from the pinned recipe. No local project data or registry push.
set -euo pipefail
cd "$(dirname "$0")/.."
recipe=infra/docker/opensearch.Dockerfile
key=$(python3 -c 'import hashlib,sys; print(hashlib.sha256(open(sys.argv[1], "rb").read()).hexdigest()[:16])' "$recipe")
image="illamhelp/opensearch:local-$key"
case "${1:-}" in
  "") set -- ;;
  --scan) image="$image-scan"; set -- --platform linux/amd64 ;;
  *) exit 2 ;;
esac
docker build "$@" --tag "$image" - < "$recipe" >&2
printf '%s\n' "$image"
