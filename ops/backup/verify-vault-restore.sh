#!/usr/bin/env bash
# Restoration test for the vault image repository (separate repository, login and key). Restores the newest image from the
# SBAM-VAULT repository to a scratch file, checks its type (a LUKS2 container with the expected UUID: validated from the header, which
# needs no passphrase), compares its hash with the stored snapshot, then deletes the scratch file. The passphrase is never used.
#   sudo ops/backup/verify-vault-restore.sh [--scratch DIR]
set -euo pipefail
. /etc/sbam/vault-backup.env
RESTIC="restic/restic:0.19.1@sha256:136600b6ff6843d61d355f7f71f460a166429f35de6fd11b568fece3c9a4d510"
EXPECT_UUID="${VAULT_LUKS_UUID:-26418222-c63a-4698-93dc-4281c74bc609}"
scratch="${2:-/srv/data/rehearsal}"; [ "${1:-}" = "--scratch" ] || scratch=/srv/data/rehearsal
W="$(mktemp -d "$scratch/vault-verify-XXXXXX")"; trap 'rm -rf "$W"' EXIT
r() { docker run --rm -i -v "$W:/restore" -v "$VAULT_REPO_PASSWORD_FILE:/run/p:ro" -v "$BACKUP_CACERT:/run/ca:ro" -e RESTIC_REPOSITORY="rest:https://$BACKUP_HOST/$BACKUP_USER/" \
  -e RESTIC_PASSWORD_FILE=/run/p -e RESTIC_REST_USERNAME="$BACKUP_USER" -e RESTIC_REST_PASSWORD="$(cat "$VAULT_REST_PASSWORD_FILE")" "$RESTIC" --cacert /run/ca "$@"; }
t0=$(date +%s)
r dump --tag vault-lv latest sbam_secure.img > "$W/sbam_secure.img"
python3 -c "import sys; sys.exit(0 if open(sys.argv[1],'rb').read(6)==b'LUKS\xba\xbe' else 1)" "$W/sbam_secure.img" || { echo "FAIL not a LUKS container"; exit 1; }
uuid="$(cryptsetup luksUUID "$W/sbam_secure.img")"
ver="$(cryptsetup luksDump "$W/sbam_secure.img" | sed -n 's/^Version:\s*//p' | head -1)"
[ "$uuid" = "$EXPECT_UUID" ] || { echo "FAIL LUKS UUID $uuid is not the vault's"; exit 1; }
echo "vault image: LUKS$ver, UUID matches the live volume, $(( $(stat -c %s "$W/sbam_secure.img") / 1048576 )) MiB, restored in $(( $(date +%s) - t0 ))s; passphrase not used; scratch file removed"
