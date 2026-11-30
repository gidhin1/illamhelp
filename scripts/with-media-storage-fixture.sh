#!/usr/bin/env bash
# Run a local contract test against the same storage image and policy as Compose.
set -euo pipefail
image=docker.io/pgsty/silo@sha256:08ce1505b5eacefbad1ca07159b242b9ce045a11c2817e3bc257b25f77bbc02d
export MINIO_ROOT_USER=fixture-root MEDIA_ACCESS_KEY=fixture-media
MINIO_ROOT_PASSWORD=$(openssl rand -hex 24)
MEDIA_SECRET_KEY=$(openssl rand -hex 24)
export MINIO_ROOT_PASSWORD MEDIA_SECRET_KEY
store=$(docker run --rm -d -p 127.0.0.1::9000 -e MINIO_ROOT_USER -e MINIO_ROOT_PASSWORD "$image" server /data)
trap 'docker stop "$store" >/dev/null' EXIT
for attempt in {1..45}; do
  if docker exec "$store" mc ready local >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec -i -e MEDIA_ACCESS_KEY -e MEDIA_SECRET_KEY -e MINIO_ENDPOINT=http://127.0.0.1:9000 "$store" sh < charts/illamhelp-local-infra/files/configure-media-storage.sh
docker exec "$store" sh -ec '
  mc mb local/outside-media >/dev/null
  printf abc | mc pipe local/illamhelp-quarantine/revocation/sample >/dev/null
  mc version enable local/illamhelp-private >/dev/null
  n=0
  while [ "$n" -lt 35 ]; do
    n=$((n + 1))
    echo "$n" | mc pipe local/illamhelp-private/fixture/versions >/dev/null
  done
  mc rm local/illamhelp-private/fixture/versions >/dev/null
  echo sibling | mc pipe local/illamhelp-private/fixture/versions-other >/dev/null
'
endpoint=$(docker port "$store" 9000/tcp)
export P12_S3="http://127.0.0.1:${endpoint##*:}"
"$@"
