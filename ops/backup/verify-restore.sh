#!/usr/bin/env bash
# Restoration test for the local backup repository (interim; the full monthly drill is scripts/restore-drill.sh on a clean VM).
#
#   sudo ops/backup/verify-restore.sh [--set <id>|latest]
#
# Restores the newest (or a named) set FROM THE RESTIC REPOSITORY (not from the local work files), checks every file against
# manifest.json, restores every database in the set into a throwaway PostgreSQL on a network-less container, and compares table counts
# with the live databases. Touches nothing live. Prints RPO (age of the set) and RTO (restore time). Exit 0 only if everything holds.
set -euo pipefail
S="${BACKUP_SECRET_DIR:-/etc/sbam/secrets}"; ENVF="${BACKUP_ENV_FILE:-/etc/sbam/backup.env}"
. "$ENVF"
RESTIC="restic/restic:0.19.1@sha256:136600b6ff6843d61d355f7f71f460a166429f35de6fd11b568fece3c9a4d510"
PG="postgres:16.15-alpine"
set_id="latest"; [ "${1:-}" = "--set" ] && set_id="$2"
W="$(mktemp -d)"
PG_ID=""
cleanup() {
  if [ -n "$PG_ID" ]; then docker rm -f "$PG_ID" >/dev/null 2>&1; fi
  rm -rf "$W"
}
trap cleanup EXIT
t0=$(date +%s)
restic() { docker run --rm -v "$W:/restore" -v "$S/backup_repo_password:/run/p:ro" -v "$BACKUP_CACERT:/run/ca:ro" \
  -e RESTIC_REPOSITORY="rest:https://$BACKUP_HOST/$BACKUP_USER/" -e RESTIC_PASSWORD_FILE=/run/p -e RESTIC_REST_USERNAME="$BACKUP_USER" \
  -e RESTIC_REST_PASSWORD="$(cat "$S/backup_rest_password")" "$RESTIC" --cacert /run/ca "$@"; }
# Database sets are tagged sbam-<env> (and set:<id>); the vault image (tag vault-lv, 8 GiB) must never be "latest" here.
if [ "$set_id" = latest ]; then sel=(latest --tag "sbam-${BACKUP_ENV:-dev}"); else sel=(latest --tag "set:$set_id"); fi
restic restore "${sel[@]}" --target /restore >/dev/null
dir="$(find "$W" -name manifest.json -printf '%h\n' | head -1)"
[ -n "$dir" ] || { echo "FAIL no manifest in the restored snapshot"; exit 1; }
sid="$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['set'])" "$dir/manifest.json")"
python3 - "$dir" <<'PY'
import hashlib, json, sys, pathlib
d = pathlib.Path(sys.argv[1]); m = json.load(open(d / "manifest.json"))
bad = [f for f, v in m["files"].items() if hashlib.sha256((d / f).read_bytes()).hexdigest() != v["sha256"] or (d / f).stat().st_size != v["size"]]
print(f"manifest: {len(m['files'])} files, {'ALL MATCH' if not bad else 'MISMATCH ' + ', '.join(bad)}")
sys.exit(1 if bad else 0)
PY
# Type and compatibility, not just integrity: this must be an application set (not a volume image), for this environment, whose dumps
# were made by a PostgreSQL major version the restore target can read.
python3 - "$dir" "${BACKUP_ENV:-dev}" <<'PY'
import json, re, sys, pathlib
d = pathlib.Path(sys.argv[1]); m = json.load(open(d / "manifest.json"))
assert re.fullmatch(r"\d{8}T\d{6}Z", m.get("set", "")), "manifest.set is not a set id: this is not an application backup set"
assert m.get("env") == sys.argv[2], f"manifest.env {m.get('env')!r} is not {sys.argv[2]!r}"
bad = [f for f in m["files"] if not f.endswith((".dump", ".tar"))]
assert not bad and any(f.endswith(".dump") for f in m["files"]), f"unexpected files in a set: {bad}"
print(f"type: application set {m['set']} for env {m['env']}, {len(m['files'])} files")
PY
dumpver="$(docker run --rm --network none -v "$dir:/set:ro" "$PG" pg_restore --list /set/$(ls "$dir" | grep -m1 '\.dump$') 2>/dev/null | sed -n 's/^;[[:space:]]*Dumped from database version:[[:space:]]*\([0-9]*\).*/\1/p' | head -1)"
targetver="$(docker run --rm "$PG" postgres --version | sed -E 's/.* ([0-9]+)\..*/\1/')"
[ -n "$dumpver" ] && [ "$dumpver" -le "$targetver" ] || { echo "FAIL dump from PostgreSQL ${dumpver:-?} cannot be restored by $targetver"; exit 1; }
echo "compatibility: dumps from PostgreSQL $dumpver, restore target $targetver"
PG_ID="$(docker run -d --label sbam.backup.purpose=restore-verification --network none -e POSTGRES_PASSWORD=verify -v "$dir:/set:ro" "$PG")"
for _ in $(seq 1 40); do docker exec "$PG_ID" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
live="$(docker ps -q --filter label=com.docker.compose.project=sbam --filter label=com.docker.compose.service=postgres)"
fail=0; dbs=(); vols=()
# The databases and volumes are whatever the set holds (its manifest), not a list in this script: a reworked schema, another
# database or a new volume needs no change here.
for f in $(python3 -c "import json,sys;print(*sorted(json.load(open(sys.argv[1]))['files']))" "$dir/manifest.json"); do case "$f" in *.dump) dbs+=("${f%.dump}") ;; *.tar) vols+=("${f%.tar}") ;; esac; done
for db in "${dbs[@]}"; do
  docker exec "$PG_ID" createdb -U postgres "$db"
  if ! docker exec "$PG_ID" pg_restore -U postgres -d "$db" --exit-on-error --no-owner --no-privileges "/set/$db.dump" >"$W/restore.log" 2>&1; then
    echo "FAIL database restore failed: $db" >&2
    exit 1
  fi
  q="select count(*) from information_schema.tables where table_schema not in ('pg_catalog','information_schema')"
  a="$(docker exec "$PG_ID" psql -U postgres -d "$db" -Atc "$q")"; b="$(docker exec "$live" psql -U postgres -d "$db" -Atc "$q")"
  r="$(docker exec "$PG_ID" psql -U postgres -d "$db" -Atc "select coalesce(sum(n_live_tup),0)::bigint from pg_stat_user_tables" 2>/dev/null || echo ?)"
  printf '  %-20s tables restored=%s live=%s %s\n' "$db" "$a" "$b" "$([ "$a" = "$b" ] && echo OK || echo DIFFERENT)"
  [ "$a" = "$b" ] || fail=1
done
for v in "${vols[@]}"; do tar -tf "$dir/$v.tar" >/dev/null && echo "  volume $v.tar: readable" || fail=1; done
age=$(( $(date +%s) - $(date -u -d "$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['finished'])" "$dir/manifest.json")" +%s) ))
echo "set $sid: RPO (age) ${age}s, restore time (RTO for this data) $(( $(date +%s) - t0 ))s"
[ "$fail" = 0 ] && echo "RESTORE VERIFIED" || { echo "RESTORE FAILED"; exit 1; }
