#!/usr/bin/env bash
# Runs a whole project in real containers. It needs Docker, and uses the ports below.
#   test/smoke.sh [create-nuxt options]
set -euo pipefail

cli="$(cd "$(dirname "$0")/.." && pwd)/bin/index.mjs"
nuxt_docker() { node "$cli" "$@"; }
step() { echo; echo "=== $*"; }
check() { [ "$2" = "$3" ] || { echo "FAILED: $1: expected '$3' but got '$2'"; exit 1; }; echo "ok: $1"; }

tmp="$(mktemp -d)"
project="nuxt-docker-smoke-$$"
cleanup() {
  status=$?
  cd "$tmp/$project" 2>/dev/null && nuxt_docker down --volumes --rmi local >/dev/null 2>&1 || true
  cd / && rm -rf "$tmp"
  exit $status
}
trap cleanup EXIT
export APP_PORT="${APP_PORT:-3900}" HMR_PORT="${HMR_PORT:-24690}" POSTGRES_PORT="${POSTGRES_PORT:-5490}"

step "init"
cd "$tmp"
nuxt_docker init "$project" --template minimal --packageManager "${PACKAGE_MANAGER:-npm}" --gitInit "$@" </dev/null
cd "$project"
check "git repository" "$(test -d .git && echo yes)" "yes"
check "files belong to the host user" "$(find . -not -user "$(id -u)" | head -1)" ""

step "up"
nuxt_docker up -d
mkdir -p some/directory && cd some/directory # everything should work from anywhere in the project
check "exec" "$(nuxt_docker node -e "console.log('a b')" </dev/null)" "a b"
check "exit code" "$(nuxt_docker node -e 'process.exit(7)' </dev/null >/dev/null 2>&1 || echo $?)" "7"
check "create a file" "$(nuxt_docker shell -c 'touch made-in-container && echo done' </dev/null)" "done"
check "its owner" "$(find "$tmp/$project/made-in-container" -user "$(id -u)" | wc -l | tr -d ' ')" "1"
check "root shell" "$(nuxt_docker root-shell -c 'id -u' </dev/null)" "0"

# pnpm reports an error until the build scripts of dependencies are approved, so look for
# the package rather than at the exit code
nuxt_docker "${PACKAGE_MANAGER:-npm}" add is-odd </dev/null >"$tmp/add.log" 2>&1 || true
check "add a package" "$(test -e "$tmp/$project/node_modules/is-odd" && echo yes || cat "$tmp/add.log")" "yes"

step "database"
echo "create table t (x text); insert into t values ('kept')" | nuxt_docker psql -q
check "piped query" "$(echo 'select x from t' | nuxt_docker psql -tA)" "kept"
nuxt_docker pg_dump -Fc > "$tmp/backup" </dev/null
nuxt_docker psql -qc "drop table t" </dev/null
nuxt_docker pg_restore < "$tmp/backup"
check "restored backup" "$(nuxt_docker psql -tAc 'select x from t' </dev/null)" "kept"
check "app reaches the database" "$(nuxt_docker node -e '
  const { hostname, port } = new URL(process.env.DATABASE_URL);
  require("net").connect(port, hostname, () => { console.log("connected"); process.exit(); });
' </dev/null)" "connected"

step "dev"
nuxt_docker dev </dev/null > "$tmp/dev.log" 2>&1 &
for _ in $(seq 60); do
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$APP_PORT" || true)"
  [ "$code" = 200 ] && break
  sleep 1
done
[ "$code" = 200 ] || cat "$tmp/dev.log"
check "page loads" "$code" "200"

echo; echo "All passed"
