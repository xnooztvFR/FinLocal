<div align="center">

<img src="ui/public/finlocal-icon.png" width="88" alt="Icône FinLocal" />

# FinLocal

**Vos finances personnelles, sur votre ordinateur. Point.**

Une application Windows complète pour suivre comptes, patrimoine net, budget mensuel, opérations, abonnements, objectifs et trésorerie.  
Pas de compte en ligne, pas d’abonnement, pas de cloud — et un coffre-fort chiffré AES-256 si vous le souhaitez.

[![Dernière version](https://img.shields.io/github/v/release/xnooztvFR/FinLocal?label=version&color=4F46E5)](https://github.com/xnooztvFR/FinLocal/releases/latest)
[![Téléchargements](https://img.shields.io/github/downloads/xnooztvFR/FinLocal/total?color=059669)](https://github.com/xnooztvFR/FinLocal/releases)
![Windows 10/11](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4)
![100 % local](https://img.shields.io/badge/donn%C3%A9es-100%20%25%20locales-7C3AED)
![SQLCipher AES-256](https://img.shields.io/badge/chiffrement-SQLCipher%20AES--256-0D9488)

[**Télécharger pour Windows**](https://github.com/xnooztvFR/FinLocal/releases/latest) · [Fonctionnalités](#fonctionnalités) · [Sécurité](#vie-privée-et-sécurité) · [Prise en main](#prise-en-main) · [Développement](#développement)

<img src=".github/screenshots/synthese.jpg" alt="Synthèse du mois en thème sombre : reste disponible, dépenses jour par jour avec courbe d’habitude, prévision de trésorerie à 30/90 jours et enveloppes" width="100%" />

</div>

> Toutes les captures utilisent des données 100 % fictives.

---

## Pourquoi FinLocal

- **Lisible en un coup d’œil** : solde disponible, rythme de dépense réel face à votre habitude, prévision de trésorerie à 30 ou 90 jours et enveloppes reportables.
- **Précision comptable absolue** : tous les montants sont stockés en centimes entiers (`INTEGER`) sans erreur d’arrondi flottant.
- **Votre tableau Excel & vos relevés, réunis** : importez un fichier Excel existant ou glissez-déposez directement un relevé bancaire **CSV, OFX, QFX ou QIF** n’importe où dans la fenêtre.
- **Automatique et intelligent** : récurrences, échéances en N fois, radar d’abonnements avec alertes de hausse de tarif, et règles d’auto-catégorisation apprises automatiquement.
- **Privé et chiffrable** : une base SQLite unique sur votre disque, protégeable par **SQLCipher (AES-256)** + **Windows Hello** et verrouillage automatique.

---

## Fonctionnalités

### Synthèse & Prévision de trésorerie
- **Il vous reste** : solde net du mois en grand, écart avec le mois précédent et avec votre rythme habituel sur 3 mois.
- **Dépenses jour par jour** : histogramme quotidien (dépenses courantes, prélèvements, grosses journées, aujourd’hui) et courbe de cumul comparée à votre habitude.
- **Prévision de trésorerie à 30 / 90 jours** : projection jour par jour combinant solde actuel, récurrences, paiements en N fois et rythme variable moyen, avec seuil d’alerte configurable.
- **Enveloppes & Rollover** : chaque plafond se vide au fil du mois ; les catégories reportables conservent leur reliquat (ou dépassement) d’un mois sur l’autre.
- **Synthèse modulable** : réorganisez ou masquez les cartes selon vos priorités, et utilisez **À faire** pour traiter en un clic plafonds dépassés, relevés à importer ou mois à reprendre.

---

### Comptes & Patrimoine net
<img src=".github/screenshots/comptes.jpg" alt="Page Comptes & Patrimoine en thème sombre : patrimoine net, actifs, passifs, courbe sur 12 mois et cartes de comptes" width="100%" />

- Suivez tous vos comptes au même endroit : **Compte courant, Compte commun, Livret A / LDDS, PEA / CTO, Espèces, Crédits**.
- **Virements internes neutres** : déplacez de l’argent entre deux comptes sans fausser vos revenus ni vos dépenses.
- **Évolution du patrimoine net** calculée mois par mois (actifs − passifs) à partir des soldes de départ et des opérations rattachées.

---

### Année « Pro »
<img src=".github/screenshots/annee.jpg" alt="Vue Année en thème clair : KPIs comparés à l’an dernier, catégories réorganisables, sparklines 12 mois et écarts annuels" width="100%" />

- Revenus, dépenses et épargne depuis janvier, comparés automatiquement à l’année précédente (`N vs N−1`).
- **Vue par catégorie** : tendances 12 mois, moyenne mensuelle, total annuel et réorganisation par **glisser-déposer** (`sort_order`).
- **Grille de 12 mois façon tableur** : colonne gauche figée, navigation complète aux **flèches du clavier** (`← ↑ ↓ →`), **copier-coller** (`Ctrl C` / `Ctrl V`), formules rapides (`30+12,5`) et mode **Réel vs Budget** avec écarts colorés.
- Modifier un total mensuel ne touche jamais vos opérations datées ni vos ventilations : seule la part « montant libre » est ajustée.

---

### Opérations, Ventilation, `#Tags` & Reçus
<img src=".github/screenshots/operations.jpg" alt="Page Opérations en thème clair : filtres par période, compte et tags, badges Split et Reçus, panneau de détail à 3 onglets" width="100%" />

- **Vue mensuelle ou annuelle**, recherche instantanée (`/`), filtres par type, catégorie, compte et `#tags` transversaux (`#vacances`, `#maison`, `#pro`…).
- **Panneau latéral à 3 onglets** (`Général`, `Split`, `Reçus`) :
  - **Opérations ventilées (Split)** : découpez une dépense sur plusieurs catégories (ex. 112,40 € → 84,90 € Courses + 27,50 € Maison).
  - **Remboursements liés** : rattachez un remboursement mutuelle ou Wero/Lydia à une dépense pour afficher le reste à charge net.
  - **Pièces jointes & Garanties** : attachez tickets et factures (PDF/images stockés localement) avec suivi de date de fin de garantie et **OCR facultatif** via Ollama Vision.
- **Sélection multiple & actions par lot** (`Ctrl+Clic` / `Maj+Clic`) : somme instantanée, recatégorisation, ajout de `#tag` ou suppression en bloc.
- **Import bancaire universel** : glissez-déposez un relevé **CSV, OFX, QFX ou QIF** n’importe où dans FinLocal — déduplication automatique (`FITID` / empreinte), assistant de mapping manuel de colonnes CSV, et reconnaissance de 21 devises.

---

### Règles, Radar d’abonnements & Smart Rules
<img src=".github/screenshots/regles.jpg" alt="Page Règles en thème clair : Radar d’abonnements avec détection de hausses de tarif et Smart Rules apprises" width="100%" />

- **Radar d’abonnements** : détecte automatiquement les prélèvements récurrents dans votre historique SQLite, calcule leur coût annuel cumulé, signale toute **hausse de tarif silencieuse** (`+2,00 €/mois`) et les convertit en récurrence en 1 clic.
- **Smart Rules (auto-catégorisation apprise)** : mémorise automatiquement vos choix lors des imports et éditions (motif texte → catégorie, libellé propre, `#tag`).
- **Plafonds & Enveloppes reportables (Rollover)**, **paiements en N fois** sur frise 12 mois, et **virements calculés** pour partager un compte commun.

---

### Objectifs & Récurrences
<img src=".github/screenshots/objectifs.jpg" alt="Page Objectifs et Récurrences en thème clair : cartes de progression d’épargne et opérations automatiques mensuelles et annuelles" width="100%" />

- **Objectifs d’épargne** : montant visé, capital mis de côté, échéance facultative et effort mensuel calculé automatiquement.
- **Récurrences automatiques** (mensuelles ou annuelles) : injectées dans vos opérations à la bonne date sans doublon, activables ou mises en pause d’un clic.

---

### Analyse avancée, Sankey, Heatmap & IA locale
<img src=".github/screenshots/analyse.jpg" alt="Page Analyse en thème sombre : diagramme de flux budgétaire Sankey en SVG pur, calendrier Heatmap annuel et bouton d’export PDF" width="100%" />

- **Vue d’ensemble** : bilan automatique du mois (taux d’épargne, poids des charges fixes, projection de fin d’année, plus fortes variations).
- **Diagramme Sankey & Heatmap annuelle** : visualisez en SVG pur comment vos revenus se répartissent entre charges fixes, dépenses courantes et épargne nette, ainsi que l’intensité de vos dépenses sur les 365 jours de l’année.
- **Comparateur multi-années** : comparez revenus, dépenses et taux d’épargne d’une année sur l’autre.
- **Export Bilan PDF natif** en un clic (`WebView2.PrintToPdfAsync`).
- **Assistant IA local v2 (facultatif)** avec [Ollama](https://ollama.com) : réponses en **streaming temps réel** et interrogation directe de votre base SQLite en lecture seule (opérations, périodes, objectifs, abonnements). 100 % de FinLocal fonctionne sans Ollama.

---

### Ergonomie & Confort au quotidien
- **Palette universelle (`Ctrl K`)** : saisissez une dépense en langage naturel (`courses 42,50 hier #quotidien`) ou tapez **`>`** pour lancer n’importe quelle commande (exporter Excel/PDF, sauvegarder, changer de page, relancer le tutoriel, mode discrétion…).
- **Mode Discrétion instantané (`Ctrl H`)** : floute immédiatement tous les montants à l’écran lors d’un partage d’écran ou au bureau.
- **Rail flottant affiné**, thèmes **clair et sombre** synchronisés avec la barre de titre Windows, **21 devises**, **Focus Trap** complet dans les modales et **tutoriel guidé interactif** au premier lancement.

---

## Prise en main

1. Téléchargez **`FinLocal-win-Setup.exe`** depuis la [dernière release](https://github.com/xnooztvFR/FinLocal/releases/latest) et lancez-le.  
   L’application est entièrement autonome : aucun runtime .NET à installer.
2. Au premier lancement, choisissez votre devise puis :
   - **Importer votre `Budget.xlsx`** (détecté automatiquement s’il est sur le Bureau),
   - **Partir de zéro** avec des catégories pré-configurées,
   - ou **Explorer avec un jeu d’exemple** fictif, réinitialisable ensuite.
3. Un **tutoriel guidé interactif** vous présente les essentiels (relançable à tout moment depuis **Réglages** ou `Ctrl K` › `> tutoriel`).

<details>
<summary><strong>Raccourcis clavier</strong></summary>

| Raccourci | Action |
|---|---|
| `Ctrl K` | Saisie rapide en langage naturel ou palette de commandes (`>`) |
| `Maj Entrée` | Valider et enchaîner une autre saisie dans `Ctrl K` |
| `Ctrl H` | Activer / désactiver le **Mode Discrétion** (floute les montants) |
| `Alt 1` à `Alt 8` | Aller directement à une page (Synthèse → Réglages) |
| `Page préc.` / `Page suiv.` | Mois précédent / suivant |
| `/` | Rechercher dans les opérations (libellé, montant ou `#tag`) |
| `Ctrl+Clic` / `Maj+Clic` | Sélection multiple et actions par lot dans Opérations |
| `↑` `↓`, `Suppr` | Parcourir et supprimer des opérations |
| `Ctrl S` | Enregistrer l’opération en cours d’édition |
| `← ↑ ↓ →`, `Tab`, `Entrée` | Naviguer entre les cellules dans la grille 12 mois (Année) |
| `Ctrl C` / `Ctrl V` | Copier-coller une cellule dans la grille 12 mois |
| `Ctrl Maj L` | Basculer thème clair / sombre |

</details>

<details>
<summary><strong>Activer l’assistant local Ollama & l’OCR de reçus (facultatif)</strong></summary>

1. Installez [Ollama pour Windows](https://ollama.com/download/windows).
2. Dans PowerShell :
   ```powershell
   ollama pull qwen2.5:7b          # assistant conversationnel + outils SQLite
   # Optionnel pour l’OCR local de tickets / factures :
   ollama pull llama3.2-vision:11b
   ```
3. Dans FinLocal : **Réglages › Assistant local**, activez Ollama et sélectionnez votre modèle.

</details>

---

## Vie privée et sécurité

- **Stockage 100 % local** : votre base se trouve dans `%LOCALAPPDATA%\FinLocal\finlocal.db` et vos pièces jointes dans `%LOCALAPPDATA%\FinLocal\attachments\`, jamais dans le dossier d’installation.
- **Coffre-fort chiffré (optionnel)** : activez le chiffrement **SQLCipher (AES-256)** dans **Réglages › Sécurité**, avec déverrouillage par **mot de passe / PIN** ou **Windows Hello** et **verrouillage automatique** après inactivité.
- **Zéro télémétrie, zéro cloud** : aucune donnée financière ne quitte votre PC. Les seules requêtes réseau possibles sont la vérification des mises à jour sur GitHub Releases et, uniquement si vous l’activez, Ollama en boucle locale (`127.0.0.1` / `localhost`).
- **Sauvegarde et portabilité** : exportez/restaurez votre `.db`, votre `.xlsx` ou un bilan `.pdf` en un clic depuis **Réglages › Données et sauvegardes**.

## Mises à jour

FinLocal vérifie les nouvelles versions sur GitHub au démarrage puis toutes les 4 heures via **Velopack**.  
Lorsqu’une mise à jour est disponible, les **notes de version formatées** s’affichent directement dans l’application : vous pouvez l’installer immédiatement (téléchargement, redémarrage et préservation intégrale des données) ou cliquer sur **« Plus tard »** pour la reporter. Après redémarrage, un résumé « Quoi de neuf » présente les nouveautés de la version.

---

## Développement

### Prérequis
- Windows 10 / 11, [.NET 9 SDK](https://dotnet.microsoft.com/download), [Node.js 22+](https://nodejs.org)
- Runtime WebView2 (pré-installé sur Windows 11)

### Architecture

```text
FinLocal
├─ src/FinLocal.Core        Cœur métier .NET 9 : SQLite / SQLCipher AES-256 (centimes entiers v2, WAL),
│                           multi-comptes & patrimoine, prévision trésorerie, radar abonnements,
│                           Smart Rules, import/export Excel (ClosedXML), import CSV / OFX / QFX / QIF,
│                           parseur FR, objectifs, récurrences, client Ollama v2 (streaming + tool-calling)
├─ src/FinLocal.Desktop     Application WPF + WebView2, pont JSON-RPC, Coffre-fort & Windows Hello,
│                           export PDF natif, dialogues Windows, mises à jour Velopack
├─ ui/                      Interface React 19 + TypeScript + Vite, compilée dans Desktop/wwwroot
│  ├─ src/components        Pages (Dashboard, Year, Operations, Accounts, Goals, Rules, Analysis, Settings)
│  │                        & modales (QuickAdd, ImportCsv, VaultLockScreen, WhatsNew, GuidedTour…)
│  ├─ src/categories.ts     Emojis de catégories devinés par mot-clé
│  └─ src/styles.css        Jetons de design clair / sombre (Geist + Bricolage Grotesque embarquées)
├─ tests/FinLocal.Tests     Suite xUnit (35 tests : intégrité centimes, splits, remboursements,
│                           multi-comptes, prévision, radar, Smart Rules, OFX/QIF/CSV, Excel, chiffrement)
└─ tools/                   dev.ps1 (rechargement à chaud) et pack_release.ps1 (installeur Velopack local)
```

### Commandes

```powershell
# Interface + application en mode développement (rechargement à chaud)
.\tools\dev.ps1

# Compiler l’interface (vérification TypeScript + bundle Vite)
cd ui; npm install; npm run build

# Lancer les tests unitaires (35 tests xUnit)
dotnet test tests\FinLocal.Tests\FinLocal.Tests.csproj

# Compiler la solution complète en Release
dotnet build FinLocal.slnx -c Release

# Générer un installeur Setup.exe en local
.\tools\pack_release.ps1 -Version 1.2.0
```

### Publier une version

```powershell
git tag -a v1.2.0 -m "FinLocal v1.2.0"
git push origin v1.2.0
```

Le workflow GitHub Actions (`.github/workflows/release.yml`) compile l’interface, exécute les tests, publie l’application autonome `win-x64`, génère le paquet Velopack + `SHA256SUMS.txt` et crée la release GitHub.

### Règles du dépôt
- Le dépôt est public : aucune donnée personnelle, aucun montant réel, aucun fichier `*.db`, `*.xlsx` ou `*.csv`.
- Toute fonctionnalité doit fonctionner intégralement sans Ollama.
- Les montants s’affichent toujours en chiffres tabulaires (`.num`) et la palette reste sans orange.
