<div align="center">

<img src="ui/public/finlocal-icon.png" width="88" alt="Icône FinLocal" />

# FinLocal

**Vos finances personnelles, sur votre ordinateur. Point.**

Pas de compte, pas d’abonnement, pas de cloud : une application Windows claire pour suivre
revenus, charges, dépenses et épargne, mois après mois.

[![Dernière version](https://img.shields.io/github/v/release/xnooztvFR/FinLocal?label=version&color=007AFF)](https://github.com/xnooztvFR/FinLocal/releases/latest)
[![Téléchargements](https://img.shields.io/github/downloads/xnooztvFR/FinLocal/total?color=34C759)](https://github.com/xnooztvFR/FinLocal/releases)
![Windows 10/11](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4)
![100 % local](https://img.shields.io/badge/donn%C3%A9es-100%20%25%20locales-AF52DE)

[**Télécharger pour Windows**](https://github.com/xnooztvFR/FinLocal/releases/latest) · [Fonctionnalités](#fonctionnalités) · [Prise en main](#prise-en-main) · [Développement](#développement)

<img src="docs/screenshots/synthese.jpg" alt="Synthèse du mois : reste disponible, budgets, prochains prélèvements et dernières opérations" width="100%" />

</div>

> Les captures d’écran utilisent des données fictives.

---

## Pourquoi FinLocal

- **Simple à lire** : un grand chiffre « Il vous reste », une barre qui montre où part l’argent, des budgets avec ce qui reste.
- **Compatible avec votre tableau Excel** : importez votre budget existant, FinLocal reconnaît catégories et formules de partage.
- **Vos données vous appartiennent** : une seule base SQLite sur votre disque, sauvegardable en un clic. Rien ne part sur Internet.
- **Toujours à jour** : les nouvelles versions s’installent automatiquement au démarrage.

## Fonctionnalités

### Synthèse
Le reste disponible du mois en grand, l’écart avec le mois précédent, le montant par jour jusqu’à la fin du mois,
la répartition charges fixes / dépenses courantes / épargne, les budgets qui approchent du plafond
et les prélèvements du mois suivant.

### Année
<img src="docs/screenshots/annee-sombre.jpg" alt="Vue Année en thème sombre : catégories, tendance sur 12 mois, moyenne et total" width="100%" />

- **Vue par catégorie** : pour chaque ligne, une mini-tendance sur 12 mois, le montant du mois choisi, la moyenne et le total annuel.
- **Grille de 12 mois** façon Excel pour ceux qui préfèrent tout voir d’un coup.
- **Saisie directe** : cliquez une cellule, tapez `42,50` ou même `30+12,5`, validez avec Entrée ; Tab passe à la cellule suivante.
- **Aucun double comptage** : modifier un total ne touche jamais vos opérations datées, seule la part « montant libre » est ajustée.
- **Reprendre le mois précédent** en un clic pour les revenus et charges fixes.

### Opérations
<img src="docs/screenshots/operations.jpg" alt="Liste des opérations groupées par jour avec panneau de détail" width="100%" />

- Liste groupée par jour, recherche par libellé ou montant, filtres par type et catégorie.
- Panneau de détail modifiable sur place, duplication, suppression **annulable**.
- **Import de relevé CSV en 3 étapes** : catégories proposées automatiquement, appliquées aux libellés similaires, doublons ignorés.

### Règles & échéances
<img src="docs/screenshots/regles.jpg" alt="Virements calculés, frise des paiements en plusieurs fois et plafonds mensuels" width="100%" />

- **Virements calculés** lisibles comme une phrase : « La moitié de Loyer + Électricité + Internet ». Idéal pour un compte commun.
- **Paiements en plusieurs fois** sur une frise de 12 mois, avec le total prélevé par mois et le reste à payer. Ils s’arrêtent seuls après la dernière échéance.
- **Plafonds mensuels** par catégorie, avec alerte dès 85 %.

### Et aussi
- **Ajout rapide (Ctrl K)** en langage naturel : `courses 42,50 hier`, `resto 38,80 samedi`. Analyse 100 % hors-ligne, avec l’impact sur le budget affiché avant de valider.
- **Analyse** : bilan automatique du mois (taux d’épargne, plafonds dépassés, plus forte hausse, projection de fin d’année).
- **Devise au choix** : euro, dollar US ou canadien, franc suisse, livre, franc CFA, dirham et une vingtaine d’autres.
- **Thème clair et sombre** façon Apple, synchronisé avec la barre de titre Windows.
- **Sauvegarde et restauration** de toutes les données dans un seul fichier.
- **Assistant local facultatif** avec [Ollama](https://ollama.com) : posez des questions sur votre budget à une IA qui tourne sur votre PC. Tout le reste fonctionne sans.

## Prise en main

1. Téléchargez **`FinLocal-win-Setup.exe`** depuis la [dernière version](https://github.com/xnooztvFR/FinLocal/releases/latest) et lancez-le.
   L’application est autonome : aucun runtime .NET à installer.
2. Au premier lancement, choisissez votre devise puis :
   - **Reprendre mon Budget.xlsx** (détecté automatiquement s’il est sur le bureau),
   - **Partir de zéro** avec des catégories courantes à adapter,
   - ou **Explorer avec un exemple** fictif, effaçable ensuite.
3. Ajoutez vos dépenses avec **Ctrl K** ou importez le relevé CSV de votre banque depuis la page Opérations.

<details>
<summary><strong>Raccourcis clavier</strong></summary>

| Raccourci | Action |
|---|---|
| `Ctrl K` | Ajouter une opération |
| `Maj Entrée` | Ajouter et enchaîner une autre saisie |
| `Alt 1` à `Alt 6` | Aller à une page |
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
   ollama pull qwen2.5:14b   # plus précis, ~12 Go de VRAM conseillés
   ```
3. Dans FinLocal : **Paramètres › Assistant local**, activez Ollama et choisissez le modèle.

</details>

## Vie privée et données

- Toutes les données sont dans `%LOCALAPPDATA%\FinLocal\finlocal.db` (SQLite), jamais dans le dossier d’installation.
- Aucune donnée financière n’est envoyée sur Internet. Les seules connexions sont la vérification des mises à jour sur GitHub
  et, si vous l’activez, Ollama sur `127.0.0.1`.
- **Paramètres › Données et sauvegardes** : sauvegarder, restaurer, ouvrir le dossier, exporter vers Excel.

## Mises à jour

FinLocal vérifie les nouvelles versions au démarrage puis toutes les 4 heures. Quand une version est disponible,
elle doit être installée : l’application télécharge la mise à jour, redémarre seule et conserve vos données.
En cas d’échec de téléchargement, vous pouvez continuer à utiliser la version actuelle.

## Développement

### Prérequis
- Windows 10/11, [.NET 9 SDK](https://dotnet.microsoft.com/download), [Node.js 22](https://nodejs.org)
- Runtime WebView2 (présent par défaut sur Windows 11)

### Architecture

```
FinLocal
├─ src/FinLocal.Core        Cœur métier .NET 9 : base SQLite (WAL), import/export Excel (ClosedXML),
│                           import CSV bancaire, parseur de saisie en français, client Ollama
├─ src/FinLocal.Desktop     Application WPF + WebView2, pont JSON-RPC vers l’interface,
│                           dialogues Windows, mises à jour Velopack
├─ ui/                      Interface React 19 + TypeScript + Vite, compilée dans Desktop/wwwroot
│  └─ src/components        Une page par fichier (DashboardPage, YearPage, OperationsPage…)
├─ tests/FinLocal.Tests     Tests xUnit (non-double-comptage, règles, échéances, CSV, Excel, devises)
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
.\tools\pack_release.ps1 -Version 0.3.0
```

### Publier une version

```powershell
git tag -a v0.3.1 -m "FinLocal v0.3.1"
git push origin v0.3.1
```

GitHub Actions compile l’interface, lance les tests, publie l’application autonome `win-x64`, l’emballe avec Velopack
et crée la release. Les installations existantes la reçoivent automatiquement.

### Règles du dépôt
- Le dépôt est public : aucune donnée personnelle, aucun montant réel, aucun fichier `*.db`, `*.xlsx` ou `*.csv`.
- Toute fonctionnalité doit marcher sans Ollama.
- Les montants s’affichent toujours en chiffres tabulaires (`.num`).
