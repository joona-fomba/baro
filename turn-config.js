// Serveurs ICE (STUN + TURN) donnés aux navigateurs pour les appels vidéo.
//
// STUN : aide deux navigateurs à se trouver directement (gratuit, ne relaie rien).
// TURN : relaie la vidéo quand la connexion directe est impossible (4G, box ou pare-feu stricts).
//
// Configuration par variables d'environnement, ou par le fichier <data>/turn.json :
//   TURN_URLS      liste séparée par des virgules (ex. "turn:turn.exemple.fr:3478,turns:turn.exemple.fr:5349")
//   TURN_SECRET    secret partagé avec coturn (« use-auth-secret ») : identifiants temporaires, recommandé
//   TURN_USERNAME / TURN_PASSWORD   identifiants fixes (services hébergés comme Metered)
//   TURN_TTL       durée de validité des identifiants temporaires, en secondes (12 h par défaut)
//   TURN_FORCE=1   oblige à passer par le relais (pour vérifier que le TURN marche)
//   STUN_URLS      remplace le serveur STUN par défaut ("" pour n'en mettre aucun)
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DEFAULT_STUN = 'stun:stun.l.google.com:19302';
const list = (v) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map((s) => String(s).trim()).filter(Boolean);
const pick = (...vals) => vals.find((v) => v !== undefined && v !== null);

function loadTurnConfig(dataDir, env = process.env) {
  const warnings = [];
  let file = {};
  const filePath = path.join(dataDir, 'turn.json');
  if (fs.existsSync(filePath)) {
    try {
      file = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (e) {
      warnings.push(`turn.json illisible (${e.message}) : il est ignoré`);
    }
  }
  const cfg = {
    stun: list(pick(env.STUN_URLS, file.stun, DEFAULT_STUN)),
    turn: list(pick(env.TURN_URLS, file.urls)),
    secret: pick(env.TURN_SECRET, file.secret) || '',
    username: pick(env.TURN_USERNAME, file.username) || '',
    password: pick(env.TURN_PASSWORD, file.password) || '',
    ttl: Number(pick(env.TURN_TTL, file.ttl)) || 12 * 3600,
    forceRelay: ['1', 'true'].includes(String(pick(env.TURN_FORCE, file.forceRelay, ''))),
  };

  const badStun = cfg.stun.filter((u) => !/^stuns?:/.test(u));
  const badTurn = cfg.turn.filter((u) => !/^turns?:/.test(u));
  if (badStun.length) warnings.push(`adresse STUN ignorée (doit commencer par stun:) : ${badStun.join(', ')}`);
  if (badTurn.length) warnings.push(`adresse TURN ignorée (doit commencer par turn: ou turns:) : ${badTurn.join(', ')}`);
  cfg.stun = cfg.stun.filter((u) => !badStun.includes(u));
  cfg.turn = cfg.turn.filter((u) => !badTurn.includes(u));

  if (cfg.turn.length && !cfg.secret && !(cfg.username && cfg.password)) {
    warnings.push('TURN_URLS est défini sans TURN_SECRET ni TURN_USERNAME/TURN_PASSWORD : le TURN est désactivé');
    cfg.turn = [];
  }
  if (cfg.forceRelay && !cfg.turn.length) {
    warnings.push('TURN_FORCE ignoré : aucun serveur TURN configuré');
    cfg.forceRelay = false;
  }
  cfg.ttl = Math.min(Math.max(cfg.ttl, 600), 7 * 24 * 3600); // entre 10 minutes et 7 jours
  return { cfg, warnings };
}

// Identifiants temporaires au format attendu par coturn (« TURN REST API ») :
// nom = "<expiration unix>:<id>", mot de passe = base64(HMAC-SHA1(secret, nom))
function turnCredentials(secret, id, ttl, now = Date.now()) {
  const username = `${Math.floor(now / 1000) + ttl}:${id}`;
  const credential = crypto.createHmac('sha1', secret).update(username).digest('base64');
  return { username, credential };
}

// Configuration envoyée à un utilisateur connecté (jamais le secret lui-même)
function iceConfigFor(cfg, userId, now = Date.now()) {
  const iceServers = [];
  if (cfg.stun.length) iceServers.push({ urls: cfg.stun });
  if (cfg.turn.length) {
    const creds = cfg.secret
      ? turnCredentials(cfg.secret, userId, cfg.ttl, now)
      : { username: cfg.username, credential: cfg.password };
    iceServers.push({ urls: cfg.turn, ...creds });
  }
  return { iceServers, iceTransportPolicy: cfg.forceRelay ? 'relay' : 'all', turn: cfg.turn.length > 0 };
}

function describeTurn(cfg) {
  if (!cfg.turn.length) return 'Appels : pas de serveur TURN (les appels entre réseaux différents peuvent échouer, voir README)';
  const mode = cfg.secret ? 'identifiants temporaires' : 'identifiants fixes';
  return `Appels : serveur TURN ${cfg.turn.join(', ')} (${mode}${cfg.forceRelay ? ', relais obligatoire' : ''})`;
}

module.exports = { loadTurnConfig, iceConfigFor, turnCredentials, describeTurn };
