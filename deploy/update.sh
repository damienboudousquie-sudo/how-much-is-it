#!/bin/sh
# Pull the latest version from GitHub and rebuild. Run from the project folder.
set -e
cd "$(dirname "$0")/.."
git pull --ff-only
# --pull: the security fixes of the base images come with each update.
docker compose build --pull
docker compose pull caddy
docker compose up -d
# Caddy only reads its settings when it starts.
docker compose restart caddy
sh deploy/setup-jobs.sh
docker image prune -f
docker compose ps
