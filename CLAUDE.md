# Ambre Finance : contexte du projet

## Le but
Ambre est une app de gestion de dépenses personnelles pour le grand public francophone. On importe ses relevés bancaires, l'app classe automatiquement les transactions par catégorie, montre où part l'argent et aide à mieux épargner grâce à un assistant IA. La promesse : « tes données restent chez toi ».

## Les principes (non négociables)
1. Local-first : les transactions, les relevés et l'OCR ne quittent jamais l'appareil. L'app s'utilise sans compte et sans serveur.
2. Confidentialité : la base est chiffrée (SQLCipher, avec la clé dans le Keychain ou le Keystore) et un vrai verrouillage par biométrie ou code protège l'app.
3. Assistant IA limité : il répond UNIQUEMENT aux questions sur le budget, les dépenses et l'épargne. Il ne recommande jamais de placement précis (action, ETF, crypto), car c'est réglementé. Il ne reçoit que des totaux anonymes (par exemple « Alimentation : 420 €/mois »), jamais de transactions, d'IBAN ni de noms. L'utilisateur donne son accord au premier usage, et un avertissement reste visible. L'assistant ne cite pas de dispositif propre à un seul pays (Livret A, PEA…) sans connaître le pays de l'utilisateur.
4. Simple : une interface claire, avec des questions toutes prêtes pour l'assistant.

## Modèle économique : freemium
- Gratuit et illimité : l'import, la catégorisation, les graphiques et les budgets, car tout se passe en local.
- Assistant IA : limité en gratuit (par exemple 5 questions par mois), illimité en premium.

## Cible et langues
- Les pays francophones : France, Belgique, Suisse, Québec, Afrique francophone.
- Plusieurs devises (EUR, CHF, CAD, FCFA…) et les formats de date et de nombre locaux.
- Internationalisation dès le départ : aucun texte écrit en dur, tout passe par des fichiers de traduction (i18next), en français par défaut. D'autres langues viendront plus tard.

## Comment on construit
- Une seule base de code : Tauri 2 + React 19 + Vite pour le desktop (Linux/macOS) ET le mobile (Android d'abord ; iOS plus tard, car il faut un Mac). Pas de React Native.
- Lecture des relevés : on réutilise les parseurs JS existants (CSV, OFX, QIF, PDF avec 9 gabarits de banques françaises). Pour les photos de relevés, on ajoute un OCR natif hors ligne via un plugin Tauri (ML Kit sur Android, Vision sur iOS).
- Catégorisation : d'abord les règles locales. L'IA n'intervient que sur les transactions restées en « Autre », et chaque correction de l'utilisateur devient une nouvelle règle.
- Chat de conseils : un modèle en ligne (Claude), appelé via un serveur intermédiaire qui garde la clé d'API secrète et applique la limite freemium. Le prompt système est fixe et l'utilisateur ne peut pas le modifier.
  - En développement : un mini-serveur local, avec la clé dans .env (jamais commitée).
  - En production : un Cloudflare Worker, mis en place seulement avant la diffusion.
- Données : dates au format ISO (AAAA-MM-JJ), vraies tables SQLite et dédoublonnage par empreinte (date + montant + libellé) à l'import.

## Références
- Feuille de route et maquettes mobiles : « Feuille de route/ »
- Maquettes d'origine pour le desktop : original-jsx/ (référence visuelle, pas du code exécuté)
- Code : src/lib/store.js (état, catégorisation, alertes), src/lib/db.js (stockage), src/screens/ (écrans), src/screens/import/ (parseurs)

## Ordre de travail
Étape 0 : fiabiliser les données (dates ISO et tris, doublons, tables SQLite)
→ 1 : internationalisation et multi-devises
→ 2 : adapter l'interface au mobile et faire le build Android
→ 3 : chiffrement et verrouillage
→ 4 : OCR des photos
→ 5 : catégorisation assistée par IA
→ 6 : assistant conseils et freemium
→ 7 : serveur de production et préparation de la diffusion
Ne passe jamais à l'étape suivante sans mon accord.

## Façon de travailler
- Réponds en français, de façon concise. Je préfère du logiciel qui marche à de longues explications.
- Avant de coder, propose un plan court et attends que je le valide.
- Une branche par étape, des commits petits et clairs.
- Les tests Vitest, le lint et le build (npm test, npm run lint, npm run build) doivent rester verts. Ajoute des tests pour chaque correction.
- J'utilise Ubuntu et VSCodium. Le projet se trouve dans /home/adelphe/Documents/Git/Ambre-Finance.
- Si quelque chose est ambigu, pose-moi la question plutôt que de deviner.
