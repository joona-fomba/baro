# Baro : prototype de messagerie

Une version simplifiée de WhatsApp/Messenger, en application web.

## Ce qui fonctionne

- **🏠 Écran principal** : grand titre « Baro », barre « 🔍 Rechercher… », filtres **Toutes / Non lues (nombre) / Groupes**, bouton rond **＋** en bas à droite (nouveau groupe, ajouter un ami, écrire à un ami) et **onglets en bas** (💬 Discussions, 📞 Appels, ⭕ Statuts, 👥 Amis) avec une pastille du nombre de discussions non lues. Ta photo est en haut à droite (la toucher : changer la photo ou la petite phrase).
- **📌 Épingler en haut** : appui long sur une discussion → « 📌 Épingler en haut » : elle reste au-dessus des autres, même quand d'autres messages arrivent (3 au maximum, la dernière épinglée en premier ; enregistré sur le serveur). Archiver une discussion la désépingle.
- **⭐ Favoris** : appui long sur une discussion → « ⭐ Ajouter aux favoris », puis filtre **Favoris** pour les retrouver d'un geste (enregistré sur le serveur : mêmes favoris sur tous tes appareils).
- **👆 Glisser pour archiver** : glisse une discussion vers la gauche avec le doigt pour l'archiver (dans « Archivées » : pour la désarchiver).
- **📷 Statut tout de suite** : bouton 📷 en haut de l'écran pour publier une photo ou une vidéo en statut.
- **🔵 Nouveau statut** : une pastille sur l'onglet ⭕ Statuts quand un ami a publié un statut que tu n'as pas encore vu.
- **🔤 Taille du texte** : ⚙️ Paramètres → « 🔤 Taille du texte » : Petit, Normal, Grand ou 🔠 Très grand (pour qui voit mal) (messages, liste des discussions, zone d'écriture), avec un aperçu. 🔍 Dans une discussion, écarter deux doigts grossit le texte, les pincer le réduit. 🗣️ « 🔊 Lire à voix haute » dans le menu d'un message (voix du téléphone, en français), et en option un bouton 🔊 sur chaque message ; sur cet appareil.
- **🌍 Langues** : Français, English, العربية (de droite à gauche), Bamanankan, Wolof — ⚙️ Paramètres → « 🌍 Langue », ou en bas de l'écran de connexion. Au premier lancement, la langue du téléphone si Baro la connaît. Les messages des gens ne sont jamais traduits, seulement les textes de Baro (boutons, erreurs du serveur, messages « X a créé le groupe… », notifications). Les phrases sont écrites en français dans le code avec `_t('…')` ou `` _tr`… ${x} …` `` ; les dictionnaires sont dans `public/i18n/<langue>.js` (une phrase absente reste en français). Les traductions bambara et wolof sont à faire relire par des personnes qui parlent ces langues. Les pages Conditions et Confidentialité restent en français. Pour traduire une nouvelle phrase : l'ajouter dans `tools/i18n/tr/010-aide.tsv` (clé française, anglais, arabe, bambara, wolof, en JSON séparés par des tabulations) puis `node tools/i18n/merge.js public/i18n`.
- **🎙️ Aide à écouter** (pour qui lit difficilement) : bouton « 🔊 Écouter l'aide » sur l'écran de connexion et dans ⚙️ Paramètres, et 🔊 en haut de l'écran principal. Voix de synthèse du téléphone ; pas de voix bambara ou wolof sur les téléphones : la voix française lit le texte avec une orthographe adaptée (ɛ → è, ɲ → gn, u → ou, c → tch…), la prononciation reste approximative. **🎤 Vraies voix** : un modérateur ouvre Modération → « 🎤 Voix de l'aide », choisit la langue et lit chaque texte au micro ; le 🔊 fait alors entendre cet enregistrement à tout le monde à la place de la synthèse (fichiers gardés comme les photos, dans Supabase ; 🗑️ pour revenir à la synthèse).
- **🎨 Couleur de Baro** : menu ⋮ → « 🎨 Thème et couleur » : violet, vert, bleu, orange ou rose (en clair comme en sombre, sur cet appareil).
- **Comptes** : inscription, connexion, photo de profil, déconnexion, suppression du compte (RGPD).
- **Petite phrase sous ton nom** (« Disponible », « Au travail 💼 »… 100 caractères max) : menu ⋮ → « 📝 Ma petite phrase », ou appui sur ta photo en haut à droite. Elle s'affiche chez tes amis (liste d'amis, fiche, photo en grand).
- **« Vu à 14:32 »** : sous le nom d'un ami hors ligne, l'heure de sa dernière connexion (« vu hier à… », « vu lundi à… »). Menu ⋮ → « 🕒 Vu à… » pour la cacher. C'est réciproque : qui cache la sienne ne voit plus celle des autres.
- **Photo de profil en grand** : appui sur une photo de profil (liste des discussions, en-tête, fiche, onglet Amis, ta propre photo) pour la voir en grand.
- **Amis** : recherche par pseudo, demandes d'ami (accepter, refuser, annuler), retrait d'un ami. **Lien d'invitation** personnel (onglet Amis → « Inviter un ami avec un lien ») à envoyer par SMS, WhatsApp… ou à faire scanner en **QR code** (appui sur le code pour l'afficher en grand) : qui l'ouvre et crée son compte (ou se connecte) devient directement ton ami. Le lien remplace aussi le code d'invitation `INVITE_CODE`. « Créer un nouveau lien » désactive l'ancien.
- **Chat en temps réel** : messages texte, photos, **vidéos** (📎 ; 3 min et 16 Mo max, les vidéos plus lourdes sont compressées sur l'appareil avant l'envoi ; le destinataire voit une miniature et ne télécharge la vidéo que s'il la lance) et **messages vocaux** (touche 🎤, parle, puis ➤ ; ⏸ met l'enregistrement en pause pour le réécouter avec ▶ avant de l'envoyer, puis 🎤 reprend là où on s'était arrêté ; quand un vocal se termine, le vocal qui le suit dans la discussion démarre tout seul ; lecture à 1×, 1,5× ou 2× avec le bouton de vitesse, retenue sur l'appareil ; 5 min max), tous chiffrés. **Brouillons** : un message commencé mais pas envoyé reste dans sa discussion (« ✏️ Brouillon : … » dans la liste), même après avoir fermé l'appli ; gardé seulement sur l'appareil (jamais envoyé au serveur) et effacé à la déconnexion. **Messages hors connexion** : un message texte, une photo ou un message vocal envoyé sans réseau attend (le fichier est gardé dans le stockage de l'appareil) dans la discussion (🕓) et part tout seul, dans l'ordre, dès que la connexion revient (même si l'appli a été fermée entre-temps) ; il n'est chiffré qu'au moment de partir, et le serveur ignore un message renvoyé deux fois après une coupure (pas de doublon). S'il ne peut pas partir (❗), le toucher permet de réessayer ou de le supprimer. **Bandeau « Pas de connexion »** : en haut de l'appli tant que le réseau ou le serveur est injoignable (« 📵 Pas de connexion internet » ou « 📵 Connexion perdue · reconnexion… », avec le nombre de messages en attente), puis « ✅ Connexion rétablie » 2 s ; rien pour une coupure de moins d'une seconde. **🔍 Chercher dans toutes les discussions** (bouton en haut de la liste) : un mot est cherché dans tous les messages texte, sans tenir compte des accents ni des majuscules ; comme les messages sont chiffrés, l'historique est chargé et déchiffré sur l'appareil (le serveur ne voit pas ce qu'on cherche). Les 100 résultats les plus récents s'affichent ; en toucher un ouvre la discussion sur ce message, mot surligné. Les **documents** sont aussi retrouvés par leur nom (« facture » trouve `Facture_EDF.pdf`), et deux filtres aident : **📄 Documents** (tous les documents envoyés et reçus, ou ceux dont le nom ou la légende contient le mot) et **🔗 Liens** (tous les liens partagés, `https://…` ou `www.…`, ou ceux qui contiennent le mot). **Bouton « retour » du téléphone** : il ferme ce qui est ouvert (photo en grand, fenêtre, menu, statut, recherche, discussion, archives, onglet Statuts/Amis → Discussions) au lieu de quitter Baro ; il ne quitte l'appli que quand plus rien n'est ouvert. Pendant un appel ou un vocal en cours, il ne coupe rien ; un statut commencé demande confirmation. **Sondages (groupes)** : 📎 → « 📊 Sondage » : une question, 2 à 12 réponses, une seule ou plusieurs réponses possibles. Chacun vote en touchant une réponse (la toucher à nouveau retire le vote, on peut changer d'avis) ; les résultats s'affichent en direct avec des barres. « Voir les votes » montre qui a voté pour quoi ; l'auteur ou un administrateur peut « 🔒 Terminer le sondage » (🏆 sur la réponse gagnante). La question, les réponses et les votes sont chiffrés : le serveur sait qui a voté, pas pour quoi. **Messages favoris** : appui long sur un message → « ⭐ Ajouter aux favoris » (une ⭐ apparaît sur la bulle). Menu ⋮ en haut à gauche → « ⭐ Messages favoris » : la liste, du plus récent au plus ancien ; un appui ouvre la discussion au bon endroit, ✕ retire le favori. Liste personnelle (les autres ne voient rien), partagée entre tes appareils ; le serveur sait quels messages sont en favoris, pas leur contenu. **Galerie** : dans la fiche d'un ami ou les infos d'un groupe (⋮), « 🗂️ Photos, vidéos et documents » : deux onglets, une grille des photos et vidéos (les plus récentes d'abord, par pages de 60, « Afficher plus ») et la liste des documents. Un appui ramène au message dans la discussion ; un document se télécharge directement. Tout est déchiffré sur l'appareil ; les pièces jointes supprimées ou expirées n'y sont plus. **Documents** : 📎 → « 📄 Document » : n'importe quel fichier (PDF, Word, tableur, zip…), 16 Mo maximum, avec un message facultatif. Le nom et le contenu sont chiffrés ; le serveur sait seulement que c'est un document. Le destinataire voit une carte (icône selon le type, nom, taille) et le fichier n'est téléchargé que s'il appuie dessus ; il est alors enregistré sur l'appareil (jamais ouvert dans la page, par sécurité). Transférable ; effacé du serveur après le délai de conservation, comme les photos. **Partage de position** : 📎 → « 📍 Ma position ». Baro demande l'accès à la localisation, montre un aperçu sur une carte avec la précision, puis l'envoie après confirmation. « Envoyer ma position » envoie la position du moment, une seule fois, chiffrée comme un message : le serveur sait seulement qu'il s'agit d'une position. Elle s'affiche sous forme de carte (fonds de carte OpenStreetMap, qui voit donc la zone affichée) ; la toucher l'ouvre dans Google Maps. Nécessite https (ou localhost). On peut y répondre et la transférer. **Position en direct** : dans la même fenêtre, « 📡 Partager en direct pendant… » 15 min, 1 heure ou 8 heures. La carte des autres se met à jour toute seule (au plus toutes les 10 s, dès que tu as bougé de 15 m, sinon une fois par minute), avec « jusqu'à HH:MM » et l'heure de la dernière mise à jour. « ⏹️ Arrêter le partage » sous la carte (depuis n'importe lequel de tes appareils) ; ensuite « Position en direct terminée » avec la dernière position. Le suivi ne marche que tant que Baro reste ouvert sur l'appareil qui partage (une page web ne peut pas suivre la position quand elle est fermée) ; il reprend tout seul quand on rouvre Baro. Chaque nouvelle position est chiffrée ; le serveur garde seulement la dernière, illisible. Se déconnecter ou supprimer le message arrête le partage. **Messages programmés** : écris ton message, puis appui long (ou clic droit) sur ➤, ou ⋮ → « ⏰ Programmer un message ». Choisis « Dans 1 heure », « Ce soir 20:00 », « Demain 9:00 » ou n'importe quel jour et heure (jusqu'à un an à l'avance). Le message est chiffré tout de suite sur l'appareil ; le serveur le garde sans pouvoir le lire et l'envoie à l'heure prévue, **même si ton téléphone est éteint**. Un bandeau « ⏰ N messages programmés » au-dessus de la zone de saisie ouvre la liste : « Envoyer maintenant » ou « Annuler ». On peut y joindre une photo (« 🖼️ Ajouter une photo », légende facultative) : elle est chiffrée et gardée sur le serveur jusqu'à l'envoi, et effacée si on annule. 50 en attente maximum. Si vous n'êtes plus amis (ou si tu as quitté le groupe) à l'heure prévue, le message ne part pas et tu es prévenu. Une personne ou un appareil ajouté après la programmation ne pourra pas le lire (comme un message envoyé avant sa connexion). **Transfert** : « ➡️ Transférer » dans le menu d'un message, vers 5 discussions maximum ; le message est rechiffré sur l'appareil pour chaque discussion et marqué « ↪️ Transféré ». **Mentions @ (groupes)** : tape « @ » puis le début d'un pseudo, et choisis dans la liste (ou flèches + Entrée). La personne mentionnée voit son nom surligné, une pastille « @ » dans la liste, et reçoit une notification « 📣 … t'a mentionné », même si le groupe est en sourdine. Le serveur sait qui est mentionné (pour prévenir), pas le texte. **Infos du message (« vu par »)** : « ℹ️ Infos » dans le menu de ton message : dans un groupe, qui l'a lu et à quelle heure, et qui ne l'a pas encore lu ; en privé, l'heure de lecture. Mis à jour en direct ; au survol du ✓, « Vu par 2 sur 3 ». **Archivage** : appui long (ou clic droit) sur une discussion de la liste, ou ⋮ dans la discussion → « 🗄️ Archiver la discussion ». Elle quitte la liste principale sans rien supprimer, et se retrouve dans « 🗄️ Archivées » en haut de la liste (pastille grise s'il y a des non-lus). Elle y reste même quand un nouveau message arrive ; « 📤 Désarchiver » la remet dans la liste. Réglage personnel, partagé entre tes appareils. **Sourdine** : ⋮ → « 🔕 Mettre en sourdine » (8 heures, 1 semaine ou toujours) : plus de notifications pour cette discussion, ni push ni dans l'appli ; les messages arrivent quand même, avec une pastille grise et un 🔕 dans la liste. Réglage personnel (l'autre n'est pas prévenu), gardé sur le serveur pour couper aussi les notifications push, et partagé entre tes appareils. Les appels privés sonnent toujours. **Messages éphémères** : ⋮ (en haut de la discussion) → « ⏱️ Messages éphémères » : désactivés, 24 heures, 7 jours ou 90 jours. Les nouveaux messages disparaissent alors pour tout le monde à l'échéance et sont effacés du serveur, photo ou vidéo comprise ; les messages déjà envoyés ne changent pas. Entre amis, l'un ou l'autre peut changer le réglage ; dans un groupe, les administrateurs. Un message dans la discussion prévient tout le monde, et un ⏱️ s'affiche à côté du nom. **Modification** : « ✏️ Modifier » dans le menu de ton message, pendant 15 minutes après l'envoi (texte ou légende d'une photo/vidéo ; pas les messages vocaux). Les autres voient la mention « modifié ». Le nouveau texte est chiffré : le serveur sait seulement que le message a été modifié. **Recherche** : 🔍 en haut d'une discussion ; majuscules et accents ignorés, mots trouvés surlignés, ▲ ▼ (ou Entrée) pour passer d'un résultat à l'autre. Elle cherche aussi dans les messages anciens, chargés page par page. La recherche se fait sur l'appareil, car le serveur ne peut pas lire les messages chiffrés. **Messages épinglés** : « 📌 Épingler » dans le menu d'un message ; 3 maximum par discussion (au-delà, le plus ancien est retiré), affichés dans une barre sous le nom de la discussion — un clic ramène au message, un autre passe au suivant, ✕ le désépingle. Entre amis, les deux peuvent épingler ; dans un groupe, seuls les administrateurs. Le serveur sait quels messages sont épinglés, pas ce qu'ils contiennent. **Réactions** : 👍 ❤️ 😂 😮 😢 🙏 depuis le menu d'un message (une par personne ; touche la pastille pour voir qui a réagi) — chiffrées : le serveur sait qui a réagi, pas avec quel emoji. **Réponses** : glisse un message vers la droite (téléphone) ou choisis « ↩️ Répondre » dans son menu ; la citation est chiffrée avec la réponse, et un clic dessus ramène au message d'origine. **Suppression des messages** par un appui long (ou clic droit / bouton ⌄ sur ordinateur) : « pour moi », ou « pour tout le monde » (l'auteur pendant 48 h, un administrateur du groupe à tout moment ; le contenu est effacé du serveur), « en train d'écrire… » et « 🎤 enregistre un vocal… », accusés de lecture (✓ envoyé, ✓✓ bleu = vu), présence en ligne, compteur de non-lus, notifications du navigateur.
- **Mode sombre** : menu ⋮ → « 🌙 Thème » : Automatique (suit le réglage du téléphone ou de l'ordinateur, même en direct), Clair ou Sombre. Le choix est gardé sur l'appareil, même après déconnexion. Couleurs dans `public/style.css` (variables `:root` et `:root[data-theme="dark"]`) ; `public/theme.js` applique le thème avant l'affichage pour éviter un flash blanc.
- **Verrouillage de l'appli** 🔐 : menu ⋮ → « 🔐 Verrouillage ». Code de 4 à 6 chiffres (tapé deux fois), propre à l'appareil et jamais envoyé au serveur : seule une empreinte PBKDF2 est gardée dans le navigateur. Verrouille à l'ouverture, puis en arrière-plan immédiatement ou après 1, 5 ou 30 min. Option empreinte ou visage (WebAuthn, si l'appareil le permet). Après 5 erreurs, attente de 30 s doublée à chaque erreur. Les appels entrants restent visibles pour pouvoir répondre. « Code oublié ? » déconnecte de l'appareil (on se reconnecte avec son mot de passe) ; la déconnexion retire aussi le verrouillage. Protège contre quelqu'un qui prend l'appareil déverrouillé ; les notifications du téléphone, elles, restent gérées par le téléphone.
- **Groupes de discussion** : création à partir de tes amis (50 membres max), messages et photos, nom de l'auteur sur chaque série de messages, « Alice écrit… », ✓✓ bleu quand tous les membres ont lu. Photo de groupe facultative, choisie à la création. Un groupe peut avoir **plusieurs administrateurs**. Le créateur l'est d'office, et tout administrateur peut en nommer d'autres (bouton ⋯ à côté d'un membre). Les administrateurs ajoutent et retirent des membres, renomment le groupe et changent ou suppriment sa photo. Le créateur ne peut ni être retiré du groupe ni perdre son rôle. Un administrateur peut renoncer à son rôle s'il en reste un autre. Tout le monde peut quitter le groupe, et si le dernier administrateur part, le membre le plus ancien prend le relais. Un nouveau membre ne voit pas les messages envoyés avant son arrivée. Clique sur le nom du groupe en haut de la discussion pour ouvrir ses infos.
- **Blocage** : bloquer quelqu'un retire l'amitié. Il ne peut plus t'écrire en privé, t'appeler, voir tes statuts, t'envoyer de demande d'ami ni te trouver dans la recherche. Dans vos groupes en commun, ses messages sont masqués pour toi. La liste des bloqués est en bas de l'onglet « Amis ».
- **Signalement** : depuis le ⋮ d'une discussion, le ⋯ d'un ami ou d'un membre de groupe. Choix d'un motif, détails facultatifs, option « bloquer aussi ». Les 20 derniers messages échangés sont joints. La personne signalée ne sait pas qui l'a signalée.
- **Modération** : le **premier compte créé** est modérateur (en ligne : seulement les pseudos de `ADMINS`). Pour en ajouter d'autres, lance le serveur avec `$env:ADMINS="pseudo1,pseudo2"; npm.cmd start`. Le modérateur trouve « Modération » dans le menu ⋮ en haut à gauche. Il peut y classer un signalement sans suite, suspendre un compte (déconnexion immédiate, connexion impossible) ou le réactiver.
- **Notifications push** : Baro prévient même quand l'onglet est fermé (navigateur ouvert). Notifications pour les messages privés et de groupe, les demandes d'ami, les ajouts à un groupe et les appels manqués. Un clic ouvre la bonne conversation. Elles ne sont envoyées que si Baro n'est **à l'écran** sur aucun de tes appareils : Baro fermé, mais aussi Baro en arrière-plan (autre appli, écran éteint) même s'il est encore connecté, en Wi-Fi comme en 4G ; dans ce cas un appel vidéo entrant envoie aussi « 📹 Appel vidéo entrant ». Sous une notification de message, deux boutons : **↩️ Répondre** (ouvre la discussion, clavier prêt) et **✅ Marquer comme lu** (sans ouvrir Baro : la notification porte un jeton signé par le serveur, valable 7 jours, qui ne sert qu'à marquer cette discussion comme lue ; l'autre voit ✓✓). Taper la réponse directement dans la notification n'est pas possible : Chrome ne le permet pas aux applis web, et le message doit être chiffré par Baro. Réglages dans ⋮ → ⚙️ Paramètres → **🔔 Notifications** (propres à chaque téléphone) : **👀 Montrer le texte des messages** — le serveur joint à la notification la part du message chiffré destinée à CE téléphone (sa clé seulement), et c'est le service worker qui la déchiffre avec la clé privée du téléphone : le serveur ne lit toujours rien (texte caché si Baro est verrouillé par un code 🔐, ou si le message est trop long pour une notification) ; **🔕 Ne pas déranger** — de 22:00 à 07:00 par défaut (heure du téléphone), les notifications arrivent sans son ni vibration, appels compris. Jamais pour les messages d'une personne bloquée. On les active avec le bandeau 🔔 ou dans le menu ⋮. Les clés de chiffrement du serveur (`data/vapid.json`) sont créées au premier lancement : ne les supprime pas, sinon chacun devra réactiver ses notifications.
- **Chiffrement de bout en bout** des messages et des photos, privés et de groupe. Chaque navigateur crée sa propre paire de clés (ECDH P-256), et la clé privée ne quitte jamais le navigateur. Chaque message est chiffré en AES-256-GCM avec une clé à usage unique, elle-même chiffrée pour chaque appareil des participants. Le serveur ne stocke que des données illisibles, et les notifications push affichent seulement « 🔒 Nouveau message ». Un **code de sécurité** de 60 chiffres (bouton ⋮ ou ⋯ → « Vérifier le chiffrement ») permet de vérifier, en le comparant avec son contact, que personne ne s'est glissé entre vous. Le menu **🔒 Mes appareils** liste les navigateurs connectés et permet de déconnecter un appareil perdu.
- **Anti-spam** : chaque action a un quota qui se recharge avec le temps. Messages : rafale de 15, puis 1 toutes les 2 s. Photos : 5 par minute. Demandes d'ami : 20 par heure. Groupes, statuts, signalements, recherches et appels ont aussi leur quota. Une demande d'ami refusée ne peut pas être renvoyée avant 24 h. Connexion : 10 mauvais mots de passe en 15 min par pseudo et par connexion. Inscriptions : 10 par heure par connexion. Un compte qui dépasse les limites 20 fois en une heure est **signalé automatiquement** à la modération. Pour tester avec beaucoup de comptes, assouplis les limites : `$env:ANTISPAM_SCALE="100"; npm.cmd start`. Derrière un hébergeur ou un proxy, mets `TRUST_PROXY=1` pour que les limites s'appliquent à la vraie adresse IP des visiteurs.
- **Statuts** : texte sur fond coloré, photo, **vidéo** (60 s max, compressée si elle dépasse 16 Mo, avec bouton 🔊/🔇) ou **vocal 🎤** (enregistré au micro, 60 s max, sur fond coloré, à réécouter avant de publier) avec légende. On peut **répondre à un statut** : la réponse part en message privé chiffré, avec un aperçu du statut (le statut est en pause pendant qu'on écrit), ou **réagir d'un appui** ❤️ 😂 😮 😢 👏 🔥 (l'ami reçoit « a réagi ❤️ à ton statut », en message chiffré). Visibles **uniquement par les amis** (réglage **« Qui voit mes statuts »** : tous sauf les amis que tu coches, effet immédiat), supprimés automatiquement après **24 h**. Sur ton statut, **« Vu par »** ouvre la liste des amis qui l'ont vu, avec l'heure et leur réaction (mise à jour en direct). On peut **masquer les statuts d'un ami** (appui long, bouton 🔕 du lecteur ou fiche de l'ami) : ils passent dans « Masqués », en bas de l'onglet, sans que l'ami le sache.
- **Appels vidéo** un à un via WebRTC (micro et caméra activables ou coupables). Bouton **🔄** (à deux et en groupe, s'il y a au moins deux caméras) : passe de la caméra avant à la caméra arrière sans couper l'appel (la nouvelle caméra remplace l'ancienne dans la connexion) ; l'aperçu de la caméra arrière n'est pas en miroir. Compatible avec un serveur **TURN** pour les réseaux difficiles, avec un test intégré (menu ⋮ → ⚙️ Paramètres → « 📶 Tester les appels »).
- **📨 Tester les notifications** : ⚙️ Paramètres → 🔔 Notifications → « 📨 Tester : m'envoyer une notification ». Ferme Baro : 10 secondes plus tard, « ✅ Ça marche ! » doit arriver. Sinon : Paramètres Android → Applications → Baro → Notifications autorisées, et Batterie « Sans restriction ».
- **🔴 Nombre sur l'icône** : le nombre de messages non lus (sans les discussions en sourdine) s'affiche sur l'icône de Baro, et la notification d'une discussion dit « omar (3 messages) ». Sur Android, c'est le téléphone qui décide de l'affichage : un nombre (Samsung, si « Badges d'icône → Afficher le nombre » est activé) ou un simple point (Pixel). Les notifications d'une discussion disparaissent dès qu'elle est lue.
- **➕ Plus** : options d'une discussion privée (⋮) → « ➕ Plus » : 📂 Mes enregistrements, ⚠️ Signaler, 🚫 Bloquer, 🗑️ Retirer la discussion, 👋 Retirer de mes amis, 🔒 Vérifier le chiffrement.
- **📂 Mes enregistrements** : chaque appel enregistré est aussi gardé dans Baro, sur cet appareil seulement (jamais sur le serveur). « ➕ Plus » → « 📂 Mes enregistrements » (ou, pour un groupe, infos du groupe) : la liste des appels enregistrés avec cette personne, à relire, enregistrer en fichier, partager ou supprimer.
- **🗑️ Retirer la discussion** : ses messages sont effacés pour toi seulement (l'autre garde les siens) et elle quitte la liste. Vous restez amis ; elle revient au prochain message. Retirée sur un appareil, elle l'est sur tous. Pour un groupe : infos du groupe → « 🗑️ Retirer la discussion » (tu restes dans le groupe).
- **📞 Liste « Appeler »** : le bouton 📞 en haut d'une discussion (ou d'un groupe) ouvre la liste « 📹 Appel vidéo », « 📞 Appel audio », « ⏺️ Appel vidéo enregistré ».
- **⏺️ Enregistrer un appel** : bouton ⏺️ pendant un appel (à deux ou en groupe, audio ou vidéo), ou « ⏺️ Appel vidéo enregistré » dans la liste pour qu'il démarre tout seul. L'image et le son de tout le monde sont enregistrés sur l'appareil de celui qui enregistre, jamais sur le serveur. Les autres voient « 🔴 X enregistre l'appel » tant qu'il dure (et, dans un groupe, un message le dit). À la fin (⏹️ ou fin de l'appel), Baro propose « 💾 Enregistrer » ou « 📤 Partager » le fichier (.webm).
- **📞 Appels audio** : « 📞 Appel audio » dans la liste « Appeler » d'une discussion à deux. Seul le micro est utilisé (aucune caméra) : bien plus léger en 4G. L'écran garde la photo de l'ami, avec la durée de l'appel.
- **📹 Passer en vidéo sans raccrocher** : pendant un appel audio, le bouton 📹 allume ta caméra (la connexion est renégociée, l'appel continue). Ton ami est prévenu et peut allumer la sienne avec le même bouton.
- **🔊 Sortie du son** : pendant un appel, s'il y a plusieurs sorties (haut-parleur, casque, Bluetooth…), le bouton 🔊 permet de choisir. Le passage écouteur ↔ haut-parleur du téléphone, lui, est réglé par Android : une appli web ne peut pas le choisir.
- **🗓️ Disponibilité** : menu ⋮ → ⚙️ Paramètres → « 🗓️ Disponibilité ». « 🔴 Occupé » ou « 📅 En réunion », pour 30 min à 8 h ou jusqu'à ce que tu changes. Tes amis le voient en haut de votre discussion. S'ils t'appellent, ça ne sonne pas : ils sont prévenus tout de suite (avec un bouton pour t'écrire), et l'appel apparaît dans ton historique. Pas de sonnerie non plus pour les appels de groupe.
- **🎵 Sonneries et sons** : menu ⋮ → ⚙️ Paramètres → « 🎵 Sonneries et sons ». 5 sonneries d'appel (dont silencieuse) et 4 sons de message, à écouter avant de choisir (▶️). Ces sons sont joués quand Baro est à l'écran ; ils se taisent pendant 🔕 Ne pas déranger. Quand Baro est fermé, c'est Android qui joue le son des notifications (paramètres du téléphone → Applis → Baro → Notifications).
- **✋ Lever la main** : bouton ✋ pendant un appel de groupe. Un ✋ s'affiche sur ta vignette chez tout le monde (avec ton rang si plusieurs mains sont levées : ✋ 1, ✋ 2…) et les autres sont prévenus. Touche-le encore pour baisser la main ; elle se baisse aussi quand tu quittes l'appel.
- **📶 Qualité de connexion** : pendant un appel à deux, une pastille en bas : « 🟢 Bonne connexion », « 🟡 Connexion moyenne » ou « 🔴 Connexion faible » (mesurée toutes les 2 s : temps de réponse et paquets perdus). 🔄 Si elle reste faible, Baro allège tout seul l'image qu'il envoie (résolution ÷1,5 puis ÷3, moins d'images par seconde) pour éviter les coupures, puis la remet en bonne qualité quand la connexion revient (« 📉 image allégée » / « 📈 Connexion meilleure »). Si c'est encore trop faible, **📵 la vidéo se met en pause toute seule** (l'appel continue en audio, l'autre voit « Image de … en pause ») et reprend quand la connexion revient (en attendant plus longtemps si ça rechute). **🔄 Reconnexion automatique** : si la connexion lâche pendant un appel à deux (tunnel, Wi-Fi ↔ 4G), Baro cherche un autre chemin au lieu de raccrocher (« 🔄 Reconnexion… », abandon après 30 s). **📊 Économie de données** (⚙️ Paramètres, réglage de chaque téléphone) : « vidéo légère » pendant les appels, 300 kbit/s, 480×360 et 15 images/s au plus (≈ 2 Mo par minute au lieu de ≈ 11), appliquée tout de suite même pendant un appel. **🎙 Le son passe avant l'image**, et la caméra filme en 720×480 au plus (plus léger que la HD 1280×720). En groupe, un rond 🟢 🟡 🔴 devant le nom de chacun.
- **😂 Réactions pendant un appel de groupe** : bouton 😊 → 👍 ❤️ 😂 😮 👏 🎉. La réaction s'envole depuis ta vignette, avec ton nom, sur l'écran de tout le monde.
- **👑 Admin pendant un appel de groupe** : un administrateur du groupe a un bouton ⋯ sur la vignette des autres : « ✋ Baisser sa main » et « 🔇 Couper son micro ». Le même ⋯ propose « 🚪 Retirer de l'appel » : la personne reste dans le groupe mais ne peut pas revenir dans cet appel (elle pourra rejoindre le suivant ; un autre admin ne peut pas être retiré). Le bouton 👑 en haut de l'appel propose « 🔇 Tout le monde en sourdine ». La personne est prévenue et peut rallumer son micro elle-même. Tout le monde voit 🔇 sur la vignette d'un micro coupé.
- **📞 Appels audio de groupe** : « 📞 Appel audio de groupe » dans la liste « Appeler » d'un groupe. Même fonctionnement que l'appel vidéo de groupe (8 personnes max), sans caméra : la photo de chacun s'affiche.
- **🔗 Lien d'appel de groupe** : infos du groupe → « 🔗 Lien d'appel à partager », ou bouton 🔗 pendant l'appel (lien, QR code, Partager, Copier, SMS, WhatsApp). Réservé aux membres du groupe : en l'ouvrant (depuis une autre appli, un agenda…), un membre voit l'appel en cours et le rejoint en une touche. Pour quelqu'un d'autre, le lien ne marche pas (« 🔒 réservé aux membres du groupe », sans même le nom du groupe). Un administrateur peut changer le lien : l'ancien ne marche plus.
- **📋 Historique des appels** : onglet « Appels ». Appels passés ↗, reçus ↙ et manqués (en rouge), audio ou vidéo, avec l'heure et la durée. Une pastille compte les appels manqués. Toucher une ligne ouvre la discussion, toucher 📞 / 📹 rappelle. « 🗑️ Effacer l'historique » l'efface chez toi seulement. Le serveur tient cet historique (il relaie déjà les appels) : qui a appelé qui, quand et combien de temps, jamais le contenu des appels.
- **🔁 Rappeler** : la notification « Appel manqué » a deux boutons, « 📞 Rappeler » (Baro s'ouvre et rappelle tout de suite, en audio ou en vidéo comme l'appel manqué) et « 💬 Message ».
- **🖼️ Fond d'écran** : options de la discussion (⋮), appui long sur une discussion de la liste, ou ⚙️ Paramètres → « 🖼️ Fond d'écran des discussions » (pour toutes). 8 couleurs toutes prêtes, 4 motifs dessinés (✨ étoiles, 🍃 feuilles, 🫧 bulles, 💗 cœurs), un curseur 🎚️ de luminosité (plus sombre / plus clair, avec aperçu) ; 🌗 en mode sombre, le fond est assombri tout seul. Ou une photo de ton téléphone, pour une discussion ou pour toutes. Il est gardé sur cet appareil seulement, ton ami ne le voit pas.
- **Appeler quelqu'un dont Baro est fermé** : si ton ami a activé les notifications, son téléphone reçoit « 📹 Appel vidéo entrant » (avec vibration) et toi tu vois « 📲 Ça sonne sur son téléphone… ». L'appel attend 1 minute : s'il touche la notification, Baro s'ouvre et l'appel l'attend, il n'a plus qu'à décrocher. Sinon il reçoit « Appel manqué ». Sans notifications activées, tu vois « … n'est pas joignable pour le moment ». Les messages, eux, arrivent toujours en notification tant que le téléphone a Internet.
- **Appels vidéo de groupe** jusqu'à 8 personnes : bouton 📹 dans un groupe. Les autres membres reçoivent une sonnerie (et une notification push s'ils sont absents). Un bandeau « Rejoindre » s'affiche tant que l'appel dure, et des messages annoncent le début et la fin (avec la durée). Chaque participant est relié directement aux autres (« mesh ») : au-delà de 4 ou 5 personnes, l'appel demande une bonne connexion et un ordinateur récent.

## Lancer l'application

Prérequis : [Node.js](https://nodejs.org) 18 ou plus récent.

```bash
cd chat-app
npm install
npm start
```

Ouvre ensuite http://localhost:3000.

## Mettre Baro en ligne

Une fois en ligne, Baro a une vraie adresse en `https://` et marche partout, en 4G comme en Wi-Fi, sans certificat à installer. Les appels passent même entre réseaux difficiles, grâce au relais TURN installé avec lui.

**Ce qu'il te faut** : un petit serveur Linux loué (un « VPS » sous **Ubuntu** ou **Debian**), avec au moins 1 Go de mémoire. On en trouve chez Hetzner, OVHcloud, Scaleway ou DigitalOcean, pour quelques euros par mois. À la création, l'hébergeur te donne son adresse IP et un mot de passe (ou une clé SSH) pour l'utilisateur `root`. Un nom de domaine est conseillé mais pas obligatoire.

**Mise en ligne** : dans le dossier `chat-app`, lance :
```
.\mettre-en-ligne.cmd root@<adresse IP du serveur>
```
Le script envoie Baro sur le serveur, sans tes données locales, puis il installe et démarre tout : Docker, Baro, Caddy pour le HTTPS automatique et coturn pour le relais des appels. La première fois, il te pose trois questions :
1. **Nom de domaine** : appuie sur Entrée pour une adresse gratuite du type `203-0-113-5.sslip.io`. Si tu as ton propre domaine, crée d'abord chez ton registraire un enregistrement **A** qui pointe vers l'IP du serveur.
2. **Ton pseudo** : ce compte sera le modérateur. Crée-le dès que Baro est en ligne.
3. **Code d'invitation** (facultatif) : il sera demandé à chaque inscription. Pratique pour réserver Baro à tes amis.

À la fin, le script affiche l'adresse de Baro. Si ton hébergeur a un pare-feu dans son interface web, ouvre-y les ports 80 et 443 (TCP), 443 (UDP), 3478 (TCP et UDP) et 49152 à 65535 (UDP).

**Mettre à jour** après une modification : relance la même commande. Les réglages et les données restent sur le serveur.

**Sauvegardes** : chaque nuit, une copie des données est faite dans `/var/backups/papote` sur le serveur. Les 14 derniers jours sont gardés. Pour récupérer la dernière sur ton PC : `scp root@<IP>:/var/backups/papote/papote-<date>.tar.gz .`

Commandes utiles sur le serveur (`ssh root@<IP>`, puis `cd /opt/papote/deploy`) :
- `docker compose logs -f papote` : messages de Baro (Ctrl+C pour quitter) ;
- `docker compose restart papote` : redémarrage ;
- `nano .env` puis `bash installer.sh` : changer les réglages (pseudo modérateur, code d'invitation…).

Bon à savoir :
- `mettre-en-ligne.cmd` n'envoie pas tes comptes et messages locaux : le Baro en ligne démarre vide. Pour les transférer, voir ci-dessous.

### Envoyer tes données locales en ligne

Une fois Baro en ligne, tu peux y transférer les comptes, amis, messages, groupes, statuts et photos de ton PC :
```
.\envoyer-mes-donnees.cmd root@<adresse IP du serveur>
```
Le script affiche d'abord ce qu'il a trouvé et demande confirmation. Sur le serveur, il fait **une sauvegarde des données en ligne**, puis les remplace par les tiennes. S'il y a déjà des comptes en ligne, il faut taper `REMPLACER` pour continuer. Pour voir le résumé sans rien envoyer : `node outils\exporter-donnees.js --verifier`.

Ce qui change pendant le transfert :
- Chacun **se reconnecte** une fois, avec son pseudo et son mot de passe habituels.
- Les **notifications** sont à réactiver (menu ⋮), car elles étaient liées à l'adresse locale.
- Les **messages chiffrés** envoyés en local ne peuvent pas être relus en ligne : leurs clés sont restées dans les navigateurs de ton PC. Les messages en clair, les photos non chiffrées, les groupes et les statuts restent lisibles.
- Jamais envoyés : le certificat local (`data/https/`), `data/turn.json` et les clés de notification.

Ce n'est pas une synchronisation : ce qui est écrit en ligne n'est pas recopié sur ton PC, et un nouvel envoi efface ce qui a été fait en ligne entre-temps. En cas de souci, la copie de sécurité faite juste avant se trouve dans `/var/backups/papote/avant-import-<date>.tar.gz`.
- Une fois `ADMINS` défini, ce n'est plus le premier compte créé qui devient modérateur, mais seulement les pseudos listés.
- Sur le téléphone, ajoute Baro à l'écran d'accueil (menu du navigateur → « Ajouter à l'écran d'accueil ») : il s'ouvre alors comme une appli. Sur iPhone, c'est obligatoire pour recevoir les notifications.

## Mettre Baro en ligne gratuitement (Render + Supabase)

Sans serveur à louer : Baro tourne sur **Render** (offre gratuite) et range ses données dans **Supabase Storage** (offre gratuite). Render efface son disque à chaque redémarrage : Baro recharge alors sa base depuis Supabase (`cloud-start.js`), et chaque photo ou modification y est recopiée (`cloud-storage.js`).

1. **Supabase** : crée un projet (région Europe), puis note la **Project URL** (Project Settings → Data API) et une **clé secrète** `sb_secret_…` (Project Settings → API Keys). Lance `verifier-supabase.cmd` pour tester ces deux valeurs depuis ton PC. Le bucket privé `baro` est créé tout seul.
2. **GitHub** : envoie le dossier `chat-app` dans un dépôt **privé** (le fichier `.gitignore` exclut tes données et la clé de l'appli Android).
3. **Render** : New → **Blueprint** → choisis le dépôt. Render lit `render.yaml` et te demande `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `CONTACT_EMAIL` et `INVITE_CODE` (facultatif). L'adresse publique (`https://baro-xxxx.onrender.com`) est détectée toute seule.
4. Chaque envoi sur GitHub met Baro à jour automatiquement.

Limites de l'offre gratuite :
- Baro **s'endort après 15 min sans visite** : la première ouverture suivante prend environ une minute. Les messages programmés attendent son réveil.
- Supabase gratuit : 1 Go de fichiers, et le projet est **mis en pause après 7 jours sans activité**. Il faut alors le relancer depuis le tableau de bord Supabase (Restore project). Tant qu'il est en pause, Baro refuse de démarrer plutôt que de repartir d'une base vide.
- Pas de relais TURN : les appels entre deux réseaux très fermés (certains réseaux d'entreprise ou 4G) peuvent ne pas aboutir.
- La clé secrète Supabase donne tous les droits sur le projet : mets-la seulement dans Render, jamais dans le code ni dans un message.

## Application Android et Play Store

`creer-apk.cmd` fabrique l'application Android, un `.apk` et un `.aab`, dans `android\sortie\`. Elle ouvre Baro en ligne en plein écran, comme une vraie appli. Le guide complet de la publication est dans [PLAY-STORE.md](PLAY-STORE.md).

- `.\creer-apk.cmd <ton domaine>` : version finale, une fois Baro en ligne.
- `.\creer-apk.cmd --test` : version de test qui ouvre le Baro de ton PC (`https://<ip>:3443`), sur ton Wi-Fi uniquement.
- La première fois, le script installe Java 17 et les outils Android de Google, environ 1,5 Go, dans `%LOCALAPPDATA%\papote-android`. Pour tout désinstaller, supprime ce dossier et `%USERPROFILE%\.bubblewrap`.
- `android\cle\` contient la clé de signature de l'appli : **fais-en une copie en lieu sûr et ne la partage jamais**. `mettre-en-ligne.cmd` ne l'envoie pas.
- Les images de la fiche Play Store sont dans `android\play-store\`. Pour les refaire : `node outils\visuels-play-store.js`.

Le site fournit aussi ce que Google exige :
- les pages `/confidentialite`, `/conditions` et `/supprimer-mon-compte` ;
- en ligne, une case « J'accepte les conditions » à l'inscription ;
- le fichier `/.well-known/assetlinks.json`, qui prouve que l'appli et le site sont à toi.

## Sur ton téléphone (HTTPS local)

Le téléphone a besoin du HTTPS pour la caméra, le chiffrement et les notifications. Baro le fournit tout seul sur ton Wi-Fi :

1. Lance Baro avec `npm.cmd start`. Le terminal affiche une adresse `http://<ip>:3000/telephone` et un QR code. On les retrouve aussi dans le menu ⋮ → ⚙️ Paramètres → « 📱 Ouvrir sur mon téléphone ».
2. Sur le téléphone, connecté au **même Wi-Fi**, scanne le QR code. La page explique comment installer le certificat « Baro » (une seule fois), le vérifie, puis ouvre Baro en `https://<ip>:3443`.
3. **Pare-feu Windows** : au premier lancement, Windows demande si Node.js peut communiquer sur le réseau. Coche **réseaux publics et privés** si ton Wi-Fi est en « Public ». Tu peux aussi passer le Wi-Fi en « Privé » dans Paramètres → Réseau et Internet → Wi-Fi → (ton réseau) → Type de profil réseau.

Ce qu'il faut savoir :
- Au premier démarrage, Baro crée sa propre autorité de certification dans `data/https/`. Elle est **limitée aux adresses locales** (192.168.x.x, 10.x.x.x, 172.16 à 31.x.x, 127.x.x.x, `localhost`, `*.local`) : même volée, elle ne pourrait pas servir à imiter un vrai site comme ta banque. **Ne partage jamais `data/https/ca.key`.**
- Si l'adresse de l'ordinateur change, le certificat du serveur est recréé automatiquement. Il n'y a rien à réinstaller sur le téléphone.
- Quand tu n'utilises plus Baro, supprime le certificat « Baro » des réglages du téléphone.
- Firefox sur Android ignore les certificats installés par l'utilisateur : utilise Chrome.
- Le compte et la clé de chiffrement sont liés à l'adresse : `https://<ip>:3443` est un « appareil » distinct de `http://localhost:3000`.
- Options : `$env:HTTPS_PORT="8443"` change le port, `$env:HTTPS="0"` désactive le HTTPS.

## Serveur TURN (appels entre réseaux différents)

Un appel passe en direct d'un appareil à l'autre. Mais entre deux réseaux différents (4G ↔ Wi-Fi, réseau d'entreprise ou d'école), la connexion directe est souvent bloquée. Un serveur **TURN** relaie alors la vidéo. Sans TURN, ces appels échouent.

Pour savoir où tu en es : menu ⋮ → ⚙️ Paramètres → **📶 Tester les appels**.

Le serveur TURN doit avoir une **adresse IP publique** : ton ordinateur derrière ta box ne convient pas. Deux possibilités :

**A. coturn sur ton propre serveur (recommandé)**
1. Loue un petit serveur Linux (VPS, quelques euros par mois) et donne-lui un nom, par exemple `turn.ton-domaine.fr`.
2. Fabrique un secret : `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
3. Remplis [turn/turnserver.conf](turn/turnserver.conf) (nom, secret, certificat) et lance coturn :
   `docker run -d --network host -v $PWD/turnserver.conf:/etc/coturn/turnserver.conf -v /etc/letsencrypt:/etc/letsencrypt:ro coturn/coturn`
4. Ouvre les ports du pare-feu : 3478 (UDP et TCP), 5349 (TCP) et 49152 à 65535 (UDP).
5. Côté Baro, copie [turn/turn.json.exemple](turn/turn.json.exemple) en `data/turn.json` et mets-y ton nom de domaine et ton secret. Redémarre Baro.

Avec cette méthode, Baro donne à chaque utilisateur connecté des **identifiants temporaires** (valables 12 h), fabriqués avec le secret. Le secret ne quitte jamais le serveur, et personne ne peut utiliser ton relais sans compte Baro.

**B. Un service TURN hébergé** (par exemple Metered.ca, gratuit jusqu'à un certain volume)
Mets dans `data/turn.json` les adresses et les identifiants fournis par le service :
```json
{ "urls": ["turn:…:80", "turns:…:443?transport=tcp"], "username": "…", "password": "…" }
```
⚠️ Ces identifiants fixes sont transmis à tous les utilisateurs connectés.

Autres réglages, par fichier ou par variable d'environnement :
- `TURN_URLS`, `TURN_SECRET`, `TURN_USERNAME`, `TURN_PASSWORD` : les équivalents de `turn.json`.
- `TURN_TTL` : durée de validité des identifiants, en secondes.
- `STUN_URLS` : change le serveur STUN.
- `TURN_FORCE=1` (ou `"forceRelay": true`) : tous les appels passent par le relais. Ça sert à vérifier que le TURN marche vraiment.

Au démarrage, le terminal indique si un TURN est configuré.

**Pour tester seul** : ouvre une fenêtre normale et une fenêtre de navigation privée (elles ont des sessions séparées), crée deux comptes, puis envoie une demande d'ami de l'un à l'autre.

## Suppression automatique des vieux fichiers

Pour que le disque ne se remplisse pas, Baro fait le ménage peu après le démarrage, puis toutes les 6 heures :
- les **photos, vidéos et messages vocaux** des discussions sont effacés au bout de **90 jours**. Le message reste à sa place, avec la mention « 📷 Photo expirée », « 🎬 Vidéo expirée » ou « 🎤 Message vocal expiré ». Les textes ne sont jamais effacés ;
- les **fichiers inutilisés** (envoi interrompu, restes d'une ancienne version…) sont effacés s'ils ont plus de 24 h.

Les photos de profil et de groupe ne sont pas concernées. Le terminal indique ce qui a été supprimé.

Pour changer la durée, utilise `MEDIA_RETENTION_DAYS` (en jours ; `0` = ne jamais effacer par l'âge) :
- sur ton PC : `$env:MEDIA_RETENTION_DAYS="30"; npm.cmd start` ;
- en ligne : ajoute la ligne `MEDIA_RETENTION_DAYS=30` dans `deploy/.env` sur le serveur, puis relance avec `docker compose up -d`.

La page Confidentialité annonce automatiquement la durée choisie.

## Organisation du code

| Fichier | Rôle |
|---|---|
| `server.js` | Serveur : comptes, amis, messages, statuts, relais des appels (Express + Socket.IO) |
| `public/index.html` | Structure des écrans |
| `public/style.css` | Apparence (s'adapte au mobile) |
| `public/app.js` | Logique du navigateur |
| `data/db.json` | Base de données (créée automatiquement) |
| `data/uploads/` | Photos, vidéos et messages vocaux envoyés (chiffrés), photos de profil et de groupe |
| `https-local.js` | Création du certificat HTTPS local (limité au réseau local) |
| `phone-page.js` | Page d'aide `/telephone` pour installer le certificat |
| `data/https/` | Certificats (ne partage jamais `ca.key`) |
| `turn-config.js` | Serveurs STUN/TURN et identifiants temporaires pour les appels |
| `turn/` | Exemple de configuration coturn et de `data/turn.json` |
| `data/turn.json` | Ta configuration TURN (facultative, contient un secret) |
| `mettre-en-ligne.cmd` | Envoie Baro sur ton serveur et l'installe ou le met à jour |
| `envoyer-mes-donnees.cmd`, `outils/exporter-donnees.js`, `deploy/importer.sh` | Transfert des données locales vers Baro en ligne |
| `creer-apk.cmd`, `outils/creer-apk.js` | Fabrication de l'appli Android (Bubblewrap) |
| `outils/visuels-play-store.js` | Icône, bannière et captures d'écran du Play Store |
| `legal-pages.js` | Pages confidentialité, conditions, suppression de compte |
| `assetlinks.json` | Lien appli Android ↔ site (créé par `creer-apk.cmd`) |
| `android/` | Clé de signature, projet Android, APK/AAB, images du Play Store (jamais envoyé au serveur) |
| `Dockerfile` | Image de Baro pour le serveur |
| `deploy/` | Installation sur le serveur : Docker Compose, Caddy, coturn, sauvegardes |
| `public/manifest.webmanifest`, `public/icon-*` | Installation sur l'écran d'accueil du téléphone |

## Limites de ce prototype (à faire avant une vraie mise en ligne)

1. **Base de données** : un fichier JSON convient pour tester, pas pour beaucoup d'utilisateurs. Passe à PostgreSQL (ou Supabase).
2. **Relais TURN en ligne** : il écoute sur le port 3478 (UDP et TCP), sans TLS. Les réseaux très fermés qui n'autorisent que le port 443 (certaines entreprises) peuvent encore bloquer les appels.
3. **Un seul serveur** : la mise en ligne fait tourner Baro sur une seule machine, avec un seul processus. Pour des milliers d'utilisateurs, il faudrait une vraie base de données (point 1) et plusieurs serveurs.
4. **Photos** : elles sont accessibles à toute personne qui possède leur lien (ce lien est très difficile à deviner). En production, protège-les par une vérification d'accès.
5. **Notifications sur téléphone** : sur iPhone, il faut ajouter Baro à l'écran d'accueil (Safari → Partager → « Sur l'écran d'accueil »). En ligne, l'adresse du site sert de contact auprès des services de notification. Tu peux la remplacer par `VAPID_SUBJECT=mailto:…` dans `deploy/.env`.
6. **Grands appels de groupe** : au-delà de 8 personnes, il faudrait un serveur vidéo central (SFU) comme LiveKit ou mediasoup.
7. **Limites du chiffrement** :
   - Un nouvel appareil (ou une fenêtre de navigation privée rouverte) **ne peut pas lire les messages envoyés avant sa connexion**, comme sur Signal. Les messages envoyés avant la mise à jour restent en clair sur le serveur.
   - Il faut **https ou localhost**. Depuis le réseau, `http://192.168.x.x:3000` redirige donc automatiquement vers le HTTPS.
   - Pas de « double ratchet » (changement de clé à chaque message) : si la clé privée d'un appareil était volée, les messages passés de cet appareil pourraient être lus.
   - Ne sont pas chiffrés : les statuts, les photos de profil, les noms et photos de groupe, et les métadonnées (qui parle à qui, et quand). Les appels vidéo sont chiffrés par WebRTC (DTLS-SRTP) entre les navigateurs.
   - Le code est servi par le serveur : un serveur malveillant pourrait envoyer un code JavaScript modifié. Seule une application installée et vérifiée protège contre ça.
8. **Anti-spam en mémoire** : les compteurs sont remis à zéro quand le serveur redémarre, et ne sont pas partagés si tu lances plusieurs serveurs. En production, utilise Redis et ajoute un CAPTCHA à l'inscription.
