# Analyse d'échecs

Site web ouvert à tous (ordinateur, téléphone, tablette) : on importe une partie en PGN, Stockfish l'analyse directement dans le navigateur de l'utilisateur, et chaque coup est noté comme sur Chess.com. Aucun compte, aucun serveur à payer : rien n'est envoyé nulle part. Le chat IA (bouton "IA") est une option avancée, masquée par défaut.

## En ligne (GitHub Pages)

Chaque envoi sur la branche `main` reconstruit et publie le site (workflow `.github/workflows/pages.yml`). Réglage à faire une seule fois : dépôt > Settings > Pages > Source : **GitHub Actions**. Adresse : `https://zbachir-bey.github.io/Chess/`. Pour l'IA en local, Ollama doit autoriser cette origine : `OLLAMA_ORIGINS=https://zbachir-bey.github.io`.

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
- **Indicateur "Moteur" en haut à droite** : "chargement" puis "prêt". Au survol, il indique quelle solution a été utilisée. Stockfish se charge d'abord depuis son fichier, puis, si ça échoue, depuis la copie embarquée dans la page : tu n'as rien à faire.
- **"Moteur : erreur"** : le navigateur bloque les Workers (mode de navigation très restreint, ou navigateur très ancien). Essaie un autre navigateur et préviens-moi du message affiché.

## Utiliser

1. Clique sur "Importer un PGN", colle la partie ou charge le fichier .pgn. Un fichier avec plusieurs parties (export mensuel Chess.com, par exemple) est accepté : tu choisis la partie dans la liste.
2. L'analyse démarre : les coups se colorent au fur et à mesure.
3. Navigue avec les boutons, les flèches du clavier (gauche/droite, Origine/Fin), en cliquant un coup dans la liste ou sur la courbe d'évaluation.
4. "Plateau 2D" / "Plateau 3D" pour changer d'échiquier. En 3D : clic gauche pour tourner, molette pour zoomer. `F` retourne l'échiquier.
5. La flèche verte montre le meilleur coup de Stockfish dans la position affichée (désactivable).

Exporter une partie depuis Chess.com : ouvrir la partie, icône de partage, onglet PGN.

## Variantes

- Clique une pièce puis une case (2D ou 3D) : tu joues un coup depuis la position affichée. La promotion se fait toujours en dame.
- "Voir ce qu'il fallait jouer" et "Jouer la meilleure suite" rejouent la ligne de Stockfish pas à pas.
- "Stockfish répond à mes coups" : le moteur réplique à chacun de tes coups en variante.
- "Retour à la partie" quitte la variante. Les variantes sont analysées à la profondeur 16 au maximum.

## Flèches et cercles

Clic droit + glisser : flèche (Maj : rouge, Ctrl : bleue). Clic droit sur une case : cercle. Redessiner la même marque l'efface, Échap efface tout.

## Commentaires et IA

Les commentaires automatiques sous chaque coup n'utilisent aucune IA. Le chat ("Réglages") envoie à un modèle de langage les données de Stockfish à expliquer.

**Ollama (réglage par défaut)** : installe Ollama, puis `ollama pull qwen3:8b`. Adresse : `http://localhost:11434/v1`.

Si la page est ouverte par double-clic et que la connexion échoue, Ollama refuse probablement l'origine `null`. Deux solutions :

- recommandé : lancer l'appli avec `npm run dev` (origine localhost, autorisée par défaut) ;
- sinon : définir `OLLAMA_ORIGINS=*` (Windows : `setx OLLAMA_ORIGINS "*"`) puis quitter et relancer Ollama. Attention : tant que ce réglage est actif, n'importe quel site web visité peut interroger ton Ollama.

LM Studio, OpenAI, OpenRouter et Anthropic sont aussi proposés. La clé API est stockée en clair dans le navigateur (localStorage) : ne l'enregistre pas sur un ordinateur partagé.

**Limite de la vérification** : l'avertissement ne signale que les coups absents des données et illégaux dans la position affichée et la précédente. Les coups de pion simples (e4) et la notation française (Cf3) ne sont pas vérifiés, et les explications elles-mêmes ne le sont pas.

## Notation des coups

Basée sur la perte de probabilité de gain entre le meilleur coup et le coup joué :

| Classe | Critère |
| --- | --- |
| Meilleur coup | identique au choix de Stockfish |
| Excellent | perte de 2 % ou moins |
| Bon coup | 5 % ou moins |
| Imprécision | 10 % ou moins |
| Erreur | 20 % ou moins |
| Gaffe | plus de 20 % |
| Brillant | bon coup qui sacrifie au moins une pièce mineure sans dégrader la position (heuristique) |

La précision est la moyenne des précisions par coup (formule de Lichess). Les seuils sont dans `src/classify.js`, faciles à ajuster.

## Précision de l'analyse

Le menu "Précision" règle la profondeur de recherche (14 par défaut). Les erreurs et gaffes sont revérifiées 4 niveaux plus profond (22 au maximum). Le moteur par défaut est la version légère de Stockfish 19 (1,7 Mo), très au-dessus d'un humain mais moins fort que la version complète. À basse profondeur, il arrive qu'il rate une combinaison de mat ; augmente la profondeur pour les parties importantes.

Pour utiliser la version complète (94 Mo, plus lente à charger) : copie `stockfish-19-single.js` et `stockfish-19-single.wasm` depuis `node_modules/stockfish/bin/` dans `public/stockfish/`, puis change `ENGINE_FILE` dans `src/engine.js`.

## Structure

- `src/engine.js`, `src/uci.js` : Stockfish dans un Worker (protocole UCI), avec solutions de repli
- `src/engine-embedded.js`, `src/engine-data.js` : copie de Stockfish embarquée (engine-data.js est généré par `scripts/copy-engine.mjs`)
- `scripts/inline.mjs`, `vite.single.config.js` : fabrication du fichier unique
- `src/analysis.js` : analyse d'une partie position par position
- `src/classify.js` : notes, précision, résumé
- `src/boards/board2d.js`, `src/boards/board3d.js` : les deux échiquiers (même interface)
- `src/facts.js` : commentaires automatiques et contexte envoyé à l'IA
- `src/llm.js` : connexion au modèle de langage
- `npm run facts-test` : test des faits sans navigateur
- `src/main.js` : interface
- `npm run selftest` : analyse de la partie de l'Opéra en ligne de commande, sans navigateur

## Pistes pour la suite

Notes personnelles par ouverture (PGN avec commentaires), exercices tirés de tes propres erreurs, comparaison avec des parties de grands joueurs (API Opening Explorer de Lichess).

## Crédits

Pièces d'échecs "cburnett" de Colin M. L. Burnett (Wikimedia Commons), licence CC BY-SA 3.0, fou modifié (sans croix).
