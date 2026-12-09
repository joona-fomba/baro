// Pages publiques demandées par le Play Store : politique de confidentialité, conditions d'utilisation
// et page de suppression de compte. Le contact vient de la variable CONTACT_EMAIL.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const UPDATED = '9 décembre 2026';

function layout(title, body) {
  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Baro</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<style>
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: #f0f2f5; color: #111b21; line-height: 1.6; }
  header { background: #4527a0; color: #fff; padding: 20px; text-align: center; }
  header a { color: #fff; text-decoration: none; font-weight: 700; font-size: 20px; }
  main { max-width: 720px; margin: 16px auto; background: #fff; border-radius: 14px; padding: 8px 24px 24px; box-shadow: 0 1px 3px rgba(0,0,0,.08); }
  h1 { font-size: 24px; } h2 { font-size: 18px; margin-top: 28px; }
  .muted { color: #667781; font-size: 14px; }
  footer { text-align: center; font-size: 14px; padding: 16px; }
  footer a, main a { color: #4a5fd8; }
</style>
</head>
<body>
<header><a href="/">💬 Baro</a></header>
<main>${body}</main>
<footer><a href="/confidentialite">Confidentialité</a> · <a href="/conditions">Conditions d'utilisation</a> · <a href="/supprimer-mon-compte">Supprimer mon compte</a></footer>
</body>
</html>`;
}

const contactLine = (email) => (email
  ? `par e-mail à <a href="mailto:${esc(email)}">${esc(email)}</a>`
  : "en écrivant à un modérateur depuis l'application");

function privacyPage({ email, url, mediaDays = 0 }) {
  return layout('Politique de confidentialité', `
<h1>Politique de confidentialité</h1>
<p class="muted">Dernière mise à jour : ${UPDATED}</p>
<p>Baro est une messagerie${url ? ` disponible sur <a href="${esc(url)}">${esc(url)}</a> et dans son application Android` : ''}. Cette page explique quelles données sont utilisées, pourquoi, et comment les supprimer. Pour toute question : ${contactLine(email)}.</p>

<h2>Données que nous conservons</h2>
<ul>
  <li><b>Ton compte</b> : pseudo, mot de passe (conservé uniquement sous forme chiffrée irréversible, scrypt) et photo de profil si tu en mets une.</li>
  <li><b>Tes contacts</b> : amis, demandes d'ami, personnes bloquées, groupes dont tu fais partie (nom, photo, membres).</li>
  <li><b>Tes messages, photos, vidéos, messages vocaux et documents</b> : ils sont <b>chiffrés de bout en bout</b>. Le serveur ne stocke qu'une version illisible et ne peut pas les lire. Il connaît seulement l'expéditeur, le destinataire et l'heure. Les <b>réactions</b>, les <b>messages modifiés</b> et les <b>réponses</b> sont chiffrés de la même façon : le serveur sait qui a réagi, quels messages ont été modifiés (et quand), quels messages sont épinglés (et par qui), quels messages tu as mis en favoris, qui a voté à un sondage et qui est mentionné avec @ dans un groupe (pour le prévenir), mais jamais l'emoji choisi ni le texte. Ta <b>position</b> n'est envoyée que si tu choisis « Ma position » dans une discussion : chiffrée de bout en bout comme un message : soit une seule fois, soit <b>en direct</b> pendant la durée que tu choisis (15 minutes, 1 heure ou 8 heures), tant que Baro reste ouvert, jusqu'à ce que tu arrêtes. En direct, le serveur ne garde que la dernière position, chiffrée : il ne peut pas reconstituer ton trajet. Pour dessiner la carte, ton appareil télécharge des fonds de carte auprès d'<b>OpenStreetMap</b>, qui voit donc ton adresse IP et la zone affichée ; toucher la carte l'ouvre dans <b>Google Maps</b>. Les <b>messages programmés</b> sont chiffrés sur ton appareil dès que tu les écris : le serveur les garde jusqu'à l'heure d'envoi sans pouvoir les lire (il connaît seulement l'heure choisie et le destinataire), puis les envoie comme un message normal. La <b>recherche dans les messages</b> se fait entièrement sur ton appareil : ce que tu cherches n'est jamais envoyé au serveur. Si les <b>messages éphémères</b> sont activés dans une discussion, les nouveaux messages sont effacés du serveur, pièce jointe comprise, à la fin de la durée choisie (24 heures, 7 jours ou 90 jours). Quand tu supprimes un message « pour tout le monde », son contenu est effacé du serveur (il reste seulement la mention « message supprimé »).</li>
  <li><b>Tes statuts</b> (texte ou photo) : visibles par tes amis, ils sont supprimés automatiquement après 24 heures. Ils ne sont pas chiffrés de bout en bout.</li>
  <li><b>Tes appareils</b> : la clé publique de chiffrement de chaque navigateur ou téléphone, son nom et sa date de dernière utilisation.</li>
  <li><b>Les signalements</b> : quand quelqu'un signale un compte, le motif et les derniers messages échangés sont transmis aux modérateurs. Pour un message chiffré, seul le texte fourni par la personne qui signale est transmis.</li>
  <li><b>Les notifications</b> : si tu les actives, l'adresse technique d'abonnement fournie par ton navigateur.</li>
</ul>

<h2>Données utilisées sans être conservées</h2>
<p><b>Code de verrouillage</b> : si tu verrouilles l'appli, ton code reste sur ton appareil (seule une empreinte irréversible y est gardée). Il n'est jamais envoyé au serveur.</p>
<ul>
  <li><b>Adresse IP</b> : utilisée en mémoire pour limiter les abus (essais de mots de passe, spam). Elle n'est pas enregistrée dans la base de données. Les journaux techniques du serveur peuvent la contenir quelques jours.</li>
  <li><b>Appels vidéo</b> : l'image et le son passent directement entre les appareils, chiffrés (DTLS-SRTP). Quand la connexion directe est impossible, ils passent par notre relais, qui ne peut pas les déchiffrer. Pour établir la connexion, ton appareil contacte un serveur STUN de Google, qui voit ton adresse IP.</li>
</ul>

<h2>Partage avec des tiers</h2>
<p>Aucune donnée n'est vendue, ni utilisée pour de la publicité ou du profilage. Pas de publicité, pas d'outil de mesure d'audience. Les seuls intermédiaires techniques sont :</p>
<ul>
  <li>l'hébergeur du serveur, qui stocke les données ci-dessus ;</li>
  <li>les services de notification de ton navigateur ou de ton téléphone (Google, Mozilla, Apple). Ils transmettent les alertes, qui ne contiennent jamais le contenu d'un message chiffré, seulement son type (« 🔒 Nouveau message », « 🎤 Message vocal » ou « 🎬 Vidéo ») ;</li>
  <li>le serveur STUN de Google, pour les appels.</li>
</ul>

<h2>Durée de conservation et suppression</h2>
<p>Tes données sont conservées tant que ton compte existe.${mediaDays > 0 ? ` Exception : les <b>photos, vidéos et messages vocaux</b> envoyés dans les discussions sont effacés du serveur automatiquement <b>au bout de ${mediaDays} jours</b> (le message reste, marqué « expiré »).` : ''} Quand tu supprimes ton compte, elles sont <b>effacées immédiatement</b> : compte, photos, messages envoyés et reçus en privé, messages envoyés dans les groupes, statuts, contacts, appareils et signalements. Les sauvegardes du serveur sont effacées au bout de 14 jours. <a href="/supprimer-mon-compte">Comment supprimer ton compte</a>.</p>

<h2>Tes droits</h2>
<p>Tu peux accéder à tes données, les corriger ou les supprimer depuis l'application, ou ${contactLine(email)}. Tu peux aussi déposer une réclamation auprès de la CNIL (cnil.fr).</p>

<h2>Âge minimum</h2>
<p>Baro est réservé aux personnes de 16 ans et plus.</p>

<h2>Sécurité</h2>
<p>Connexions chiffrées (HTTPS), mots de passe chiffrés, messages chiffrés de bout en bout, limites contre les abus. Aucun système n'est parfait : signale-nous tout problème.</p>
`);
}

function termsPage({ email }) {
  return layout("Conditions d'utilisation", `
<h1>Conditions d'utilisation</h1>
<p class="muted">Dernière mise à jour : ${UPDATED}</p>
<p>En créant un compte Baro, tu acceptes ces règles. Contact : ${contactLine(email)}.</p>

<h2>Ce qui est interdit</h2>
<ul>
  <li>Harceler, menacer, insulter ou intimider quelqu'un.</li>
  <li>Publier des contenus haineux, violents, sexuels impliquant des mineurs, ou illégaux.</li>
  <li>Envoyer du spam, des arnaques ou des liens malveillants.</li>
  <li>Se faire passer pour quelqu'un d'autre.</li>
  <li>Partager des informations privées sur une personne sans son accord.</li>
</ul>

<h2>Modération</h2>
<p>Chacun peut <b>bloquer</b> et <b>signaler</b> un compte (menu ⋮ d'une discussion ou ⋯ d'un contact). Les modérateurs examinent les signalements et peuvent suspendre un compte qui ne respecte pas ces règles. Un compte qui envoie massivement des messages est signalé automatiquement.</p>

<h2 id="protection-des-enfants">Protection des enfants</h2>
<p>Baro applique une <b>tolérance zéro</b> envers l'exploitation et les abus sexuels sur mineurs (CSAE), y compris les contenus pédopornographiques (CSAM), la sollicitation de mineurs (grooming) et la sextorsion :</p>
<ul>
  <li>tout compte concerné est suspendu dès que les modérateurs en ont connaissance ;</li>
  <li>les contenus et comptes signalés sont transmis aux autorités compétentes (en France : plateforme PHAROS, internet-signalement.gouv.fr) ;</li>
  <li>chacun peut signaler un compte depuis l'application (menu ⋮ ou ⋯ → Signaler, motif « Mise en danger d'un mineur ») ;</li>
  <li>contact dédié : ${contactLine(email)}.</li>
</ul>

<h2>Tes contenus</h2>
<p>Tu restes responsable de ce que tu publies. Les messages étant chiffrés de bout en bout, les modérateurs ne voient que ce qui leur est transmis lors d'un signalement.</p>

<h2>Service</h2>
<p>Baro est fourni gratuitement, sans garantie de disponibilité. Le service peut évoluer ou s'arrêter. Tu peux supprimer ton compte à tout moment.</p>

<h2>Âge minimum</h2>
<p>16 ans.</p>
`);
}

function deletePage({ email }) {
  return layout('Supprimer mon compte', `
<h1>Supprimer mon compte Baro</h1>
<p>Tu peux supprimer ton compte toi-même, à tout moment, depuis l'application Android ou depuis le site :</p>
<ol>
  <li>Connecte-toi à Baro (<a href="/">ouvrir Baro</a>).</li>
  <li>Touche le menu <b>⋮</b> en haut à gauche.</li>
  <li>Choisis <b>Supprimer mon compte</b> et confirme.</li>
</ol>
<h2>Ce qui est supprimé</h2>
<p>Immédiatement et définitivement : ton compte, ta photo de profil, tes messages privés (envoyés et reçus), tes messages dans les groupes, tes photos, tes statuts, tes contacts, tes appareils et les signalements te concernant. Les sauvegardes du serveur sont effacées au bout de 14 jours. Rien n'est conservé.</p>
<h2>Tu ne peux plus te connecter ?</h2>
<p>Demande la suppression ${contactLine(email)} en indiquant ton pseudo. Elle sera faite sous 30 jours.</p>
`);
}

module.exports = { privacyPage, termsPage, deletePage };
