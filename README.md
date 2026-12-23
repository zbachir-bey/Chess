# Analyse d'échecs

Site web ouvert à tous (ordinateur, téléphone, tablette) : on importe une partie en PGN, Stockfish l'analyse directement dans le navigateur de l'utilisateur, et chaque coup est noté comme sur Chess.com. Aucun compte obligatoire, aucun serveur à payer : l'analyse reste dans le navigateur. Seuls l'import par pseudo et les statistiques d'ouverture interrogent Chess.com ou Lichess.

## En ligne (GitHub Pages)

Chaque envoi sur la branche `main` reconstruit et publie le site (workflow `.github/workflows/pages.yml`). Réglage à faire une seule fois : dépôt > Settings > Pages > Source : **GitHub Actions**. Adresse : `https://zbachir-bey.github.io/Chess/`.

## Lancer

**Le plus simple : double-clic sur `analyse-echecs.html`.** C'est un fichier unique (3 Mo) qui contient tout, y compris Stockfish. Il marche hors ligne, sans installation, sur n'importe quel ordinateur récent (Chrome, Edge, Firefox, Safari). Tu peux le copier sur une clé USB ou l'envoyer à ta famille.

Attention : ne double-clique pas sur `index.html` (ni sur `dist/index.html`). Ces fichiers ont besoin d'un serveur et la page reste inerte si on les ouvre directement. Si ça t'arrive, un bandeau jaune te le dit.

**Pour modifier le code** (Node.js 18 ou plus) :

```
npm install
npm run dev
```

Puis ouvre l'adresse affichée (http://localhost:5173). Les autres appareils du réseau peuvent utiliser l'adresse "Network" affichée aussi.

Pour régénérer le fichier unique après une modification : `npm run build:single` (crée `analyse-echecs.html` à la racine).

## En cas de problème

- **La page ne réagit pas** : tu as probablement ouvert `index.html` directement. Utilise `analyse-echecs.html`, ou `npm run dev`.
- **Indicateur « Moteur » dans les Réglages** : "chargement" puis "prêt". Au survol, il indique quelle solution a été utilisée. Stockfish se charge d'abord depuis son fichier, puis, si ça échoue, depuis la copie embarquée dans la page : tu n'as rien à faire.
- **"Moteur : erreur"** : le navigateur bloque les Workers (mode de navigation très restreint, ou navigateur très ancien). Essaie un autre navigateur et préviens-moi du message affiché.

## Utiliser

Trois onglets : **Exercices** (accueil), **Analyse** et **Notes**. Ils sont dans la barre de gauche sur ordinateur, avec un bouton « + » pour importer une partie ou créer une note. Sur téléphone, ils sont en bas et disparaissent pendant une partie ou une séance pour laisser la place à l'échiquier.

1. Dans Exercices, donne ton pseudo Chess.com ou Lichess : tes parties récentes sont analysées et apparaissent aussi dans Analyse, « Mes parties ». Pour une seule partie, « Importer une partie » accepte un pseudo, un PGN collé ou un fichier .pgn.
2. L'analyse démarre : les coups se colorent au fur et à mesure.
3. « Erreur suivante » va droit au prochain coup à revoir (les tiens si ton pseudo est connu, sinon ceux des deux camps). Navigue aussi avec les boutons, le clavier (gauche/droite, Origine/Fin), la liste des coups ou la courbe.
4. Le commentaire tient en une phrase, le détail est sous « Pourquoi ? ». « M'entraîner sur cette position » en fait un exercice immédiat, hors calendrier.
5. La flèche verte montre le coup qu'il fallait jouer après une erreur, sinon le meilleur coup de la position.
6. Le bouton Réglages (en bas de la barre de gauche, ou en haut à droite sur téléphone) regroupe l'échiquier, la vue 2D ou 3D, la flèche, la bulle d'explication et la réponse de Stockfish en variante. `F` retourne l'échiquier.

Les coups sont affichés en notation française (R, D, T, F, C) ; les PGN restent en notation anglaise, la norme (`src/fr.js`). L'affichage suit le mode clair ou sombre de l'appareil.

Exporter une partie depuis Chess.com : ouvrir la partie, icône de partage, onglet PGN.

## Variantes

- Glisse une pièce, ou clique dessus puis sur une case (2D ou 3D) : tu joues un coup depuis la position affichée. À la promotion, tu choisis la pièce.
- « Jouer la suite de… » et « Jouer la meilleure suite » rejouent la ligne de Stockfish pas à pas.
- Chaque coup des lignes affichées (« À la place », « Suite probable », « Meilleure suite ») est cliquable : l'échiquier va directement à cette position.
- "Stockfish répond à mes coups" : le moteur réplique à chacun de tes coups en variante.
- « Quitter » ramène à la partie. Les variantes sont analysées à la profondeur 16 au maximum.

## Flèches et cercles

Bouton « Dessiner » (souris ou doigt) : glisser trace une flèche, toucher une case l'entoure, avec trois couleurs au choix.

À la souris, sans passer par le bouton : clic droit + glisser : flèche (Maj : rouge, Ctrl : bleue). Clic droit sur une case : cercle. Redessiner la même marque l'efface, Échap efface tout.

## Rechargement de la page

La dernière partie ouverte, le coup affiché, la variante en cours et l'orientation sont gardés dans le navigateur (`src/session.js`) et reviennent au rechargement. L'analyse se réaffiche depuis le cache.

Dans une note d'étude, les flèches et cercles sont enregistrés avec le coup, inclus dans la sauvegarde et exportés en PGN (`%cal`, `%csl`, lus par Lichess et ChessBase). Ils sont cachés pendant la révision.

### Notes : répertoire d'ouvertures

- **Classement** : par camp, puis par premier coup (« Avec les Noirs, contre 1. e4 »), calculé à partir des coups de chaque note.
- **Suites** : à chaque position, la carte « Si l'adversaire joue » liste les réponses notées, ce que je réponds et le début du commentaire. Elle propose aussi les coups de théorie absents de la note. Une flèche grise par suite apparaît sur l'échiquier quand il y en a plusieurs.
- **Révision** : chaque position où c'est à moi de jouer est une carte. Une séance (20 positions au plus) passe par toutes les variantes ; une position réussie revient après 1, 3, 7, 21 puis 60 jours, une position ratée le lendemain. La progression est rangée à part des notes (`chess-notes-review-v1`).
- **PGN annoté** : import et export avec variantes, commentaires, annotations, flèches et cercles. Une étude Lichess donne une note par chapitre ; les chapitres qui ne partent pas de la position initiale sont ignorés.

## Ouvertures

Le volet « Ouverture » donne le nom de l'ouverture et les suites connues de la théorie, sans compte ni réseau (base Lichess embarquée, CC0).

Les statistiques viennent de l'Opening Explorer de Lichess : la position affichée ne lui est envoyée que si ce volet est ouvert, pendant l'ouverture. Les parties de maîtres s'affichent sans compte (constaté en décembre 2026, alors que la documentation de Lichess demande une connexion : si Lichess la rend obligatoire, le volet la propose). Les statistiques par niveau exigent un compte Lichess gratuit ; chaque visiteur se connecte avec le sien : OAuth 2 avec PKCE, sans aucun droit demandé. Il n'y a ni clé ni jeton dans le site ; celui du visiteur reste dans son navigateur et « Déconnecter Lichess » le révoque. La connexion est indisponible dans le fichier unique ouvert par double-clic, faute d'adresse de retour. Code : `src/explorer.js`.

## Notation des coups

Les dix notes de Game Review de Chess.com, avec ses seuils publiés (« Classification V2 », modèle des points attendus) :

| Note | Règle |
| --- | --- |
| Théorie | la position obtenue figure dans la base d'ouvertures |
| Brillant | coup (presque) le meilleur qui sacrifie au moins une pièce, sans mauvaise position après le coup, et sans être déjà gagnant sans lui (sauf si le sacrifice force le mat et qu'aucune autre suite ne mate). Si la meilleure autre suite perd aussi du matériel, la perte était forcée : ce n'est pas un sacrifice. Une pièce laissée en prise compte aussi quand l'adversaire a intérêt à ne pas la prendre, sauf si c'est un échange ou si elle était déjà en prise au coup précédent |
| Très bon coup | le seul bon coup : le deuxième meilleur choix perd nettement plus de chances de gain (jamais pour une simple reprise) |
| Meilleur coup | identique au choix de Stockfish |
| Excellent | perte de 2 % ou moins |
| Bon coup | 5 % ou moins |
| Imprécision | 10 % ou moins |
| Erreur | 20 % ou moins |
| Occasion manquée | l'avantage décisif disponible (ou un mat) n'a pas été saisi, sans que la position soit perdue ensuite. Laisser passer un mat en 2 coups ou moins compte toujours, même en restant gagnant |
| Gaffe | plus de 20 % |

**Ce qui est exactement celui de Chess.com** : les seuils Excellent, Bon coup, Imprécision, Erreur et Gaffe, et le principe des points attendus qui dépendent du classement du joueur (lu dans `WhiteElo` et `BlackElo` du PGN).

**Ce qui est une estimation** : Chess.com ne publie ni la formule des points attendus, ni les chiffres de Brillant, Très bon coup et Occasion manquée, ni sa base d'ouvertures. Le site utilise une courbe logistique dont la pente croît avec l'Elo, la base d'ouvertures Lichess (licence CC0, environ 8 000 positions) et des seuils raisonnables. Les écarts avec Chess.com viennent surtout de là, et du moteur (Chess.com analyse plus profond). Tous ces réglages sont dans `RULES` et `kForElo` de `src/classify.js`.

**Caler sur Chess.com** : note, pour une partie, les coups que Chess.com marque, dans un fichier texte (une ligne `<demi-coup> <note>`, par exemple `31 brilliant`), puis lance `npm run calibrate -- partie.pgn notes.txt`. Le script compare coup par coup et signale les écarts.

La précision globale est la moyenne des précisions par coup (formule de Lichess) ; Chess.com utilise son propre calcul (CAPS), donc l'écart de quelques points est normal.

## Import par pseudo

Dans « Importer une partie », choisir Chess.com ou Lichess et saisir son pseudo récupère les 30 dernières parties d'échecs standard (API publiques, sans compte ni clé). Le navigateur contacte directement ces sites.

## Exercices

L'onglet « Exercices » récupère les 30 dernières parties d'un pseudo et transforme ses erreurs en exercices. Tout se passe dans le navigateur, sans compte.

- **Tri** : toute la partie à profondeur 12, puis vérification à profondeur 16 des seuls coups suspects. Une erreur est confirmée à partir de 10 points de chances de gain perdus. Réglages dans `SCAN` (`src/training/scan.js`).
- **Trois consignes** : « Trouve le meilleur coup » quand un ou deux coups seulement sont bons, « Punis l'erreur » (on joue le camp adverse) quand plusieurs coups se valaient, « Retrouve le coup de ta note » quand la partie a quitté une note d'ouverture.
- **Réponses** : tout coup à moins de 5 points du meilleur est accepté. Un coup imprévu est évalué sur place.
- **Motifs** : mat, pièce en prise, fourchette, subis ou ratés ; à défaut, « gain tactique ». Un motif est dit récurrent à partir de 3 fois dans 3 parties, sur les 30 dernières.
- **Problèmes Lichess** : 2 exercices sur 5 viennent d'un extrait de la base Lichess (2 400 problèmes, CC0), sur les motifs qui coûtent le plus à l'utilisateur. Extrait à refaire avec `scripts/build-bank.mjs`.
- **Rythme** : 5 exercices par jour. Une réussite revient après 1, 3, 7, 21 puis 60 jours, un échec le lendemain.

Les données sont dans la base IndexedDB `chess-training` (voir `src/training/store.js`) : identifiants stables et date de modification sur chaque fiche, pour pouvoir les envoyer vers un compte plus tard.

## Rapidité

Plusieurs moteurs tournent en parallèle, un par position : jusqu'à 6 sur ordinateur et 3 sur téléphone, selon le nombre de cœurs. Le moteur oublie tout entre deux recherches, donc une même partie reçoit les mêmes notes sur tous les appareils. Les revérifications sont plafonnées à 1 million de positions explorées (`RECHECK_NODES` dans `src/analysis.js`), pour qu'une seule position compliquée ne bloque pas l'analyse.

Chaque évaluation est mémorisée dans le navigateur (IndexedDB) : une partie déjà analysée, ou une ouverture déjà vue, ne se recalcule pas, même après avoir fermé la page. Les résultats s'affichent coup par coup pendant l'analyse, et importer une autre partie interrompt tout de suite la recherche en cours.

## Précision de l'analyse

Le menu « Précision » de la fenêtre d'import règle la profondeur de recherche (14 par défaut). Les erreurs et gaffes sont revérifiées 4 niveaux plus profond (22 au maximum). Le moteur par défaut est la version légère de Stockfish 19 (1,7 Mo), très au-dessus d'un humain mais moins fort que la version complète. À basse profondeur, il arrive qu'il rate une combinaison de mat ; augmente la profondeur pour les parties importantes.

Pour utiliser la version complète (94 Mo, plus lente à charger) : copie `stockfish-19-single.js` et `stockfish-19-single.wasm` depuis `node_modules/stockfish/bin/` dans `public/stockfish/`, puis change `ENGINE_FILE` dans `src/engine.js`.

## Structure

- `src/engine.js`, `src/uci.js` : Stockfish dans un Worker (protocole UCI), avec solutions de repli
- `src/pool.js` : groupe de moteurs en parallèle, file d'attente et priorités
- `src/engine-embedded.js`, `src/engine-data.js` : copie de Stockfish embarquée (engine-data.js est généré par `scripts/copy-engine.mjs`)
- `scripts/inline.mjs`, `vite.single.config.js` : fabrication du fichier unique
- `src/analysis.js` : analyse d'une partie position par position
- `src/classify.js` : notes, précision, résumé (réglages dans `RULES`)
- `src/book.js`, `src/book-data.js` : théorie d'ouverture (`book-data.js` est généré par `scripts/build-book.mjs`)
- `src/history.js` : répétitions de position (une partie nulle par répétition finit à 0.0)
- `src/notes-store.js` : enregistrement des notes (plusieurs onglets, restauration d'un fichier)
- `src/repertoire.js`, `src/notes-pgn.js` : classement, suites et positions à réviser ; PGN annoté
- `src/training/` : exercices (`scan.js` tri des parties, `motifs.js` motifs d'erreur, `openings.js` lien avec les notes, `review.js` calendrier et séance, `bank.js` problèmes Lichess, `store.js` stockage, `ui.js` écran)
- `src/evalcache.js` : mémoire des évaluations (navigateur)
- `src/import-api.js` : import par pseudo (Chess.com, Lichess)
- `npm test` : tests automatiques, lancés aussi avant chaque publication
- `tests/parties/` : parties notées par Chess.com, pour `npm run calibrate`
- `npm run calibrate` : comparaison des notes avec celles de Chess.com
- `src/boards/board2d.js`, `src/boards/board3d.js` : les deux échiquiers (même interface)
- `src/facts.js` : commentaires automatiques (sans IA)
- `npm run facts-test` : test des faits sans navigateur
- `src/main.js` : interface
- `src/style.css` : couleurs, police et rayons sont des variables en tête de fichier (clair, puis sombre)
- `src/themes.js` : couleurs des échiquiers et des pièces
- `npm run selftest` : analyse de la partie de l'Opéra en ligne de commande, sans navigateur

## Pistes pour la suite

Comptes utilisateurs, comparaison avec des parties de grands joueurs (API Opening Explorer de Lichess).

## Crédits

Positions d'ouverture : base lichess-org/chess-openings (CC0).

Problèmes : database.lichess.org (CC0).

Pièces d'échecs : dessinées pour ce site, avec un croissant de lune sur le roi (`src/boards/pieces.js`).

Polices : Figtree et Bricolage Grotesque, licence SIL OFL 1.1.
