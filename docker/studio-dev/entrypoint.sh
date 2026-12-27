#!/bin/sh
set -e

# Rootful docker shows the host user's checkout with their uid and runs compose as root; rootless
# docker maps container root to the host user, so the checkout shows as root's.
uid="$(stat -c %u .)"
gid="$(stat -c %g .)"
if [ "$(id -u)" = 0 ] && [ "$uid" != 0 ]; then
  find node_modules ! -user "$uid" -exec chown -h "$uid:$gid" {} +
  exec setpriv --reuid="$uid" --regid="$gid" --clear-groups "$0" "$@"
fi

# `--offline` fails when the image's uv cache lacks a requirement a branch added.
uv pip sync --offline requirements.txt requirements-dev.txt ||
  uv pip sync requirements.txt requirements-dev.txt
pnpm install --frozen-lockfile --prefer-offline --config.confirmModulesPurge=false

python contentcuration/manage.py migrate
python contentcuration/manage.py loadconstants
python contentcuration/manage.py shell -c "import sys; from contentcuration.models import Channel; sys.exit(not Channel.objects.exists())" ||
  python contentcuration/manage.py setup

exec "$@"
