#!/usr/bin/env bash
# Remplace les données de Baro en ligne par celles envoyées depuis le PC (envoyer-mes-donnees.cmd).
#   bash /opt/papote/deploy/importer.sh /tmp/papote-donnees.tgz
# Les données en ligne actuelles sont d'abord sauvegardées dans /var/backups/papote.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
ARCHIVE=$(readlink -f "${1:?Indique le fichier à importer}")

if [ "$(id -u)" -ne 0 ]; then echo "Lance ce script en root (ou avec sudo)."; exit 1; fi
if [ ! -f .env ] || ! docker compose ps --services 2>/dev/null | grep -qx papote; then
  echo "❌ Baro n'est pas encore installé sur ce serveur : lance d'abord mettre-en-ligne.cmd."
  exit 1
fi

# 1. Vérifier l'archive avant de toucher à quoi que ce soit
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
tar -xzf "$ARCHIVE" -C "$WORK"
if [ ! -f "$WORK/db.json" ]; then echo "❌ Archive invalide : db.json manquant."; exit 1; fi
if find "$WORK" -mindepth 1 ! -path "$WORK/db.json" ! -path "$WORK/uploads" ! -path "$WORK/uploads/*" | grep -q .; then
  echo "❌ Archive invalide : fichiers inattendus."; exit 1
fi
chmod -R a+rX "$WORK" # lisible par l'utilisateur du conteneur
docker compose run --rm --no-deps -T -v "$WORK:/import:ro" papote node -e "
  const db = JSON.parse(require('fs').readFileSync('/import/db.json', 'utf8'));
  if (!Array.isArray(db.users) || !db.users.length) throw new Error('aucun compte');
  console.log('Données reçues : ' + db.users.length + ' compte(s), ' + db.messages.length + ' message(s).');
" || { echo "❌ db.json illisible : rien n'a été modifié."; exit 1; }

# 2. Ce qui sera remplacé
ONLINE=$(docker compose exec -T papote node -e "
  const f = '/data/db.json'; const fs = require('fs');
  console.log(fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).users.length : 0);
" 2>/dev/null || echo 0)
if [ "$ONLINE" != "0" ]; then
  echo
  echo "⚠️  Baro en ligne contient déjà $ONLINE compte(s). Ils seront REMPLACÉS par tes données locales"
  echo "   (une sauvegarde est faite juste avant)."
  read -rp "   Tape REMPLACER pour continuer : " OK
  if [ "$OK" != "REMPLACER" ]; then echo "Annulé : rien n'a été modifié."; exit 1; fi
fi

# 3. Sauvegarde de sécurité, arrêt propre, remplacement, redémarrage
echo "==> Sauvegarde des données en ligne actuelles…"
bash ./sauvegarder.sh
SAFETY="/var/backups/papote/avant-import-$(date +%F-%H%M%S).tar.gz"
cp "$(ls -t /var/backups/papote/papote-*.tar.gz | head -1)" "$SAFETY"
echo "   Copie de sécurité : $SAFETY"

echo "==> Remplacement des données…"
docker compose stop papote
# Les clés de notification (vapid.json) du serveur sont gardées
docker compose run --rm --no-deps -T -v "$WORK:/import:ro" papote sh -c '
  set -e
  rm -rf /data/uploads /data/db.json /data/db.json.tmp
  mkdir -p /data/uploads
  cp /import/db.json /data/db.json
  if [ -d /import/uploads ]; then cp -R /import/uploads/. /data/uploads/; fi
'
docker compose start papote

for _ in $(seq 1 30); do
  if docker compose exec -T papote node -e "fetch('http://127.0.0.1:3000/api/ping').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
    rm -f "$ARCHIVE"
    echo
    echo "✅ Tes données sont en ligne. Chacun se reconnecte avec son pseudo et son mot de passe habituels."
    exit 0
  fi
  sleep 2
done
echo "❌ Baro ne redémarre pas. Pour revenir en arrière :"
echo "   docker compose stop papote"
echo "   docker compose run --rm --no-deps -T -v $SAFETY:/b.tgz:ro papote sh -c 'rm -rf /data/* && tar -xzf /b.tgz -C /data'"
echo "   docker compose start papote"
exit 1
