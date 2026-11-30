using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;

namespace FinLocal.Core;

public sealed partial class FinLocalDatabase
{
    public const long MaxRestoreFileBytes = 100L * 1024 * 1024; // 100 Mo
    public const int MinYear = 1970;
    public const int MaxYear = 2100;
    public const int CurrentSchemaVersion = 2;

    private static readonly byte[] SqlitePlainHeader = Encoding.ASCII.GetBytes("SQLite format 3\0");

    static FinLocalDatabase()
    {
        SQLitePCL.Batteries_V2.Init();
    }

    public string DbPath { get; }
    private string? _password;
    private string _connectionString;

    public bool IsEncrypted => !string.IsNullOrEmpty(_password) || IsEncryptedFile(DbPath);

    public FinLocalDatabase(string dbPath, string? password = null)
    {
        DbPath = dbPath;
        _password = string.IsNullOrEmpty(password) ? null : password;
        var dir = Path.GetDirectoryName(dbPath);
        if (!string.IsNullOrWhiteSpace(dir))
            Directory.CreateDirectory(dir);

        _connectionString = BuildConnectionString(dbPath, _password);
        EnsureSchema();
    }

    private static string BuildConnectionString(string path, string? password)
    {
        var b = new SqliteConnectionStringBuilder
        {
            DataSource = path,
            Mode = SqliteOpenMode.ReadWriteCreate,
            Cache = SqliteCacheMode.Default,
            Pooling = true
        };
        if (!string.IsNullOrEmpty(password))
            b.Password = password;
        return b.ToString();
    }

    /// <summary>Retourne vrai si le fichier existe et ne commence pas par l'en-tête SQLite en clair (donc chiffré SQLCipher).</summary>
    public static bool IsEncryptedFile(string path)
    {
        try
        {
            var info = new FileInfo(path);
            if (!info.Exists || info.Length < 16) return false;
            var header = new byte[16];
            using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            if (fs.Read(header, 0, 16) < 16) return false;
            return !header.SequenceEqual(SqlitePlainHeader);
        }
        catch
        {
            return false;
        }
    }

    /// <summary>Vérifie si un mot de passe ouvre correctement une base SQLCipher.</summary>
    public static bool VerifyPassword(string path, string password)
    {
        if (!File.Exists(path)) return false;
        try
        {
            var cs = new SqliteConnectionStringBuilder
            {
                DataSource = path,
                Mode = SqliteOpenMode.ReadOnly,
                Password = password,
                Pooling = false
            }.ToString();
            using var conn = new SqliteConnection(cs);
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT COUNT(1) FROM sqlite_master";
            _ = cmd.ExecuteScalar();
            return true;
        }
        catch
        {
            return false;
        }
    }

    public static string GetDefaultDbPath()
    {
        var baseDir = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        return Path.Combine(baseDir, "FinLocal", "finlocal.db");
    }

    internal static long ToCents(decimal amount) =>
        (long)Math.Round(amount * 100m, 0, MidpointRounding.AwayFromZero);

    internal static decimal FromCents(long cents) => cents / 100m;

    internal static decimal ReadMoney(SqliteDataReader r, int ordinal) =>
        r.IsDBNull(ordinal) ? 0m : r.GetInt64(ordinal) / 100m;

    internal static string SanitizeHexColor(string? color, string fallback)
    {
        var c = (color ?? "").Trim();
        return HexColorRegex().IsMatch(c) ? c : fallback;
    }

    internal static string SanitizeText(string? value, int maxLength)
    {
        var s = (value ?? "").Trim();
        return s.Length > maxLength ? s[..maxLength] : s;
    }

    [GeneratedRegex("^#[0-9A-Fa-f]{6}$")]
    private static partial Regex HexColorRegex();

    private SqliteConnection Open()
    {
        var conn = new SqliteConnection(_connectionString);
        conn.Open();
        using var pragma = conn.CreateCommand();
        pragma.CommandText = "PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -16000;";
        pragma.ExecuteNonQuery();
        return conn;
    }

    /// <summary>Chiffre une base SQLite en clair avec SQLCipher (AES-256) de manière atomique.</summary>
    public void EncryptDatabase(string newPassword)
    {
        if (string.IsNullOrWhiteSpace(newPassword) || newPassword.Length < 4)
            throw new InvalidOperationException("Le code ou mot de passe doit contenir au moins 4 caractères.");
        if (!string.IsNullOrEmpty(_password) || IsEncryptedFile(DbPath))
            throw new InvalidOperationException("La base est déjà chiffrée. Utilisez le changement de code.");

        ReExportWithKey(newPassword);
    }

    /// <summary>Modifie le mot de passe SQLCipher de la base chiffrée.</summary>
    public void ChangePassword(string currentPassword, string newPassword)
    {
        if (string.IsNullOrWhiteSpace(newPassword) || newPassword.Length < 4)
            throw new InvalidOperationException("Le nouveau code doit contenir au moins 4 caractères.");
        if (!string.Equals(currentPassword, _password, StringComparison.Ordinal))
            throw new InvalidOperationException("Code actuel incorrect.");

        ReExportWithKey(newPassword);
    }

    /// <summary>Déchiffre la base SQLCipher pour revenir à une base SQLite standard en clair.</summary>
    public void DecryptDatabase(string currentPassword)
    {
        if (string.IsNullOrEmpty(_password))
            throw new InvalidOperationException("La base n'est pas chiffrée.");
        if (!string.Equals(currentPassword, _password, StringComparison.Ordinal))
            throw new InvalidOperationException("Code actuel incorrect.");

        ReExportWithKey(null);
    }

    private void ReExportWithKey(string? targetPassword)
    {
        var tmpPath = DbPath + ".rekey.tmp";
        var backupPath = DbPath + ".before-rekey.bak";
        if (File.Exists(tmpPath)) File.Delete(tmpPath);

        // Fermer tous les handles poolés avant l'export et le remplacement de fichier
        SqliteConnection.ClearAllPools();

        long userVersion;
        var unpooledCs = new SqliteConnectionStringBuilder(_connectionString) { Pooling = false }.ToString();
        using (var conn = new SqliteConnection(unpooledCs))
        {
            conn.Open();
            using (var ck = conn.CreateCommand())
            {
                ck.CommandText = "PRAGMA wal_checkpoint(TRUNCATE);";
                ck.ExecuteNonQuery();
            }
            using (var uv = conn.CreateCommand())
            {
                uv.CommandText = "PRAGMA user_version;";
                userVersion = Convert.ToInt64(uv.ExecuteScalar());
            }

            using var attach = conn.CreateCommand();
            var escapedPath = tmpPath.Replace("'", "''");
            var escapedKey = (targetPassword ?? "").Replace("'", "''");
            attach.CommandText = $"ATTACH DATABASE '{escapedPath}' AS rekeyed KEY '{escapedKey}';";
            attach.ExecuteNonQuery();

            using (var exp = conn.CreateCommand())
            {
                exp.CommandText = "SELECT sqlcipher_export('rekeyed');";
                exp.ExecuteNonQuery();
            }
            using (var setUv = conn.CreateCommand())
            {
                setUv.CommandText = $"PRAGMA rekeyed.user_version = {userVersion};";
                setUv.ExecuteNonQuery();
            }
            using (var detach = conn.CreateCommand())
            {
                detach.CommandText = "DETACH DATABASE rekeyed;";
                detach.ExecuteNonQuery();
            }
            conn.Close();
        }

        SqliteConnection.ClearAllPools();
        GC.Collect();
        GC.WaitForPendingFinalizers();

        try { File.Copy(DbPath, backupPath, overwrite: true); } catch { }
        foreach (var suffix in new[] { "-wal", "-shm" })
        {
            var sidecar = DbPath + suffix;
            if (File.Exists(sidecar))
            {
                try { File.Delete(sidecar); } catch { }
            }
        }

        var oldPassword = _password;
        var oldConnectionString = _connectionString;
        try
        {
            for (var attempt = 0; ; attempt++)
            {
                try
                {
                    File.Move(tmpPath, DbPath, overwrite: true);
                    break;
                }
                catch (Exception ex) when ((ex is IOException or UnauthorizedAccessException) && attempt < 5)
                {
                    SqliteConnection.ClearAllPools();
                    Thread.Sleep(60 * (attempt + 1));
                }
            }

            _password = string.IsNullOrEmpty(targetPassword) ? null : targetPassword;
            _connectionString = BuildConnectionString(DbPath, _password);

            // Vérification immédiate que la nouvelle base s'ouvre proprement
            using var verifyConn = Open();
            using var verifyCmd = verifyConn.CreateCommand();
            verifyCmd.CommandText = "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; SELECT COUNT(1) FROM sqlite_master;";
            verifyCmd.ExecuteNonQuery();

            // CRITIQUE SEC-01 : supprimer immédiatement la copie temporaire potentiellement en clair
            if (File.Exists(backupPath))
            {
                try { File.Delete(backupPath); } catch { }
            }
        }
        catch
        {
            // Rollback atomique en cas d'échec
            SqliteConnection.ClearAllPools();
            _password = oldPassword;
            _connectionString = oldConnectionString;
            if (File.Exists(backupPath))
            {
                try { File.Copy(backupPath, DbPath, overwrite: true); File.Delete(backupPath); } catch { }
            }
            if (File.Exists(tmpPath))
            {
                try { File.Delete(tmpPath); } catch { }
            }
            throw;
        }
    }

    private void EnsureSchema()
    {
        using var conn = Open();
        using var walCmd = conn.CreateCommand();
        walCmd.CommandText = "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;";
        walCmd.ExecuteNonQuery();

        bool hadCategoriesTable;
        long schemaVersion;
        using (var chk = conn.CreateCommand())
        {
            chk.CommandText = "SELECT COUNT(1) FROM sqlite_master WHERE type='table' AND name='categories'";
            hadCategoriesTable = Convert.ToInt64(chk.ExecuteScalar()) > 0;
        }
        using (var uv = conn.CreateCommand())
        {
            uv.CommandText = "PRAGMA user_version;";
            schemaVersion = Convert.ToInt64(uv.ExecuteScalar());
        }

        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            CREATE TABLE IF NOT EXISTS categories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                section INTEGER NOT NULL,
                group_name TEXT NOT NULL DEFAULT '',
                sort_order INTEGER NOT NULL DEFAULT 0,
                monthly_budget INTEGER NOT NULL DEFAULT 0,
                default_monthly_amount INTEGER NOT NULL DEFAULT 0,
                color TEXT NOT NULL DEFAULT '#10B981',
                is_archived INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS installment_plans (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
                monthly_amount INTEGER NOT NULL,
                start_year INTEGER NOT NULL,
                start_month INTEGER NOT NULL,
                total_months INTEGER NOT NULL,
                note TEXT NOT NULL DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS transactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                tx_date TEXT NOT NULL,
                year INTEGER NOT NULL,
                month INTEGER NOT NULL,
                category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
                amount INTEGER NOT NULL,
                label TEXT NOT NULL DEFAULT '',
                is_monthly_base INTEGER NOT NULL DEFAULT 0,
                source TEXT NOT NULL DEFAULT 'Manual',
                installment_plan_id INTEGER NULL REFERENCES installment_plans(id) ON DELETE CASCADE,
                external_hash TEXT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_tx_year_month ON transactions(year, month);
            CREATE INDEX IF NOT EXISTS idx_tx_category ON transactions(category_id);
            CREATE INDEX IF NOT EXISTS idx_tx_cat_ym ON transactions(category_id, year, month);
            CREATE INDEX IF NOT EXISTS idx_tx_ym_base ON transactions(year, month, is_monthly_base);
            CREATE INDEX IF NOT EXISTS idx_tx_installment ON transactions(installment_plan_id) WHERE installment_plan_id IS NOT NULL;
            CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_exthash ON transactions(external_hash) WHERE external_hash IS NOT NULL;

            CREATE TABLE IF NOT EXISTS transfer_rules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                multiplier REAL NOT NULL DEFAULT 1.0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                is_active INTEGER NOT NULL DEFAULT 1
            );

            CREATE TABLE IF NOT EXISTS transfer_rule_items (
                rule_id INTEGER NOT NULL REFERENCES transfer_rules(id) ON DELETE CASCADE,
                category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
                sign INTEGER NOT NULL DEFAULT 1,
                PRIMARY KEY (rule_id, category_id)
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            """;
        cmd.ExecuteNonQuery();
        EnsureExtraSchema(conn);
        EnsureV1Schema(conn);

        // Migration SEC-07 : bases v0.1–v0.5 (user_version < 2) avaient des montants REAL en unités -> convertir en centimes INTEGER
        if (schemaVersion < CurrentSchemaVersion)
        {
            if (hadCategoriesTable)
            {
                // Sauvegarde automatique préalable avant migration vers schéma v2
                try
                {
                    var preMigBackup = DbPath + ".before-v2.bak";
                    if (!File.Exists(preMigBackup) && File.Exists(DbPath))
                        File.Copy(DbPath, preMigBackup, overwrite: false);
                }
                catch { }

                using var tx = conn.BeginTransaction();
                using var mig = conn.CreateCommand();
                mig.Transaction = tx;
                mig.CommandText = """
                    UPDATE categories
                    SET monthly_budget = CAST(ROUND(monthly_budget * 100.0) AS INTEGER),
                        default_monthly_amount = CAST(ROUND(default_monthly_amount * 100.0) AS INTEGER);
                    UPDATE installment_plans
                    SET monthly_amount = CAST(ROUND(monthly_amount * 100.0) AS INTEGER);
                    UPDATE transactions
                    SET amount = CAST(ROUND(amount * 100.0) AS INTEGER);
                    UPDATE savings_goals
                    SET target = CAST(ROUND(target * 100.0) AS INTEGER),
                        saved = CAST(ROUND(saved * 100.0) AS INTEGER);
                    UPDATE recurring_items
                    SET amount = CAST(ROUND(amount * 100.0) AS INTEGER);
                    """;
                mig.ExecuteNonQuery();
                tx.Commit();
            }

            using var setUv = conn.CreateCommand();
            setUv.CommandText = $"PRAGMA user_version = {CurrentSchemaVersion};";
            setUv.ExecuteNonQuery();
        }
    }

    public bool HasAnyCategories()
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT COUNT(1) FROM categories";
        return Convert.ToInt64(cmd.ExecuteScalar()) > 0;
    }

    public void SeedDefaultTemplateIfEmpty()
    {
        if (HasAnyCategories()) return;

        var defaults = new (string Name, CategorySection Section, string Group, string Color)[]
        {
            // Revenus
            ("Salaire / Revenus principaux", CategorySection.Income, "Revenus", "#10B981"),
            ("Allocations / Aides", CategorySection.Income, "Revenus", "#059669"),
            ("Autres revenus", CategorySection.Income, "Revenus", "#34D399"),

            // Dépenses fixes
            ("Loyer / Crédit immobilier", CategorySection.Fixed, "Logement", "#3B82F6"),
            ("Assurance habitation", CategorySection.Fixed, "Logement", "#60A5FA"),
            ("Électricité / Gaz", CategorySection.Fixed, "Logement", "#2563EB"),
            ("Internet", CategorySection.Fixed, "Abonnements", "#6366F1"),
            ("Forfait mobile", CategorySection.Fixed, "Abonnements", "#818CF8"),
            ("Transports en commun / Auto", CategorySection.Fixed, "Transport", "#0EA5E9"),
            ("Assurances & mutuelle", CategorySection.Fixed, "Abonnements", "#4F46E5"),
            ("Abonnements numériques", CategorySection.Fixed, "Abonnements", "#7C3AED"),

            // Dépenses variables
            ("Courses alimentaires", CategorySection.Variable, "Quotidien", "#0D9488"),
            ("Restaurants & sorties", CategorySection.Variable, "Loisirs", "#E11D48"),
            ("Vêtements & achats", CategorySection.Variable, "Quotidien", "#8B5CF6"),
            ("Santé & pharmacie", CategorySection.Variable, "Santé", "#EC4899"),
            ("Vacances & voyages", CategorySection.Variable, "Loisirs", "#0284C7"),
            ("Loisirs & high-tech", CategorySection.Variable, "Loisirs", "#475569"),
            ("Autres dépenses", CategorySection.Variable, "Divers", "#64748B"),
        };

        using var conn = Open();
        using var tx = conn.BeginTransaction();
        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = """
            INSERT INTO categories(name, section, group_name, sort_order, monthly_budget, default_monthly_amount, color, is_archived, icon)
            VALUES($n, $s, $g, $o, 0, 0, $c, 0, '');
            """;
        var pN = cmd.Parameters.Add("$n", SqliteType.Text);
        var pS = cmd.Parameters.Add("$s", SqliteType.Integer);
        var pG = cmd.Parameters.Add("$g", SqliteType.Text);
        var pO = cmd.Parameters.Add("$o", SqliteType.Integer);
        var pC = cmd.Parameters.Add("$c", SqliteType.Text);
        cmd.Prepare();

        for (var i = 0; i < defaults.Length; i++)
        {
            var d = defaults[i];
            pN.Value = d.Name;
            pS.Value = (int)d.Section;
            pG.Value = d.Group;
            pO.Value = (i + 1) * 10;
            pC.Value = d.Color;
            cmd.ExecuteNonQuery();
        }
        tx.Commit();
    }

    public void SeedDemoData(int year)
    {
        ClearAllBudgetData();
        SeedDefaultTemplateIfEmpty();

        var cats = GetCategories();
        long Find(string part) => cats.First(c => c.Name.Contains(part, StringComparison.OrdinalIgnoreCase)).Id;

        var salary = Find("Salaire");
        var aides = Find("Allocations");
        var rent = Find("Loyer");
        var homeIns = Find("Assurance habitation");
        var elec = Find("Électricité");
        var internet = Find("Internet");
        var mobile = Find("Forfait mobile");
        var transport = Find("Transports");
        var mutuelle = Find("Assurances & mutuelle");
        var subs = Find("Abonnements numériques");
        var food = Find("Courses");
        var resto = Find("Restaurants");
        var clothes = Find("Vêtements");
        var health = Find("Santé");
        var leisure = Find("Loisirs");

        // Set helpful sample monthly budgets on key variable categories
        foreach (var c in cats)
        {
            var budget = c.Id == food ? 400m
                : c.Id == resto ? 160m
                : c.Id == clothes ? 120m
                : c.Id == leisure ? 150m
                : 0m;
            if (budget > 0)
                UpsertCategory(c with { MonthlyBudget = budget });
        }

        var maxMonth = year == DateTime.Today.Year ? Math.Max(3, Math.Min(DateTime.Today.Month, 12)) : 6;
        var cells = new List<(long CategoryId, int Year, int Month, decimal Total, string Source, string? Note)>();

        decimal[] foodSeries = [345m, 318m, 372m, 360m, 395m, 340m, 412m, 355m, 330m, 365m, 350m, 420m];
        decimal[] restoSeries = [115m, 92m, 148m, 130m, 175m, 140m, 185m, 160m, 110m, 125m, 138m, 190m];
        decimal[] clothesSeries = [65m, 0m, 89m, 45m, 110m, 0m, 135m, 40m, 75m, 55m, 95m, 140m];
        decimal[] leisureSeries = [58m, 74m, 42m, 85m, 120m, 64m, 95m, 110m, 48m, 79m, 62m, 130m];

        for (var m = 1; m <= maxMonth; m++)
        {
            cells.Add((salary, year, m, 2450m, "Demo", "Salaire mensuel (exemple)"));
            cells.Add((aides, year, m, 140m, "Demo", "Aide mensuelle (exemple)"));
            cells.Add((rent, year, m, 760m, "Demo", "Loyer mensuel (exemple)"));
            cells.Add((homeIns, year, m, 22m, "Demo", "Assurance habitation"));
            cells.Add((elec, year, m, m is 1 or 2 or 11 or 12 ? 98m : 76m, "Demo", "Énergie"));
            cells.Add((internet, year, m, 34.99m, "Demo", "Box fibre"));
            cells.Add((mobile, year, m, 15.99m, "Demo", "Forfait mobile"));
            cells.Add((transport, year, m, 75m, "Demo", "Abonnement transport"));
            cells.Add((mutuelle, year, m, 44m, "Demo", "Mutuelle santé"));
            cells.Add((subs, year, m, 27.98m, "Demo", "Streaming & cloud"));

            if (m < maxMonth)
            {
                cells.Add((food, year, m, foodSeries[m - 1], "Demo", "Courses du mois"));
                cells.Add((resto, year, m, restoSeries[m - 1], "Demo", "Sorties & restos"));
                if (clothesSeries[m - 1] > 0)
                    cells.Add((clothes, year, m, clothesSeries[m - 1], "Demo", "Achats vêtements"));
                cells.Add((leisure, year, m, leisureSeries[m - 1], "Demo", "Loisirs"));
                if (m % 2 == 0)
                    cells.Add((health, year, m, 32m, "Demo", "Pharmacie"));
            }
        }

        SetMonthlyCellTotalsBatch(cells);

        // Add realistic dated transactions in the latest active month so users see detailed rows immediately
        var mm = maxMonth.ToString("00", CultureInfo.InvariantCulture);
        AddTransactionsBatch([
            new(0, $"{year}-{mm}-03", year, maxMonth, food, 86.40m, "Supermarché hebdomadaire", false, "Manual", null, null),
            new(0, $"{year}-{mm}-08", year, maxMonth, resto, 44.50m, "Dîner entre amis", false, "Manual", null, null),
            new(0, $"{year}-{mm}-11", year, maxMonth, food, 94.20m, "Courses alimentaires", false, "Manual", null, null),
            new(0, $"{year}-{mm}-14", year, maxMonth, health, 24.80m, "Pharmacie", false, "Manual", null, null),
            new(0, $"{year}-{mm}-17", year, maxMonth, food, 78.90m, "Marché & primeur", false, "Manual", null, null),
            new(0, $"{year}-{mm}-20", year, maxMonth, resto, 32.00m, "Déjeuner brasserie", false, "Manual", null, null),
            new(0, $"{year}-{mm}-22", year, maxMonth, leisure, 59.99m, "Jeu / livre / cinéma", false, "Manual", null, null),
        ]);

        // Add 1 generic shared-housing transfer rule & 1 generic 4x installment plan
        UpsertTransferRule(new TransferRuleRecord(
            Id: 0,
            Name: "Partage logement (50/50)",
            Description: "Exemple : moitié du loyer, électricité et internet",
            Multiplier: 0.5m,
            SortOrder: 10,
            IsActive: true,
            Items: [new(rent, 1), new(elec, 1), new(internet, 1)]));

        var startInstMonth = Math.Max(1, maxMonth - 1);
        CreateInstallmentPlan(new InstallmentPlanRecord(
            Id: 0,
            Name: "Équipement maison 4x",
            CategoryId: leisure,
            MonthlyAmount: 85m,
            StartYear: year,
            StartMonth: startInstMonth,
            TotalMonths: 4,
            Note: "Exemple de paiement en 4 fois sans frais"));
    }

    public void BackupToFile(string destinationPath)
    {
        var fullDst = Path.GetFullPath(destinationPath);
        if (string.Equals(fullDst, Path.GetFullPath(DbPath), StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("La destination de sauvegarde doit être différente de la base active.");

        if (File.Exists(fullDst))
            File.Delete(fullDst);

        if (!string.IsNullOrEmpty(_password))
        {
            // Connexion non poolée pour garantir l'absence d'état ATTACH résiduel en cas d'erreur
            var unpooled = new SqliteConnectionStringBuilder(_connectionString) { Pooling = false }.ToString();
            using var conn = new SqliteConnection(unpooled);
            conn.Open();
            long uv;
            using (var uvCmd = conn.CreateCommand())
            {
                uvCmd.CommandText = "PRAGMA user_version;";
                uv = Convert.ToInt64(uvCmd.ExecuteScalar());
            }
            var escDst = fullDst.Replace("'", "''");
            var escKey = _password.Replace("'", "''");
            var attached = false;
            try
            {
                using (var c = conn.CreateCommand())
                {
                    c.CommandText = $"ATTACH DATABASE '{escDst}' AS bkp KEY '{escKey}';";
                    c.ExecuteNonQuery();
                    attached = true;
                }
                using (var c = conn.CreateCommand())
                {
                    c.CommandText = $"SELECT sqlcipher_export('bkp'); PRAGMA bkp.user_version = {uv};";
                    c.ExecuteNonQuery();
                }
            }
            finally
            {
                if (attached)
                {
                    try
                    {
                        using var det = conn.CreateCommand();
                        det.CommandText = "DETACH DATABASE bkp;";
                        det.ExecuteNonQuery();
                    }
                    catch { }
                }
            }
        }
        else
        {
            using var conn = Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "VACUUM INTO $dst";
            cmd.Parameters.AddWithValue("$dst", fullDst);
            cmd.ExecuteNonQuery();
        }
    }

    public void RestoreFromFile(string sourcePath, string? sourcePassword = null)
    {
        var fileInfo = new FileInfo(sourcePath);
        if (!fileInfo.Exists)
            throw new FileNotFoundException("Fichier de sauvegarde introuvable.", sourcePath);
        if (fileInfo.Length == 0 || fileInfo.Length > MaxRestoreFileBytes)
            throw new InvalidOperationException("La taille du fichier de sauvegarde est invalide (maximum 100 Mo).");

        var sourceIsEncrypted = IsEncryptedFile(sourcePath);
        var effectiveSrcPwd = sourceIsEncrypted ? (sourcePassword ?? _password) : null;
        if (sourceIsEncrypted && string.IsNullOrEmpty(effectiveSrcPwd))
            throw new InvalidOperationException("Cette sauvegarde est chiffrée. Déverrouillez ou fournissez son mot de passe.");

        // Validate source file is an intact, safe FinLocal SQLite database
        var testCsBuilder = new SqliteConnectionStringBuilder
        {
            DataSource = sourcePath,
            Mode = SqliteOpenMode.ReadOnly,
            Pooling = false
        };
        if (!string.IsNullOrEmpty(effectiveSrcPwd))
            testCsBuilder.Password = effectiveSrcPwd;

        using (var testConn = new SqliteConnection(testCsBuilder.ToString()))
        {
            testConn.Open();

            using (var integrity = testConn.CreateCommand())
            {
                integrity.CommandText = "PRAGMA integrity_check(1)";
                var status = Convert.ToString(integrity.ExecuteScalar());
                if (!string.Equals(status, "ok", StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("Le fichier de sauvegarde est corrompu (échec integrity_check).");
            }

            using (var check = testConn.CreateCommand())
            {
                check.CommandText = "SELECT COUNT(1) FROM sqlite_master WHERE type='table' AND name IN ('categories','transactions','settings')";
                var count = Convert.ToInt64(check.ExecuteScalar());
                if (count < 3)
                    throw new InvalidOperationException("Ce fichier ne semble pas être une sauvegarde FinLocal valide.");
            }

            using (var triggerCheck = testConn.CreateCommand())
            {
                triggerCheck.CommandText = "SELECT COUNT(1) FROM sqlite_master WHERE type IN ('trigger','view')";
                var suspicious = Convert.ToInt64(triggerCheck.ExecuteScalar());
                if (suspicious > 0)
                    throw new InvalidOperationException("La sauvegarde contient des objets SQLite non reconnus (triggers ou vues) et a été refusée par sécurité.");
            }
        }

        // Keep an automatic safety copy of current DB before replacing
        var safetyPath = DbPath + ".before-restore.bak";
        try { BackupToFile(safetyPath); } catch { }

        var previousActivePassword = _password;
        SqliteConnection.ClearAllPools();

        foreach (var suffix in new[] { "-wal", "-shm" })
        {
            var sidecar = DbPath + suffix;
            if (File.Exists(sidecar))
                File.Delete(sidecar);
        }

        var prevCs = _connectionString;
        try
        {
            File.Copy(sourcePath, DbPath, overwrite: true);
            _password = effectiveSrcPwd;
            _connectionString = BuildConnectionString(DbPath, _password);
            EnsureSchema();

            // Si la base active était chiffrée avec un code différent (ou si la sauvegarde était en clair), ré-appliquer le chiffrement actif
            if (!string.IsNullOrEmpty(previousActivePassword) && previousActivePassword != _password)
                ReExportWithKey(previousActivePassword);
        }
        catch
        {
            SqliteConnection.ClearAllPools();
            _password = previousActivePassword;
            _connectionString = prevCs;
            if (File.Exists(safetyPath))
            {
                try { File.Copy(safetyPath, DbPath, overwrite: true); } catch { }
            }
            throw;
        }
        finally
        {
            if (File.Exists(safetyPath))
            {
                try { File.Delete(safetyPath); } catch { }
            }
        }

        // Assainir les réglages potentiellement piégés dans une sauvegarde restaurée (ex. ollama_url distant)
        var restored = GetSettings();
        var safeUrl = OllamaService.IsSafeLoopbackUrl(restored.OllamaUrl, out var normUrl)
            ? normUrl
            : OllamaService.DefaultUrl;
        var safeTheme = string.Equals(restored.Theme, "dark", StringComparison.OrdinalIgnoreCase) ? "dark" : "light";
        if (safeUrl != restored.OllamaUrl || safeTheme != restored.Theme)
            SaveSettings(restored with { OllamaUrl = safeUrl, Theme = safeTheme });
    }

    public void ClearYearTransactions(int year)
    {
        var filesToRemove = new List<string>();
        using (var conn = Open())
        {
            using var tx = conn.BeginTransaction();
            using (var sel = conn.CreateCommand())
            {
                sel.Transaction = tx;
                sel.CommandText = """
                    SELECT a.stored_name FROM attachments a
                    INNER JOIN transactions t ON t.id = a.transaction_id
                    WHERE t.year = $y
                    """;
                sel.Parameters.AddWithValue("$y", year);
                using var r = sel.ExecuteReader();
                while (r.Read()) filesToRemove.Add(r.GetString(0));
            }
            using (var unlink = conn.CreateCommand())
            {
                unlink.Transaction = tx;
                unlink.CommandText = """
                    UPDATE transactions SET linked_transaction_id = NULL
                    WHERE linked_transaction_id IN (SELECT id FROM transactions WHERE year = $y)
                    """;
                unlink.Parameters.AddWithValue("$y", year);
                unlink.ExecuteNonQuery();
            }
            using (var del = conn.CreateCommand())
            {
                del.Transaction = tx;
                del.CommandText = "DELETE FROM transactions WHERE year = $y";
                del.Parameters.AddWithValue("$y", year);
                del.ExecuteNonQuery();
            }
            tx.Commit();
        }
        DeleteAttachmentFilesSafe(filesToRemove);
    }

    public void ClearAllBudgetData()
    {
        var filesToRemove = new List<string>();
        using (var conn = Open())
        {
            using var tx = conn.BeginTransaction();
            using (var sel = conn.CreateCommand())
            {
                sel.Transaction = tx;
                sel.CommandText = "SELECT stored_name FROM attachments";
                using var r = sel.ExecuteReader();
                while (r.Read()) filesToRemove.Add(r.GetString(0));
            }
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = """
                DELETE FROM attachments;
                DELETE FROM transaction_tags;
                DELETE FROM tags;
                DELETE FROM transaction_splits;
                DELETE FROM categorization_rules;
                DELETE FROM recurring_items;
                DELETE FROM savings_goals;
                DELETE FROM transfer_rule_items;
                DELETE FROM transfer_rules;
                DELETE FROM transactions;
                DELETE FROM installment_plans;
                DELETE FROM accounts;
                DELETE FROM categories;
                """;
            cmd.ExecuteNonQuery();
            tx.Commit();
        }
        DeleteAttachmentFilesSafe(filesToRemove);
    }

    internal void DeleteAttachmentFilesSafe(IEnumerable<string> storedNames)
    {
        foreach (var stored in storedNames)
        {
            if (string.IsNullOrWhiteSpace(stored)) continue;
            var path = Path.Combine(AttachmentsDirectory, Path.GetFileName(stored));
            if (File.Exists(path))
            {
                try { File.Delete(path); } catch { }
            }
        }
    }

    // ---- Settings ----

    public AppSettings GetSettings()
    {
        var def = AppSettings.Default;
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT key, value FROM settings";
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
            map[reader.GetString(0)] = reader.GetString(1);

        string Str(string k, string fallback) => map.TryGetValue(k, out var v) ? v : fallback;
        int Int(string k, int fallback) => map.TryGetValue(k, out var v) && int.TryParse(v, out var n) ? n : fallback;
        bool Bool(string k, bool fallback) => map.TryGetValue(k, out var v) && bool.TryParse(v, out var b) ? b : fallback;

        var onboarded = Bool("onboarded", def.Onboarded);
        var tourCompleted = map.ContainsKey("tour_completed")
            ? Bool("tour_completed", onboarded)
            : onboarded; // Les utilisateurs déjà onboardés ne sont pas interrompus de force ; ils peuvent lancer le guide depuis Réglages.

        var rawOllamaUrl = Str("ollama_url", def.OllamaUrl);
        var safeOllamaUrl = OllamaService.IsSafeLoopbackUrl(rawOllamaUrl, out var normUrl) ? normUrl : OllamaService.DefaultUrl;

        return new AppSettings(
            Theme: string.Equals(Str("theme", def.Theme), "dark", StringComparison.OrdinalIgnoreCase) ? "dark" : "light",
            Currency: Str("currency", def.Currency),
            ActiveYear: Math.Clamp(Int("active_year", def.ActiveYear), MinYear, MaxYear),
            OllamaUrl: safeOllamaUrl,
            OllamaModel: Str("ollama_model", def.OllamaModel),
            AiEnabled: Bool("ai_enabled", def.AiEnabled),
            AutoCheckUpdates: Bool("auto_check_updates", def.AutoCheckUpdates),
            Onboarded: onboarded,
            DisplayName: Str("display_name", def.DisplayName),
            TourCompleted: tourCompleted,
            AutoLockMinutes: Math.Clamp(Int("auto_lock_minutes", def.AutoLockMinutes), 0, 240),
            PrivacyMode: Bool("privacy_mode", def.PrivacyMode),
            DashboardLayout: Str("dashboard_layout", def.DashboardLayout));
    }

    public void SaveSettings(AppSettings settings)
    {
        if (!OllamaService.IsSafeLoopbackUrl(settings.OllamaUrl, out var safeOllamaUrl))
            throw new InvalidOperationException("Adresse Ollama refusée : seule une adresse locale (127.0.0.1 ou localhost) est autorisée.");

        var safeTheme = string.Equals(settings.Theme, "dark", StringComparison.OrdinalIgnoreCase) ? "dark" : "light";
        var safeYear = Math.Clamp(settings.ActiveYear, MinYear, MaxYear);

        using var conn = Open();
        using var tx = conn.BeginTransaction();

        void Put(string key, string value)
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "INSERT INTO settings(key, value) VALUES($k, $v) ON CONFLICT(key) DO UPDATE SET value = excluded.value";
            cmd.Parameters.AddWithValue("$k", key);
            cmd.Parameters.AddWithValue("$v", value);
            cmd.ExecuteNonQuery();
        }

        Put("theme", safeTheme);
        Put("currency", SanitizeText(settings.Currency, 8));
        Put("active_year", safeYear.ToString(CultureInfo.InvariantCulture));
        Put("ollama_url", safeOllamaUrl);
        Put("ollama_model", SanitizeText(settings.OllamaModel, 120));
        Put("ai_enabled", settings.AiEnabled.ToString());
        Put("auto_check_updates", settings.AutoCheckUpdates.ToString());
        Put("onboarded", settings.Onboarded.ToString());
        Put("display_name", SanitizeText(settings.DisplayName, 80));
        Put("tour_completed", settings.TourCompleted.ToString());
        Put("auto_lock_minutes", Math.Clamp(settings.AutoLockMinutes, 0, 240).ToString(CultureInfo.InvariantCulture));
        Put("privacy_mode", settings.PrivacyMode.ToString());
        Put("dashboard_layout", SanitizeText(settings.DashboardLayout, 2000));

        tx.Commit();
    }

    // ---- Categories ----

    public List<CategoryRecord> GetCategories(bool includeArchived = false)
    {
        var list = new List<CategoryRecord>();
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = includeArchived
            ? "SELECT id, name, section, group_name, sort_order, monthly_budget, default_monthly_amount, color, is_archived, icon, rollover_enabled FROM categories ORDER BY section, sort_order, id"
            : "SELECT id, name, section, group_name, sort_order, monthly_budget, default_monthly_amount, color, is_archived, icon, rollover_enabled FROM categories WHERE is_archived = 0 ORDER BY section, sort_order, id";
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            list.Add(new CategoryRecord(
                Id: r.GetInt64(0),
                Name: r.GetString(1),
                Section: (CategorySection)r.GetInt32(2),
                GroupName: r.GetString(3),
                SortOrder: r.GetInt32(4),
                MonthlyBudget: ReadMoney(r, 5),
                DefaultMonthlyAmount: ReadMoney(r, 6),
                Color: r.GetString(7),
                IsArchived: r.GetInt32(8) != 0,
                Icon: r.GetString(9),
                RolloverEnabled: r.GetInt32(10) != 0));
        }
        return list;
    }

    public CategoryRecord UpsertCategory(CategoryRecord cat)
    {
        var name = SanitizeText(cat.Name, 120);
        if (string.IsNullOrWhiteSpace(name))
            throw new InvalidOperationException("Donnez un nom à la catégorie.");
        if (!Enum.IsDefined(cat.Section))
            throw new InvalidOperationException("Type de catégorie invalide.");
        var groupName = SanitizeText(cat.GroupName, 80);
        var color = SanitizeHexColor(cat.Color, "#64748B");
        var icon = SanitizeText(cat.Icon, 16);
        var budget = Math.Max(0m, Math.Round(cat.MonthlyBudget, 2));
        var defAmt = Math.Max(0m, Math.Round(cat.DefaultMonthlyAmount, 2));
        var rollover = cat.Section != CategorySection.Income && cat.RolloverEnabled;

        using var conn = Open();
        if (cat.Id <= 0)
        {
            var sortOrder = cat.SortOrder;
            if (sortOrder <= 0)
            {
                using var maxCmd = conn.CreateCommand();
                maxCmd.CommandText = "SELECT COALESCE(MAX(sort_order), 0) + 10 FROM categories WHERE section = $s";
                maxCmd.Parameters.AddWithValue("$s", (int)cat.Section);
                sortOrder = Convert.ToInt32(maxCmd.ExecuteScalar());
            }

            using var cmd = conn.CreateCommand();
            cmd.CommandText = """
                INSERT INTO categories(name, section, group_name, sort_order, monthly_budget, default_monthly_amount, color, is_archived, icon, rollover_enabled)
                VALUES($n, $s, $g, $o, $b, $d, $c, $a, $i, $ro);
                SELECT last_insert_rowid();
                """;
            cmd.Parameters.AddWithValue("$n", name);
            cmd.Parameters.AddWithValue("$s", (int)cat.Section);
            cmd.Parameters.AddWithValue("$g", groupName);
            cmd.Parameters.AddWithValue("$o", sortOrder);
            cmd.Parameters.AddWithValue("$b", ToCents(budget));
            cmd.Parameters.AddWithValue("$d", ToCents(defAmt));
            cmd.Parameters.AddWithValue("$c", color);
            cmd.Parameters.AddWithValue("$a", cat.IsArchived ? 1 : 0);
            cmd.Parameters.AddWithValue("$i", icon);
            cmd.Parameters.AddWithValue("$ro", rollover ? 1 : 0);
            var id = Convert.ToInt64(cmd.ExecuteScalar());
            return cat with { Id = id, Name = name, GroupName = groupName, SortOrder = sortOrder, MonthlyBudget = budget, DefaultMonthlyAmount = defAmt, Color = color, Icon = icon, RolloverEnabled = rollover };
        }
        else
        {
            using var cmd = conn.CreateCommand();
            cmd.CommandText = """
                UPDATE categories
                SET name = $n, section = $s, group_name = $g, sort_order = $o,
                    monthly_budget = $b, default_monthly_amount = $d, color = $c, is_archived = $a, icon = $i, rollover_enabled = $ro
                WHERE id = $id
                """;
            cmd.Parameters.AddWithValue("$id", cat.Id);
            cmd.Parameters.AddWithValue("$n", name);
            cmd.Parameters.AddWithValue("$s", (int)cat.Section);
            cmd.Parameters.AddWithValue("$g", groupName);
            cmd.Parameters.AddWithValue("$o", cat.SortOrder);
            cmd.Parameters.AddWithValue("$b", ToCents(budget));
            cmd.Parameters.AddWithValue("$d", ToCents(defAmt));
            cmd.Parameters.AddWithValue("$c", color);
            cmd.Parameters.AddWithValue("$a", cat.IsArchived ? 1 : 0);
            cmd.Parameters.AddWithValue("$i", icon);
            cmd.Parameters.AddWithValue("$ro", rollover ? 1 : 0);
            cmd.ExecuteNonQuery();
            return cat with { Name = name, GroupName = groupName, MonthlyBudget = budget, DefaultMonthlyAmount = defAmt, Color = color, Icon = icon, RolloverEnabled = rollover };
        }
    }

    public void DeleteCategory(long id)
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "DELETE FROM categories WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        cmd.ExecuteNonQuery();
    }

    // ---- Transactions & Monthly Cells ----

    public List<TransactionRecord> GetTransactions(int year, int? month = null, long? categoryId = null, long? accountId = null, string? tag = null)
    {
        var list = new List<TransactionRecord>();
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        var sql = """
            SELECT t.id, t.tx_date, t.year, t.month, t.category_id, t.amount, t.label, t.is_monthly_base, t.source,
                   t.installment_plan_id, t.external_hash, t.account_id, t.is_internal_transfer, t.linked_transaction_id
            FROM transactions t
            WHERE t.year = $y
            """;
        cmd.Parameters.AddWithValue("$y", year);
        if (month.HasValue)
        {
            sql += " AND t.month = $m";
            cmd.Parameters.AddWithValue("$m", month.Value);
        }
        if (categoryId.HasValue)
        {
            sql += " AND (t.category_id = $c OR EXISTS(SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.id AND s.category_id = $c))";
            cmd.Parameters.AddWithValue("$c", categoryId.Value);
        }
        if (accountId.HasValue)
        {
            sql += " AND t.account_id = $acc";
            cmd.Parameters.AddWithValue("$acc", accountId.Value);
        }
        if (!string.IsNullOrWhiteSpace(tag))
        {
            sql += " AND EXISTS(SELECT 1 FROM transaction_tags tt INNER JOIN tags tg ON tg.id = tt.tag_id WHERE tt.transaction_id = t.id AND LOWER(tg.name) = LOWER($tg))";
            cmd.Parameters.AddWithValue("$tg", tag.Trim().TrimStart('#'));
        }
        sql += " ORDER BY t.tx_date DESC, t.id DESC";
        cmd.CommandText = sql;

        using (var r = cmd.ExecuteReader())
        {
            while (r.Read())
            {
                list.Add(new TransactionRecord(
                    Id: r.GetInt64(0),
                    Date: r.GetString(1),
                    Year: r.GetInt32(2),
                    Month: r.GetInt32(3),
                    CategoryId: r.GetInt64(4),
                    Amount: ReadMoney(r, 5),
                    Label: r.GetString(6),
                    IsMonthlyBase: r.GetInt32(7) != 0,
                    Source: r.GetString(8),
                    InstallmentPlanId: r.IsDBNull(9) ? null : r.GetInt64(9),
                    ExternalHash: r.IsDBNull(10) ? null : r.GetString(10),
                    AccountId: r.IsDBNull(11) ? null : r.GetInt64(11),
                    IsInternalTransfer: r.GetInt32(12) != 0,
                    LinkedTransactionId: r.IsDBNull(13) ? null : r.GetInt64(13)));
            }
        }

        if (list.Count > 0)
            HydrateTransactionExtras(conn, list);

        return list;
    }

    public HashSet<string> GetExistingExternalHashes()
    {
        var set = new HashSet<string>(StringComparer.Ordinal);
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT external_hash FROM transactions WHERE external_hash IS NOT NULL";
        using var r = cmd.ExecuteReader();
        while (r.Read())
            set.Add(r.GetString(0));
        return set;
    }

    public TransactionRecord AddTransaction(TransactionRecord tx)
    {
        if (tx.CategoryId <= 0)
            throw new InvalidOperationException("Catégorie invalide.");
        if (!tx.IsMonthlyBase && tx.Amount <= 0)
            throw new InvalidOperationException("Le montant doit être supérieur à zéro.");

        if (!DateOnly.TryParseExact(tx.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d))
            d = new DateOnly(Math.Clamp(tx.Year > 0 ? tx.Year : DateTime.Today.Year, MinYear, MaxYear), Math.Clamp(tx.Month > 0 ? tx.Month : DateTime.Today.Month, 1, 12), 1);
        if (d.Year < MinYear || d.Year > MaxYear)
            throw new InvalidOperationException("Date hors plage autorisée (1970–2100).");

        var year = d.Year;
        var month = d.Month;
        var dateStr = d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var label = SanitizeText(tx.Label, 250);
        var source = SanitizeText(string.IsNullOrWhiteSpace(tx.Source) ? "Manual" : tx.Source, 40);

        using var conn = Open();
        using var dbTx = conn.BeginTransaction();
        long id;
        using (var cmd = conn.CreateCommand())
        {
            cmd.Transaction = dbTx;
            cmd.CommandText = """
                INSERT INTO transactions(tx_date, year, month, category_id, amount, label, is_monthly_base, source, installment_plan_id, external_hash, account_id, is_internal_transfer, linked_transaction_id)
                VALUES($d, $y, $m, $c, $a, $l, $b, $s, $ip, $eh, $acc, $tr, $lnk);
                SELECT last_insert_rowid();
                """;
            cmd.Parameters.AddWithValue("$d", dateStr);
            cmd.Parameters.AddWithValue("$y", year);
            cmd.Parameters.AddWithValue("$m", month);
            cmd.Parameters.AddWithValue("$c", tx.CategoryId);
            cmd.Parameters.AddWithValue("$a", ToCents(tx.Amount));
            cmd.Parameters.AddWithValue("$l", label);
            cmd.Parameters.AddWithValue("$b", tx.IsMonthlyBase ? 1 : 0);
            cmd.Parameters.AddWithValue("$s", source);
            cmd.Parameters.AddWithValue("$ip", tx.InstallmentPlanId.HasValue ? tx.InstallmentPlanId.Value : DBNull.Value);
            cmd.Parameters.AddWithValue("$eh", string.IsNullOrWhiteSpace(tx.ExternalHash) ? DBNull.Value : tx.ExternalHash);
            cmd.Parameters.AddWithValue("$acc", tx.AccountId.HasValue && tx.AccountId.Value > 0 ? tx.AccountId.Value : DBNull.Value);
            cmd.Parameters.AddWithValue("$tr", tx.IsInternalTransfer ? 1 : 0);
            cmd.Parameters.AddWithValue("$lnk", tx.LinkedTransactionId.HasValue && tx.LinkedTransactionId.Value > 0 ? tx.LinkedTransactionId.Value : DBNull.Value);
            id = Convert.ToInt64(cmd.ExecuteScalar());
        }

        if (tx.Tags is { Count: > 0 })
            SetTransactionTagsInternal(conn, dbTx, id, tx.Tags);
        if (tx.Splits is { Count: > 0 })
            SetTransactionSplitsInternal(conn, dbTx, id, tx.Splits);

        dbTx.Commit();
        return tx with { Id = id, Date = dateStr, Year = year, Month = month, Label = label, Source = source, Amount = Math.Round(tx.Amount, 2) };
    }

    public int AddTransactionsBatch(IEnumerable<TransactionRecord> transactions)
    {
        using var conn = Open();
        using var tx = conn.BeginTransaction();
        var added = 0;

        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = """
            INSERT OR IGNORE INTO transactions(tx_date, year, month, category_id, amount, label, is_monthly_base, source, installment_plan_id, external_hash, account_id, is_internal_transfer, linked_transaction_id)
            VALUES($d, $y, $m, $c, $a, $l, $b, $s, $ip, $eh, $acc, $tr, $lnk);
            """;
        var pD = cmd.Parameters.Add("$d", SqliteType.Text);
        var pY = cmd.Parameters.Add("$y", SqliteType.Integer);
        var pM = cmd.Parameters.Add("$m", SqliteType.Integer);
        var pC = cmd.Parameters.Add("$c", SqliteType.Integer);
        var pA = cmd.Parameters.Add("$a", SqliteType.Integer);
        var pL = cmd.Parameters.Add("$l", SqliteType.Text);
        var pB = cmd.Parameters.Add("$b", SqliteType.Integer);
        var pS = cmd.Parameters.Add("$s", SqliteType.Text);
        var pIp = cmd.Parameters.Add("$ip", SqliteType.Integer);
        var pEh = cmd.Parameters.Add("$eh", SqliteType.Text);
        var pAcc = cmd.Parameters.Add("$acc", SqliteType.Integer);
        var pTr = cmd.Parameters.Add("$tr", SqliteType.Integer);
        var pLnk = cmd.Parameters.Add("$lnk", SqliteType.Integer);
        cmd.Prepare();

        foreach (var item in transactions)
        {
            if (item.CategoryId <= 0) continue;
            if (!item.IsMonthlyBase && item.Amount <= 0) continue;
            if (item.IsMonthlyBase && item.Amount == 0) continue;
            if (!DateOnly.TryParseExact(item.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d))
                d = new DateOnly(Math.Clamp(item.Year > 0 ? item.Year : DateTime.Today.Year, MinYear, MaxYear), Math.Clamp(item.Month > 0 ? item.Month : DateTime.Today.Month, 1, 12), 1);
            if (d.Year < MinYear || d.Year > MaxYear) continue;

            pD.Value = d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            pY.Value = d.Year;
            pM.Value = d.Month;
            pC.Value = item.CategoryId;
            pA.Value = ToCents(item.Amount);
            pL.Value = SanitizeText(item.Label, 250);
            pB.Value = item.IsMonthlyBase ? 1 : 0;
            pS.Value = string.IsNullOrWhiteSpace(item.Source) ? "Manual" : item.Source;
            pIp.Value = item.InstallmentPlanId.HasValue ? item.InstallmentPlanId.Value : DBNull.Value;
            pEh.Value = string.IsNullOrWhiteSpace(item.ExternalHash) ? DBNull.Value : item.ExternalHash;
            pAcc.Value = item.AccountId.HasValue && item.AccountId.Value > 0 ? item.AccountId.Value : DBNull.Value;
            pTr.Value = item.IsInternalTransfer ? 1 : 0;
            pLnk.Value = item.LinkedTransactionId.HasValue && item.LinkedTransactionId.Value > 0 ? item.LinkedTransactionId.Value : DBNull.Value;
            var inserted = cmd.ExecuteNonQuery();
            added += inserted;
            if (inserted > 0 && item.Tags is { Count: > 0 })
            {
                using var idCmd = conn.CreateCommand();
                idCmd.Transaction = tx;
                idCmd.CommandText = "SELECT last_insert_rowid()";
                var newId = Convert.ToInt64(idCmd.ExecuteScalar());
                SetTransactionTagsInternal(conn, tx, newId, item.Tags);
            }
        }

        tx.Commit();
        return added;
    }

    public void UpdateTransaction(TransactionRecord tx)
    {
        if (tx.CategoryId <= 0)
            throw new InvalidOperationException("Catégorie invalide.");
        if (!tx.IsMonthlyBase && tx.Amount <= 0)
            throw new InvalidOperationException("Le montant doit être supérieur à zéro.");

        if (!DateOnly.TryParseExact(tx.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d))
            d = new DateOnly(Math.Clamp(tx.Year, MinYear, MaxYear), Math.Clamp(tx.Month, 1, 12), 1);
        if (d.Year < MinYear || d.Year > MaxYear)
            throw new InvalidOperationException("Date hors plage autorisée (1970–2100).");

        using var conn = Open();
        using var dbTx = conn.BeginTransaction();
        using (var cmd = conn.CreateCommand())
        {
            cmd.Transaction = dbTx;
            cmd.CommandText = """
                UPDATE transactions
                SET tx_date = $d, year = $y, month = $m, category_id = $c, amount = $a, label = $l,
                    account_id = $acc, is_internal_transfer = $tr, linked_transaction_id = $lnk
                WHERE id = $id
                """;
            cmd.Parameters.AddWithValue("$id", tx.Id);
            cmd.Parameters.AddWithValue("$d", d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
            cmd.Parameters.AddWithValue("$y", d.Year);
            cmd.Parameters.AddWithValue("$m", d.Month);
            cmd.Parameters.AddWithValue("$c", tx.CategoryId);
            cmd.Parameters.AddWithValue("$a", ToCents(tx.Amount));
            cmd.Parameters.AddWithValue("$l", SanitizeText(tx.Label, 250));
            cmd.Parameters.AddWithValue("$acc", tx.AccountId.HasValue && tx.AccountId.Value > 0 ? tx.AccountId.Value : DBNull.Value);
            cmd.Parameters.AddWithValue("$tr", tx.IsInternalTransfer ? 1 : 0);
            cmd.Parameters.AddWithValue("$lnk", tx.LinkedTransactionId.HasValue && tx.LinkedTransactionId.Value > 0 && tx.LinkedTransactionId.Value != tx.Id ? tx.LinkedTransactionId.Value : DBNull.Value);
            cmd.ExecuteNonQuery();
        }

        if (tx.Tags is not null)
            SetTransactionTagsInternal(conn, dbTx, tx.Id, tx.Tags);
        if (tx.Splits is not null)
            SetTransactionSplitsInternal(conn, dbTx, tx.Id, tx.Splits);

        dbTx.Commit();
    }

    public void DeleteTransaction(long id)
    {
        var filesToRemove = new List<string>();
        using (var conn = Open())
        {
            using var tx = conn.BeginTransaction();
            using (var sel = conn.CreateCommand())
            {
                sel.Transaction = tx;
                sel.CommandText = "SELECT stored_name FROM attachments WHERE transaction_id = $id";
                sel.Parameters.AddWithValue("$id", id);
                using var r = sel.ExecuteReader();
                while (r.Read()) filesToRemove.Add(r.GetString(0));
            }
            // Détacher les remboursements liés pour qu'ils ne disparaissent pas des totaux
            using (var unlink = conn.CreateCommand())
            {
                unlink.Transaction = tx;
                unlink.CommandText = "UPDATE transactions SET linked_transaction_id = NULL WHERE linked_transaction_id = $id";
                unlink.Parameters.AddWithValue("$id", id);
                unlink.ExecuteNonQuery();
            }
            using (var cmd = conn.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = "DELETE FROM transactions WHERE id = $id";
                cmd.Parameters.AddWithValue("$id", id);
                cmd.ExecuteNonQuery();
            }
            tx.Commit();
        }
        DeleteAttachmentFilesSafe(filesToRemove);
    }

    /// <summary>
    /// Sets the exact visible monthly total for (categoryId, year, month) — Excel-style cell edit.
    /// Keeps any detailed dated transactions intact by adjusting or replacing the monthly base row.
    /// </summary>
    public void SetMonthlyCellTotal(long categoryId, int year, int month, decimal targetTotal, string source = "Manual", string? note = null)
    {
        using var conn = Open();
        using var tx = conn.BeginTransaction();
        SetMonthlyCellTotalInternal(conn, tx, categoryId, year, month, targetTotal, source, note);
        tx.Commit();
    }

    public void SetMonthlyCellTotalsBatch(IEnumerable<(long CategoryId, int Year, int Month, decimal Total, string Source, string? Note)> items)
    {
        using var conn = Open();
        using var tx = conn.BeginTransaction();
        foreach (var it in items)
            SetMonthlyCellTotalInternal(conn, tx, it.CategoryId, it.Year, it.Month, it.Total, it.Source, it.Note);
        tx.Commit();
    }

    private static void SetMonthlyCellTotalInternal(
        SqliteConnection conn,
        SqliteTransaction tx,
        long categoryId,
        int year,
        int month,
        decimal targetTotal,
        string source,
        string? note)
    {
        month = Math.Clamp(month, 1, 12);
        var targetCents = ToCents(targetTotal);

        long detailedSumCents = 0;
        // 1. Opérations datées non ventilées (hors virements internes et remboursements liés)
        using (var sumCmd = conn.CreateCommand())
        {
            sumCmd.Transaction = tx;
            sumCmd.CommandText = """
                SELECT COALESCE(SUM(t.amount), 0)
                FROM transactions t
                WHERE t.category_id = $c AND t.year = $y AND t.month = $m
                  AND t.is_monthly_base = 0 AND t.is_internal_transfer = 0 AND t.linked_transaction_id IS NULL
                  AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.id)
                """;
            sumCmd.Parameters.AddWithValue("$c", categoryId);
            sumCmd.Parameters.AddWithValue("$y", year);
            sumCmd.Parameters.AddWithValue("$m", month);
            detailedSumCents += Convert.ToInt64(sumCmd.ExecuteScalar());
        }
        // 2. Parts ventilées (splits) rattachées à cette catégorie
        using (var splitCmd = conn.CreateCommand())
        {
            splitCmd.Transaction = tx;
            splitCmd.CommandText = """
                SELECT COALESCE(SUM(s.amount), 0)
                FROM transaction_splits s
                INNER JOIN transactions t ON t.id = s.transaction_id
                WHERE s.category_id = $c AND t.year = $y AND t.month = $m
                  AND t.is_internal_transfer = 0 AND t.linked_transaction_id IS NULL
                """;
            splitCmd.Parameters.AddWithValue("$c", categoryId);
            splitCmd.Parameters.AddWithValue("$y", year);
            splitCmd.Parameters.AddWithValue("$m", month);
            detailedSumCents += Convert.ToInt64(splitCmd.ExecuteScalar());
        }
        // 3. Remboursements liés qui viennent en déduction de cette catégorie
        using (var refCmd = conn.CreateCommand())
        {
            refCmd.Transaction = tx;
            refCmd.CommandText = """
                SELECT COALESCE(SUM(t.amount), 0)
                FROM transactions t
                INNER JOIN transactions p ON p.id = t.linked_transaction_id
                WHERE p.category_id = $c AND t.year = $y AND t.month = $m
                  AND t.is_internal_transfer = 0
                """;
            refCmd.Parameters.AddWithValue("$c", categoryId);
            refCmd.Parameters.AddWithValue("$y", year);
            refCmd.Parameters.AddWithValue("$m", month);
            detailedSumCents -= Convert.ToInt64(refCmd.ExecuteScalar());
        }

        using (var delCmd = conn.CreateCommand())
        {
            delCmd.Transaction = tx;
            delCmd.CommandText = """
                DELETE FROM transactions
                WHERE category_id = $c AND year = $y AND month = $m AND is_monthly_base = 1
                """;
            delCmd.Parameters.AddWithValue("$c", categoryId);
            delCmd.Parameters.AddWithValue("$y", year);
            delCmd.Parameters.AddWithValue("$m", month);
            delCmd.ExecuteNonQuery();
        }

        var deltaCents = targetCents - detailedSumCents;
        if (deltaCents != 0)
        {
            var dateStr = new DateOnly(year, month, 1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            using var insCmd = conn.CreateCommand();
            insCmd.Transaction = tx;
            insCmd.CommandText = """
                INSERT INTO transactions(tx_date, year, month, category_id, amount, label, is_monthly_base, source)
                VALUES($d, $y, $m, $c, $a, $l, 1, $s)
                """;
            insCmd.Parameters.AddWithValue("$d", dateStr);
            insCmd.Parameters.AddWithValue("$y", year);
            insCmd.Parameters.AddWithValue("$m", month);
            insCmd.Parameters.AddWithValue("$c", categoryId);
            insCmd.Parameters.AddWithValue("$a", deltaCents);
            insCmd.Parameters.AddWithValue("$l", note ?? "Montant mensuel");
            insCmd.Parameters.AddWithValue("$s", source);
            insCmd.ExecuteNonQuery();
        }
    }

    /// <summary>
    /// Copies all Income and Fixed monthly totals from (fromYear, fromMonth) to (toYear, toMonth) for empty target cells.
    /// </summary>
    public int CopyFixedAndIncomeToMonth(int fromYear, int fromMonth, int toYear, int toMonth, bool overwrite = false)
    {
        var snap = GetYearSnapshot(fromYear);
        var toSnap = fromYear == toYear ? snap : GetYearSnapshot(toYear);
        var toByCat = toSnap.Rows.ToDictionary(r => r.Category.Id, r => r.Months[toMonth - 1].Total);
        var batch = new List<(long CategoryId, int Year, int Month, decimal Total, string Source, string? Note)>();

        foreach (var row in snap.Rows)
        {
            if (row.Category.Section == CategorySection.Variable) continue;
            var srcAmount = row.Months[fromMonth - 1].Total;
            if (srcAmount == 0) continue;

            var existing = toByCat.GetValueOrDefault(row.Category.Id, 0m);
            if (!overwrite && existing != 0) continue;

            batch.Add((row.Category.Id, toYear, toMonth, srcAmount, "Recurring", "Reconduit du mois précédent"));
        }

        if (batch.Count > 0)
            SetMonthlyCellTotalsBatch(batch);

        return batch.Count;
    }

    // ---- Transfer Rules (e.g., shared bills / transfers) ----

    public List<TransferRuleRecord> GetTransferRules()
    {
        var rules = new List<TransferRuleRecord>();
        using var conn = Open();

        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "SELECT id, name, description, multiplier, sort_order, is_active FROM transfer_rules ORDER BY sort_order, id";
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                rules.Add(new TransferRuleRecord(
                    Id: r.GetInt64(0),
                    Name: r.GetString(1),
                    Description: r.GetString(2),
                    Multiplier: Convert.ToDecimal(r.GetDouble(3)),
                    SortOrder: r.GetInt32(4),
                    IsActive: r.GetInt32(5) != 0,
                    Items: new List<TransferRuleItem>()));
            }
        }

        var byId = rules.ToDictionary(x => x.Id);
        using (var itemCmd = conn.CreateCommand())
        {
            itemCmd.CommandText = "SELECT rule_id, category_id, sign FROM transfer_rule_items";
            using var r = itemCmd.ExecuteReader();
            while (r.Read())
            {
                var rid = r.GetInt64(0);
                if (byId.TryGetValue(rid, out var rule))
                    rule.Items.Add(new TransferRuleItem(r.GetInt64(1), r.GetInt32(2)));
            }
        }

        return rules;
    }

    public TransferRuleRecord UpsertTransferRule(TransferRuleRecord rule)
    {
        var name = SanitizeText(rule.Name, 140);
        if (string.IsNullOrWhiteSpace(name))
            throw new InvalidOperationException("Donnez un nom à la règle de virement.");
        var desc = SanitizeText(rule.Description, 300);
        var items = rule.Items ?? [];

        using var conn = Open();
        using var tx = conn.BeginTransaction();

        long id = rule.Id;
        if (id <= 0)
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = """
                INSERT INTO transfer_rules(name, description, multiplier, sort_order, is_active)
                VALUES($n, $d, $m, $o, $a);
                SELECT last_insert_rowid();
                """;
            cmd.Parameters.AddWithValue("$n", name);
            cmd.Parameters.AddWithValue("$d", desc);
            cmd.Parameters.AddWithValue("$m", (double)(rule.Multiplier == 0 ? 1 : rule.Multiplier));
            cmd.Parameters.AddWithValue("$o", rule.SortOrder);
            cmd.Parameters.AddWithValue("$a", rule.IsActive ? 1 : 0);
            id = Convert.ToInt64(cmd.ExecuteScalar());
        }
        else
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = """
                UPDATE transfer_rules
                SET name = $n, description = $d, multiplier = $m, sort_order = $o, is_active = $a
                WHERE id = $id
                """;
            cmd.Parameters.AddWithValue("$id", id);
            cmd.Parameters.AddWithValue("$n", name);
            cmd.Parameters.AddWithValue("$d", desc);
            cmd.Parameters.AddWithValue("$m", (double)(rule.Multiplier == 0 ? 1 : rule.Multiplier));
            cmd.Parameters.AddWithValue("$o", rule.SortOrder);
            cmd.Parameters.AddWithValue("$a", rule.IsActive ? 1 : 0);
            cmd.ExecuteNonQuery();

            using var del = conn.CreateCommand();
            del.Transaction = tx;
            del.CommandText = "DELETE FROM transfer_rule_items WHERE rule_id = $id";
            del.Parameters.AddWithValue("$id", id);
            del.ExecuteNonQuery();
        }

        using (var ins = conn.CreateCommand())
        {
            ins.Transaction = tx;
            ins.CommandText = "INSERT INTO transfer_rule_items(rule_id, category_id, sign) VALUES($r, $c, $s)";
            var pR = ins.Parameters.Add("$r", SqliteType.Integer);
            var pC = ins.Parameters.Add("$c", SqliteType.Integer);
            var pS = ins.Parameters.Add("$s", SqliteType.Integer);
            pR.Value = id;
            ins.Prepare();

            foreach (var item in items.DistinctBy(i => i.CategoryId))
            {
                pC.Value = item.CategoryId;
                pS.Value = item.Sign >= 0 ? 1 : -1;
                ins.ExecuteNonQuery();
            }
        }

        tx.Commit();
        return rule with { Id = id, Name = name, Description = desc };
    }

    public void DeleteTransferRule(long id)
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "DELETE FROM transfer_rules WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        cmd.ExecuteNonQuery();
    }

    // ---- Installment Plans (paiements en N fois) ----

    public List<InstallmentPlanRecord> GetInstallmentPlans()
    {
        var list = new List<InstallmentPlanRecord>();
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT id, name, category_id, monthly_amount, start_year, start_month, total_months, note FROM installment_plans ORDER BY start_year DESC, start_month DESC, id DESC";
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            list.Add(new InstallmentPlanRecord(
                Id: r.GetInt64(0),
                Name: r.GetString(1),
                CategoryId: r.GetInt64(2),
                MonthlyAmount: ReadMoney(r, 3),
                StartYear: r.GetInt32(4),
                StartMonth: r.GetInt32(5),
                TotalMonths: r.GetInt32(6),
                Note: r.GetString(7)));
        }
        return list;
    }

    public InstallmentPlanRecord CreateInstallmentPlan(InstallmentPlanRecord plan)
    {
        var cleanName = SanitizeText(plan.Name, 160);
        if (string.IsNullOrWhiteSpace(cleanName))
            throw new InvalidOperationException("Donnez un nom à l'achat en plusieurs fois.");
        if (plan.CategoryId <= 0)
            throw new InvalidOperationException("Choisissez une catégorie valide.");
        if (plan.MonthlyAmount <= 0)
            throw new InvalidOperationException("La mensualité doit être supérieure à zéro.");

        var totalMonths = Math.Clamp(plan.TotalMonths, 1, 120);
        var startYear = Math.Clamp(plan.StartYear, MinYear, MaxYear);
        var startMonth = Math.Clamp(plan.StartMonth, 1, 12);

        using var conn = Open();
        using var tx = conn.BeginTransaction();

        long id;
        using (var cmd = conn.CreateCommand())
        {
            cmd.Transaction = tx;
            cmd.CommandText = """
                INSERT INTO installment_plans(name, category_id, monthly_amount, start_year, start_month, total_months, note)
                VALUES($n, $c, $a, $sy, $sm, $tm, $nt);
                SELECT last_insert_rowid();
                """;
            cmd.Parameters.AddWithValue("$n", cleanName);
            cmd.Parameters.AddWithValue("$c", plan.CategoryId);
            cmd.Parameters.AddWithValue("$a", ToCents(plan.MonthlyAmount));
            cmd.Parameters.AddWithValue("$sy", startYear);
            cmd.Parameters.AddWithValue("$sm", startMonth);
            cmd.Parameters.AddWithValue("$tm", totalMonths);
            cmd.Parameters.AddWithValue("$nt", SanitizeText(plan.Note, 300));
            id = Convert.ToInt64(cmd.ExecuteScalar());
        }

        // Materialize each monthly installment as a linked transaction (single prepared command)
        var cur = new DateOnly(startYear, startMonth, 1);
        using (var ins = conn.CreateCommand())
        {
            ins.Transaction = tx;
            ins.CommandText = """
                INSERT INTO transactions(tx_date, year, month, category_id, amount, label, is_monthly_base, source, installment_plan_id)
                VALUES($d, $y, $m, $c, $a, $l, 0, 'Installment', $ip)
                """;
            var pD = ins.Parameters.Add("$d", SqliteType.Text);
            var pY = ins.Parameters.Add("$y", SqliteType.Integer);
            var pM = ins.Parameters.Add("$m", SqliteType.Integer);
            var pC = ins.Parameters.Add("$c", SqliteType.Integer);
            var pA = ins.Parameters.Add("$a", SqliteType.Integer);
            var pL = ins.Parameters.Add("$l", SqliteType.Text);
            var pIp = ins.Parameters.Add("$ip", SqliteType.Integer);
            pC.Value = plan.CategoryId;
            pA.Value = ToCents(plan.MonthlyAmount);
            pIp.Value = id;
            ins.Prepare();

            for (var i = 0; i < totalMonths; i++)
            {
                pD.Value = cur.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                pY.Value = cur.Year;
                pM.Value = cur.Month;
                pL.Value = $"{cleanName} ({i + 1}/{totalMonths})";
                ins.ExecuteNonQuery();
                cur = cur.AddMonths(1);
            }
        }

        tx.Commit();
        return plan with { Id = id, Name = cleanName, StartYear = startYear, StartMonth = startMonth, TotalMonths = totalMonths };
    }

    public void DeleteInstallmentPlan(long id)
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "DELETE FROM installment_plans WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        cmd.ExecuteNonQuery();
    }

    // ---- Year Snapshot & Computations ----

    public int[] GetAvailableYears(int ensureYear)
    {
        var years = new SortedSet<int> { ensureYear, DateTime.Today.Year };
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT DISTINCT year FROM transactions ORDER BY year";
        using var r = cmd.ExecuteReader();
        while (r.Read())
            years.Add(r.GetInt32(0));
        return years.ToArray();
    }

    public YearSnapshot GetYearSnapshot(int year)
    {
        using var conn = Open();

        // 1. Active categories
        var categories = new List<CategoryRecord>();
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "SELECT id, name, section, group_name, sort_order, monthly_budget, default_monthly_amount, color, is_archived, icon, rollover_enabled FROM categories WHERE is_archived = 0 ORDER BY section, sort_order, id";
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                categories.Add(new CategoryRecord(
                    Id: r.GetInt64(0),
                    Name: r.GetString(1),
                    Section: (CategorySection)r.GetInt32(2),
                    GroupName: r.GetString(3),
                    SortOrder: r.GetInt32(4),
                    MonthlyBudget: ReadMoney(r, 5),
                    DefaultMonthlyAmount: ReadMoney(r, 6),
                    Color: r.GetString(7),
                    IsArchived: r.GetInt32(8) != 0,
                    Icon: r.GetString(9),
                    RolloverEnabled: r.GetInt32(10) != 0));
            }
        }

        // 2. All transfer rules + items (conserve les règles en pause pour permettre leur réactivation dans l'UI)
        var rules = new List<TransferRuleRecord>();
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "SELECT id, name, description, multiplier, sort_order, is_active FROM transfer_rules ORDER BY sort_order, id";
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                rules.Add(new TransferRuleRecord(
                    Id: r.GetInt64(0),
                    Name: r.GetString(1),
                    Description: r.GetString(2),
                    Multiplier: Convert.ToDecimal(r.GetDouble(3)),
                    SortOrder: r.GetInt32(4),
                    IsActive: r.GetInt32(5) != 0,
                    Items: new List<TransferRuleItem>()));
            }
        }
        if (rules.Count > 0)
        {
            var byId = rules.ToDictionary(x => x.Id);
            using var itemCmd = conn.CreateCommand();
            itemCmd.CommandText = "SELECT rule_id, category_id, sign FROM transfer_rule_items";
            using var r = itemCmd.ExecuteReader();
            while (r.Read())
            {
                if (byId.TryGetValue(r.GetInt64(0), out var rule))
                    rule.Items.Add(new TransferRuleItem(r.GetInt64(1), r.GetInt32(2)));
            }
        }

        // 3. Installment plans
        var installments = new List<InstallmentPlanRecord>();
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "SELECT id, name, category_id, monthly_amount, start_year, start_month, total_months, note FROM installment_plans ORDER BY start_year DESC, start_month DESC, id DESC";
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                installments.Add(new InstallmentPlanRecord(
                    Id: r.GetInt64(0),
                    Name: r.GetString(1),
                    CategoryId: r.GetInt64(2),
                    MonthlyAmount: ReadMoney(r, 3),
                    StartYear: r.GetInt32(4),
                    StartMonth: r.GetInt32(5),
                    TotalMonths: r.GetInt32(6),
                    Note: r.GetString(7)));
            }
        }

        // 4. Aggregated monthly cells directly in SQL (en centimes entiers, hors virements internes,
        //    avec prise en compte des opérations ventilées [splits] et remboursements liés [linked_transaction_id])
        var cellMap = new Dictionary<(long CategoryId, int Month), (long TotalCents, int Count, bool Detailed)>();

        void AddToCell(long catId, int mo, long cents, int cnt, bool detailed)
        {
            var key = (catId, mo);
            cellMap.TryGetValue(key, out var cur);
            cellMap[key] = (cur.TotalCents + cents, cur.Count + cnt, cur.Detailed || detailed);
        }

        // 4a. Transactions non ventilées, non remboursements liés, non virements internes
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT t.category_id, t.month, SUM(t.amount), COUNT(1), MAX(CASE WHEN t.is_monthly_base = 0 THEN 1 ELSE 0 END)
                FROM transactions t
                WHERE t.year = $y
                  AND t.is_internal_transfer = 0
                  AND t.linked_transaction_id IS NULL
                  AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.id)
                GROUP BY t.category_id, t.month
                """;
            cmd.Parameters.AddWithValue("$y", year);
            using var r = cmd.ExecuteReader();
            while (r.Read())
                AddToCell(r.GetInt64(0), r.GetInt32(1), r.GetInt64(2), r.GetInt32(3), r.GetInt32(4) != 0);
        }

        // 4b. Lignes ventilées (transaction_splits) : chaque part va dans sa catégorie réelle
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT s.category_id, t.month, SUM(s.amount), COUNT(1)
                FROM transaction_splits s
                INNER JOIN transactions t ON t.id = s.transaction_id
                WHERE t.year = $y AND t.is_internal_transfer = 0 AND t.linked_transaction_id IS NULL
                GROUP BY s.category_id, t.month
                """;
            cmd.Parameters.AddWithValue("$y", year);
            using var r = cmd.ExecuteReader();
            while (r.Read())
                AddToCell(r.GetInt64(0), r.GetInt32(1), r.GetInt64(2), r.GetInt32(3), true);
        }

        // 4c. Remboursements liés (linked_transaction_id) : viennent en déduction nette de la catégorie d'origine
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT p.category_id, t.month, SUM(t.amount)
                FROM transactions t
                INNER JOIN transactions p ON p.id = t.linked_transaction_id
                WHERE t.year = $y AND t.is_internal_transfer = 0
                GROUP BY p.category_id, t.month
                """;
            cmd.Parameters.AddWithValue("$y", year);
            using var r = cmd.ExecuteReader();
            while (r.Read())
                AddToCell(r.GetInt64(0), r.GetInt32(1), -r.GetInt64(2), 0, true);
        }

        // 5. Available years
        var years = new SortedSet<int> { year, DateTime.Today.Year };
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "SELECT DISTINCT year FROM transactions ORDER BY year";
            using var r = cmd.ExecuteReader();
            while (r.Read())
                years.Add(r.GetInt32(0));
        }

        var rows = new List<CategoryYearRow>(categories.Count);
        var categoryTotalsByMonth = new Dictionary<long, decimal[]>();

        var incomeByMonth = new decimal[12];
        var fixedByMonth = new decimal[12];
        var varByMonth = new decimal[12];

        foreach (var cat in categories)
        {
            var cells = new CategoryMonthlyCell[12];
            var rawMonths = new decimal[12];
            decimal annual = 0;
            decimal rolloverCarry = 0;

            for (var m = 1; m <= 12; m++)
            {
                cellMap.TryGetValue((cat.Id, m), out var c);
                var total = FromCents(c.TotalCents);
                cells[m - 1] = new CategoryMonthlyCell(total, c.Count, c.Detailed, Math.Round(rolloverCarry, 2));
                rawMonths[m - 1] = total;
                annual += total;

                if (cat.RolloverEnabled && cat.Section != CategorySection.Income && cat.MonthlyBudget > 0)
                    rolloverCarry += cat.MonthlyBudget - total;

                switch (cat.Section)
                {
                    case CategorySection.Income: incomeByMonth[m - 1] += total; break;
                    case CategorySection.Fixed: fixedByMonth[m - 1] += total; break;
                    case CategorySection.Variable: varByMonth[m - 1] += total; break;
                }
            }

            categoryTotalsByMonth[cat.Id] = rawMonths;
            rows.Add(new CategoryYearRow(cat, cells, Math.Round(annual, 2)));
        }

        var monthSummaries = new MonthSummary[12];
        for (var i = 0; i < 12; i++)
        {
            var inc = Math.Round(incomeByMonth[i], 2);
            var fix = Math.Round(fixedByMonth[i], 2);
            var remVar = Math.Round(inc - fix, 2);
            var vari = Math.Round(varByMonth[i], 2);
            var net = Math.Round(remVar - vari, 2);
            var rate = inc > 0 ? Math.Round(net / inc * 100m, 1) : 0m;
            monthSummaries[i] = new MonthSummary(i + 1, inc, fix, remVar, vari, net, rate);
        }

        var annInc = monthSummaries.Sum(x => x.TotalIncome);
        var annFix = monthSummaries.Sum(x => x.TotalFixed);
        var annRemVar = Math.Round(annInc - annFix, 2);
        var annVar = monthSummaries.Sum(x => x.TotalVariable);
        var annNet = Math.Round(annRemVar - annVar, 2);
        var annRate = annInc > 0 ? Math.Round(annNet / annInc * 100m, 1) : 0m;
        var annualSummary = new MonthSummary(0, annInc, annFix, annRemVar, annVar, annNet, annRate);

        var ruleRows = new List<TransferRuleYearRow>(rules.Count);
        foreach (var rule in rules)
        {
            var mVals = new decimal[12];
            decimal rAnn = 0;
            for (var i = 0; i < 12; i++)
            {
                decimal sum = 0;
                foreach (var item in rule.Items)
                {
                    if (categoryTotalsByMonth.TryGetValue(item.CategoryId, out var arr))
                        sum += arr[i] * item.Sign;
                }
                var val = Math.Round(sum * rule.Multiplier, 2);
                mVals[i] = val;
                rAnn += val;
            }
            ruleRows.Add(new TransferRuleYearRow(rule, mVals, Math.Round(rAnn, 2)));
        }

        return new YearSnapshot(
            Year: year,
            AvailableYears: years.ToArray(),
            Categories: categories,
            Rows: rows,
            TransferRules: ruleRows,
            Months: monthSummaries,
            Annual: annualSummary,
            Installments: installments);
    }

    /// <summary>
    /// Charge en un seul aller-retour les opérations du mois affiché ainsi que la courbe cumulée
    /// du « rythme habituel » (moyenne des 3 mois précédents ayant des dépenses datées), calculée directement en SQL.
    /// </summary>
    public DashboardDailyData GetDashboardDailyData(int year, int month)
    {
        month = Math.Clamp(month, 1, 12);
        var currentTxs = GetTransactions(year, month);

        var prevMonths = new (int Y, int M)[3];
        for (var k = 1; k <= 3; k++)
        {
            var idx = year * 12 + (month - 1) - k;
            prevMonths[k - 1] = ((int)Math.Floor(idx / 12.0), ((idx % 12) + 12) % 12 + 1);
        }

        var perMonthDaily = new Dictionary<(int Y, int M), decimal[]>();
        using (var conn = Open())
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT t.year, t.month, CAST(substr(t.tx_date, 9, 2) AS INTEGER) AS day_num, SUM(t.amount)
                FROM transactions t
                INNER JOIN categories c ON c.id = t.category_id
                WHERE t.is_monthly_base = 0
                  AND t.is_internal_transfer = 0
                  AND t.linked_transaction_id IS NULL
                  AND c.section IN (1, 2)
                  AND ((t.year = $y1 AND t.month = $m1)
                    OR (t.year = $y2 AND t.month = $m2)
                    OR (t.year = $y3 AND t.month = $m3))
                GROUP BY t.year, t.month, day_num
                """;
            cmd.Parameters.AddWithValue("$y1", prevMonths[0].Y);
            cmd.Parameters.AddWithValue("$m1", prevMonths[0].M);
            cmd.Parameters.AddWithValue("$y2", prevMonths[1].Y);
            cmd.Parameters.AddWithValue("$m2", prevMonths[1].M);
            cmd.Parameters.AddWithValue("$y3", prevMonths[2].Y);
            cmd.Parameters.AddWithValue("$m3", prevMonths[2].M);

            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                var y = r.GetInt32(0);
                var m = r.GetInt32(1);
                var day = r.GetInt32(2);
                if (day < 1 || day > 31) continue;
                if (!perMonthDaily.TryGetValue((y, m), out var arr))
                {
                    arr = new decimal[31];
                    perMonthDaily[(y, m)] = arr;
                }
                arr[day - 1] += ReadMoney(r, 3);
            }
        }

        decimal[]? habit = null;
        if (perMonthDaily.Count > 0)
        {
            var daysInMonth = DateTime.DaysInMonth(year, month);
            var cumulativeSeries = new List<decimal[]>(perMonthDaily.Count);
            foreach (var arr in perMonthDaily.Values)
            {
                var cum = new decimal[31];
                decimal acc = 0;
                for (var i = 0; i < 31; i++)
                {
                    acc += arr[i];
                    cum[i] = acc;
                }
                cumulativeSeries.Add(cum);
            }

            habit = new decimal[daysInMonth];
            for (var i = 0; i < daysInMonth; i++)
            {
                decimal sum = 0;
                foreach (var sr in cumulativeSeries)
                    sum += sr[i];
                habit[i] = Math.Round(sum / cumulativeSeries.Count, 2);
            }
        }

        return new DashboardDailyData(currentTxs, habit);
    }

    public string BuildCompactAiContext(int year, int focusMonth)
    {
        var settings = GetSettings();
        var snap = GetYearSnapshot(year);
        var m = snap.Months[Math.Clamp(focusMonth, 1, 12) - 1];
        var topFixed = snap.Rows.Where(r => r.Category.Section == CategorySection.Fixed && r.AnnualTotal > 0)
            .OrderByDescending(r => r.AnnualTotal).Take(10)
            .Select(r => new { r.Category.Name, Month = r.Months[m.Month - 1].Total, Annual = r.AnnualTotal });
        var topVar = snap.Rows.Where(r => r.Category.Section == CategorySection.Variable && r.AnnualTotal > 0)
            .OrderByDescending(r => r.AnnualTotal).Take(10)
            .Select(r => new { r.Category.Name, Month = r.Months[m.Month - 1].Total, Annual = r.AnnualTotal });
        var incomes = snap.Rows.Where(r => r.Category.Section == CategorySection.Income && r.AnnualTotal > 0)
            .Select(r => new { r.Category.Name, Month = r.Months[m.Month - 1].Total, Annual = r.AnnualTotal });
        var rules = snap.TransferRules.Select(r => new { r.Rule.Name, Month = r.Months[m.Month - 1], Annual = r.AnnualTotal });

        var payload = new
        {
            currency = settings.Currency,
            year,
            focusMonth = m.Month,
            monthSummary = m,
            annualSummary = snap.Annual,
            incomes,
            topFixed,
            topVariable = topVar,
            transferRules = rules,
            monthlyTrend = snap.Months.Select(x => new { x.Month, x.TotalIncome, x.TotalFixed, x.TotalVariable, x.NetSavings })
        };
        return JsonSerializer.Serialize(payload);
    }
}
