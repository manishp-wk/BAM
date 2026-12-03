#!/usr/bin/env bash
# Retention for the VAULT repository only, independent of the application backups' policy (scripts/backup-prune.sh): weekly images,
# so keep 8 weekly and 6 monthly, plus anything tagged `keep` (a pinned baseline). Runs on the backup host: the VM login is append-only.
set -euo pipefail
RESTIC="restic/restic:0.19.1@sha256:136600b6ff6843d61d355f7f71f460a166429f35de6fd11b568fece3c9a4d510"
data="${BACKUP_DATA_DIR:-/srv/sbam-backup}"; keys="${BACKUP_KEYS_DIR:-/etc/sbam-backup/keys}"
docker run --rm --network none -v "$data/sbam-vault:/repo" -v "$keys/sbam-vault.password:/run/key:ro" \
  -e RESTIC_REPOSITORY=/repo -e RESTIC_PASSWORD_FILE=/run/key "$RESTIC" \
  forget --group-by host --keep-weekly 8 --keep-monthly 6 --keep-last 1 --keep-tag keep --prune
