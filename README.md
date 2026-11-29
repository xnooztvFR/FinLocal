# FinLocal

Gestionnaire de finances personnelles **100 % local** pour Windows — sans compte, sans abonnement, sans cloud.

## Fonctionnalités

- **Synthèse mensuelle & annuelle** : Revenus, Dépenses fixes, Reste pour variables, Dépenses variables, Reste à épargner et taux d'épargne.
- **Tableau annuel éditable** : vue Janvier → Décembre façon Excel (clic pour modifier, clic droit pour gérer le détail des opérations d'une cellule), reconduction en 1 clic des fixes du mois précédent.
- **Import / Export Excel (`.xlsx`)** : importe un budget mensuel existant (avec détection auto des catégories et formules de partage) et exporte un classeur propre avec vraies formules `SUM`.
- **Règles de partage / virement configurables** : calcul automatique mensuel (ex. charges communes moins aides, colocation 50/50, etc.).
- **Paiements en N fois** : projection automatique sur les mois concernés avec suivi d'avancement.
- **Import CSV bancaire** : aperçu, détection automatique des doublons et catégorisation.
- **IA locale optionnelle (Ollama)** : saisie rapide en français (*« 42,50 courses Leclerc hier »*) et chat privé sur ton budget. Fonctionne aussi **à 100 % sans IA**.
- **Thème clair minimaliste & mode sombre** + **mises à jour automatiques via GitHub Releases (Velopack)**.

## Installation (Windows)

1. Télécharge **`FinLocal-win-Setup.exe`** depuis la dernière [Release GitHub](https://github.com/xnooztvFR/FinLocal/releases/latest).
2. Lance l'installeur : l'application est autonome (aucun runtime `.NET` à installer) et se mettra à jour automatiquement.
3. *(Optionnel — pour l'IA locale)* Installe [Ollama](https://ollama.com/download/windows), puis lance dans PowerShell :
   ```powershell
   ollama pull qwen2.5:7b
   ```

## Vie privée

Toutes tes données restent strictement dans `%LOCALAPPDATA%\FinLocal\finlocal.db` (SQLite). Aucune donnée financière n'est jamais envoyée sur Internet ni stockée dans ce dépôt.

## Développement

```powershell
# Développement avec rechargement à chaud
.\tools\dev.ps1

# Tests unitaires
dotnet test

# Générer un installeur local
.\tools\pack_release.ps1 -Version 0.1.0
```

Pour publier une nouvelle mise à jour automatique vers tous les utilisateurs :
```powershell
git tag v0.1.1
git push origin v0.1.1
```
GitHub Actions compile, teste et publie automatiquement la release Velopack.
