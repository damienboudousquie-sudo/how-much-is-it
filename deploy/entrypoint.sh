#!/bin/sh
# Starts the site without the rights of root. The cache volume of an older version, or a
# restored backup, belongs to root: it is handed over first, or nothing could be saved.
set -eu
# What the site writes (accounts, feedback, stats) is readable by the site alone.
umask 077
if [ "$(id -u)" = 0 ]; then
  find /app/cache ! -user node -exec chown -h node:node {} + || echo "entrypoint: some cache files could not be handed over"
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
