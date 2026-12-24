# AniWatch

AniWatch (anciennement Ednid Anime) est un lecteur d'animés local façon Crunchyroll, fait pour la suite Ednid Factory. Tu lui donnes ton dossier d'animés : il les range en séries, saisons et épisodes, récupère les affiches et résumés, et se souvient d'où tu en es.

## Lancer le logiciel

1. Installe [Node.js](https://nodejs.org) (version LTS).
2. Double-clique sur `lancer.bat`, ou dans un terminal :

```bash
npm install
npm start
```

Pour fabriquer le `.exe` (installateur + version portable) : double-clique sur `construire-exe.bat`, ou `npm run dist`. Le résultat arrive dans `dist/`.

## Ranger ses animés

Chaque sous-dossier de ton dossier d'animés devient un animé :

```
Animés/
├─ Frieren/
│  ├─ Saison 1/      Frieren - 01.mkv, Frieren - 02.mkv…
│  ├─ Saison 2/
│  └─ Films/         (Films, OAV, Spéciaux… deviennent des « saisons » à part)
└─ Spy x Family/     S01E01.mp4, S01E02.mp4, S02E01.mp4…
```

- Dossiers de saison reconnus : `Saison 1`, `S01`, `Season 2`, `2nd Season`… Sans dossier, la saison est lue dans le nom (`S02E05`).
- Numéros d'épisode reconnus : `S01E03`, `- 03`, `Ep 03`, `Épisode 3`, `03v2`, ou le dernier nombre du nom (les années et `1080p` sont ignorés).
- Le dossier choisi peut être celui d'un animé, celui qui contient tes animés, ou un dossier au-dessus (jusqu'à 3 niveaux). Des vidéos en vrac (ex. Téléchargements) sont regroupées par série d'après leur nom (`Toaru_majutsu_no_index_s1_ep1.mp4` → « Toaru majutsu no index »).
- Dans la fenêtre « Choisir un dossier » de Windows, les vidéos ne s'affichent pas : c'est normal. On peut aussi utiliser « Choisir des épisodes » ou glisser-déposer un dossier ou une vidéo.
- On peut ajouter plusieurs dossiers (plusieurs disques). Les nouveaux épisodes sont trouvés à chaque démarrage, ou avec *Réglages → Actualiser*.
- Formats : `.mkv`, `.mp4`, `.webm`, `.mov`. Codecs lisibles : H.264, H.265/HEVC (si la carte graphique le gère), VP9, AV1 ; son AAC, MP3, Opus, FLAC. Le son AC3/DTS n'est pas lisible : le logiciel le signale et propose les autres pistes.

## Fonctions

**Fiches (AniList)**
- Affiche, bannière, résumé, genres, studio, titres japonais et anglais, téléchargés automatiquement d'après le nom du dossier.
- Titres et miniatures des épisodes quand AniList les connaît. Sinon, une image est tirée de l'épisode.
- Titres d'épisodes français officiels pour les animés de `src/titres-episodes.js` (A Certain Scientific Accelerator, A Certain Dark Item) ; traduits de l'anglais pour les autres. Pour les choisir soi-même : un fichier `titres.txt` dans le dossier de l'animé, une ligne par épisode (`S01E01 : Titre`).
- Mauvaise fiche : bouton ⋯ → *Corriger la fiche* pour choisir le bon animé. On peut aussi choisir sa propre affiche ou bannière, ou renommer.
- Les saisons 2, 3… sont retrouvées en suivant les « suites » sur AniList.
- La note affichée est toujours celle des membres d'AniRate (rien tant que personne n'a noté) ; il faut ouvrir AniWatch depuis le launcher, connecté à son compte.
- `S00E01.mp4` se range dans « OAV », `M01.mp4` dans « Films ».
- Sans internet, tout marche avec les noms de dossiers. Les résumés d'AniList sont en anglais.

**Accueil façon Crunchyroll**
- Grande bannière qui défile, *Continuer à regarder*, *Ma liste*, *Ajoutés récemment*, *Pas encore commencés*, rangées par genre.
- Catalogue avec tri et filtre par genre, recherche (titres, genres, studio, titres d'épisodes).

**Reprise**
- Chaque épisode reprend où tu t'étais arrêté. Un épisode est « vu » à 90 % ou au début du générique de fin.
- Le bouton principal propose *Commencer*, *Reprendre* ou *Continuer* au bon épisode.
- Clic droit sur un épisode : marquer vu / non vu, marquer vus jusqu'ici, relire depuis le début.

**Sous-titres**
- Fichiers `.ass`, `.ssa`, `.srt`, `.vtt` à côté de la vidéo (`Episode 01.srt`, `Episode 01.fr.ass`…) ou dans un dossier `Subs/`.
- Sous-titres intégrés aux `.mkv` (ASS/SSA, SRT, WebVTT) : extraits une fois puis gardés en cache. Les sous-titres en image (PGS, VobSub) ne sont pas lisibles.
- Rendu ASS : police, taille, couleurs, contour, ombre, positions des panneaux, fondus. Les effets avancés (karaoké animé, dessins) sont ignorés.
- Taille réglable, fond noir optionnel, décalage de ± 0,1 s à ± 1 s.
- Choix automatique : en VO, les sous-titres de ta langue ; en VF, seulement les sous-titres « forcés » (panneaux).

**Audio**
- Changement de piste dans les `.mkv` multi-audio (VO / VF), avec langue préférée dans les réglages.

**Passer l'opening, épisode suivant**
- Bouton *Passer l'opening* / *Passer le générique* / *Passer le résumé*, ou passage automatique (réglages).
- Moments trouvés dans cet ordre : chapitres du `.mkv` (« Opening », « OP », « Ending »…), puis base AniSkip, puis réglage à la main pour l'animé (menu ⚙ du lecteur → *L'opening commence maintenant*).
- Carte *Épisode suivant* avec compte à rebours 15 s avant la fin, enchaînement automatique.

**Épisodes en ligne (télécharger, puis supprimer une fois vus)**
- Les épisodes ne sont pas livrés avec le logiciel : ils sont rangés dans les Releases d'un dépôt GitHub, **une Release par animé** (nom de la Release = nom de l'animé, fichiers joints = épisodes `S01E01.mp4`, `S01E02.mp4`…). Aucun dépôt n'est réglé par défaut : indique le tien (`propriétaire/dépôt`) dans *Réglages → Épisodes en ligne*.
- Les épisodes du catalogue apparaissent grisés avec un bouton de téléchargement et leur taille. Il faut les télécharger avant de les regarder (un à la fois, progression en bas à droite, annulable). *Tout télécharger* par saison, ou clic droit → *Télécharger*.
- Une fois vus : clic droit → *Supprimer du PC*, ou *Supprimer les vus* sur la saison. La miniature, le titre et la progression restent ; un épisode du catalogue peut être retéléchargé. Un fichier hors catalogue va à la Corbeille.
- Les épisodes téléchargés vont dans `Documents\AniWatch\Animés\<animé>` (modifiable ; `Documents\Ednid Anime\…` si ce dossier existait déjà).
- **Compresser avant de publier** : glisse le dossier d'un animé sur `compresser-episodes.bat`. Les épisodes sont réencodés en H.265 (4 à 5 fois plus petits, qualité quasi identique) dans `Documents\AniWatch\À publier\<animé>` (ou `Documents\Ednid Anime\…` s'il existe), nommés `S01E01.mp4`… Les originaux ne sont jamais touchés. Mode 2 = carte graphique, bien plus rapide.

**Ma liste et stats**
- *Ma liste* (favoris) et *Historique* par jour.
- *Mes stats* : temps de visionnage (seulement quand la vidéo tourne vraiment), épisodes terminés, animés les plus regardés, genres, activité sur 7 jours, 30 jours, l'année ou depuis toujours.

**Regarder ensemble**
- Dans le lecteur, le bouton avec deux personnes (à gauche des sous-titres) ouvre une séance. Tes amis ont alors « Regarder avec » sur ta carte de profil Midcord, dans le salon vocal et dans le launcher.
- Leur AniWatch ouvre le même épisode, pris dans **leur** bibliothèque : même fiche AniList (le nom du dossier peut être différent), sinon même titre, même saison, même numéro.
- Lecture, pause, avance et épisode suivant sont partagés : n'importe qui peut les faire, tout le monde suit, avec un petit message « Ami a mis en pause ».
- Si un ami n'a pas l'épisode, sa vidéo se met en pause et un bandeau le lui dit. Il reprend dès l'épisode suivant qu'il possède.
- Le même bouton arrête la séance pour toi.

**Raccourcis du lecteur**

| Touche | Action |
|---|---|
| Espace / K | Lecture / pause |
| ← / → | −10 s / +10 s (Maj : 30 s) |
| ↑ / ↓ | Volume |
| S | Passer l'opening / le générique |
| N / P | Épisode suivant / précédent |
| C | Sous-titres oui / non |
| F ou double-clic | Plein écran |
| M | Couper le son |
| 0 à 9 | Aller à 0 %, 10 %… 90 % |
| Échap | Quitter le plein écran / le lecteur |

## Données

Tout est stocké en local dans `%APPDATA%\AniWatch\data` : bibliothèque, progression, stats, réglages, images et sous-titres extraits. Si `%APPDATA%\Ednid Anime` existe (installé avant le changement de nom), AniWatch continue d'utiliser ce dossier : rien n'est perdu. Tes fichiers vidéo ne sont jamais modifiés.

## Ednid Factory

Le workflow `.github/workflows/release.yml` (modèle commun d'Ednid Factory) publie `AniWatch-win.zip` dans la Release à chaque tag `v1.0.4`, `v1.0.5`… Le tag doit correspondre à la version de `package.json`, sinon la publication s'arrête. Le plus simple : double-clique sur `publier-logiciel.bat`, qui fait tout, y compris la mise à jour du catalogue du launcher (le dossier `ednid-factory` doit être à côté de celui-ci).

### Relié au launcher

Lancé depuis le launcher (code dans `src/ednid-link.js` et `renderer/ednid-ui.js`) : ton compte Ednid s'affiche en haut à droite, le thème et la couleur d'accent suivent *Paramètres → Apparence* du launcher, tes amis voient « Regarde *Frieren S1 É4* », l'animé en cours apparaît dans « Reprendre » sur l'accueil du launcher (un clic reprend là où tu t'étais arrêté), et les épisodes et animés terminés comptent pour les succès Ednid (« 10 animés terminés »). Le logiciel n'ouvre plus qu'une seule fenêtre à la fois. Sans launcher, rien ne change.

## Tests

`npm test` vérifie la reconnaissance des noms d'épisodes, le rangement en saisons et la lecture des sous-titres. `node test/run.js chemin/vers/un.mkv` teste aussi l'extraction sur un vrai fichier.
