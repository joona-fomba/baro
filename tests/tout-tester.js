// Lance toutes les suites de tests de Baro, l'une après l'autre
// usage (depuis chat-app) : node tests/tout-tester.js
// Les tests utilisent toujours un dossier de données temporaire : jamais le vrai dossier data/.
const { spawnSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const APP = path.resolve(process.argv[2] || path.join(__dirname, '..')), S = __dirname;
const missing = [];
const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((b) => fs.existsSync(b));
const withServer = ['e2e', 'e2e-groups', 'e2e-block', 'e2e-gcall', 'e2e-gphoto', 'e2e-admins', 'e2e-crypto', 'e2e-push', 'e2e-antispam', 'e2e-https', 'e2e-video-size'];
const self = ['e2e-legal', 'e2e-prod', 'export', 'turn', 'migration', 'certs', 'voice', 'video', 'purge', 'delete', 'reply', 'react', 'forward', 'pin', 'search', 'edit', 'ephemeral', 'theme', 'mute', 'readby', 'mention', 'archive', 'location', 'live', 'schedule', 'docs', 'poll', 'star', 'gallery', 'lock', 'cloud', 'connecting', 'status-video', 'status-voice', 'status-reply', 'status-viewers', 'status-react', 'status-privacy', 'status-mute', 'invite', 'avatar-view', 'about', 'lastseen', 'voice-typing', 'voice-speed', 'voice-preview', 'drafts', 'offline', 'offline-media', 'netbanner', 'back', 'voice-chain', 'global-search', 'search-docs', 'settings', 'push-bg', 'notif-text', 'flipcam', 'call-closed', 'calls-plus', 'calls-more', 'call-link', 'call-rec', 'more', 'hand', 'home', 'i18n', 'help-voices']
  .map((n) => (n.startsWith('e2e') ? n : 'e2e-' + n));
const fails = [];
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
for (const name of withServer) {
  const file = path.join(S, name + '.js');
  if (!fs.existsSync(file)) { missing.push(name); continue; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baro-all-'));
  const env = { ...process.env, PORT: '3999', DATA_DIR: dir, HTTPS: name === 'e2e-https' ? '1' : '0', ANTISPAM_SCALE: '1000' };
  if (name === 'e2e-antispam') delete env.ANTISPAM_SCALE;
  if (name === 'e2e-https') env.HTTPS_PORT = '3996';
  for (const k of ['PUBLIC_URL', 'INVITE_CODE', 'ADMINS', 'TURN_URLS', 'TURN_SECRET', 'TERMS_REQUIRED', 'SHOTS']) delete env[k];
  const srv = require('child_process').spawn(process.execPath, [path.join(APP, 'server.js')], { env, stdio: 'ignore' });
  sleep(2500);
  const r = spawnSync(process.execPath, [file, APP, dir], { env, encoding: 'utf8', timeout: 300000 });
  srv.kill(); sleep(500);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log((r.status === 0 ? 'OK   ' : 'ÉCHEC ') + name);
  if (r.status !== 0) { fails.push(name); console.log((r.stdout || '').slice(-1500) + (r.stderr || '').slice(-1500)); }
}
for (const name of [...self, 'e2e-turn-browser']) {
  const file = path.join(S, name + '.js');
  if (!fs.existsSync(file)) { missing.push(name); continue; }
  const env = { ...process.env }; delete env.SHOTS;
  const r = spawnSync(process.execPath, [file, APP, ...(name === 'e2e-turn-browser' ? [EDGE] : [])], { env, encoding: 'utf8', timeout: 400000 });
  console.log((r.status === 0 ? 'OK   ' : 'ÉCHEC ') + name);
  if (r.status !== 0) { fails.push(name); console.log((r.stdout || '').slice(-1500) + (r.stderr || '').slice(-1500)); }
}
if (missing.length) console.log(`(${missing.length} anciens tests perdus, non lancés : ${missing.join(', ')})`);
console.log(fails.length ? 'ÉCHECS : ' + fails.join(', ') : 'TOUT PASSE');
process.exit(fails.length ? 1 : 0);
