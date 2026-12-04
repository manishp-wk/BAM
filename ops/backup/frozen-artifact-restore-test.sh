#!/usr/bin/env bash
# Representative NON-EMPTY frozen-artifact restore test (closeout item 2). PREPARED, NOT RUN (see docs/runbooks/frozen-artifact-restore-test.md).
# The baseline backup holds no artifacts, so `artifacts.verify` checked 0 and the drill had to waive it. This test makes the proof real:
#
#   seed    (in a disposable stack, as the services run): store frozen and unfrozen artifacts of several sizes for two tenants through the
#           application's own StorageBackend and ArtifactRepository, so rows, bytes and sha256 are produced by the real code path.
#   verify  : `python -m sbam_api.artifacts.verify` (frozen) and `--all`; both must report checked == EXPECT and matched == EXPECT.
#   tamper  : flips one byte of one stored object; verify must then FAIL (the check is not vacuous). Run on the restored copy only.
#
# Usage (inside the rehearsal VM, project dir = the release bundle):
#   ops/backup/frozen-artifact-restore-test.sh seed        # prints: seeded frozen=8 all=9
#   ops/backup/frozen-artifact-restore-test.sh verify      # expects frozen 8, all 9 (FROZEN_COUNT, ALL_COUNT override)
#   ops/backup/frozen-artifact-restore-test.sh tamper      # then `verify` must exit non-zero
# It never touches the live stack: refuse to run unless DRILL_VM=1 (set only on the throwaway VM).
set -euo pipefail
[ "${DRILL_VM:-}" = 1 ] || { echo "refusing: set DRILL_VM=1 on the throwaway rehearsal VM only" >&2; exit 2; }
api() { docker compose -p "${SBAM_PROJECT:-sbam}" exec -T sbam-api /bin/sh /sbam/with-secrets.sh "$@"; }
FROZEN="${FROZEN_COUNT:-8}"; ALL="${ALL_COUNT:-9}"

case "${1:-}" in
seed)
  api python - <<'PY'
import os, uuid
from sbam_api.artifacts.models import ArtifactKind
from sbam_api.artifacts.repository import ArtifactRepository
from sbam_api.core.settings import load_settings
from sbam_api.db.session import make_engine, make_sessionmaker
from sbam_api.storage.base import Kind, StorageScope
from sbam_api.storage.factory import make_backend
from sbam_api.db.repository import TenantContext  # tenant scoping is part of the real code path

settings = load_settings(); storage = make_backend(settings); sessions = make_sessionmaker(make_engine(settings.database_url))
tenants = [uuid.uuid5(uuid.NAMESPACE_DNS, f"drill-tenant-{i}") for i in range(2)]
project = uuid.uuid5(uuid.NAMESPACE_DNS, "drill-project")
sizes = [1_024, 64 * 1024, 5 * 1024 * 1024, 50 * 1024 * 1024]  # tiny, small, typical bundle, large
n = {"frozen": 0, "all": 0}
for tenant in tenants:
    with sessions() as s:
        repo = ArtifactRepository(s, TenantContext(tenant, project))
        for i, size in enumerate(sizes):
            for frozen in ([True, False] if i == 0 and tenant == tenants[0] else [True]):
                stored = storage.put(os.urandom(size), StorageScope(tenant, project), Kind.CODE, "application/x-tar")
                repo.index(ArtifactKind.CODE_BUNDLE, stored, created_by="restore-test").is_frozen = frozen
                n["all"] += 1; n["frozen"] += frozen
        s.commit()
print(f"seeded frozen={n['frozen']} all={n['all']}")
PY
  ;;
verify)
  f="$(api python -m sbam_api.artifacts.verify)"; a="$(api python -m sbam_api.artifacts.verify --all)"; echo "$f"; echo "$a"
  python3 - "$f" "$a" "$FROZEN" "$ALL" <<'PY'
import json, sys
f, a = json.loads(sys.argv[1]), json.loads(sys.argv[2]); ef, ea = int(sys.argv[3]), int(sys.argv[4])
ok = f["ok"] and a["ok"] and f["checked"] == f["matched"] == ef and a["checked"] == a["matched"] == ea
print("RESULT:", "PASS" if ok else "FAIL", f"(frozen {f['checked']}/{ef}, all {a['checked']}/{ea})"); sys.exit(0 if ok else 1)
PY
  ;;
tamper)
  api python - <<'PY'
from sbam_api.artifacts.repository import every_artifact
from sbam_api.core.settings import load_settings
from sbam_api.db.session import make_engine, make_sessionmaker
settings = load_settings()
with make_sessionmaker(make_engine(settings.database_url))() as s:
    a = next(iter(every_artifact(s, frozen_only=True)))
    print(a.storage_key)
PY
  echo "flip one byte of that object in the storage volume (docker run --rm -v sbam_storage:/s alpine sh -c 'printf X | dd of=/s/<path> bs=1 count=1 conv=notrunc'), then run: verify  (must FAIL)"
  ;;
*) sed -n 2,16p "$0"; exit 2 ;;
esac
