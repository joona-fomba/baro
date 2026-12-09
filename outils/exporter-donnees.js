// Prépare une copie des données locales de Baro pour les envoyer sur le serveur en ligne.
//
//   node outils/exporter-donnees.js <dossier de sortie>      prépare la copie
//   node outils/exporter-donnees.js --verifier               affiche seulement le résumé
//
// Ce qui est copié : comptes (mots de passe chiffrés), amis, messages, groupes, statuts, blocages,
// signalements et photos. Ce qui est adapté pour l'adresse en ligne :
//   - sessions vidées : chacun se reconnecte avec son mot de passe ;
//   - abonnements aux notifications supprimés : ils sont liés à l'adresse locale ;
//   - appareils de chiffrement désactivés : les navigateurs en créent de nouveaux en ligne.
// Ce qui n'est JAMAIS copié : le certificat local (https/), turn.json et les clés VAPID.
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const arg = process.argv[2];
const checkOnly = arg === '--verifier';
if (!arg) {
  console.error('Utilisation : node outils/exporter-donnees.js <dossier de sortie> | --verifier');
  process.exit(2);
}

function fail(msg) {
  console.error('❌ ' + msg);
  process.exit(1);
}

const dbFile = path.join(DATA_DIR, 'db.json');
if (!fs.existsSync(dbFile)) fail(`Aucune donnée locale trouvée (${dbFile} n'existe pas).`);
let db;
try {
  db = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
} catch (e) {
  fail(`db.json est illisible : ${e.message}`);
}
if (!Array.isArray(db.users) || !Array.isArray(db.messages)) fail("db.json ne ressemble pas à des données de Baro.");
if (!db.users.length) fail('Il n\'y a aucun compte dans les données locales : rien à envoyer.');

const exported = {
  ...db,
  sessions: {},
  pushSubs: [],
  devices: (db.devices || []).map(({ token, ...d }) => ({ ...d, revoked: true })),
};

// Photos : seulement les fichiers simples du dossier uploads (pas de sous-dossiers ni de liens)
const uploadDir = path.join(DATA_DIR, 'uploads');
const files = fs.existsSync(uploadDir)
  ? fs.readdirSync(uploadDir, { withFileTypes: true }).filter((f) => f.isFile() && /^[\w-]+\.(png|jpg|gif|webp|bin)$/.test(f.name)).map((f) => f.name)
  : [];
const bytes = files.reduce((n, f) => n + fs.statSync(path.join(uploadDir, f)).size, 0);

const encrypted = db.messages.filter((m) => m.enc).length;
const mods = db.users.filter((u) => u.moderator).map((u) => u.username);
console.log('Données locales trouvées :');
console.log(`  ${db.users.length} compte(s) : ${db.users.map((u) => u.username).slice(0, 10).join(', ')}${db.users.length > 10 ? '…' : ''}`);
console.log(`  ${db.messages.length} message(s), dont ${encrypted} chiffré(s)`);
console.log(`  ${(db.groups || []).length} groupe(s), ${(db.statuses || []).length} statut(s)`);
console.log(`  ${files.length} photo(s), ${(bytes / 1024 / 1024).toFixed(1)} Mo`);
if (mods.length) console.log(`  Modérateur(s) local(aux), qui le resteront en ligne : ${mods.join(', ')}`);
if (encrypted) {
  console.log(`⚠️  Les ${encrypted} message(s) chiffré(s) ne pourront pas être relus en ligne :`);
  console.log("   leurs clés sont restées dans les navigateurs de ton PC (adresse locale). Les autres messages, si.");
}

if (checkOnly) process.exit(0);

const out = path.resolve(arg);
if (fs.existsSync(out) && fs.readdirSync(out).length) fail(`Le dossier de sortie ${out} n'est pas vide.`);
fs.mkdirSync(path.join(out, 'uploads'), { recursive: true });
fs.writeFileSync(path.join(out, 'db.json'), JSON.stringify(exported));
for (const f of files) fs.copyFileSync(path.join(uploadDir, f), path.join(out, 'uploads', f));
console.log(`Copie prête dans ${out}`);
