<div align="center">

<img src="ui/public/finlocal-icon.png" width="88" alt="Icône FinLocal" />

# FinLocal

**Vos finances personnelles, sur votre ordinateur. Point.**

Une application Windows pour suivre revenus, charges, dépenses, épargne et projets, mois après mois.
Pas de compte, pas d’abonnement, pas de cloud.

[![Dernière version](https://img.shields.io/github/v/release/xnooztvFR/FinLocal?label=version&color=4F46E5)](https://github.com/xnooztvFR/FinLocal/releases/latest)
[![Téléchargements](https://img.shields.io/github/downloads/xnooztvFR/FinLocal/total?color=059669)](https://github.com/xnooztvFR/FinLocal/releases)
![Windows 10/11](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4)
![100 % local](https://img.shields.io/badge/donn%C3%A9es-100%20%25%20locales-7C3AED)

[**Télécharger pour Windows**](https://github.com/xnooztvFR/FinLocal/releases/latest) · [Fonctionnalités](#fonctionnalités) · [Prise en main](#prise-en-main) · [Développement](#développement)

<img src="docs/screenshots/synthese.jpg" alt="Synthèse du mois en thème sombre : reste disponible, dépenses jour par jour, à faire, enveloppes, objectifs et prochains prélèvements" width="100%" />

</div>

> Toutes les captures utilisent des données fictives.

---

## Pourquoi FinLocal

- **Lisible en un coup d’œil** : ce qu’il vous reste, où part l’argent jour après jour, et ce qui demande votre attention.
- **Votre tableau Excel, en mieux** : importez votre budget existant, FinLocal reconnaît catégories et formules de partage, et ré-exporte proprement.
- **Automatique** : salaire, loyer et abonnements s’ajoutent seuls chaque mois ; les paiements en plusieurs fois s’arrêtent seuls.
- **Vos données vous appartiennent** : une seule base SQLite sur votre disque, sauvegardable en un clic. Rien ne part sur Internet.

## Fonctionnalités

### Synthèse
- **Il vous reste** : le solde du mois en grand, l’écart avec le mois précédent et avec votre rythme habituel.
- **Dépenses jour par jour** : une barre par jour (prélèvements, grosses journées, aujourd’hui), la courbe de cumul et votre rythme habituel calculé sur les 3 mois précédents. Survolez un jour pour voir le détail.
- **À faire** : plafonds dépassés, relevé à importer, mois à reprendre… avec un bouton pour agir tout de suite.
- **Enveloppes** : chaque plafond se vide au fil du mois, avec un repère « où vous devriez en être aujourd’hui ».
- Dernières opérations, objectifs et prélèvements des 7 prochains jours.

Si vous saisissez vos montants au mois plutôt que jour par jour, la synthèse affiche la répartition des dépenses du mois à la place.

### Année
<img src="docs/screenshots/annee.jpg" alt="Vue Année en thème clair : chiffres clés, catégories avec emoji, tendance sur 12 mois" width="100%" />

- Revenus, dépenses et épargne depuis janvier, comparés à l’année précédente.
- **Vue par catégorie** : tendance sur 12 mois, montant du mois, moyenne, total et évolution par rapport à l’an dernier.
- **Grille de 12 mois** façon Excel pour tout voir d’un coup.
- Saisie directe dans les cellules, calculs acceptés (`30+12,5`), Tab et Entrée pour enchaîner, annulation possible.
- Modifier un total ne touche jamais vos opérations datées : seule la part « montant libre » est ajustée.

### Opérations
<img src="docs/screenshots/operations.jpg" alt="Liste des opérations avec le filtre par catégorie ouvert et le panneau de détail" width="100%" />

- Liste par jour, recherche par libellé ou montant, filtres par type et par catégorie.
- Détail modifiable sur place, duplication, suppression annulable, et **« Répéter chaque mois »** en un clic.
- **Import de relevé CSV** en 3 étapes : catégories proposées automatiquement et appliquées aux libellés proches, doublons ignorés. Montants en €, $, £, CAD… reconnus.

### Objectifs et récurrences
<img src="docs/screenshots/objectifs.jpg" alt="Cartes d’objectifs d’épargne et tableau des récurrences automatiques" width="100%" />

- **Objectifs d’épargne** : montant visé, montant mis de côté, date facultative et somme à mettre de côté chaque mois pour y arriver.
- **Récurrences automatiques** mensuelles ou annuelles : ajoutées dans vos opérations à la bonne date, sans jamais créer de doublon, et mises en pause d’un clic.

### Analyse
<img src="docs/screenshots/analyse.jpg" alt="Bilan automatique du mois et graphique revenus et dépenses de l’année" width="100%" />

- Bilan automatique du mois : taux d’épargne, plafonds dépassés, plus forte hausse, projection de fin d’année, poids des charges fixes.
- **Assistant local facultatif** avec [Ollama](https://ollama.com) : posez vos questions à une IA qui tourne sur votre PC. Tout le reste fonctionne sans.

### Et aussi
- **Ajout rapide (Ctrl K)** en langage naturel : `courses 42,50 hier`, `resto 38,80 samedi`, avec l’impact sur l’enveloppe affiché avant de valider.
- **Règles et échéances** : virements calculés (« La moitié de Loyer + Électricité ») pour un compte commun, paiements en plusieurs fois sur une frise de 12 mois, plafonds mensuels.
- **Catégories avec emoji**, devinés automatiquement d’après le nom et modifiables.
- **21 devises** : euro, dollar US et canadien, franc suisse, livre, franc CFA, dirham…
- **Thème clair et sombre**, synchronisé avec la barre de titre Windows.
- **Sauvegarde et restauration** de toutes les données dans un seul fichier, import et export Excel.
- **Mises à jour automatiques** depuis GitHub.

## Prise en main

1. Téléchargez **`FinLocal-win-Setup.exe`** depuis la [dernière version](https://github.com/xnooztvFR/FinLocal/releases/latest) et lancez-le.
   L’application est autonome : aucun runtime .NET à installer.
2. Au premier lancement, choisissez votre devise puis :
   - **Reprendre mon Budget.xlsx** (détecté automatiquement s’il est sur le bureau),
   - **Partir de zéro** avec des catégories courantes à adapter,
   - ou **Explorer avec un exemple** fictif, effaçable ensuite.
3. Ajoutez vos dépenses avec **Ctrl K**, importez le relevé CSV de votre banque, puis déclarez salaire et loyer dans **Objectifs › Récurrences**.

<details>
<summary><strong>Raccourcis clavier</strong></summary>

| Raccourci | Action |
|---|---|
| `Ctrl K` | Ajouter une opération |
| `Maj Entrée` | Ajouter et enchaîner une autre saisie |
| `Alt 1` à `Alt 7` | Aller à une page |
| `Page préc.` / `Page suiv.` | Mois précédent / suivant |
| `/` | Rechercher dans les opérations |
| `↑` `↓`, `Suppr` | Parcourir et supprimer des opérations |
| `Ctrl S` | Enregistrer l’opération modifiée |
| `Tab`, `Entrée` | Cellule suivante dans la page Année |
| `Ctrl Maj L` | Basculer clair / sombre |

</details>

<details>
<summary><strong>Activer l’assistant local (facultatif)</strong></summary>

1. Installez [Ollama pour Windows](https://ollama.com/download/windows).
2. Dans PowerShell :
   ```powershell
   ollama pull qwen2.5:7b    # rapide
   # ou
   ollama pull qwen2.5:14b   # plus précis, environ 12 Go de mémoire vidéo conseillés
   ```
3. Dans FinLocal : **Réglages › Assistant local**, activez Ollama et choisissez le modèle.

</details>

## Vie privée et données

- Toutes les données sont dans `%LOCALAPPDATA%\FinLocal\finlocal.db` (SQLite), jamais dans le dossier d’installation.
- Aucune donnée financière n’est envoyée sur Internet. Les seules connexions sont la vérification des mises à jour sur GitHub
  et, si vous l’activez, Ollama sur `127.0.0.1`.
- **Réglages › Données et sauvegardes** : sauvegarder, restaurer, ouvrir le dossier, importer ou exporter Excel.

## Mises à jour

FinLocal vérifie les nouvelles versions au démarrage puis toutes les 4 heures. Quand une version est disponible,
elle doit être installée : l’application la télécharge, redémarre seule et conserve vos données.
En cas d’échec du téléchargement, vous pouvez continuer avec la version actuelle.

## Développement

### Prérequis
- Windows 10/11, [.NET 9 SDK](https://dotnet.microsoft.com/download), [Node.js 22](https://nodejs.org)
- Runtime WebView2 (présent par défaut sur Windows 11)

### Architecture

```
FinLocal
├─ src/FinLocal.Core        Cœur métier .NET 9 : base SQLite (WAL), import/export Excel (ClosedXML),
│                           import CSV bancaire, parseur de saisie en français, objectifs, récurrences,
│                           client Ollama
├─ src/FinLocal.Desktop     Application WPF + WebView2, pont JSON-RPC vers l’interface,
│                           dialogues Windows, mises à jour Velopack
├─ ui/                      Interface React 19 + TypeScript + Vite, compilée dans Desktop/wwwroot
│  ├─ src/components        Une page par fichier (DashboardPage, YearPage, OperationsPage, GoalsPage…)
│  ├─ src/categories.ts     Emojis de catégories devinés par mot-clé
│  └─ src/styles.css        Jetons de design clair / sombre (Geist + Bricolage Grotesque embarquées)
├─ tests/FinLocal.Tests     Tests xUnit (non-double-comptage, règles, échéances, récurrences, objectifs,
│                           CSV, Excel, devises)
└─ tools/                   dev.ps1 (rechargement à chaud) et pack_release.ps1 (installeur local)
```

### Commandes

```powershell
# Interface + application en mode développement (rechargement à chaud)
.\tools\dev.ps1

# Compiler l’interface (vérification des types incluse)
cd ui; npm install; npm run build

# Tests
dotnet test tests\FinLocal.Tests\FinLocal.Tests.csproj

# Compiler la solution
dotnet build FinLocal.slnx -c Release

# Générer un installeur Setup.exe en local
.\tools\pack_release.ps1 -Version 0.4.0
```

### Publier une version

```powershell
git tag -a v0.4.1 -m "FinLocal v0.4.1"
git push origin v0.4.1
```

GitHub Actions compile l’interface, lance les tests, publie l’application autonome `win-x64`, l’emballe avec Velopack
et crée la release. Les installations existantes la reçoivent automatiquement.

### Règles du dépôt
- Le dépôt est public : aucune donnée personnelle, aucun montant réel, aucun fichier `*.db`, `*.xlsx` ou `*.csv`.
- Toute fonctionnalité doit marcher sans Ollama.
- Les montants s’affichent toujours en chiffres tabulaires (`.num`).
