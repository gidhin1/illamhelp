#!/usr/bin/env bash
# Run the supplied test command alongside the CI PostgreSQL container and fresh broker/search fixtures.
set -euo pipefail
: "${P13_DB:?Set P13_DB to the disposable PostgreSQL contract container}"
: "${PEOPLE_TEST_DB_PORT:?}" "${PEOPLE_TEST_DB_PASSWORD:?}"
docker exec "$P13_DB" createdb -U postgres relay_contract
compose="$(dirname "$0")/../infra/docker-compose.yml"
image() { awk -v service="$1:" '$1==service {found=1;next} found && $1=="image:" {print $2;exit}' "$compose"; }
password=$(openssl rand -hex 24)
broker=$(docker run --rm -d -p 127.0.0.1::4222 "$(image nats)" -js --user fixture --pass "$password")
trap 'docker stop "$broker" >/dev/null' EXIT
search_image=$(bash "$(dirname "$0")/build-search-image.sh")
[[ "$search_image" == "$(image opensearch)" ]] || { echo "Unexpected search image" >&2; exit 1; }
search=$(docker run --rm -d --pull=never -p 127.0.0.1::9200 -e discovery.type=single-node \
  -e DISABLE_SECURITY_PLUGIN=true -e DISABLE_INSTALL_DEMO_CONFIG=true \
  -e 'OPENSEARCH_JAVA_OPTS=-Xms256m -Xmx256m' "$search_image")
trap 'docker stop "$search" "$broker" >/dev/null' EXIT
port() { docker port "$1" "$2/tcp" | cut -d: -f2; }
export P13_NATS_URL="nats://fixture:$password@127.0.0.1:$(port "$broker" 4222)"
export P13_SEARCH_URL="http://127.0.0.1:$(port "$search" 9200)"
deadline=$((SECONDS + 180))
until curl --silent --fail --max-time 5 "$P13_SEARCH_URL/_cluster/health?wait_for_status=yellow&timeout=3s" |
    python3 -c 'import json,sys; data=sys.stdin.read(); sys.exit(not (data and json.loads(data).get("status") in {"yellow", "green"}))'; do
  if (( SECONDS >= deadline )) || [[ "$(docker inspect --format '{{.State.Running}}' "$search" 2>/dev/null)" != true ]]; then
    echo "OpenSearch fixture failed to reach yellow health within the startup budget." >&2
    docker logs --tail 30 "$search" >&2 || true
    exit 1
  fi
  sleep 1
done
"$@"
