#!/usr/bin/env bash
# One scanner database and one runner. Report all failures, even if the first image fails.
set -euo pipefail
images=(
  postgres:18-alpine@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71
  redis@sha256:5624857f9a20b7d187dcf8d14b2aa7a5e4bf853ffb8658ceb83b6dfa74d6ab22
  docker.io/pgsty/silo@sha256:08ce1505b5eacefbad1ca07159b242b9ce045a11c2817e3bc257b25f77bbc02d
  nats@sha256:e4bf19f15fd3218814a4e3c9e0064e1334bd8aa20d5984b9f1a0afd084f8cc00
  local-opensearch
  quay.io/keycloak/keycloak:26.8.2@sha256:7e66a96e4739239070aeaf72e4c5decf0f7f682cfc725b9f7ea2b336eaba38b3
  openpolicyagent/opa@sha256:564adcf7657817d3d8cab1ef6ae2612744209ddbe5e1b9773626fb2602c04db5
  clamav/clamav-debian:stable@sha256:cae7b04f62d66416f2355847b4b300df1d6c18244a15cc6ec1733665eafac9a4
  envoyproxy/envoy:v1.35-latest@sha256:a707c3821b4cecb5db43d8e86e983e0f57b81010fefbabc01feeb071fb8cc08e
  curlimages/curl@sha256:7e4453d5b75226300a567e6b7b865d8c0da503d1550bbf5cd57849d69c8d9d4c
  axllent/mailpit:v1.35.1@sha256:1f1a10999bb1ff72519f4d2693b1e08d878dd90f3beeb6abb5ecf1889f960721
)
policy=infra/trivy-image-exceptions.txt
waived_image=
case "${SCAN_PUBLISH-false}" in
  true)
    filters=(--ignore-unfixed=false --severity HIGH,CRITICAL)
    ;;
  false)
    filters=(--ignore-unfixed --severity CRITICAL)
    # Keep the one local waiver bound to the reviewed image digest. Updating
    # the scanner's PostgreSQL pin must not carry the waiver to a new build.
    waived_image=$(awk '
      /^# Image: postgres:18-alpine@sha256:/ { image=$3; count++ }
      /^[[:blank:]]*(#|$)/ { next }
      $0 == "CVE-2025-68121" { active++; next }
      { invalid=1 }
      END {
        if (invalid || active > 1 || (active && count != 1)) exit 1
        if (active) print image
      }
    ' "$policy") || { echo "Invalid infrastructure exception policy" >&2; exit 1; }
    ;;
  *) echo "Invalid infrastructure scan mode" >&2; exit 1 ;;
esac
failed=0
for image in "${images[@]}"; do
  set --
  if [[ "$image" == local-opensearch ]]; then
    if ! image=$(bash "$(dirname "$0")/build-search-image.sh" --scan); then
      echo "OpenSearch build failed" >&2
      failed=1
      continue
    fi
    set -- --image-src docker
  fi
  echo "Scanning $image"
  ignorefile=/dev/null
  if [[ "$image" == "$waived_image" ]]; then ignorefile=$policy; fi
  if trivy image --disable-telemetry --platform linux/amd64 "$@" --scanners vuln "${filters[@]}" --exit-code 42 \
      --timeout 10m --ignorefile "$ignorefile" "$image" >/dev/null 2>&1; then
    continue
  else
    status=$?
    if [[ $status == 42 ]]; then
      echo "Blocked by vulnerability findings for $image" >&2
    else
      echo "Infrastructure scan failed for $image (status $status)" >&2
    fi
    failed=1
  fi
done
exit "$failed"
