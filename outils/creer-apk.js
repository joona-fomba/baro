// Fabrique l'application Android de Baro (Trusted Web Activity, via Bubblewrap de Google).
//
//   node outils/creer-apk.js baro.mon-domaine.fr                  version finale (Play Store)
//   node outils/creer-apk.js baro.mon-domaine.fr --empreinte-play AA:BB:…
//                                                                   ajoute l'empreinte de la clé de signature du Play Store
//   node outils/creer-apk.js --test                                  version de test pour ton Wi-Fi (https://<ip>:3443)
//
// Résultat dans android/sortie/ : un .apk (à installer directement) et un .aab (à envoyer au Play Store).
// Le fichier assetlinks.json (à la racine) prouve au téléphone que l'appli et le site sont à toi :
// il est servi par Baro sur /.well-known/assetlinks.json (relance mettre-en-ligne.cmd après une nouvelle clé).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const ANDROID = path.join(ROOT, 'android');
const KEY_DIR = path.join(ANDROID, 'cle');
const KEYSTORE = path.join(KEY_DIR, 'papote-upload.jks');
const KEY_PASS_FILE = path.join(KEY_DIR, 'mot-de-passe.txt');
const ALIAS = 'papote';
const TOOLS = path.join(process.env.LOCALAPPDATA || os.homedir(), 'papote-android');
const JDK = path.join(TOOLS, 'jdk');
const SDK = path.join(TOOLS, 'sdk');
const BW = path.join(TOOLS, 'bubblewrap');
const BUILD_TOOLS = '36.1.0';
const PLATFORM = 'android-36';
const BUBBLEWRAP_VERSION = '1.28.1';
const CMDLINE_TOOLS = '17093898';

const step = (t) => console.log(`\n==> ${t}`);
function fail(msg) {
  console.error(`\n❌ ${msg}`);
  process.exit(1);
}
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: false, ...opts, env: { ...process.env, ...toolEnv(), ...(opts.env || {}) } });
  if (r.error) fail(`${path.basename(cmd)} : ${r.error.message}`);
  if (r.status !== 0) fail(`${path.basename(cmd)} a échoué (code ${r.status}).`);
  return r;
}
// Variante non bloquante : indispensable quand ce même processus sert les icônes à Bubblewrap
function runAsync(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: 'inherit', ...opts, env: { ...process.env, ...toolEnv(), ...(opts.env || {}) } });
    child.on('error', (e) => fail(`${path.basename(cmd)} : ${e.message}`));
    child.on('exit', (code) => (code === 0 ? resolve() : fail(`${path.basename(args[0] || cmd)} a échoué (code ${code}).`)));
  });
}
const toolEnv = () => ({ JAVA_HOME: JDK, ANDROID_HOME: SDK, ANDROID_SDK_ROOT: SDK, Path: `${path.join(JDK, 'bin')};${process.env.Path || process.env.PATH}` });
// Bubblewrap lance « gradlew.bat » depuis le dossier du projet : ce réglage de Windows l'en empêcherait
delete process.env.NoDefaultCurrentDirectoryInExePath;
const exe = (name) => path.join(JDK, 'bin', name + (process.platform === 'win32' ? '.exe' : ''));

// ---------- Arguments ----------
const args = process.argv.slice(2);
const testMode = args.includes('--test');
const playIdx = args.indexOf('--empreinte-play');
const playPrint = playIdx >= 0 ? String(args[playIdx + 1] || '').toUpperCase() : null;
const pkgIdx = args.indexOf('--package');
// (les valeurs qui suivent --empreinte-play et --package ne sont pas l'adresse)
let domain = args.find((a, i) => !a.startsWith('--') && !(playIdx >= 0 && i === playIdx + 1) && !(pkgIdx >= 0 && i === pkgIdx + 1));
if (playIdx >= 0 && !/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(playPrint))
  fail("Empreinte du Play Store invalide. Copie-la depuis Play Console → ton appli → Tester et publier → Intégrité de l'appli → Clé de signature d'appli → Empreinte du certificat SHA-256.");

let host, packageId;
if (testMode) {
  const { lanAddresses } = require(path.join(ROOT, 'https-local'));
  const ip = lanAddresses()[0];
  if (!ip) fail('Aucun réseau Wi-Fi détecté pour la version de test.');
  host = `${ip}:3443`;
  packageId = 'fr.baro.test';
} else {
  if (!domain) fail('Indique l\'adresse de Baro en ligne, par exemple : creer-apk.cmd baro.mon-domaine.fr');
  domain = domain.replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase();
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain)) fail(`Adresse invalide : ${domain}`);
  host = domain;
  // Identifiant de l'appli : le domaine à l'envers (fr.mon_domaine.baro). Il ne pourra plus changer une fois publié.
  packageId = pkgIdx >= 0 ? args[pkgIdx + 1] : domain.split('.').reverse().map((p) => p.replace(/-/g, '_').replace(/^(\d)/, 'x$1')).join('.');
  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(packageId)) fail(`Identifiant d'appli invalide : ${packageId}`);
}

// ---------- Outils (Java, Android SDK, Bubblewrap) ----------
async function download(url, file, check) {
  const r = await fetch(url, { redirect: 'follow' });
  if (!r.ok) fail(`Téléchargement impossible (${r.status}) : ${url}`);
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  if (check) {
    const got = crypto.createHash(check.algo).update(fs.readFileSync(file)).digest('hex');
    if (got !== check.hash) { fs.rmSync(file); fail(`Fichier corrompu (empreinte ${check.algo} incorrecte) : ${url}`); }
  }
}
const unzip = (file, dir) => { fs.mkdirSync(dir, { recursive: true }); run('tar', ['-xf', file, '-C', dir]); };

async function ensureTools() {
  const dl = path.join(TOOLS, 'telechargements');
  fs.mkdirSync(dl, { recursive: true });
  if (!fs.existsSync(exe('java'))) {
    step('Installation de Java 17 (Temurin, environ 190 Mo)…');
    const [asset] = await (await fetch('https://api.adoptium.net/v3/assets/latest/17/hotspot?os=windows&architecture=x64&image_type=jdk&vendor=eclipse')).json();
    const zip = path.join(dl, 'jdk17.zip');
    await download(asset.binary.package.link, zip, { algo: 'sha256', hash: asset.binary.package.checksum });
    const tmp = path.join(TOOLS, 'jdk-tmp');
    fs.rmSync(tmp, { recursive: true, force: true });
    unzip(zip, tmp);
    fs.renameSync(path.join(tmp, fs.readdirSync(tmp)[0]), JDK);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const sdkmanager = path.join(SDK, 'cmdline-tools', 'latest', 'bin', 'sdkmanager.bat');
  if (!fs.existsSync(sdkmanager)) {
    step('Installation des outils Android de Google (environ 170 Mo)…');
    const xml = await (await fetch('https://dl.google.com/android/repository/repository2-3.xml')).text();
    const name = `commandlinetools-win-${CMDLINE_TOOLS}_latest.zip`;
    const sha1 = new RegExp(`<checksum type="sha1">([0-9a-f]{40})</checksum>\\s*<url>${name}</url>`).exec(xml)?.[1];
    if (!sha1) fail('Version des outils Android introuvable chez Google.');
    const zip = path.join(dl, 'cmdline-tools.zip');
    await download(`https://dl.google.com/android/repository/${name}`, zip, { algo: 'sha1', hash: sha1 });
    const tmp = path.join(TOOLS, 'sdk-tmp');
    fs.rmSync(tmp, { recursive: true, force: true });
    unzip(zip, tmp);
    fs.mkdirSync(path.join(SDK, 'cmdline-tools'), { recursive: true });
    fs.renameSync(path.join(tmp, 'cmdline-tools'), path.join(SDK, 'cmdline-tools', 'latest'));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  if (!fs.existsSync(path.join(SDK, 'platforms', PLATFORM)) || !fs.existsSync(path.join(SDK, 'build-tools', BUILD_TOOLS))) {
    step(`Installation d'Android ${PLATFORM} et build-tools ${BUILD_TOOLS} (licence Android SDK de Google acceptée)…`);
    // Dans un .bat, « ; » sépare les arguments : on passe par cmd avec les guillemets
    run('cmd', ['/d', '/s', '/c', `""${sdkmanager}" --sdk_root="${SDK}" "platforms;${PLATFORM}" "build-tools;${BUILD_TOOLS}""`], { input: 'y\n'.repeat(30), stdio: ['pipe', 'inherit', 'inherit'], windowsVerbatimArguments: true });
  }
  // Bubblewrap attend l'ancienne disposition du SDK (dossier « bin » à la racine) : on y met un lien
  const sdkBin = path.join(SDK, 'bin');
  if (!fs.existsSync(sdkBin)) fs.symlinkSync(path.join(SDK, 'cmdline-tools', 'latest', 'bin'), sdkBin, 'junction');
  const bwCli = path.join(BW, 'node_modules', '@bubblewrap', 'cli', 'bin', 'bubblewrap.js');
  if (!fs.existsSync(bwCli)) {
    step('Installation de Bubblewrap (outil de Google pour les applis web Android)…');
    run('cmd', ['/d', '/c', 'npm.cmd', 'install', '--prefix', BW, `@bubblewrap/cli@${BUBBLEWRAP_VERSION}`, '--no-fund', '--no-audit']);
  }
  // Bubblewrap lit l'emplacement de Java et du SDK dans ~/.bubblewrap/config.json
  const cfgDir = path.join(os.homedir(), '.bubblewrap');
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify({ jdkPath: JDK, androidSdkPath: SDK }, null, 2));
  return bwCli;
}

// ---------- Clé de signature ----------
function ensureKey() {
  fs.mkdirSync(KEY_DIR, { recursive: true });
  if (!fs.existsSync(KEYSTORE)) {
    step('Création de ta clé de signature (une seule fois)…');
    const pass = crypto.randomBytes(18).toString('base64url');
    run(exe('keytool'), ['-genkeypair', '-keystore', KEYSTORE, '-storetype', 'PKCS12', '-alias', ALIAS, '-keyalg', 'RSA', '-keysize', '3072',
      '-validity', '10000', '-storepass', pass, '-keypass', pass, '-dname', 'CN=Baro, O=Baro, C=FR'], { stdio: ['ignore', 'ignore', 'inherit'] });
    fs.writeFileSync(KEY_PASS_FILE, pass + '\n');
    fs.writeFileSync(path.join(KEY_DIR, 'LISEZ-MOI.txt'),
      "Clé de signature de l'application Android Baro.\r\n\r\n" +
      "- Fais une copie de ce dossier en lieu sûr (clé USB, coffre-fort de mots de passe).\r\n" +
      "- Ne la partage JAMAIS : avec elle, on peut publier une fausse mise à jour de ton appli.\r\n" +
      "- Le Play Store a besoin de la MÊME clé pour chaque mise à jour. Si tu la perds, il faut\r\n" +
      "  demander une nouvelle clé d'importation au support Google Play (quelques jours).\r\n");
  }
  const pass = fs.readFileSync(KEY_PASS_FILE, 'utf8').trim();
  // Sortie de keytool en anglais quelle que soit la langue de Windows (format stable)
  const r = spawnSync(exe('keytool'), ['-J-Duser.language=en', '-J-Duser.country=US', '-list', '-v', '-keystore', KEYSTORE, '-alias', ALIAS, '-storepass', pass], { encoding: 'utf8' });
  const sha256 = /SHA[ -]?256:\s*([0-9A-F:]{95})/.exec(r.stdout || '')?.[1];
  if (!sha256) fail('Impossible de lire la clé de signature : ' + (r.stderr || r.stdout));
  return { pass, sha256 };
}

// ---------- Fichier assetlinks.json (servi par Baro) ----------
function updateAssetLinks(pkg, prints) {
  const file = path.join(ROOT, 'assetlinks.json');
  let list = [];
  try { list = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const old = list.find((s) => s.target?.package_name === pkg);
  const all = [...new Set([...(old?.target.sha256_cert_fingerprints || []), ...prints])];
  list = list.filter((s) => s.target?.package_name !== pkg);
  list.push({ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: all } });
  fs.writeFileSync(file, JSON.stringify(list, null, 2) + '\n');
  return all;
}

// ---------- Programme ----------
(async () => {
  const bwCli = await ensureTools();
  const key = ensureKey();

  // Version : augmente à chaque fabrication (le Play Store refuse deux fois le même numéro)
  const versionFile = path.join(ANDROID, testMode ? 'version-test.json' : 'version.json');
  const prev = fs.existsSync(versionFile) ? JSON.parse(fs.readFileSync(versionFile, 'utf8')) : { code: 0 };
  const version = { code: prev.code + 1, name: `1.0.${prev.code + 1}`, host, packageId };

  // Bubblewrap télécharge les icônes depuis une adresse web : on les sert depuis ce PC le temps de la fabrication
  const pub = path.join(ROOT, 'public');
  const icons = http.createServer((req, res) => {
    const f = path.join(pub, path.basename(req.url));
    if (!/^\/icon-\d+\.png$/.test(req.url) || !fs.existsSync(f)) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': 'image/png' }).end(fs.readFileSync(f));
  });
  await new Promise((r) => icons.listen(0, '127.0.0.1', r));
  const iconBase = `http://127.0.0.1:${icons.address().port}`;

  const project = path.join(ANDROID, testMode ? 'projet-test' : 'projet');
  fs.rmSync(project, { recursive: true, force: true });
  fs.mkdirSync(project, { recursive: true });
  const manifest = {
    packageId,
    host,
    name: testMode ? 'Baro (test)' : 'Baro',
    launcherName: testMode ? 'Baro test' : 'Baro',
    display: 'standalone',
    orientation: 'portrait',
    themeColor: '#4527A0',
    themeColorDark: '#4527A0',
    navigationColor: '#4527A0',
    navigationColorDark: '#4527A0',
    navigationDividerColor: '#4527A0',
    navigationDividerColorDark: '#4527A0',
    backgroundColor: '#F0F2F5',
    enableNotifications: true,
    startUrl: '/',
    iconUrl: `${iconBase}/icon-512.png`,
    maskableIconUrl: `${iconBase}/icon-512.png`,
    splashScreenFadeOutDuration: 300,
    signingKey: { path: KEYSTORE, alias: ALIAS },
    appVersion: version.name,
    appVersionCode: version.code,
    shortcuts: [],
    generatorApp: 'bubblewrap-cli',
    fallbackType: 'customtabs',
    features: { locationDelegation: { enabled: true } }, // partage de position : l'appli demande elle-même l'accès
    alphaDependencies: { enabled: false },
    enableSiteSettingsShortcut: true,
    isChromeOSOnly: false,
    isMetaQuest: false,
    minSdkVersion: 24, // Android 7 et plus (minimum de Bubblewrap)
  };
  fs.writeFileSync(path.join(project, 'twa-manifest.json'), JSON.stringify(manifest, null, 2));

  step(`Génération du projet Android (${packageId}, ${host}, version ${version.name})…`);
  await runAsync(process.execPath, [bwCli, 'update', '--skipVersionUpgrade', `--manifest=${path.join(project, 'twa-manifest.json')}`, `--directory=${project}`], { cwd: project, stdio: ['ignore', 'inherit', 'inherit'] });
  icons.close();

  step('Fabrication de l\'APK et de l\'AAB (la première fois, Gradle télécharge ~300 Mo)…');
  run(process.execPath, [bwCli, 'build', '--skipPwaValidation', `--manifest=${path.join(project, 'twa-manifest.json')}`, `--directory=${project}`], {
    cwd: project,
    env: { BUBBLEWRAP_KEYSTORE_PASSWORD: key.pass, BUBBLEWRAP_KEY_PASSWORD: key.pass },
  });

  const out = path.join(ANDROID, 'sortie');
  fs.mkdirSync(out, { recursive: true });
  const base = testMode ? `Baro-test-${version.name}` : `Baro-${version.name}`;
  fs.copyFileSync(path.join(project, 'app-release-signed.apk'), path.join(out, base + '.apk'));
  if (!testMode) fs.copyFileSync(path.join(project, 'app-release-bundle.aab'), path.join(out, base + '.aab'));
  fs.writeFileSync(versionFile, JSON.stringify(version, null, 2));
  const prints = updateAssetLinks(packageId, [key.sha256, ...(playPrint ? [playPrint] : [])]);

  console.log(`\n✅ Application Android prête (version ${version.name}) :`);
  console.log(`   ${path.join(out, base + '.apk')}   ← à installer directement sur un téléphone`);
  if (!testMode) console.log(`   ${path.join(out, base + '.aab')}   ← à envoyer sur le Play Store`);
  console.log(`   Identifiant de l'appli : ${packageId}`);
  console.log(`   Empreintes autorisées dans assetlinks.json : ${prints.length}`);
  if (testMode) {
    console.log('\n   Version de test : lance Baro sur ce PC (npm.cmd start), installe le certificat sur le téléphone');
    console.log('   (page /telephone), puis installe cet APK. Elle ne marche que sur ton Wi-Fi.');
  } else {
    console.log('\n   Relance mettre-en-ligne.cmd pour publier assetlinks.json sur ton serveur.');
    if (!playPrint) console.log('   Après le premier envoi sur le Play Store, ajoute l\'empreinte de Google avec --empreinte-play (voir android/PLAY-STORE.md).');
  }
})().catch((e) => fail(e.stack || e.message));
