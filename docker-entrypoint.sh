#!/bin/sh
# The image starts as root only so this entrypoint can read the
# Docker socket's group id (which varies by host distro) and
# grant it to the node user; the server itself always runs as
# node. This removes the need for a DOCKER_GID / group_add
# setting in compose.yaml. If the container is started as a
# non-root user (--user), there is nothing to grant and the
# command runs as-is.
set -u

if [ "$(id -u)" != "0" ]; then
  exec "$@"
fi

# Named volumes inherit node ownership from the image, but a
# bind mount may not. Fix the top level only; existing files
# are already node-owned from previous runs.
mkdir -p /app/data /run/ouchi 2>/dev/null || true
chown node:node /app/data /run/ouchi 2>/dev/null || true

socket="${OUCHI_TERMINAL_DOCKER_SOCKET:-}"
if [ -n "$socket" ] && [ -S "$socket" ]; then
  gid="$(stat -c %g "$socket" 2>/dev/null || true)"
  case "$gid" in
    ''|*[!0-9]*)
      echo "docker-entrypoint: could not read group id of $socket; terminal may not start" >&2
      ;;
    *)
      # node already has its primary group; anything else
      # (including root, gid 0) is granted as a supplementary
      # group so node can open the socket.
      if [ "$gid" != "$(id -g node)" ]; then
        group="$(awk -F: -v gid="$gid" '$3 == gid { print $1; exit }' /etc/group)"
        if [ -z "$group" ]; then
          if addgroup -g "$gid" docker-socket 2>/dev/null; then
            group="docker-socket"
          fi
        fi
        if [ -n "$group" ]; then
          addgroup node "$group" 2>/dev/null || true
        else
          echo "docker-entrypoint: could not grant group $gid to node; terminal may not start" >&2
        fi
      fi
      ;;
  esac
fi

# BusyBox su initializes node's supplementary groups from
# /etc/group, so the socket group granted above is kept.
exec su node -s /bin/sh -c 'exec "$@"' sh "$@"
