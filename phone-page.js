// Page d'aide « Baro sur ton téléphone » (servie en HTTP sur /telephone, avant l'installation du certificat)

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

module.exports = function phonePage(appUrl, caName) {
  const url = esc(appUrl);
  const ca = esc(caName);
  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Baro sur ton téléphone</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: #f0f2f5; color: #111b21; line-height: 1.5; }
  header { background: #4527a0; color: #fff; padding: 22px 20px; text-align: center; }
  header h1 { margin: 0; font-size: 22px; }
  header p { margin: 6px 0 0; opacity: .85; font-size: 14px; }
  main { max-width: 560px; margin: 0 auto; padding: 16px; }
  .step { background: #fff; border-radius: 14px; padding: 16px 18px; margin-bottom: 14px; box-shadow: 0 1px 3px rgba(0,0,0,.08); }
  .step h2 { margin: 0 0 8px; font-size: 17px; display: flex; gap: 10px; align-items: center; }
  .num { background: #4a5fd8; color: #fff; width: 28px; height: 28px; border-radius: 50%; display: inline-grid; place-items: center; font-size: 15px; flex: none; }
  .btn { display: block; text-align: center; background: #4a5fd8; color: #fff; text-decoration: none; padding: 13px; border-radius: 24px; font-weight: 600; margin: 12px 0 4px; border: 0; width: 100%; font-size: 16px; }
  .btn.alt { background: #e9edef; color: #111b21; }
  details { background: #f7f8fa; border-radius: 10px; padding: 10px 14px; margin-top: 10px; }
  summary { font-weight: 600; cursor: pointer; }
  ol { padding-left: 20px; margin: 8px 0 0; }
  li { margin: 4px 0; }
  .muted { color: #667781; font-size: 13px; }
  .status { margin-top: 10px; padding: 10px 12px; border-radius: 10px; font-size: 14px; display: none; }
  .ok { background: #e4e7fd; display: block; }
  .ko { background: #fde8e7; display: block; }
  code { background: #eef0f2; padding: 1px 5px; border-radius: 4px; }
</style>
</head>
<body>
<header>
  <h1>💬 Baro sur ton téléphone</h1>
  <p>Une seule installation, puis Baro marche en HTTPS : chiffrement, caméra et notifications.</p>
</header>
<main>
  <section class="step">
    <h2><span class="num">1</span> Télécharge le certificat</h2>
    <p>C'est la « carte d'identité » de ton ordinateur. Elle permet au téléphone de reconnaître Baro comme un site sûr.</p>
    <a class="btn" href="/baro-ca.crt">⬇️ Télécharger le certificat</a>
    <p class="muted">Il ne fonctionne que pour ton réseau local : il ne peut pas servir à imiter un autre site.</p>
  </section>

  <section class="step">
    <h2><span class="num">2</span> Installe-le</h2>
    <details id="android">
      <summary>📱 Android</summary>
      <ol>
        <li>Ouvre <b>Paramètres</b> et cherche <b>« certificat »</b> dans la barre de recherche.</li>
        <li>Choisis <b>Installer un certificat</b> puis <b>Certificat CA</b> (selon le téléphone : <i>Sécurité → Chiffrement et identifiants → Installer depuis la mémoire</i>).</li>
        <li>Confirme l'avertissement (« Installer quand même »), puis choisis le fichier <code>baro-ca.crt</code> dans Téléchargements.</li>
        <li>Utilise <b>Chrome</b> pour ouvrir Baro. (Firefox n'utilise pas ces certificats par défaut.)</li>
      </ol>
    </details>
    <details id="ios">
      <summary>🍎 iPhone / iPad</summary>
      <ol>
        <li>Fais le téléchargement de l'étape 1 <b>dans Safari</b>, puis touche <b>Autoriser</b>.</li>
        <li>Ouvre <b>Réglages</b> : en haut, touche <b>Profil téléchargé</b>, puis <b>Installer</b> (deux fois) et entre ton code.</li>
        <li>Puis <b>Réglages → Général → Informations → Réglages des certificats</b> (tout en bas) : active <b>« ${ca} »</b>.</li>
      </ol>
    </details>
    <button class="btn alt" id="check" type="button">🔍 Vérifier que c'est bien installé</button>
    <div class="status" id="status"></div>
  </section>

  <section class="step">
    <h2><span class="num">3</span> Ouvre Baro</h2>
    <a class="btn" href="${url}/">🔒 Ouvrir Baro en HTTPS</a>
    <p class="muted">Adresse : <code>${url}</code>. Ajoute-la à ton écran d'accueil (menu ⋮ de Chrome ou bouton Partager de Safari → « Sur l'écran d'accueil »). <b>Sur iPhone, c'est obligatoire pour recevoir les notifications.</b></p>
  </section>

  <section class="step">
    <h2>❓ Ça ne marche pas ?</h2>
    <ul>
      <li>Le téléphone doit être sur <b>le même Wi-Fi</b> que l'ordinateur.</li>
      <li>Sur l'ordinateur, le pare-feu Windows doit autoriser <b>Node.js</b> (voir le fichier README de Baro).</li>
      <li>Si l'adresse de l'ordinateur change, redémarre Baro : un nouveau certificat est créé automatiquement, inutile de réinstaller.</li>
      <li>Quand tu n'en as plus besoin, supprime le certificat « ${ca} » des réglages du téléphone.</li>
    </ul>
  </section>
</main>
<script>
  // Ouvre directement les instructions du bon système
  var ua = navigator.userAgent;
  document.getElementById(/iPhone|iPad|iPod/.test(ua) ? 'ios' : /Android/.test(ua) ? 'android' : 'x')?.setAttribute('open', '');
  // Si le téléphone fait confiance au certificat, la requête HTTPS réussit ; sinon le navigateur la bloque
  document.getElementById('check').onclick = function () {
    var s = document.getElementById('status');
    s.className = 'status ok'; s.textContent = 'Vérification…';
    fetch('${url}/api/ping', { cache: 'no-store' })
      .then(function () { s.className = 'status ok'; s.textContent = '✅ Le certificat est bien installé : tu peux passer à l\\'étape 3.'; })
      .catch(function () { s.className = 'status ko'; s.textContent = '❌ Le téléphone ne fait pas encore confiance au certificat. Reprends l\\'étape 2.'; });
  };
</script>
</body>
</html>`;
};
