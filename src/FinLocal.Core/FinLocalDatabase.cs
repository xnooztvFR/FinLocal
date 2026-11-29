using System.Globalization;
using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace FinLocal.Core;

public sealed class FinLocalDatabase
{
    public string DbPath { get; }
    private readonly string _connectionString;

    public FinLocalDatabase(string dbPath)
    {
        DbPath = dbPath;
        var dir = Path.GetDirectoryName(dbPath);
        if (!string.IsNullOrWhiteSpace(dir))
            Directory.CreateDirectory(dir);

        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = dbPath,
            Mode = SqliteOpenMode.ReadWriteCreate,
            Cache = SqliteCacheMode.Shared
        }.ToString();

        EnsureSchema();
    }

    public static string GetDefaultDbPath()
    {
        var baseDir = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        return Path.Combine(baseDir, "FinLocal", "finlocal.db");
    }

    private SqliteConnection Open()
    {
        var conn = new SqliteConnection(_connectionString);
        conn.Open();
        using var pragma = conn.CreateCommand();
        pragma.CommandText = "PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;";
        pragma.ExecuteNonQuery();
        return conn;
    }

    private void EnsureSchema()
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            CREATE TABLE IF NOT EXISTS categories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                section INTEGER NOT NULL,
                group_name TEXT NOT NULL DEFAULT '',
                sort_order INTEGER NOT NULL DEFAULT 0,
                monthly_budget REAL NOT NULL DEFAULT 0,
                default_monthly_amount REAL NOT NULL DEFAULT 0,
                color TEXT NOT NULL DEFAULT '#10B981',
                is_archived INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS installment_plans (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
                monthly_amount REAL NOT NULL,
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
                amount REAL NOT NULL,
                label TEXT NOT NULL DEFAULT '',
                is_monthly_base INTEGER NOT NULL DEFAULT 0,
                source TEXT NOT NULL DEFAULT 'Manual',
                installment_plan_id INTEGER NULL REFERENCES installment_plans(id) ON DELETE CASCADE,
                external_hash TEXT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_tx_year_month ON transactions(year, month);
            CREATE INDEX IF NOT EXISTS idx_tx_category ON transactions(category_id);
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

        for (var i = 0; i < defaults.Length; i++)
        {
            var d = defaults[i];
            UpsertCategory(new CategoryRecord(0, d.Name, d.Section, d.Group, (i + 1) * 10, 0, 0, d.Color, false));
        }
    }

    public void ClearAllBudgetData()
    {
        using var conn = Open();
        using var tx = conn.BeginTransaction();
        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = """
            DELETE FROM transfer_rule_items;
            DELETE FROM transfer_rules;
            DELETE FROM transactions;
            DELETE FROM installment_plans;
            DELETE FROM categories;
            """;
        cmd.ExecuteNonQuery();
        tx.Commit();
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

        return new AppSettings(
            Theme: Str("theme", def.Theme),
            Currency: Str("currency", def.Currency),
            ActiveYear: Int("active_year", def.ActiveYear),
            OllamaUrl: Str("ollama_url", def.OllamaUrl),
            OllamaModel: Str("ollama_model", def.OllamaModel),
            AiEnabled: Bool("ai_enabled", def.AiEnabled),
            AutoCheckUpdates: Bool("auto_check_updates", def.AutoCheckUpdates),
            Onboarded: Bool("onboarded", def.Onboarded),
            DisplayName: Str("display_name", def.DisplayName));
    }

    public void SaveSettings(AppSettings settings)
    {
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

        Put("theme", settings.Theme);
        Put("currency", settings.Currency);
        Put("active_year", settings.ActiveYear.ToString(CultureInfo.InvariantCulture));
        Put("ollama_url", settings.OllamaUrl);
        Put("ollama_model", settings.OllamaModel);
        Put("ai_enabled", settings.AiEnabled.ToString());
        Put("auto_check_updates", settings.AutoCheckUpdates.ToString());
        Put("onboarded", settings.Onboarded.ToString());
        Put("display_name", settings.DisplayName);

        tx.Commit();
    }

    // ---- Categories ----

    public List<CategoryRecord> GetCategories(bool includeArchived = false)
    {
        var list = new List<CategoryRecord>();
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = includeArchived
            ? "SELECT id, name, section, group_name, sort_order, monthly_budget, default_monthly_amount, color, is_archived FROM categories ORDER BY section, sort_order, id"
            : "SELECT id, name, section, group_name, sort_order, monthly_budget, default_monthly_amount, color, is_archived FROM categories WHERE is_archived = 0 ORDER BY section, sort_order, id";
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            list.Add(new CategoryRecord(
                Id: r.GetInt64(0),
                Name: r.GetString(1),
                Section: (CategorySection)r.GetInt32(2),
                GroupName: r.GetString(3),
                SortOrder: r.GetInt32(4),
                MonthlyBudget: Convert.ToDecimal(r.GetDouble(5)),
                DefaultMonthlyAmount: Convert.ToDecimal(r.GetDouble(6)),
                Color: r.GetString(7),
                IsArchived: r.GetInt32(8) != 0));
        }
        return list;
    }

    public CategoryRecord UpsertCategory(CategoryRecord cat)
    {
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
                INSERT INTO categories(name, section, group_name, sort_order, monthly_budget, default_monthly_amount, color, is_archived)
                VALUES($n, $s, $g, $o, $b, $d, $c, $a);
                SELECT last_insert_rowid();
                """;
            cmd.Parameters.AddWithValue("$n", cat.Name.Trim());
            cmd.Parameters.AddWithValue("$s", (int)cat.Section);
            cmd.Parameters.AddWithValue("$g", cat.GroupName.Trim());
            cmd.Parameters.AddWithValue("$o", sortOrder);
            cmd.Parameters.AddWithValue("$b", (double)cat.MonthlyBudget);
            cmd.Parameters.AddWithValue("$d", (double)cat.DefaultMonthlyAmount);
            cmd.Parameters.AddWithValue("$c", string.IsNullOrWhiteSpace(cat.Color) ? "#64748B" : cat.Color);
            cmd.Parameters.AddWithValue("$a", cat.IsArchived ? 1 : 0);
            var id = Convert.ToInt64(cmd.ExecuteScalar());
            return cat with { Id = id, SortOrder = sortOrder };
        }
        else
        {
            using var cmd = conn.CreateCommand();
            cmd.CommandText = """
                UPDATE categories
                SET name = $n, section = $s, group_name = $g, sort_order = $o,
                    monthly_budget = $b, default_monthly_amount = $d, color = $c, is_archived = $a
                WHERE id = $id
                """;
            cmd.Parameters.AddWithValue("$id", cat.Id);
            cmd.Parameters.AddWithValue("$n", cat.Name.Trim());
            cmd.Parameters.AddWithValue("$s", (int)cat.Section);
            cmd.Parameters.AddWithValue("$g", cat.GroupName.Trim());
            cmd.Parameters.AddWithValue("$o", cat.SortOrder);
            cmd.Parameters.AddWithValue("$b", (double)cat.MonthlyBudget);
            cmd.Parameters.AddWithValue("$d", (double)cat.DefaultMonthlyAmount);
            cmd.Parameters.AddWithValue("$c", string.IsNullOrWhiteSpace(cat.Color) ? "#64748B" : cat.Color);
            cmd.Parameters.AddWithValue("$a", cat.IsArchived ? 1 : 0);
            cmd.ExecuteNonQuery();
            return cat;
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

    public List<TransactionRecord> GetTransactions(int year, int? month = null, long? categoryId = null)
    {
        var list = new List<TransactionRecord>();
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        var sql = """
            SELECT id, tx_date, year, month, category_id, amount, label, is_monthly_base, source, installment_plan_id, external_hash
            FROM transactions
            WHERE year = $y
            """;
        cmd.Parameters.AddWithValue("$y", year);
        if (month.HasValue)
        {
            sql += " AND month = $m";
            cmd.Parameters.AddWithValue("$m", month.Value);
        }
        if (categoryId.HasValue)
        {
            sql += " AND category_id = $c";
            cmd.Parameters.AddWithValue("$c", categoryId.Value);
        }
        sql += " ORDER BY tx_date DESC, id DESC";
        cmd.CommandText = sql;

        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            list.Add(new TransactionRecord(
                Id: r.GetInt64(0),
                Date: r.GetString(1),
                Year: r.GetInt32(2),
                Month: r.GetInt32(3),
                CategoryId: r.GetInt64(4),
                Amount: Math.Round(Convert.ToDecimal(r.GetDouble(5)), 2),
                Label: r.GetString(6),
                IsMonthlyBase: r.GetInt32(7) != 0,
                Source: r.GetString(8),
                InstallmentPlanId: r.IsDBNull(9) ? null : r.GetInt64(9),
                ExternalHash: r.IsDBNull(10) ? null : r.GetString(10)));
        }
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
        if (!DateOnly.TryParseExact(tx.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d))
            d = new DateOnly(tx.Year > 0 ? tx.Year : DateTime.Today.Year, Math.Clamp(tx.Month > 0 ? tx.Month : DateTime.Today.Month, 1, 12), 1);

        var year = d.Year;
        var month = d.Month;
        var dateStr = d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            INSERT INTO transactions(tx_date, year, month, category_id, amount, label, is_monthly_base, source, installment_plan_id, external_hash)
            VALUES($d, $y, $m, $c, $a, $l, $b, $s, $ip, $eh);
            SELECT last_insert_rowid();
            """;
        cmd.Parameters.AddWithValue("$d", dateStr);
        cmd.Parameters.AddWithValue("$y", year);
        cmd.Parameters.AddWithValue("$m", month);
        cmd.Parameters.AddWithValue("$c", tx.CategoryId);
        cmd.Parameters.AddWithValue("$a", (double)Math.Round(tx.Amount, 2));
        cmd.Parameters.AddWithValue("$l", tx.Label.Trim());
        cmd.Parameters.AddWithValue("$b", tx.IsMonthlyBase ? 1 : 0);
        cmd.Parameters.AddWithValue("$s", string.IsNullOrWhiteSpace(tx.Source) ? "Manual" : tx.Source);
        cmd.Parameters.AddWithValue("$ip", tx.InstallmentPlanId.HasValue ? tx.InstallmentPlanId.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$eh", string.IsNullOrWhiteSpace(tx.ExternalHash) ? DBNull.Value : tx.ExternalHash);
        var id = Convert.ToInt64(cmd.ExecuteScalar());
        return tx with { Id = id, Date = dateStr, Year = year, Month = month, Amount = Math.Round(tx.Amount, 2) };
    }

    public void UpdateTransaction(TransactionRecord tx)
    {
        if (!DateOnly.TryParseExact(tx.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d))
            d = new DateOnly(tx.Year, Math.Clamp(tx.Month, 1, 12), 1);

        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            UPDATE transactions
            SET tx_date = $d, year = $y, month = $m, category_id = $c, amount = $a, label = $l
            WHERE id = $id
            """;
        cmd.Parameters.AddWithValue("$id", tx.Id);
        cmd.Parameters.AddWithValue("$d", d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
        cmd.Parameters.AddWithValue("$y", d.Year);
        cmd.Parameters.AddWithValue("$m", d.Month);
        cmd.Parameters.AddWithValue("$c", tx.CategoryId);
        cmd.Parameters.AddWithValue("$a", (double)Math.Round(tx.Amount, 2));
        cmd.Parameters.AddWithValue("$l", tx.Label.Trim());
        cmd.ExecuteNonQuery();
    }

    public void DeleteTransaction(long id)
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "DELETE FROM transactions WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        cmd.ExecuteNonQuery();
    }

    /// <summary>
    /// Sets the exact visible monthly total for (categoryId, year, month) — Excel-style cell edit.
    /// Keeps any detailed dated transactions intact by adjusting or replacing the monthly base row.
    /// </summary>
    public void SetMonthlyCellTotal(long categoryId, int year, int month, decimal targetTotal, string source = "Manual", string? note = null)
    {
        month = Math.Clamp(month, 1, 12);
        targetTotal = Math.Round(targetTotal, 2);

        using var conn = Open();
        using var tx = conn.BeginTransaction();

        // Sum existing non-base (detailed) transactions in this cell
        decimal detailedSum = 0;
        using (var sumCmd = conn.CreateCommand())
        {
            sumCmd.Transaction = tx;
            sumCmd.CommandText = """
                SELECT COALESCE(SUM(amount), 0)
                FROM transactions
                WHERE category_id = $c AND year = $y AND month = $m AND is_monthly_base = 0
                """;
            sumCmd.Parameters.AddWithValue("$c", categoryId);
            sumCmd.Parameters.AddWithValue("$y", year);
            sumCmd.Parameters.AddWithValue("$m", month);
            detailedSum = Math.Round(Convert.ToDecimal(sumCmd.ExecuteScalar()), 2);
        }

        // Remove any previous monthly base row(s)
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

        var delta = Math.Round(targetTotal - detailedSum, 2);
        if (delta != 0)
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
            insCmd.Parameters.AddWithValue("$a", (double)delta);
            insCmd.Parameters.AddWithValue("$l", note ?? "Montant mensuel");
            insCmd.Parameters.AddWithValue("$s", source);
            insCmd.ExecuteNonQuery();
        }

        tx.Commit();
    }

    /// <summary>
    /// Copies all Income and Fixed monthly totals from (fromYear, fromMonth) to (toYear, toMonth) for empty target cells.
    /// </summary>
    public int CopyFixedAndIncomeToMonth(int fromYear, int fromMonth, int toYear, int toMonth, bool overwrite = false)
    {
        var snap = GetYearSnapshot(fromYear);
        var toSnap = fromYear == toYear ? snap : GetYearSnapshot(toYear);
        var copied = 0;

        foreach (var row in snap.Rows)
        {
            if (row.Category.Section == CategorySection.Variable) continue;
            var srcAmount = row.Months[fromMonth - 1].Total;
            if (srcAmount == 0) continue;

            var targetRow = toSnap.Rows.FirstOrDefault(r => r.Category.Id == row.Category.Id);
            var existing = targetRow?.Months[toMonth - 1].Total ?? 0;
            if (!overwrite && existing != 0) continue;

            SetMonthlyCellTotal(row.Category.Id, toYear, toMonth, srcAmount, "Recurring", "Reconduit du mois précédent");
            copied++;
        }

        return copied;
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
            cmd.Parameters.AddWithValue("$n", rule.Name.Trim());
            cmd.Parameters.AddWithValue("$d", rule.Description.Trim());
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
            cmd.Parameters.AddWithValue("$n", rule.Name.Trim());
            cmd.Parameters.AddWithValue("$d", rule.Description.Trim());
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

        foreach (var item in rule.Items.DistinctBy(i => i.CategoryId))
        {
            using var ins = conn.CreateCommand();
            ins.Transaction = tx;
            ins.CommandText = "INSERT INTO transfer_rule_items(rule_id, category_id, sign) VALUES($r, $c, $s)";
            ins.Parameters.AddWithValue("$r", id);
            ins.Parameters.AddWithValue("$c", item.CategoryId);
            ins.Parameters.AddWithValue("$s", item.Sign >= 0 ? 1 : -1);
            ins.ExecuteNonQuery();
        }

        tx.Commit();
        return rule with { Id = id };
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
                MonthlyAmount: Math.Round(Convert.ToDecimal(r.GetDouble(3)), 2),
                StartYear: r.GetInt32(4),
                StartMonth: r.GetInt32(5),
                TotalMonths: r.GetInt32(6),
                Note: r.GetString(7)));
        }
        return list;
    }

    public InstallmentPlanRecord CreateInstallmentPlan(InstallmentPlanRecord plan)
    {
        var totalMonths = Math.Clamp(plan.TotalMonths, 1, 120);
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
            cmd.Parameters.AddWithValue("$n", plan.Name.Trim());
            cmd.Parameters.AddWithValue("$c", plan.CategoryId);
            cmd.Parameters.AddWithValue("$a", (double)Math.Round(plan.MonthlyAmount, 2));
            cmd.Parameters.AddWithValue("$sy", plan.StartYear);
            cmd.Parameters.AddWithValue("$sm", startMonth);
            cmd.Parameters.AddWithValue("$tm", totalMonths);
            cmd.Parameters.AddWithValue("$nt", plan.Note.Trim());
            id = Convert.ToInt64(cmd.ExecuteScalar());
        }

        // Materialize each monthly installment as a linked transaction
        var cur = new DateOnly(plan.StartYear, startMonth, 1);
        for (var i = 0; i < totalMonths; i++)
        {
            using var ins = conn.CreateCommand();
            ins.Transaction = tx;
            ins.CommandText = """
                INSERT INTO transactions(tx_date, year, month, category_id, amount, label, is_monthly_base, source, installment_plan_id)
                VALUES($d, $y, $m, $c, $a, $l, 0, 'Installment', $ip)
                """;
            ins.Parameters.AddWithValue("$d", cur.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
            ins.Parameters.AddWithValue("$y", cur.Year);
            ins.Parameters.AddWithValue("$m", cur.Month);
            ins.Parameters.AddWithValue("$c", plan.CategoryId);
            ins.Parameters.AddWithValue("$a", (double)Math.Round(plan.MonthlyAmount, 2));
            ins.Parameters.AddWithValue("$l", $"{plan.Name.Trim()} ({i + 1}/{totalMonths})");
            ins.Parameters.AddWithValue("$ip", id);
            ins.ExecuteNonQuery();
            cur = cur.AddMonths(1);
        }

        tx.Commit();
        return plan with { Id = id, StartMonth = startMonth, TotalMonths = totalMonths };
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
        var categories = GetCategories(includeArchived: false);
        var rules = GetTransferRules().Where(r => r.IsActive).ToList();
        var installments = GetInstallmentPlans();
        var txs = GetTransactions(year);

        var cellMap = new Dictionary<(long CategoryId, int Month), (decimal Total, int Count, bool Detailed)>();
        foreach (var t in txs)
        {
            var key = (t.CategoryId, t.Month);
            cellMap.TryGetValue(key, out var cur);
            cellMap[key] = (
                Total: Math.Round(cur.Total + t.Amount, 2),
                Count: cur.Count + 1,
                Detailed: cur.Detailed || !t.IsMonthlyBase
            );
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

            for (var m = 1; m <= 12; m++)
            {
                cellMap.TryGetValue((cat.Id, m), out var c);
                cells[m - 1] = new CategoryMonthlyCell(c.Total, c.Count, c.Detailed);
                rawMonths[m - 1] = c.Total;
                annual += c.Total;

                switch (cat.Section)
                {
                    case CategorySection.Income: incomeByMonth[m - 1] += c.Total; break;
                    case CategorySection.Fixed: fixedByMonth[m - 1] += c.Total; break;
                    case CategorySection.Variable: varByMonth[m - 1] += c.Total; break;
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
            AvailableYears: GetAvailableYears(year),
            Categories: categories,
            Rows: rows,
            TransferRules: ruleRows,
            Months: monthSummaries,
            Annual: annualSummary,
            Installments: installments);
    }

    public string BuildCompactAiContext(int year, int focusMonth)
    {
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
