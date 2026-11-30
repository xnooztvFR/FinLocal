### Nouveautés majeures — FinLocal v1.0.0

- **Multi-comptes & Patrimoine net** : suivez vos comptes (courant, commun, Livret A, LDDS, PEA, espèces, crédits), effectuez des virements internes neutres dans le budget et suivez l’évolution de votre patrimoine net sur 12 mois.
- **Coffre-fort chiffré SQLCipher (AES-256)** : protégez votre base locale par code PIN / mot de passe, déverrouillez via **Windows Hello**, et activez le verrouillage automatique après inactivité.
- **Précision comptable 100 % exacte** : migration automatique de la base vers des centimes entiers (`INTEGER`) sans erreur d’arrondi flottant.
- **Prévision de trésorerie 30 / 90 jours** : anticipez votre solde jour par jour en combinant récurrences, échéances en N fois et rythme habituel, avec alerte sous seuil.
- **Radar d’abonnements & Smart Rules** : détection automatique des abonnements récurrents, alertes de hausse de tarif, et apprentissage automatique de vos catégories lors des imports.
- **Opérations ventilées (Split), Remboursements liés, `#tags` & Pièces jointes** : découpez une dépense sur plusieurs catégories, liez un remboursement pour le coût net réel, suivez vos projets par `#tag`, et joignez vos reçus/factures (avec suivi de garantie et OCR local Ollama Vision).
- **Import bancaire universel (CSV, OFX, QFX, QIF)** : glisser-déposer direct dans la fenêtre, identifiant unique `FITID` sans doublon, et assistant de mapping manuel de colonnes CSV.
- **Visualisations avancées & Export PDF natif** : diagramme de flux **Sankey**, heatmap calendrier annuelle, comparateur multi-années et export PDF en un clic.
- **Assistant IA local Ollama v2** : réponses en streaming temps réel et interrogation directe de vos opérations, comptes, abonnements et objectifs (outils SQLite en lecture seule).
- **Confort & Accessibilité** : mode Discrétion (`Ctrl+H`), palette de commandes universelle (`Ctrl+K` avec `>`), sélection multiple par lot dans Opérations, enveloppes reportables (Rollover), réorganisation Drag & Drop + Réel vs Budget + Copier/Coller dans Année, synthèse modulable et Focus Trap complet.
