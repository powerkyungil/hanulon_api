#!/usr/bin/env bash
set -euo pipefail

base=/opt/hanulon-api
current="$base/current"
backups=/var/lib/hanulon-api/ci-backups
database=/var/lib/hanulon-api/hanulon.sqlite
dotenv=/etc/hanulon-api/production.dotenv
api_unit=hanulon-api.service
push_service=hanulon-boss-push.service
push_timer=hanulon-boss-push.timer
deploy_user=hanulon-deploy
ready_url=http://127.0.0.1:3002/api/v1/health/ready
export PATH=/opt/node22/bin:/usr/sbin:/usr/bin:/sbin:/bin

[[ $# == 1 && $EUID == 0 ]]
operation=$1
[[ "$operation" == check || "$operation" =~ ^[0-9a-f]{40}$ ]]
test -L "$current"
test -r "$dotenv"
test -f "$database"
id "$deploy_user" >/dev/null
systemctl is-active --quiet "$api_unit"
curl --noproxy '*' --fail --silent --show-error --max-time 5 "$ready_url"
printf '\n'

if [[ "$operation" == check ]]; then
  printf 'Production deployment preflight passed.\n'
  exit 0
fi

umask 077
install -d -m 0700 "$backups"
exec 9>"$backups/deploy.lock"
flock -n 9
previous=$(readlink -f "$current")
[[ "$previous" == "$base/releases/"* ]]
if [[ -f "$previous/.deploy-sha" && $(cat "$previous/.deploy-sha") == "$operation" ]]; then
  # Consume the upload so an idempotent retry does not break the SSH stream.
  cat >/dev/null
  printf 'Release %s is already active.\n' "$operation"
  exit 0
fi

release=$(mktemp -d "$base/releases/$operation.XXXXXXXX")
backup="$backups/${release##*/}"
install -d -m 0700 "$backup"
printf '%s\n' "$previous" > "$backup/previous-release"
chown "$deploy_user:$deploy_user" "$release"

umask 022
runuser -u "$deploy_user" -- tar --no-same-owner -xzf - -C "$release" dist package.json package-lock.json
test -f "$release/dist/server.js"
test -f "$release/package-lock.json"
runuser -u "$deploy_user" -- npm --prefix "$release" ci --omit=dev --no-audit --no-fund </dev/null
runuser -u "$deploy_user" -- node -e 'const db = new (require(process.argv[1]))(":memory:"); db.close()' "$release/node_modules/better-sqlite3"
chown -hR root:root "$release"
chmod 755 "$release"
ln -sT "$dotenv" "$release/.env"
printf '%s\n' "$operation" > "$release/.deploy-sha"

timer_was_active=false
if systemctl is-active --quiet "$push_timer"; then
  timer_was_active=true
fi
activation_started=false
switch_dir=$(mktemp -d "$base/.switch.XXXXXXXX")
switch_release() {
  ln -sTf "$1" "$switch_dir/current"
  mv -Tf "$switch_dir/current" "$current"
}

recover() {
  local status=$?
  trap - EXIT
  if (( status == 0 )); then
    rmdir "$switch_dir"
    return
  fi
  set +e
  if "$activation_started"; then
    systemctl stop "$push_timer"
    systemctl stop "$push_service" "$api_unit"
    printf 'Activation failed. API stopped. Previous release and database backup: %s\n' "$backup" >&2
  else
    if [[ $(readlink -f "$current") != "$previous" ]]; then
      switch_release "$previous" || exit "$status"
    fi
    if systemctl start "$api_unit" && "$timer_was_active"; then
      systemctl start "$push_timer"
    fi
  fi
  rmdir "$switch_dir"
  exit "$status"
}
trap recover EXIT
trap 'exit 1' HUP INT TERM

systemctl stop "$push_timer"
systemctl stop "$push_service" "$api_unit"
if systemctl is-active --quiet "$push_timer" "$push_service" "$api_unit"; then
  echo "A service is still active. Cannot back up the database." >&2
  exit 1
fi

umask 077
python3 - "$database" "$backup/database.sqlite" <<'PYTHON'
import pathlib
import sqlite3
import sys
from contextlib import closing

source = pathlib.Path(sys.argv[1]).as_uri() + '?mode=ro'
with closing(sqlite3.connect(source, uri=True)) as db, closing(sqlite3.connect(sys.argv[2])) as snapshot:
    db.backup(snapshot)
    if snapshot.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
        raise SystemExit('SQLite backup failed integrity check.')
PYTHON

switch_release "$release"
activation_started=true
systemctl start "$api_unit"
curl --noproxy '*' --fail --silent --show-error --max-time 5 \
  --retry 15 --retry-connrefused --retry-delay 2 --retry-max-time 45 "$ready_url"
systemctl is-active --quiet "$api_unit"
if "$timer_was_active"; then
  systemctl start "$push_timer"
  systemctl is-active --quiet "$push_timer"
fi
printf '\nActive release: %s\n' "$release"
