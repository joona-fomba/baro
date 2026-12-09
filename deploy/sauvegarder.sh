#!/usr/bin/env bash
# Sauvegarde des données de Baro (comptes, messages, photos, clés) dans /var/backups/papote.
# Lancé chaque nuit par /etc/cron.d/papote. On garde les 14 derniers jours.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
DEST=/var/backups/papote
mkdir -p "$DEST"
chmod 700 "$DEST"
FILE="$DEST/papote-$(date +%F).tar.gz"
docker compose exec -T papote tar -czf - -C /data . > "$FILE.tmp"
mv "$FILE.tmp" "$FILE"
# Au-delà de 14 jours, les sauvegardes sont effacées (promis dans la politique de confidentialité)
find "$DEST" \( -name 'papote-*.tar.gz' -o -name 'avant-import-*.tar.gz' \) -mtime +13 -delete
echo "Sauvegarde : $FILE"
