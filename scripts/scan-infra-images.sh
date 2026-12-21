#!/usr/bin/env bash
# One scanner database and one runner. Report all failures, even if the first image fails.
set -euo pipefail
images=(
  postgres:18-alpine@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71
  redis@sha256:d146f83b1e0f02fc27c26a50cee39338c736674c5959db84363e6ae3cd9e02d2
  docker.io/pgsty/silo@sha256:08ce1505b5eacefbad1ca07159b242b9ce045a11c2817e3bc257b25f77bbc02d
  nats@sha256:e4bf19f15fd3218814a4e3c9e0064e1334bd8aa20d5984b9f1a0afd084f8cc00
  opensearchproject/opensearch:3.10.0@sha256:02d6d6e40c820ae08233b60540aa5d3d9364d64e2dc724e38d6c8c794879b2a0
  quay.io/keycloak/keycloak:26.8.2@sha256:7e66a96e4739239070aeaf72e4c5decf0f7f682cfc725b9f7ea2b336eaba38b3
  openpolicyagent/opa@sha256:564adcf7657817d3d8cab1ef6ae2612744209ddbe5e1b9773626fb2602c04db5
  clamav/clamav-debian:stable@sha256:cb2b6fa0bf480a3c243117204b751f062c5350569d088dc269ebeef6b4331823
  envoyproxy/envoy:v1.35-latest@sha256:a707c3821b4cecb5db43d8e86e983e0f57b81010fefbabc01feeb071fb8cc08e
  curlimages/curl@sha256:3fb7e13e5d179a845c97d78204f3f1064d1907037f26a3ebf91710571151fd93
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
  echo "Scanning $image"
  ignorefile=/dev/null
  if [[ "$image" == "$waived_image" ]]; then ignorefile=$policy; fi
  if trivy image --disable-telemetry --platform linux/amd64 --scanners vuln "${filters[@]}" --exit-code 42 \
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
