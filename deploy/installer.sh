#!/usr/bin/env bash
# Installe ou met à jour Baro sur un serveur Linux (Ubuntu ou Debian), en root.
# Lancé automatiquement par mettre-en-ligne.cmd depuis Windows ; on peut aussi le relancer à la main :
#   bash /opt/papote/deploy/installer.sh
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
DIR=$(pwd)

if [ "$(id -u)" -ne 0 ]; then
  echo "Lance ce script en root (ou avec sudo)."
  exit 1
fi

# --- 1. Docker ---
if ! command -v docker >/dev/null 2>&1; then
  echo "==> Installation de Docker (une seule fois, environ 1 minute)…"
  curl -fsSL https://get.docker.com | sh
fi

PUBLIC_IP=$(curl -fsS4 --max-time 10 https://api.ipify.org || true)

# --- 2. Réglages (demandés une seule fois, gardés dans .env) ---
if [ ! -f .env ]; then
  echo
  echo "==> Réglages de Baro"
  DEFAULT_DOMAIN=""
  [ -n "$PUBLIC_IP" ] && DEFAULT_DOMAIN="$(echo "$PUBLIC_IP" | tr . -).sslip.io"
  while true; do
    read -rp "Nom de domaine (Entrée = ${DEFAULT_DOMAIN:-aucun}, adresse gratuite) : " DOMAIN
    DOMAIN=$(echo "${DOMAIN:-$DEFAULT_DOMAIN}" | tr 'A-Z' 'a-z')
    [[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] && break
    echo "  Nom de domaine invalide (exemple : baro.mon-domaine.fr)."
  done
  while true; do
    read -rp "Ton pseudo Baro (tu seras modérateur) : " ADMIN
    [[ "$ADMIN" =~ ^[[:alnum:]_.-]{3,20}$ ]] && break
    echo "  Pseudo : 3 à 20 caractères (lettres, chiffres, _ . -)."
  done
  while true; do
    read -rp "Code d'invitation pour s'inscrire (Entrée = inscription ouverte à tous) : " INVITE
    [[ -z "$INVITE" || "$INVITE" =~ ^[A-Za-z0-9_-]{4,40}$ ]] && break
    echo "  Code : 4 à 40 caractères (lettres sans accent, chiffres, _ -)."
  done
  SECRET=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
  umask 077
  cat > .env <<EOF
DOMAIN=$DOMAIN
ADMINS=$ADMIN
INVITE_CODE=$INVITE
TURN_SECRET=$SECRET
EOF
  umask 022
  echo "Réglages enregistrés dans $DIR/.env"
fi
# Adresse de contact (politique de confidentialité, exigée par le Play Store) : demandée aussi aux installations existantes
if ! grep -q '^CONTACT_EMAIL=' .env; then
  while true; do
    read -rp "Adresse e-mail de contact, affichée dans la politique de confidentialité (Entrée = aucune) : " EMAIL
    [[ -z "$EMAIL" || "$EMAIL" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]] && break
    echo "  Adresse e-mail invalide."
  done
  echo "CONTACT_EMAIL=$EMAIL" >> .env
fi

set -a
# shellcheck disable=SC1091
. ./.env
set +a

# Le domaine doit pointer vers ce serveur, sinon le certificat HTTPS sera refusé
if [ -n "$PUBLIC_IP" ]; then
  RESOLVED=$(getent ahostsv4 "$DOMAIN" | awk 'NR==1 {print $1}' || true)
  if [ "$RESOLVED" != "$PUBLIC_IP" ]; then
    echo
    echo "⚠️  $DOMAIN pointe vers « ${RESOLVED:-rien} » au lieu de $PUBLIC_IP (ce serveur)."
    echo "   Chez ton fournisseur de domaine, crée un enregistrement A : $DOMAIN → $PUBLIC_IP"
    echo "   Le certificat HTTPS sera obtenu automatiquement dès que ce sera fait."
  fi
fi

# --- 3. Configuration du relais TURN ---
EXTERNAL=""
if [ -n "$PUBLIC_IP" ] && ! hostname -I | tr ' ' '\n' | grep -qx "$PUBLIC_IP"; then
  # Serveur derrière un NAT (AWS, Google Cloud, Oracle…) : coturn doit connaître son IP publique
  PRIVATE_IP=$(hostname -I | awk '{print $1}')
  EXTERNAL="external-ip=$PUBLIC_IP/$PRIVATE_IP"
fi
sed -e "s|@DOMAIN@|$DOMAIN|g" -e "s|@SECRET@|$TURN_SECRET|g" -e "s|@EXTERNAL_IP@|$EXTERNAL|g" \
  turnserver.conf.modele > turnserver.conf
chmod 644 turnserver.conf # lu par coturn (utilisateur « nobody ») ; le dossier, lui, est réservé à root
chmod 700 "$DIR"

# --- 4. Pare-feu ---
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  echo "==> Ouverture des ports dans le pare-feu (ufw)"
  ufw allow 22/tcp >/dev/null
  ufw allow 80/tcp >/dev/null
  ufw allow 443 >/dev/null
  ufw allow 3478 >/dev/null
  ufw allow 49152:65535/udp >/dev/null
fi

# --- 5. Lancement (ou mise à jour) ---
echo "==> Construction et démarrage de Baro…"
docker compose up -d --build --remove-orphans
docker image prune -f >/dev/null

# --- 6. Sauvegarde automatique chaque nuit ---
cat > /etc/cron.d/papote <<EOF
# Sauvegarde quotidienne des données de Baro (voir $DIR/sauvegarder.sh)
17 3 * * * root bash $DIR/sauvegarder.sh >/var/log/papote-sauvegarde.log 2>&1
EOF

# --- 7. Vérification ---
echo "==> Vérification…"
OK=""
for _ in $(seq 1 30); do
  if docker compose exec -T papote node -e "fetch('http://127.0.0.1:3000/api/ping').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
    OK=1
    break
  fi
  sleep 2
done
if [ -z "$OK" ]; then
  echo "❌ Baro ne répond pas. Derniers messages :"
  docker compose logs --tail 40 papote
  exit 1
fi

echo
echo "✅ Baro est en ligne : https://$DOMAIN"
echo "   (au tout premier lancement, le certificat HTTPS peut prendre une minute)"
echo "   Crée tout de suite ton compte « $ADMINS » : c'est lui qui sera modérateur."
[ -n "${INVITE_CODE:-}" ] && echo "   Code d'invitation à donner à tes amis : $INVITE_CODE"
echo
echo "   Si ton hébergeur a un pare-feu dans son interface web, ouvre-y les ports :"
echo "   80 et 443 (TCP), 443 (UDP), 3478 (TCP et UDP), 49152 à 65535 (UDP)."
