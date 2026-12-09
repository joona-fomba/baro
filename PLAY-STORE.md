# Publier Baro sur le Play Store

L'application Android de Baro est une « Trusted Web Activity » : elle ouvre ton site Baro en plein écran, sans barre d'adresse, comme une vraie appli. C'est la méthode recommandée par Google pour les applis web. Conséquence : **Baro doit d'abord être en ligne** (voir README, « Mettre Baro en ligne »), de préférence avec **ton propre nom de domaine**. Une adresse `sslip.io` change si l'IP du serveur change, et l'appli ne marcherait plus.

## 1. Avant de commencer

- Baro est en ligne sur `https://<ton domaine>`.
- Dans `deploy/.env` sur le serveur, `CONTACT_EMAIL` est rempli : il s'affiche dans la politique de confidentialité, que Google vérifie.
- Vérifie que ces pages s'ouvrent : `https://<ton domaine>/confidentialite`, `/conditions` et `/supprimer-mon-compte`.

## 2. Fabriquer l'application

Dans le dossier `chat-app` :
```
.\creer-apk.cmd <ton domaine>
.\mettre-en-ligne.cmd root@<IP du serveur>
```
- `creer-apk.cmd` crée dans `android\sortie\` :
  - **Baro-1.0.x.aab**, à envoyer au Play Store ;
  - **Baro-1.0.x.apk**, à installer directement sur un téléphone pour essayer.
- `mettre-en-ligne.cmd` publie ensuite le fichier qui prouve que l'appli et le site sont à toi. Vérifie qu'il est bien en ligne : `https://<ton domaine>/.well-known/assetlinks.json`.
- La première fois, une **clé de signature** est créée dans `android\cle\`. **Fais-en une copie en lieu sûr** (clé USB) et ne la partage jamais. Le numéro de version augmente tout seul à chaque fabrication.
- L'identifiant de l'appli est ton domaine à l'envers (ex. `fr.mon_domaine.baro`). **Il ne pourra plus jamais changer** une fois publié.

## 3. Créer ton compte développeur Google Play

1. Va sur https://play.google.com/console et inscris-toi avec un compte Google : 25 $ une seule fois.
2. Choisis un compte **personnel**. Google vérifie ton identité (pièce d'identité) et te demande de confirmer, avec l'appli Play Console, que tu as un téléphone Android.
3. ⚠️ **Règle pour les nouveaux comptes personnels** : avant de publier pour tout le monde, il faut un **test fermé avec au moins 12 testeurs, inscrits pendant 14 jours d'affilée**. Prévois tes amis et ta famille : il faut leurs adresses Gmail.

## 4. Créer l'appli dans la Play Console

« Créer une application » : nom **Baro**, langue **Français**, **Application**, **Gratuite**. Accepte les déclarations.

Ensuite, remplis le « Tableau de bord » :

| Rubrique | Quoi répondre |
|---|---|
| Politique de confidentialité | `https://<ton domaine>/confidentialite` |
| Accès à l'appli | « Certaines fonctionnalités sont limitées » : crée un compte Baro réservé aux vérificateurs de Google (ex. `testeur-google`), avec un ami déjà ajouté. Donne le pseudo, le mot de passe, et le code d'invitation si tu en as mis un. |
| Annonces | Non, l'appli ne contient pas d'annonces |
| Classification du contenu | Catégorie « Réseaux sociaux / communication ». Les utilisateurs peuvent communiquer entre eux et échanger des photos : **oui**. Pas de violence, de jeux d'argent ni de contenus sexuels. |
| Public cible | **16-17 ans et 18 ans et plus**, comme dans les conditions d'utilisation |
| Normes de protection des enfants | Lien : `https://<ton domaine>/conditions#protection-des-enfants`, et ton adresse de contact |
| Sécurité des données | Voir le tableau ci-dessous |
| Suppression de compte | Oui, depuis l'appli. Lien web : `https://<ton domaine>/supprimer-mon-compte` |
| Appli d'actualités / santé / finances / gouvernementale | Non |
| Catégorie | **Communication** |

### Sécurité des données

- Données chiffrées en transit : **oui**.
- Les utilisateurs peuvent demander la suppression : **oui**.
- Données partagées avec des tiers : **non**.

| Type de données collectées | Pourquoi | Facultatif ? |
|---|---|---|
| Infos personnelles → Identifiants utilisateur (pseudo) | Fonctionnement de l'appli, gestion du compte | Non |
| Photos et vidéos → Photos (profil, messages, statuts) | Fonctionnement de l'appli | Oui |
| Photos et vidéos → Vidéos (messages) | Fonctionnement de l'appli | Oui |
| Fichiers audio → Enregistrements vocaux ou sonores (messages vocaux) | Fonctionnement de l'appli | Oui |
| Messages → Autres messages dans l'appli | Fonctionnement de l'appli | Non |
| Fichiers et documents → Fichiers et documents (envoyés dans les discussions) | Fonctionnement de l'appli | Oui |
| Position → Position exacte (partage de position, seulement quand l'utilisateur l'envoie) | Fonctionnement de l'appli | Oui |
| Identifiants de l'appareil ou autres (clé de chiffrement, abonnement aux notifications) | Fonctionnement de l'appli, sécurité | Non |

Pour chaque ligne, réponds aussi : collectées **oui**, partagées **non**, traitées de manière éphémère **non**.

À propos de la position : elle est chiffrée de bout en bout, mais Google demande de la déclarer dès qu'elle quitte l'appareil. Les fonds de carte viennent d'OpenStreetMap (l'appareil les télécharge directement) : c'est indiqué dans la page de confidentialité.

## 5. Fiche du Play Store

Les images sont prêtes dans `android\play-store\`. Pour les refaire : `node outils\visuels-play-store.js`.
- Icône : `icone-512.png`
- Image de présentation : `banniere-1024x500.png`
- Captures d'écran téléphone : les 4 fichiers `capture-*.png`

**Description courte** (80 caractères max) :
> Discute, partage tes photos et appelle tes amis. Messages chiffrés.

**Description complète** :
> Baro est une messagerie simple et respectueuse de ta vie privée.
>
> 💬 Discussions privées et de groupe, en temps réel
> 🎤 Messages vocaux
> 🎬 Photos et vidéos
> 📷 Statuts qui disparaissent après 24 h
> 📹 Appels vidéo, à deux ou en groupe (jusqu'à 8)
> 🔒 Messages, photos, vidéos et messages vocaux chiffrés de bout en bout : personne d'autre, pas même le serveur, ne peut les lire
> 🔔 Notifications des nouveaux messages
> 🔐 Verrouillage de l'appli par code ou empreinte
> 🛡️ Blocage, signalement et modération
>
> Pas de publicité, pas de revente de données. Tu peux supprimer ton compte à tout moment depuis l'appli.

## 6. Envoyer l'application

1. **Tester et publier → Tests → Test fermé** : crée une liste de testeurs avec au moins 12 adresses Gmail.
2. « Créer une version » : la première fois, accepte la **Signature d'application par Google Play**, puis envoie le fichier **.aab**.
3. Envoie la version en examen. Google met de quelques heures à quelques jours.
4. Les testeurs reçoivent un lien d'inscription. Ils doivent rester inscrits **14 jours**.
5. Ensuite, dans le tableau de bord : **Demander l'accès à la production**, puis publie la même version en **Production**.

### ⚠️ Étape indispensable après le premier envoi

Google signe l'appli avec **sa propre clé**. Il faut l'ajouter à ton site, sinon l'appli installée depuis le Play Store affiche une barre d'adresse en haut :
1. Play Console → ton appli → **Tester et publier → Configuration → Intégrité de l'appli** → onglet **Signature d'application**.
2. Copie l'**empreinte du certificat SHA-256** de la « clé de signature d'appli ».
3. Sur ton PC :
   ```
   .\creer-apk.cmd <ton domaine> --empreinte-play <empreinte copiée>
   .\mettre-en-ligne.cmd root@<IP du serveur>
   ```

## 7. Mises à jour

- **Changement du site** (le code de Baro) : `mettre-en-ligne.cmd` suffit. L'appli affiche toujours la dernière version du site, sans passer par le Play Store.
- **Changement de l'appli elle-même** (nom, icône, couleurs) : `creer-apk.cmd <ton domaine>`, puis envoie le nouveau `.aab` dans une nouvelle version.
