using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;

namespace FinLocal.Core;

/// <summary>
/// Fonctionnalités FinLocal v1.0 :
/// Multi-comptes &amp; Patrimoine net, Smart Rules d'auto-catégorisation, Splits &amp; Remboursements liés,
/// Enveloppes Rollover, Tags transversaux, Pièces jointes locales, Réorganisation Drag &amp; Drop,
/// Comparateur multi-années &amp; Heatmap.
/// </summary>
public sealed partial class FinLocalDatabase
{
    public const long MaxAttachmentBytes = 15L * 1024 * 1024; // 15 Mo

    private static readonly HashSet<string> AllowedAttachmentExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".txt"
    };

    private static readonly string[] TagPalette =
    [
        "#4F46E5", "#7C3AED", "#0284C7", "#059669", "#0D9488", "#E11D48", "#6366F1", "#475569"
    ];

    public string AttachmentsDirectory =>
        Path.Combine(Path.GetDirectoryName(Path.GetFullPath(DbPath)) ?? ".", "attachments");

    private static void EnsureV1Schema(SqliteConnection conn)
    {
        if (!ColumnExists(conn, "categories", "rollover_enabled"))
        {
            using var alter = conn.CreateCommand();
            alter.CommandText = "ALTER TABLE categories ADD COLUMN rollover_enabled INTEGER NOT NULL DEFAULT 0";
            alter.ExecuteNonQuery();
        }
        if (!ColumnExists(conn, "transactions", "account_id"))
        {
            using var alter = conn.CreateCommand();
            alter.CommandText = "ALTER TABLE transactions ADD COLUMN account_id INTEGER NULL";
            alter.ExecuteNonQuery();
        }
        if (!ColumnExists(conn, "transactions", "is_internal_transfer"))
        {
            using var alter = conn.CreateCommand();
            alter.CommandText = "ALTER TABLE transactions ADD COLUMN is_internal_transfer INTEGER NOT NULL DEFAULT 0";
            alter.ExecuteNonQuery();
        }
        if (!ColumnExists(conn, "transactions", "linked_transaction_id"))
        {
            using var alter = conn.CreateCommand();
            alter.CommandText = "ALTER TABLE transactions ADD COLUMN linked_transaction_id INTEGER NULL";
            alter.ExecuteNonQuery();
        }

        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            CREATE TABLE IF NOT EXISTS accounts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                type TEXT NOT NULL DEFAULT 'checking',
                initial_balance INTEGER NOT NULL DEFAULT 0,
                color TEXT NOT NULL DEFAULT '#4F46E5',
                icon TEXT NOT NULL DEFAULT '🏦',
                is_archived INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS categorization_rules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                pattern TEXT NOT NULL,
                category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
                clean_label TEXT NOT NULL DEFAULT '',
                tag TEXT NOT NULL DEFAULT '',
                is_income INTEGER NOT NULL DEFAULT 0,
                hit_count INTEGER NOT NULL DEFAULT 0,
                is_active INTEGER NOT NULL DEFAULT 1
            );
            CREATE UNIQUE INDEX IF NOT EXISTS idx_catrules_pat_inc ON categorization_rules(LOWER(pattern), is_income);

            CREATE TABLE IF NOT EXISTS transaction_splits (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
                category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
                amount INTEGER NOT NULL,
                label TEXT NOT NULL DEFAULT ''
            );
            CREATE INDEX IF NOT EXISTS idx_splits_tx ON transaction_splits(transaction_id);

            CREATE TABLE IF NOT EXISTS tags (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL COLLATE NOCASE UNIQUE,
                color TEXT NOT NULL DEFAULT '#4F46E5'
            );

            CREATE TABLE IF NOT EXISTS transaction_tags (
                transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
                tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
                PRIMARY KEY (transaction_id, tag_id)
            );
            CREATE INDEX IF NOT EXISTS idx_txtags_tag ON transaction_tags(tag_id);

            CREATE TABLE IF NOT EXISTS attachments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
                file_name TEXT NOT NULL,
                stored_name TEXT NOT NULL,
                mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
                size_bytes INTEGER NOT NULL DEFAULT 0,
                warranty_until TEXT NULL,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_attachments_tx ON attachments(transaction_id);
            CREATE INDEX IF NOT EXISTS idx_tx_account ON transactions(account_id) WHERE account_id IS NOT NULL;
            CREATE INDEX IF NOT EXISTS idx_tx_linked ON transactions(linked_transaction_id) WHERE linked_transaction_id IS NOT NULL;
            """;
        cmd.ExecuteNonQuery();
    }

    // ---- Hydratation Tags / Splits / Attachments sur GetTransactions ----

    private static void HydrateTransactionExtras(SqliteConnection conn, List<TransactionRecord> list)
    {
        var ids = list.Select(t => t.Id).ToList();
        var idClause = string.Join(",", ids);

        var tagsByTx = new Dictionary<long, List<string>>();
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = $"""
                SELECT tt.transaction_id, tg.name
                FROM transaction_tags tt
                INNER JOIN tags tg ON tg.id = tt.tag_id
                WHERE tt.transaction_id IN ({idClause})
                ORDER BY tg.name
                """;
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                var tid = r.GetInt64(0);
                if (!tagsByTx.TryGetValue(tid, out var l)) { l = []; tagsByTx[tid] = l; }
                l.Add(r.GetString(1));
            }
        }

        var splitsByTx = new Dictionary<long, List<TransactionSplitRecord>>();
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = $"""
                SELECT id, transaction_id, category_id, amount, label
                FROM transaction_splits
                WHERE transaction_id IN ({idClause})
                ORDER BY id
                """;
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                var tid = r.GetInt64(1);
                if (!splitsByTx.TryGetValue(tid, out var l)) { l = []; splitsByTx[tid] = l; }
                l.Add(new TransactionSplitRecord(r.GetInt64(0), tid, r.GetInt64(2), ReadMoney(r, 3), r.GetString(4)));
            }
        }

        var attCountByTx = new Dictionary<long, int>();
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = $"SELECT transaction_id, COUNT(1) FROM attachments WHERE transaction_id IN ({idClause}) GROUP BY transaction_id";
            using var r = cmd.ExecuteReader();
            while (r.Read())
                attCountByTx[r.GetInt64(0)] = r.GetInt32(1);
        }

        for (var i = 0; i < list.Count; i++)
        {
            var t = list[i];
            tagsByTx.TryGetValue(t.Id, out var tg);
            splitsByTx.TryGetValue(t.Id, out var sp);
            attCountByTx.TryGetValue(t.Id, out var ac);
            if (tg is not null || sp is not null || ac > 0)
                list[i] = t with { Tags = tg, Splits = sp, AttachmentCount = ac };
        }
    }

    // ---- #01 Multi-comptes & Patrimoine Net ----

    public List<AccountRecord> GetAccounts(bool includeArchived = false)
    {
        var accounts = new List<AccountRecord>();
        using var conn = Open();

        var todayIso = DateOnly.FromDateTime(DateTime.Today).ToString("yyyy-MM-dd", Inv);
        var deltaByAcc = new Dictionary<long, long>();
        using (var sumCmd = conn.CreateCommand())
        {
            // Somme signée des opérations échues (<= aujourd'hui) liées à chaque compte (revenus & remboursements +, dépenses -)
            sumCmd.CommandText = """
                SELECT t.account_id,
                       SUM(CASE WHEN c.section = 0 OR t.linked_transaction_id IS NOT NULL THEN t.amount ELSE -t.amount END)
                FROM transactions t
                INNER JOIN categories c ON c.id = t.category_id
                WHERE t.account_id IS NOT NULL AND t.tx_date <= $today
                GROUP BY t.account_id
                """;
            sumCmd.Parameters.AddWithValue("$today", todayIso);
            using var r = sumCmd.ExecuteReader();
            while (r.Read())
                deltaByAcc[r.GetInt64(0)] = r.IsDBNull(1) ? 0L : r.GetInt64(1);
        }

        using var cmd = conn.CreateCommand();
        cmd.CommandText = includeArchived
            ? "SELECT id, name, type, initial_balance, color, icon, is_archived, sort_order FROM accounts ORDER BY sort_order, id"
            : "SELECT id, name, type, initial_balance, color, icon, is_archived, sort_order FROM accounts WHERE is_archived = 0 ORDER BY sort_order, id";
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            var id = reader.GetInt64(0);
            var initCents = reader.GetInt64(3);
            var deltaCents = deltaByAcc.GetValueOrDefault(id, 0L);
            accounts.Add(new AccountRecord(
                Id: id,
                Name: reader.GetString(1),
                Type: reader.GetString(2),
                InitialBalance: FromCents(initCents),
                Color: reader.GetString(4),
                Icon: reader.GetString(5),
                IsArchived: reader.GetInt32(6) != 0,
                SortOrder: reader.GetInt32(7),
                CurrentBalance: FromCents(initCents + deltaCents)));
        }
        return accounts;
    }

    public AccountRecord UpsertAccount(AccountRecord acc)
    {
        var name = SanitizeText(acc.Name, 100);
        if (string.IsNullOrWhiteSpace(name))
            throw new InvalidOperationException("Donnez un nom au compte.");
        var type = acc.Type is "checking" or "joint" or "savings" or "investment" or "cash" or "loan" ? acc.Type : "checking";
        var color = SanitizeHexColor(acc.Color, "#4F46E5");
        var icon = SanitizeText(string.IsNullOrWhiteSpace(acc.Icon) ? "🏦" : acc.Icon, 16);

        using var conn = Open();
        using var cmd = conn.CreateCommand();
        if (acc.Id <= 0)
        {
            cmd.CommandText = """
                INSERT INTO accounts(name, type, initial_balance, color, icon, is_archived, sort_order)
                VALUES($n, $t, $b, $c, $i, $a, COALESCE((SELECT MAX(sort_order) FROM accounts), 0) + 10);
                SELECT last_insert_rowid();
                """;
        }
        else
        {
            cmd.CommandText = """
                UPDATE accounts SET name = $n, type = $t, initial_balance = $b, color = $c, icon = $i, is_archived = $a
                WHERE id = $id;
                SELECT $id;
                """;
            cmd.Parameters.AddWithValue("$id", acc.Id);
        }
        cmd.Parameters.AddWithValue("$n", name);
        cmd.Parameters.AddWithValue("$t", type);
        cmd.Parameters.AddWithValue("$b", ToCents(acc.InitialBalance));
        cmd.Parameters.AddWithValue("$c", color);
        cmd.Parameters.AddWithValue("$i", icon);
        cmd.Parameters.AddWithValue("$a", acc.IsArchived ? 1 : 0);
        var id = Convert.ToInt64(cmd.ExecuteScalar());
        return GetAccounts(includeArchived: true).FirstOrDefault(x => x.Id == id)
            ?? throw new InvalidOperationException("Compte introuvable.");
    }

    public void DeleteAccount(long id)
    {
        using var conn = Open();
        using var tx = conn.BeginTransaction();
        using (var clear = conn.CreateCommand())
        {
            clear.Transaction = tx;
            clear.CommandText = "UPDATE transactions SET account_id = NULL WHERE account_id = $id";
            clear.Parameters.AddWithValue("$id", id);
            clear.ExecuteNonQuery();
        }
        using (var del = conn.CreateCommand())
        {
            del.Transaction = tx;
            del.CommandText = "DELETE FROM accounts WHERE id = $id";
            del.Parameters.AddWithValue("$id", id);
            del.ExecuteNonQuery();
        }
        tx.Commit();
    }

    /// <summary>Crée un virement interne entre deux comptes : ajuste les deux soldes mais reste 100 % neutre dans le budget.</summary>
    public void AddInternalTransfer(long fromAccountId, long toAccountId, decimal amount, string dateIso, string label)
    {
        if (fromAccountId <= 0 || toAccountId <= 0 || fromAccountId == toAccountId)
            throw new InvalidOperationException("Choisissez deux comptes différents.");
        if (amount <= 0)
            throw new InvalidOperationException("Le montant du virement doit être supérieur à zéro.");

        var cats = GetCategories();
        var incomeCat = cats.FirstOrDefault(c => c.Section == CategorySection.Income)?.Id
                        ?? throw new InvalidOperationException("Créez au moins une catégorie de revenus.");
        var expenseCat = cats.FirstOrDefault(c => c.Section != CategorySection.Income)?.Id
                         ?? throw new InvalidOperationException("Créez au moins une catégorie de dépenses.");

        if (!DateOnly.TryParseExact(dateIso, "yyyy-MM-dd", Inv, DateTimeStyles.None, out var d))
            d = DateOnly.FromDateTime(DateTime.Today);

        var dStr = d.ToString("yyyy-MM-dd", Inv);
        var cleanLabel = string.IsNullOrWhiteSpace(label) ? "Virement interne" : SanitizeText(label, 200);

        AddTransactionsBatch([
            new TransactionRecord(0, dStr, d.Year, d.Month, expenseCat, amount, cleanLabel, false, "Transfer", null, null, AccountId: fromAccountId, IsInternalTransfer: true),
            new TransactionRecord(0, dStr, d.Year, d.Month, incomeCat, amount, cleanLabel, false, "Transfer", null, null, AccountId: toAccountId, IsInternalTransfer: true),
        ]);
    }

    public List<NetWorthPoint> GetNetWorthHistory(int year)
    {
        var accounts = GetAccounts(includeArchived: false);
        var points = new List<NetWorthPoint>(12);
        if (accounts.Count == 0)
        {
            // Repli : patrimoine cumulé basé sur l'épargne nette de l'année si aucun compte déclaré
            var snap = GetYearSnapshot(year);
            decimal acc = 0;
            for (var m = 1; m <= 12; m++)
            {
                acc += snap.Months[m - 1].NetSavings;
                points.Add(new NetWorthPoint(m, Math.Max(0, acc), acc < 0 ? Math.Abs(acc) : 0, Math.Round(acc, 2)));
            }
            return points;
        }

        // Récupérer tous les flux par (account_id, year, month) jusqu'à fin `year`
        var priorByAcc = new Dictionary<long, long>();
        var monthlyByAcc = new Dictionary<(long AccId, int Month), long>();

        using (var conn = Open())
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT t.account_id, t.year, t.month,
                       SUM(CASE WHEN c.section = 0 THEN t.amount ELSE -t.amount END)
                FROM transactions t
                INNER JOIN categories c ON c.id = t.category_id
                WHERE t.account_id IS NOT NULL AND t.year <= $y
                GROUP BY t.account_id, t.year, t.month
                """;
            cmd.Parameters.AddWithValue("$y", year);
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                var accId = r.GetInt64(0);
                var y = r.GetInt32(1);
                var m = r.GetInt32(2);
                var cents = r.IsDBNull(3) ? 0L : r.GetInt64(3);
                if (y < year) priorByAcc[accId] = priorByAcc.GetValueOrDefault(accId) + cents;
                else monthlyByAcc[(accId, m)] = monthlyByAcc.GetValueOrDefault((accId, m)) + cents;
            }
        }

        var running = accounts.ToDictionary(a => a.Id, a => ToCents(a.InitialBalance) + priorByAcc.GetValueOrDefault(a.Id));
        var isLoan = accounts.ToDictionary(a => a.Id, a => a.Type == "loan");

        for (var m = 1; m <= 12; m++)
        {
            long assets = 0, liabilities = 0;
            foreach (var a in accounts)
            {
                running[a.Id] += monthlyByAcc.GetValueOrDefault((a.Id, m));
                var bal = running[a.Id];
                if (isLoan[a.Id] || bal < 0) liabilities += Math.Abs(bal);
                else assets += bal;
            }
            points.Add(new NetWorthPoint(m, FromCents(assets), FromCents(liabilities), FromCents(assets - liabilities)));
        }
        return points;
    }

    // ---- #02 Moteur de règles d'auto-catégorisation apprises (Smart Rules) ----

    public List<CategorizationRuleRecord> GetCategorizationRules()
    {
        var list = new List<CategorizationRuleRecord>();
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT id, pattern, category_id, clean_label, tag, is_income, hit_count, is_active FROM categorization_rules ORDER BY hit_count DESC, id DESC";
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            list.Add(new CategorizationRuleRecord(
                r.GetInt64(0), r.GetString(1), r.GetInt64(2), r.GetString(3),
                r.GetString(4), r.GetInt32(5) != 0, r.GetInt32(6), r.GetInt32(7) != 0));
        }
        return list;
    }

    public CategorizationRuleRecord UpsertCategorizationRule(CategorizationRuleRecord rule)
    {
        var pattern = SanitizeText(rule.Pattern, 120);
        if (string.IsNullOrWhiteSpace(pattern) || pattern.Length < 2)
            throw new InvalidOperationException("Le motif doit contenir au moins 2 caractères.");
        if (rule.CategoryId <= 0)
            throw new InvalidOperationException("Choisissez une catégorie.");

        using var conn = Open();
        using var cmd = conn.CreateCommand();
        if (rule.Id <= 0)
        {
            cmd.CommandText = """
                INSERT INTO categorization_rules(pattern, category_id, clean_label, tag, is_income, hit_count, is_active)
                VALUES($p, $c, $cl, $tg, $inc, $h, $act)
                ON CONFLICT(LOWER(pattern), is_income) DO UPDATE SET
                    category_id = excluded.category_id,
                    clean_label = CASE WHEN excluded.clean_label <> '' THEN excluded.clean_label ELSE categorization_rules.clean_label END,
                    tag = CASE WHEN excluded.tag <> '' THEN excluded.tag ELSE categorization_rules.tag END,
                    hit_count = categorization_rules.hit_count + 1,
                    is_active = excluded.is_active;
                SELECT id FROM categorization_rules WHERE LOWER(pattern) = LOWER($p) AND is_income = $inc;
                """;
        }
        else
        {
            cmd.CommandText = """
                UPDATE categorization_rules
                SET pattern = $p, category_id = $c, clean_label = $cl, tag = $tg, is_income = $inc, is_active = $act
                WHERE id = $id;
                SELECT $id;
                """;
            cmd.Parameters.AddWithValue("$id", rule.Id);
        }
        cmd.Parameters.AddWithValue("$p", pattern);
        cmd.Parameters.AddWithValue("$c", rule.CategoryId);
        cmd.Parameters.AddWithValue("$cl", SanitizeText(rule.CleanLabel, 120));
        cmd.Parameters.AddWithValue("$tg", SanitizeText(rule.Tag.TrimStart('#'), 40));
        cmd.Parameters.AddWithValue("$inc", rule.IsIncome ? 1 : 0);
        cmd.Parameters.AddWithValue("$h", Math.Max(0, rule.HitCount));
        cmd.Parameters.AddWithValue("$act", rule.IsActive ? 1 : 0);
        long id;
        try
        {
            id = Convert.ToInt64(cmd.ExecuteScalar());
        }
        catch (SqliteException ex) when (ex.SqliteErrorCode == 19)
        {
            throw new InvalidOperationException($"Une règle existe déjà pour le motif « {pattern} ».");
        }
        return GetCategorizationRules().FirstOrDefault(x => x.Id == id)
            ?? throw new InvalidOperationException("Règle introuvable.");
    }

    public void DeleteCategorizationRule(long id)
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "DELETE FROM categorization_rules WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        cmd.ExecuteNonQuery();
    }

    public void LearnCategorizationRule(string rawLabel, long categoryId, bool isIncome, string? tag = null)
    {
        var key = ExtractMerchantPattern(rawLabel);
        if (string.IsNullOrWhiteSpace(key) || key.Length < 3 || categoryId <= 0) return;
        try
        {
            UpsertCategorizationRule(new CategorizationRuleRecord(0, key, categoryId, "", tag ?? "", isIncome, 1, true));
        }
        catch { /* ne bloque jamais l'import */ }
    }

    public static string ExtractMerchantPattern(string label)
    {
        var norm = BudgetExcelService.Normalize(label).ToUpperInvariant();
        norm = BankPrefixRegex().Replace(norm, " ");
        norm = BankNoiseRegex().Replace(norm, " ");
        norm = MultiWsRegex().Replace(norm, " ").Trim();
        var words = norm.Split(' ', StringSplitOptions.RemoveEmptyEntries).Where(w => w.Length >= 2).Take(2).ToArray();
        return string.Join(" ", words);
    }

    public static CategorizationRuleRecord? MatchRule(string label, bool isIncome, List<CategorizationRuleRecord> rules)
    {
        if (rules.Count == 0) return null;
        var norm = BudgetExcelService.Normalize(label);
        foreach (var r in rules)
        {
            if (!r.IsActive || r.IsIncome != isIncome) continue;
            var pat = BudgetExcelService.Normalize(r.Pattern);
            if (pat.Length >= 2 && norm.Contains(pat, StringComparison.Ordinal))
                return r;
        }
        return null;
    }

    // ---- #04 Splits & Remboursements ----

    public void SetTransactionSplits(long transactionId, List<TransactionSplitRecord> splits)
    {
        using var conn = Open();
        using var tx = conn.BeginTransaction();
        SetTransactionSplitsInternal(conn, tx, transactionId, splits);
        tx.Commit();
    }

    private static void SetTransactionSplitsInternal(SqliteConnection conn, SqliteTransaction tx, long txId, List<TransactionSplitRecord> splits)
    {
        using (var del = conn.CreateCommand())
        {
            del.Transaction = tx;
            del.CommandText = "DELETE FROM transaction_splits WHERE transaction_id = $id";
            del.Parameters.AddWithValue("$id", txId);
            del.ExecuteNonQuery();
        }
        if (splits.Count == 0) return;

        using var ins = conn.CreateCommand();
        ins.Transaction = tx;
        ins.CommandText = "INSERT INTO transaction_splits(transaction_id, category_id, amount, label) VALUES($tid, $cid, $a, $l)";
        var pTid = ins.Parameters.Add("$tid", SqliteType.Integer);
        var pCid = ins.Parameters.Add("$cid", SqliteType.Integer);
        var pA = ins.Parameters.Add("$a", SqliteType.Integer);
        var pL = ins.Parameters.Add("$l", SqliteType.Text);
        pTid.Value = txId;
        ins.Prepare();

        foreach (var s in splits)
        {
            if (s.CategoryId <= 0 || s.Amount <= 0) continue;
            pCid.Value = s.CategoryId;
            pA.Value = ToCents(s.Amount);
            pL.Value = SanitizeText(s.Label, 120);
            ins.ExecuteNonQuery();
        }
    }

    // ---- #07 Tags transversaux ----

    private static void SetTransactionTagsInternal(SqliteConnection conn, SqliteTransaction tx, long txId, IEnumerable<string> rawTags)
    {
        using (var del = conn.CreateCommand())
        {
            del.Transaction = tx;
            del.CommandText = "DELETE FROM transaction_tags WHERE transaction_id = $id";
            del.Parameters.AddWithValue("$id", txId);
            del.ExecuteNonQuery();
        }

        var cleanTags = rawTags
            .Select(t => SanitizeText(t.TrimStart('#'), 40).ToLowerInvariant())
            .Where(t => t.Length > 0)
            .Distinct()
            .Take(10)
            .ToList();

        foreach (var tag in cleanTags)
        {
            var color = TagPalette[(uint)tag.GetHashCode() % (uint)TagPalette.Length];
            using (var insTag = conn.CreateCommand())
            {
                insTag.Transaction = tx;
                insTag.CommandText = "INSERT OR IGNORE INTO tags(name, color) VALUES($n, $c)";
                insTag.Parameters.AddWithValue("$n", tag);
                insTag.Parameters.AddWithValue("$c", color);
                insTag.ExecuteNonQuery();
            }
            long tagId;
            using (var getTag = conn.CreateCommand())
            {
                getTag.Transaction = tx;
                getTag.CommandText = "SELECT id FROM tags WHERE name = $n COLLATE NOCASE";
                getTag.Parameters.AddWithValue("$n", tag);
                tagId = Convert.ToInt64(getTag.ExecuteScalar());
            }
            using (var link = conn.CreateCommand())
            {
                link.Transaction = tx;
                link.CommandText = "INSERT OR IGNORE INTO transaction_tags(transaction_id, tag_id) VALUES($tid, $gid)";
                link.Parameters.AddWithValue("$tid", txId);
                link.Parameters.AddWithValue("$gid", tagId);
                link.ExecuteNonQuery();
            }
        }
    }

    public List<TagSummaryRecord> GetTagsSummary(int? year = null)
    {
        var list = new List<TagSummaryRecord>();
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        var yearFilter = year.HasValue ? "AND t.year = $y" : "";
        cmd.CommandText = $"""
            SELECT tg.id, tg.name, tg.color,
                   COUNT(DISTINCT t.id) AS cnt,
                   COALESCE(SUM(CASE WHEN c.section IN (1, 2) THEN t.amount ELSE 0 END), 0) AS exp,
                   COALESCE(SUM(CASE WHEN c.section = 0 THEN t.amount ELSE 0 END), 0) AS inc
            FROM tags tg
            LEFT JOIN transaction_tags tt ON tt.tag_id = tg.id
            LEFT JOIN transactions t ON t.id = tt.transaction_id AND t.is_internal_transfer = 0 {yearFilter}
            LEFT JOIN categories c ON c.id = t.category_id
            GROUP BY tg.id, tg.name, tg.color
            HAVING cnt > 0
            ORDER BY exp DESC, cnt DESC, tg.name
            """;
        if (year.HasValue) cmd.Parameters.AddWithValue("$y", year.Value);
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            list.Add(new TagSummaryRecord(
                r.GetInt64(0), r.GetString(1), r.GetString(2),
                r.GetInt32(3), ReadMoney(r, 4), ReadMoney(r, 5)));
        }
        return list;
    }

    // ---- #11 Actions par lot sur les opérations ----

    public int BatchUpdateTransactions(IReadOnlyList<long> ids, long? categoryId, string? addTag, long? accountId)
    {
        var validIds = ids.Where(x => x > 0).Distinct().ToList();
        if (validIds.Count == 0) return 0;

        using var conn = Open();
        using var tx = conn.BeginTransaction();
        var count = 0;

        if (categoryId is > 0)
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = $"UPDATE transactions SET category_id = $c WHERE is_monthly_base = 0 AND id IN ({string.Join(",", validIds)})";
            cmd.Parameters.AddWithValue("$c", categoryId.Value);
            count = Math.Max(count, cmd.ExecuteNonQuery());
        }
        if (accountId.HasValue)
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = $"UPDATE transactions SET account_id = $a WHERE is_monthly_base = 0 AND id IN ({string.Join(",", validIds)})";
            cmd.Parameters.AddWithValue("$a", accountId.Value > 0 ? accountId.Value : DBNull.Value);
            count = Math.Max(count, cmd.ExecuteNonQuery());
        }
        if (!string.IsNullOrWhiteSpace(addTag))
        {
            var clean = SanitizeText(addTag.TrimStart('#'), 40).ToLowerInvariant();
            if (clean.Length > 0)
            {
                var color = TagPalette[(uint)clean.GetHashCode() % (uint)TagPalette.Length];
                using (var ins = conn.CreateCommand())
                {
                    ins.Transaction = tx;
                    ins.CommandText = "INSERT OR IGNORE INTO tags(name, color) VALUES($n, $c)";
                    ins.Parameters.AddWithValue("$n", clean);
                    ins.Parameters.AddWithValue("$c", color);
                    ins.ExecuteNonQuery();
                }
                long tagId;
                using (var get = conn.CreateCommand())
                {
                    get.Transaction = tx;
                    get.CommandText = "SELECT id FROM tags WHERE name = $n COLLATE NOCASE";
                    get.Parameters.AddWithValue("$n", clean);
                    tagId = Convert.ToInt64(get.ExecuteScalar());
                }
                using var link = conn.CreateCommand();
                link.Transaction = tx;
                link.CommandText = "INSERT OR IGNORE INTO transaction_tags(transaction_id, tag_id) VALUES($tid, $gid)";
                var pTid = link.Parameters.Add("$tid", SqliteType.Integer);
                var pGid = link.Parameters.Add("$gid", SqliteType.Integer);
                pGid.Value = tagId;
                link.Prepare();
                foreach (var tid in validIds)
                {
                    pTid.Value = tid;
                    link.ExecuteNonQuery();
                }
                count = Math.Max(count, validIds.Count);
            }
        }

        tx.Commit();
        return count;
    }

    public int BatchDeleteTransactions(IReadOnlyList<long> ids)
    {
        var validIds = ids.Where(x => x > 0).Distinct().ToList();
        if (validIds.Count == 0) return 0;

        var idList = string.Join(",", validIds);
        var filesToRemove = new List<string>();
        int deleted;
        using (var conn = Open())
        {
            using var tx = conn.BeginTransaction();
            using (var sel = conn.CreateCommand())
            {
                sel.Transaction = tx;
                sel.CommandText = $"SELECT stored_name FROM attachments WHERE transaction_id IN ({idList})";
                using var r = sel.ExecuteReader();
                while (r.Read()) filesToRemove.Add(r.GetString(0));
            }
            using (var unlink = conn.CreateCommand())
            {
                unlink.Transaction = tx;
                unlink.CommandText = $"UPDATE transactions SET linked_transaction_id = NULL WHERE linked_transaction_id IN ({idList})";
                unlink.ExecuteNonQuery();
            }
            using (var cmd = conn.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = $"DELETE FROM transactions WHERE is_monthly_base = 0 AND id IN ({idList})";
                deleted = cmd.ExecuteNonQuery();
            }
            tx.Commit();
        }
        DeleteAttachmentFilesSafe(filesToRemove);
        return deleted;
    }

    // ---- #13 Réorganisation Drag & Drop des catégories ----

    public void ReorderCategories(IReadOnlyList<long> orderedIds)
    {
        if (orderedIds.Count == 0) return;
        using var conn = Open();
        using var tx = conn.BeginTransaction();
        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = "UPDATE categories SET sort_order = $o WHERE id = $id";
        var pO = cmd.Parameters.Add("$o", SqliteType.Integer);
        var pId = cmd.Parameters.Add("$id", SqliteType.Integer);
        cmd.Prepare();

        for (var i = 0; i < orderedIds.Count; i++)
        {
            pO.Value = (i + 1) * 10;
            pId.Value = orderedIds[i];
            cmd.ExecuteNonQuery();
        }
        tx.Commit();
    }

    // ---- #08 Pièces jointes locales (Reçus, Factures & Garanties) ----

    public List<AttachmentRecord> GetAttachments(long transactionId)
    {
        var list = new List<AttachmentRecord>();
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT id, transaction_id, file_name, mime_type, size_bytes, warranty_until, created_at FROM attachments WHERE transaction_id = $tid ORDER BY id DESC";
        cmd.Parameters.AddWithValue("$tid", transactionId);
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            list.Add(new AttachmentRecord(
                r.GetInt64(0), r.GetInt64(1), r.GetString(2), r.GetString(3),
                r.GetInt64(4), r.IsDBNull(5) ? null : r.GetString(5), r.GetString(6)));
        }
        return list;
    }

    public AttachmentRecord AddAttachmentFromFile(long transactionId, string sourceFilePath, string? warrantyUntil = null)
    {
        var info = new FileInfo(sourceFilePath);
        if (!info.Exists) throw new FileNotFoundException("Fichier introuvable.", sourceFilePath);
        if (info.Length == 0 || info.Length > MaxAttachmentBytes)
            throw new InvalidOperationException("La pièce jointe doit faire moins de 15 Mo.");

        var ext = info.Extension.ToLowerInvariant();
        if (!AllowedAttachmentExtensions.Contains(ext))
            throw new InvalidOperationException("Format non pris en charge (PDF, PNG, JPG, WEBP, GIF ou TXT uniquement).");

        Directory.CreateDirectory(AttachmentsDirectory);
        var storedName = $"{Guid.NewGuid():N}{ext}";
        var dstPath = Path.Combine(AttachmentsDirectory, storedName);
        File.Copy(sourceFilePath, dstPath, overwrite: false);

        var mime = ext switch
        {
            ".pdf" => "application/pdf",
            ".png" => "image/png",
            ".jpg" or ".jpeg" => "image/jpeg",
            ".webp" => "image/webp",
            ".gif" => "image/gif",
            _ => "text/plain"
        };

        var fileName = SanitizeText(Path.GetFileName(sourceFilePath), 160);
        var warranty = NormalizeDate(warrantyUntil);
        var createdAt = DateTime.UtcNow.ToString("yyyy-MM-dd", Inv);

        try
        {
            using var conn = Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = """
                INSERT INTO attachments(transaction_id, file_name, stored_name, mime_type, size_bytes, warranty_until, created_at)
                VALUES($tid, $fn, $sn, $m, $sz, $w, $ca);
                SELECT last_insert_rowid();
                """;
            cmd.Parameters.AddWithValue("$tid", transactionId);
            cmd.Parameters.AddWithValue("$fn", fileName);
            cmd.Parameters.AddWithValue("$sn", storedName);
            cmd.Parameters.AddWithValue("$m", mime);
            cmd.Parameters.AddWithValue("$sz", info.Length);
            cmd.Parameters.AddWithValue("$w", warranty is null ? DBNull.Value : warranty);
            cmd.Parameters.AddWithValue("$ca", createdAt);
            var id = Convert.ToInt64(cmd.ExecuteScalar());
            return new AttachmentRecord(id, transactionId, fileName, mime, info.Length, warranty, createdAt);
        }
        catch
        {
            if (File.Exists(dstPath))
            {
                try { File.Delete(dstPath); } catch { }
            }
            throw;
        }
    }

    public string? GetAttachmentFilePath(long attachmentId)
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT stored_name FROM attachments WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", attachmentId);
        var stored = cmd.ExecuteScalar() as string;
        if (string.IsNullOrWhiteSpace(stored)) return null;
        var full = Path.GetFullPath(Path.Combine(AttachmentsDirectory, Path.GetFileName(stored)));
        return File.Exists(full) ? full : null;
    }

    public void DeleteAttachment(long attachmentId)
    {
        var path = GetAttachmentFilePath(attachmentId);
        using (var conn = Open())
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "DELETE FROM attachments WHERE id = $id";
            cmd.Parameters.AddWithValue("$id", attachmentId);
            cmd.ExecuteNonQuery();
        }
        if (path is not null)
        {
            try { File.Delete(path); } catch { }
        }
    }

    // ---- #12 Comparateur multi-années & Heatmap annuelle ----

    public List<MultiYearSummary> GetMultiYearSummaries()
    {
        var years = GetAvailableYears(DateTime.Today.Year);
        var list = new List<MultiYearSummary>(years.Length);
        foreach (var y in years)
        {
            var snap = GetYearSnapshot(y);
            var a = snap.Annual;
            list.Add(new MultiYearSummary(y, a.TotalIncome, a.TotalFixed, a.TotalVariable, a.NetSavings, a.SavingsRatePct));
        }
        return list;
    }

    public List<DailyHeatmapPoint> GetDailyHeatmap(int year)
    {
        var list = new List<DailyHeatmapPoint>();
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT t.tx_date, SUM(t.amount), COUNT(1)
            FROM transactions t
            INNER JOIN categories c ON c.id = t.category_id
            WHERE t.year = $y
              AND t.is_monthly_base = 0
              AND t.is_internal_transfer = 0
              AND t.linked_transaction_id IS NULL
              AND c.section IN (1, 2)
            GROUP BY t.tx_date
            ORDER BY t.tx_date
            """;
        cmd.Parameters.AddWithValue("$y", year);
        using var r = cmd.ExecuteReader();
        while (r.Read())
            list.Add(new DailyHeatmapPoint(r.GetString(0), ReadMoney(r, 1), r.GetInt32(2)));
        return list;
    }

    // ---- #18 Recherche rapide pour Tool-Calling Ollama en lecture seule ----

    public List<TransactionRecord> SearchTransactions(string? query, int? year = null, int? month = null, int limit = 30)
    {
        var list = new List<TransactionRecord>();
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        var sql = """
            SELECT t.id, t.tx_date, t.year, t.month, t.category_id, t.amount, t.label, t.is_monthly_base, t.source,
                   t.installment_plan_id, t.external_hash, t.account_id, t.is_internal_transfer, t.linked_transaction_id
            FROM transactions t
            INNER JOIN categories c ON c.id = t.category_id
            WHERE t.is_internal_transfer = 0
            """;
        if (year.HasValue)
        {
            sql += " AND t.year = $y";
            cmd.Parameters.AddWithValue("$y", year.Value);
        }
        if (month.HasValue)
        {
            sql += " AND t.month = $m";
            cmd.Parameters.AddWithValue("$m", month.Value);
        }
        if (!string.IsNullOrWhiteSpace(query))
        {
            sql += " AND (LOWER(t.label) LIKE LOWER($q) OR LOWER(c.name) LIKE LOWER($q))";
            cmd.Parameters.AddWithValue("$q", $"%{query.Trim()}%");
        }
        sql += " ORDER BY t.tx_date DESC, t.id DESC LIMIT $lim";
        cmd.Parameters.AddWithValue("$lim", Math.Clamp(limit, 1, 100));
        cmd.CommandText = sql;

        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            list.Add(new TransactionRecord(
                r.GetInt64(0), r.GetString(1), r.GetInt32(2), r.GetInt32(3),
                r.GetInt64(4), ReadMoney(r, 5), r.GetString(6), r.GetInt32(7) != 0,
                r.GetString(8), r.IsDBNull(9) ? null : r.GetInt64(9),
                r.IsDBNull(10) ? null : r.GetString(10),
                r.IsDBNull(11) ? null : r.GetInt64(11),
                r.GetInt32(12) != 0,
                r.IsDBNull(13) ? null : r.GetInt64(13)));
        }
        return list;
    }

    [GeneratedRegex(@"\b(CB|CARTE|PRLV|PRELEVEMENT|VIR|VIREMENT|SEPA|PAIEMENT|PAR|RECU|EMIS|FACTURE|ACHAT)\b", RegexOptions.IgnoreCase)]
    private static partial Regex BankPrefixRegex();

    [GeneratedRegex(@"[0-9/.:*\-_]+")]
    private static partial Regex BankNoiseRegex();

    [GeneratedRegex(@"\s+")]
    private static partial Regex MultiWsRegex();
}
