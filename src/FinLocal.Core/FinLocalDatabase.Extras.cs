using System.Globalization;
using Microsoft.Data.Sqlite;

namespace FinLocal.Core;

/// <summary>Objectifs d'épargne, opérations récurrentes et icônes de catégories.</summary>
public sealed partial class FinLocalDatabase
{
    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    private static void EnsureExtraSchema(SqliteConnection conn)
    {
        // Migration : icône (emoji) des catégories
        if (!ColumnExists(conn, "categories", "icon"))
        {
            using var alter = conn.CreateCommand();
            alter.CommandText = "ALTER TABLE categories ADD COLUMN icon TEXT NOT NULL DEFAULT ''";
            alter.ExecuteNonQuery();
        }

        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            CREATE TABLE IF NOT EXISTS savings_goals (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                icon TEXT NOT NULL DEFAULT '',
                color TEXT NOT NULL DEFAULT '#6366F1',
                target INTEGER NOT NULL DEFAULT 0,
                saved INTEGER NOT NULL DEFAULT 0,
                target_date TEXT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS recurring_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
                amount INTEGER NOT NULL,
                frequency TEXT NOT NULL DEFAULT 'monthly',
                day_of_month INTEGER NOT NULL DEFAULT 1,
                month_of_year INTEGER NOT NULL DEFAULT 1,
                start_date TEXT NOT NULL,
                is_active INTEGER NOT NULL DEFAULT 1,
                last_generated TEXT NULL
            );
            """;
        cmd.ExecuteNonQuery();
    }

    private static readonly HashSet<string> AllowedTables = new(StringComparer.OrdinalIgnoreCase)
    {
        "categories", "transactions", "installment_plans", "transfer_rules",
        "transfer_rule_items", "settings", "savings_goals", "recurring_items",
        "accounts", "categorization_rules", "transaction_splits", "tags", "transaction_tags", "attachments"
    };

    private static bool ColumnExists(SqliteConnection conn, string table, string column)
    {
        if (!AllowedTables.Contains(table))
            throw new ArgumentException($"Table non autorisée : {table}", nameof(table));

        using var cmd = conn.CreateCommand();
        cmd.CommandText = $"PRAGMA table_info({table})";
        using var r = cmd.ExecuteReader();
        while (r.Read())
            if (string.Equals(r.GetString(1), column, StringComparison.OrdinalIgnoreCase))
                return true;
        return false;
    }

    // ---- Catégories (y compris archivées, pour les paramètres) ----

    public List<CategoryRecord> GetAllCategories() => GetCategories(includeArchived: true);

    // ---- Objectifs d'épargne ----

    public List<SavingsGoalRecord> GetGoals()
    {
        var list = new List<SavingsGoalRecord>();
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT id, name, icon, color, target, saved, target_date, sort_order FROM savings_goals ORDER BY sort_order, id";
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            list.Add(new SavingsGoalRecord(
                Id: r.GetInt64(0),
                Name: r.GetString(1),
                Icon: r.GetString(2),
                Color: r.GetString(3),
                Target: ReadMoney(r, 4),
                Saved: ReadMoney(r, 5),
                TargetDate: r.IsDBNull(6) ? null : r.GetString(6),
                SortOrder: r.GetInt32(7)));
        }
        return list;
    }

    public SavingsGoalRecord UpsertGoal(SavingsGoalRecord goal)
    {
        if (string.IsNullOrWhiteSpace(goal.Name)) throw new InvalidOperationException("Donnez un nom à l'objectif.");
        if (goal.Target <= 0) throw new InvalidOperationException("Le montant visé doit être supérieur à zéro.");

        using var conn = Open();
        using var cmd = conn.CreateCommand();
        var targetDate = NormalizeDate(goal.TargetDate);
        if (goal.Id <= 0)
        {
            cmd.CommandText = """
                INSERT INTO savings_goals(name, icon, color, target, saved, target_date, sort_order)
                VALUES($n, $i, $c, $t, $s, $d, COALESCE((SELECT MAX(sort_order) FROM savings_goals), 0) + 10);
                SELECT last_insert_rowid();
                """;
        }
        else
        {
            cmd.CommandText = """
                UPDATE savings_goals SET name = $n, icon = $i, color = $c, target = $t, saved = $s, target_date = $d
                WHERE id = $id;
                SELECT $id;
                """;
            cmd.Parameters.AddWithValue("$id", goal.Id);
        }
        cmd.Parameters.AddWithValue("$n", SanitizeText(goal.Name, 120));
        cmd.Parameters.AddWithValue("$i", SanitizeText(goal.Icon, 16));
        cmd.Parameters.AddWithValue("$c", SanitizeHexColor(goal.Color, "#6366F1"));
        cmd.Parameters.AddWithValue("$t", ToCents(goal.Target));
        cmd.Parameters.AddWithValue("$s", ToCents(Math.Max(0, goal.Saved)));
        cmd.Parameters.AddWithValue("$d", targetDate is null ? DBNull.Value : targetDate);
        var id = Convert.ToInt64(cmd.ExecuteScalar());
        return GetGoals().First(g => g.Id == id);
    }

    /// <summary>Ajoute (delta &gt; 0) ou retire (delta &lt; 0) de l'argent d'un objectif, sans descendre sous zéro.</summary>
    public SavingsGoalRecord AdjustGoal(long id, decimal delta)
    {
        using (var conn = Open())
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "UPDATE savings_goals SET saved = MAX(0, saved + $d) WHERE id = $id";
            cmd.Parameters.AddWithValue("$d", ToCents(delta));
            cmd.Parameters.AddWithValue("$id", id);
            if (cmd.ExecuteNonQuery() == 0) throw new InvalidOperationException("Objectif introuvable.");
        }
        return GetGoals().First(g => g.Id == id);
    }

    public void DeleteGoal(long id)
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "DELETE FROM savings_goals WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        cmd.ExecuteNonQuery();
    }

    // ---- Opérations récurrentes ----

    public List<RecurringRecord> GetRecurring()
    {
        var list = new List<RecurringRecord>();
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT id, name, category_id, amount, frequency, day_of_month, month_of_year, start_date, is_active, last_generated
            FROM recurring_items ORDER BY is_active DESC, day_of_month, id
            """;
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            list.Add(new RecurringRecord(
                Id: r.GetInt64(0),
                Name: r.GetString(1),
                CategoryId: r.GetInt64(2),
                Amount: ReadMoney(r, 3),
                Frequency: r.GetString(4),
                DayOfMonth: r.GetInt32(5),
                MonthOfYear: r.GetInt32(6),
                StartDate: r.GetString(7),
                IsActive: r.GetInt32(8) != 0,
                LastGenerated: r.IsDBNull(9) ? null : r.GetString(9)));
        }
        return list;
    }

    public RecurringRecord UpsertRecurring(RecurringRecord item)
    {
        if (string.IsNullOrWhiteSpace(item.Name)) throw new InvalidOperationException("Donnez un nom à la récurrence.");
        if (item.Amount <= 0) throw new InvalidOperationException("Le montant doit être supérieur à zéro.");
        if (item.CategoryId <= 0) throw new InvalidOperationException("Choisissez une catégorie.");
        var freq = item.Frequency == "yearly" ? "yearly" : "monthly";
        var start = NormalizeDate(item.StartDate) ?? DateTime.Today.ToString("yyyy-MM-dd", Inv);

        using var conn = Open();
        using var cmd = conn.CreateCommand();
        if (item.Id <= 0)
        {
            cmd.CommandText = """
                INSERT INTO recurring_items(name, category_id, amount, frequency, day_of_month, month_of_year, start_date, is_active)
                VALUES($n, $c, $a, $f, $d, $m, $s, $act);
                SELECT last_insert_rowid();
                """;
        }
        else
        {
            // Réinitialise last_generated si la planification (date de début / jour / mois / fréquence) change :
            // l'empreinte unique rec:{id}:{date} garantit l'absence totale de doublon.
            cmd.CommandText = """
                UPDATE recurring_items
                SET name = $n,
                    category_id = $c,
                    amount = $a,
                    frequency = $f,
                    day_of_month = $d,
                    month_of_year = $m,
                    start_date = $s,
                    is_active = $act,
                    last_generated = CASE
                        WHEN start_date <> $s OR day_of_month <> $d OR month_of_year <> $m OR frequency <> $f THEN NULL
                        ELSE last_generated
                    END
                WHERE id = $id;
                SELECT $id;
                """;
            cmd.Parameters.AddWithValue("$id", item.Id);
        }
        cmd.Parameters.AddWithValue("$n", SanitizeText(item.Name, 160));
        cmd.Parameters.AddWithValue("$c", item.CategoryId);
        cmd.Parameters.AddWithValue("$a", ToCents(item.Amount));
        cmd.Parameters.AddWithValue("$f", freq);
        cmd.Parameters.AddWithValue("$d", Math.Clamp(item.DayOfMonth, 1, 31));
        cmd.Parameters.AddWithValue("$m", Math.Clamp(item.MonthOfYear, 1, 12));
        cmd.Parameters.AddWithValue("$s", start);
        cmd.Parameters.AddWithValue("$act", item.IsActive ? 1 : 0);
        var id = Convert.ToInt64(cmd.ExecuteScalar());
        return GetRecurring().First(x => x.Id == id);
    }

    public void DeleteRecurring(long id)
    {
        using var conn = Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "DELETE FROM recurring_items WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        cmd.ExecuteNonQuery();
    }

    /// <summary>Dates d'échéance d'une récurrence comprises dans [from, to].</summary>
    public static IEnumerable<DateOnly> Occurrences(RecurringRecord item, DateOnly from, DateOnly to)
    {
        if (to < from) yield break;
        var cursor = new DateOnly(from.Year, from.Month, 1);
        while (cursor <= to)
        {
            if (item.Frequency != "yearly" || cursor.Month == item.MonthOfYear)
            {
                var day = Math.Min(item.DayOfMonth, DateTime.DaysInMonth(cursor.Year, cursor.Month));
                var d = new DateOnly(cursor.Year, cursor.Month, day);
                if (d >= from && d <= to) yield return d;
            }
            cursor = cursor.AddMonths(1);
        }
    }

    /// <summary>Prochaine échéance à partir d'aujourd'hui (incluse), sur 2 ans maximum.</summary>
    public static DateOnly? NextOccurrence(RecurringRecord item, DateOnly today)
    {
        var start = DateOnly.TryParseExact(item.StartDate, "yyyy-MM-dd", Inv, DateTimeStyles.None, out var s) ? s : today;
        var from = start > today ? start : today;
        foreach (var d in Occurrences(item, from, from.AddYears(2))) return d;
        return null;
    }

    /// <summary>
    /// Crée les opérations datées des échéances passées (jusqu'à aujourd'hui inclus) qui n'existent pas encore.
    /// Chaque échéance a une empreinte unique : relancer ne crée jamais de doublon.
    /// </summary>
    public int GenerateDueRecurring(DateOnly today)
    {
        var items = GetRecurring().Where(r => r.IsActive).ToList();
        if (items.Count == 0) return 0;

        var toInsert = new List<TransactionRecord>();
        var updatedIds = new List<long>();
        foreach (var item in items)
        {
            if (!DateOnly.TryParseExact(item.StartDate, "yyyy-MM-dd", Inv, DateTimeStyles.None, out var start)) continue;
            if (start > today) continue; // Ne pas avancer last_generated pour une récurrence future

            var from = start;
            if (item.LastGenerated is not null &&
                DateOnly.TryParseExact(item.LastGenerated, "yyyy-MM-dd", Inv, DateTimeStyles.None, out var last) &&
                last.AddDays(1) > from)
                from = last.AddDays(1);

            foreach (var d in Occurrences(item, from, today))
            {
                toInsert.Add(new TransactionRecord(
                    Id: 0,
                    Date: d.ToString("yyyy-MM-dd", Inv),
                    Year: d.Year,
                    Month: d.Month,
                    CategoryId: item.CategoryId,
                    Amount: item.Amount,
                    Label: item.Name,
                    IsMonthlyBase: false,
                    Source: "Recurring",
                    InstallmentPlanId: null,
                    ExternalHash: $"rec:{item.Id}:{d:yyyy-MM-dd}"));
            }
            updatedIds.Add(item.Id);
        }

        var added = toInsert.Count > 0 ? AddTransactionsBatch(toInsert) : 0;

        if (updatedIds.Count > 0)
        {
            using var conn = Open();
            using var tx = conn.BeginTransaction();
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "UPDATE recurring_items SET last_generated = $d WHERE id = $id AND (last_generated IS NULL OR last_generated < $d)";
            var pD = cmd.Parameters.Add("$d", SqliteType.Text);
            var pId = cmd.Parameters.Add("$id", SqliteType.Integer);
            pD.Value = today.ToString("yyyy-MM-dd", Inv);
            cmd.Prepare();
            foreach (var id in updatedIds)
            {
                pId.Value = id;
                cmd.ExecuteNonQuery();
            }
            tx.Commit();
        }
        return added;
    }

    private static string? NormalizeDate(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var v = value.Trim();
        if (v.Length > 10) v = v[..10];
        return DateOnly.TryParseExact(v, "yyyy-MM-dd", Inv, DateTimeStyles.None, out var d) ? d.ToString("yyyy-MM-dd", Inv) : null;
    }
}
