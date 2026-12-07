#!/usr/bin/env bash
set -euo pipefail

app_dir=$1
release=$2
api_unit=$3
node_bin_dir=$4
push_service=hanulon-boss-push.service
push_timer=hanulon-boss-push.timer

[[ "$app_dir" = /* && "$node_bin_dir" = /* ]]
[[ "$api_unit" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.@-]*\.service$ ]]
[[ "$api_unit" != "$push_service" ]]
export PATH="$node_bin_dir:$PATH"

cd "$app_dir"
exec 9>.deploy/deploy.lock
flock -n 9

test -r .env
test -f dist/server.js
test -f "$release/dist/server.js"
systemctl is-active --quiet "$api_unit"
timer_was_active=false
if systemctl is-active --quiet "$push_timer"; then
  timer_was_active=true
fi

umask 022
npm --prefix "$release" ci --omit=dev --no-audit --no-fund
chmod 711 "$app_dir/.deploy" "$release"

production_config="$release/dist/config/env.js"
database_path=$(NODE_ENV=production node -e 'console.log(require(process.argv[1]).loadConfig().databasePath)' "$production_config")
port=$(NODE_ENV=production node -e 'console.log(require(process.argv[1]).loadConfig().port)' "$production_config")
test -f "$database_path"
backup_dir="$release/backup"
mkdir -m 700 "$backup_dir"
ln -s "$release/dist" "$release/next-dist"

activation_started=false
recover() {
  local status=$?
  trap - EXIT
  if (( status == 0 )); then
    return
  fi

  set +e
  if "$activation_started"; then
    sudo -n systemctl stop "$push_timer"
    sudo -n systemctl stop "$push_service" "$api_unit"
    echo "Activation failed. Inspect $release and recover using the previous build and DB backup." >&2
  else
    if [[ -e "$release/previous-dist" || -L "$release/previous-dist" ]]; then
      if [[ -L "$app_dir/dist" && "$(readlink "$app_dir/dist")" == "$release/dist" ]]; then
        rm "$app_dir/dist" || exit "$status"
      fi
      mv -T "$release/previous-dist" "$app_dir/dist" || exit "$status"
    fi
    if sudo -n systemctl start "$api_unit" && "$timer_was_active"; then
      sudo -n systemctl start "$push_timer"
    fi
    echo "Deployment stopped before activation. Check the release logs and service status." >&2
  fi
  exit "$status"
}
trap recover EXIT
trap 'exit 1' HUP INT TERM

sudo -n systemctl stop "$push_timer"
sudo -n systemctl stop "$push_service" "$api_unit"
if systemctl is-active --quiet "$api_unit" "$push_service" "$push_timer"; then
  echo "A service is still active. Cannot back up the production database." >&2
  exit 1
fi

(
  cd "$backup_dir"
  umask 077
  sqlite3 -batch -bail -readonly "$database_path" ".backup database.sqlite"
  [[ "$(sqlite3 -batch -bail -readonly database.sqlite 'PRAGMA integrity_check;')" == ok ]]
)

mv -T "$app_dir/dist" "$release/previous-dist"
mv -T "$release/next-dist" "$app_dir/dist"
activation_started=true
sudo -n systemctl start "$api_unit"
curl --noproxy '*' --fail --silent --show-error --max-time 5 \
  --retry 15 --retry-connrefused --retry-delay 2 --retry-max-time 45 \
  "http://127.0.0.1:$port/api/v1/health/ready"
systemctl is-active --quiet "$api_unit"
if "$timer_was_active"; then
  sudo -n systemctl start "$push_timer"
  systemctl is-active --quiet "$push_timer"
fi

printf '\nActive release: %s\n' "$release"
