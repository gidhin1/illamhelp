#!/usr/bin/env bash
# Both hosted CI and the local push check run these contracts on fresh services.
set -euo pipefail
if (( $# == 0 )); then
  echo "Supply a workspace test command." >&2
  exit 2
fi

fixture_image() {
  local image
  image=$(awk -v key="$1:" '
    /^  [[:alnum:]_-]+:/ { selected = ($1 == key) }
    selected && $1 == "image:" {print $2; exit}
  ' infra/docker-compose.yml)
  if [[ ! "$image" =~ ^$1(:[a-zA-Z0-9._-]+)?@sha256:[a-f0-9]{64}$ ]]; then
    echo "Expected a digest-pinned $1 image in infra/docker-compose.yml." >&2
    return 1
  fi
  printf '%s\n' "$image"
}

postgres_image=$(fixture_image postgres)
redis_image=$(fixture_image redis)
export PEOPLE_TEST_DB_PASSWORD
PEOPLE_TEST_DB_PASSWORD=$(openssl rand -hex 24)
postgres=$(POSTGRES_PASSWORD="$PEOPLE_TEST_DB_PASSWORD" docker run --detach --rm \
  --publish 127.0.0.1::5432 --label illamhelp.fixture=workspace-postgres --env POSTGRES_PASSWORD --env POSTGRES_DB=people_contract "$postgres_image")
trap 'docker stop "$postgres" >/dev/null' EXIT
redis=$(docker run --detach --rm --publish 127.0.0.1::6379 "$redis_image")
trap 'docker stop "$redis" "$postgres" >/dev/null' EXIT

deadline=$((SECONDS + 45))
until docker exec "$postgres" pg_isready -h 127.0.0.1 -U postgres >/dev/null &&
    docker exec "$redis" redis-cli ping | grep -q '^PONG'; do
  if (( SECONDS >= deadline )); then
    echo "PostgreSQL or Redis failed to start within 45 seconds." >&2
    exit 1
  fi
  sleep 1
done

postgres_endpoint=$(docker port "$postgres" 5432/tcp)
redis_endpoint=$(docker port "$redis" 6379/tcp)
if [[ ! "$postgres_endpoint" =~ ^127\.0\.0\.1:[0-9]+$ || ! "$redis_endpoint" =~ ^127\.0\.0\.1:[0-9]+$ ]]; then
  echo "Refusing non-loopback workspace fixtures." >&2
  exit 1
fi
export P13_DB="$postgres" PEOPLE_TEST_DB_PORT="${postgres_endpoint##*:}" REDIS_URL="redis://$redis_endpoint"
python3 -B tests/postgres/job_search_contract.py docker exec -i "$postgres" psql -U postgres -d postgres
python3 -B tests/postgres/people_search_contract.py docker exec -i "$postgres" psql -U postgres -d postgres
docker exec "$postgres" createdb -U postgres people_concurrency
python3 -B tests/postgres/people_concurrency.py docker exec -i "$postgres" psql -U postgres -d people_concurrency
bash scripts/with-media-storage-fixture.sh bash scripts/with-outbox-fixtures.sh "$@"
