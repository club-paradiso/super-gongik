#!/usr/bin/env bash
# Apply the migrations to a fresh throwaway database and run the SQL policy
# tests. Needs psql and a PostgreSQL 15+ server you may create databases on:
#
#   DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres \
#     supabase/tests/run-db-tests.sh
#
# Plain PostgreSQL gets supabase/tests/shim/supabase-auth.sql first (roles,
# auth.users, auth.uid()). Set SKIP_AUTH_SHIM=1 when the server already is a
# local Supabase database. Never point this at a hosted project.
set -euo pipefail

: "${DATABASE_URL:?set DATABASE_URL to an admin connection string}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../.." && pwd)"
db="super_gongik_test_$$"
upgrade_db="${db}_upgrade"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -c "create database $db"
cleanup() {
  psql "$DATABASE_URL" -q -c "drop database if exists $db with (force)" >/dev/null
  psql "$DATABASE_URL" -q -c "set client_min_messages = warning" \
    -c "drop database if exists $upgrade_db with (force)" >/dev/null
}
trap cleanup EXIT

url_for() { python3 -c 'import sys, urllib.parse as u; p = u.urlparse(sys.argv[1]); print(p._replace(path="/" + sys.argv[2]).geturl())' "$DATABASE_URL" "$1"; }
test_url="$(url_for "$db")"
run() { psql "$test_url" -v ON_ERROR_STOP=1 -q -X "$@"; }

if [ "${SKIP_AUTH_SHIM:-0}" != "1" ]; then
  run -f "$here/shim/supabase-auth.sql"
fi
for migration in "$root"/supabase/migrations/*.sql; do
  run -o /dev/null -f "$migration"
done
for test in "$here"/database/*.test.sql; do
  # :test_url lets a test open more sessions (dblink) for concurrency checks.
  run -o /dev/null -v test_url="$test_url" -f "$test"
done

# Upgrade tests: data written under the previous schema must survive a
# migration. For upgrade/<migration>.pre.sql, apply the migrations before
# <migration>, run .pre.sql, apply the rest, then run .post.sql.
if [ "${SKIP_AUTH_SHIM:-0}" = "1" ]; then
  echo "upgrade tests skipped (they need a fresh plain PostgreSQL database)"
  exit 0
fi
upgrade_url="$(url_for "$upgrade_db")"
up() { psql "$upgrade_url" -v ON_ERROR_STOP=1 -q -X "$@"; }
for pre in "$here"/upgrade/*.pre.sql; do
  [ -e "$pre" ] || continue
  target="$(basename "$pre" .pre.sql)"
  psql "$DATABASE_URL" -q -c "set client_min_messages = warning" \
    -c "drop database if exists $upgrade_db with (force)" >/dev/null
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -c "create database $upgrade_db"
  up -f "$here/shim/supabase-auth.sql"
  for migration in "$root"/supabase/migrations/*.sql; do
    if [[ "$(basename "$migration" .sql)" < "$target" ]]; then
      up -o /dev/null -f "$migration"
    fi
  done
  up -o /dev/null -f "$pre"
  for migration in "$root"/supabase/migrations/*.sql; do
    if [[ ! "$(basename "$migration" .sql)" < "$target" ]]; then
      up -o /dev/null -f "$migration"
    fi
  done
  up -o /dev/null -f "$here/upgrade/$target.post.sql"
done
