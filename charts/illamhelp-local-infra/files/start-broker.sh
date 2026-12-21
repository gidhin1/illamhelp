#!/bin/sh
# Keep credentials out of command flags and the persistent data volume.
set -eu

case "$1" in
  redis)
    digest=$(printf '%s' "${REDIS_PASSWORD:?}" | sha256sum)
    unset REDIS_PASSWORD
    # Keep the image entrypoint's data ownership, privilege drop and module setup.
    exec docker-entrypoint.sh redis-server - --appendonly yes <<EOF
user default reset on #${digest%% *} ~* &* +@all
EOF
    ;;
  nats)
    # A direct NATS environment reference can be interpreted as a number or
    # another variable. Encode every byte inside a double-quoted string.
    bytes() {
      printf '%s' "$1" | od -An -v -tx1 | awk '{for (i=1; i<=NF; i++) printf "\\x%s", $i}'
    }
    user=$(bytes "${NATS_USER:?}")
    password=$(bytes "${NATS_PASSWORD:?}")
    unset NATS_USER NATS_PASSWORD
    # NATS reopens the file on reload. Use a private file on the container's
    # memory filesystem so every read includes the same authorization block.
    config=$(mktemp /dev/shm/illamhelp-nats.XXXXXX)
    cat >"$config" <<EOF
authorization {
  user: "${user:?}"
  password: "${password:?}"
}
EOF
    exec nats-server -js -sd /data -m 8222 -c "$config"
    ;;
  *) exit 2 ;;
esac
