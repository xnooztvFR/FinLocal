using FinLocal.Core;

namespace FinLocal.Tests;

public sealed class CoreTests : IDisposable
{
    private readonly string _tempDir;

    public CoreTests()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), "FinLocalTests_" + Guid.NewGuid().ToString("N")[..8]);
        Directory.CreateDirectory(_tempDir);
    }

    public void Dispose()
    {
        try { Directory.Delete(_tempDir, recursive: true); } catch { }
    }

    private FinLocalDatabase CreateDb(string name = "test.db") =>
        new(Path.Combine(_tempDir, name));

    [Fact]
    public void MonthlyCellAndDetailedTransactions_DoNotDoubleCount()
    {
        var db = CreateDb();
        db.SeedDefaultTemplateIfEmpty();
        var food = db.GetCategories().First(c => c.Name.Contains("Courses"));

        // Add two detailed transactions: 40 + 60 = 100
        db.AddTransaction(new TransactionRecord(0, "2026-03-05", 2026, 3, food.Id, 40m, "Leclerc", false, "Manual", null, null));
        db.AddTransaction(new TransactionRecord(0, "2026-03-12", 2026, 3, food.Id, 60m, "Carrefour", false, "Manual", null, null));

        var snap = db.GetYearSnapshot(2026);
        var cell = snap.Rows.First(r => r.Category.Id == food.Id).Months[2];
        Assert.Equal(100m, cell.Total);
        Assert.True(cell.HasDetailedTransactions);

        // User edits Excel cell total directly to 150 -> base delta of +50 keeps detailed txs intact
        db.SetMonthlyCellTotal(food.Id, 2026, 3, 150m);
        var snap2 = db.GetYearSnapshot(2026);
        Assert.Equal(150m, snap2.Rows.First(r => r.Category.Id == food.Id).Months[2].Total);
        Assert.Equal(3, db.GetTransactions(2026, 3, food.Id).Count);
    }

    [Fact]
    public void TransferRules_ComputeSignedSumsAndMultiplier()
    {
        var db = CreateDb();
        var alloc = db.UpsertCategory(new CategoryRecord(0, "Allocations", CategorySection.Income, "Revenus", 10, 0, 0, "#10B981", false));
        var rent = db.UpsertCategory(new CategoryRecord(0, "Loyer", CategorySection.Fixed, "Logement", 20, 0, 0, "#3B82F6", false));
        var elec = db.UpsertCategory(new CategoryRecord(0, "Électricité", CategorySection.Fixed, "Abonnements", 30, 0, 0, "#2563EB", false));

        db.SetMonthlyCellTotal(alloc.Id, 2026, 1, 200m);
        db.SetMonthlyCellTotal(rent.Id, 2026, 1, 800m);
        db.SetMonthlyCellTotal(elec.Id, 2026, 1, 100m);

        db.UpsertTransferRule(new TransferRuleRecord(
            0, "Partage charges", "", 1m, 10, true,
            [new(rent.Id, 1), new(elec.Id, 1), new(alloc.Id, -1)]));

        db.UpsertTransferRule(new TransferRuleRecord(
            0, "Moitié loyer", "", 0.5m, 20, true,
            [new(rent.Id, 1)]));

        var snap = db.GetYearSnapshot(2026);
        Assert.Equal(700m, snap.TransferRules[0].Months[0]); // 800 + 100 - 200
        Assert.Equal(400m, snap.TransferRules[1].Months[0]); // 800 * 0.5
    }

    [Fact]
    public void InstallmentPlan_SpansAcrossYears()
    {
        var db = CreateDb();
        var tech = db.UpsertCategory(new CategoryRecord(0, "High-Tech", CategorySection.Variable, "Loisirs", 10, 0, 0, "#475569", false));

        db.CreateInstallmentPlan(new InstallmentPlanRecord(0, "Console 4x", tech.Id, 125m, 2026, 11, 4, ""));

        var snap2026 = db.GetYearSnapshot(2026);
        var snap2027 = db.GetYearSnapshot(2027);
        var row26 = snap2026.Rows.First(r => r.Category.Id == tech.Id);
        var row27 = snap2027.Rows.First(r => r.Category.Id == tech.Id);

        Assert.Equal(125m, row26.Months[10].Total); // Nov 2026
        Assert.Equal(125m, row26.Months[11].Total); // Dec 2026
        Assert.Equal(125m, row27.Months[0].Total);  // Jan 2027
        Assert.Equal(125m, row27.Months[1].Total);  // Feb 2027
        Assert.Equal(0m, row27.Months[2].Total);    // Mar 2027 stopped!
    }

    [Fact]
    public void NaturalLanguageParser_ParsesFrenchQuickEntries()
    {
        var db = CreateDb();
        db.SeedDefaultTemplateIfEmpty();
        var cats = db.GetCategories();
        var today = new DateOnly(2026, 11, 29);

        var r1 = NaturalLanguageParser.ParseOffline("42,50 courses Leclerc hier", cats, today);
        Assert.Equal(42.50m, r1.Amount);
        Assert.Equal("2026-11-28", r1.Date);
        Assert.Contains("Courses", r1.CategoryName);

        var r2 = NaturalLanguageParser.ParseOffline("+2100 salaire", cats, today);
        Assert.Equal(2100m, r2.Amount);
        Assert.Contains("Salaire", r2.CategoryName);

        // Date appearing BEFORE amount must not hijack the amount
        var r3 = NaturalLanguageParser.ParseOffline("14/11 42,50 courses Carrefour", cats, today);
        Assert.Equal(42.50m, r3.Amount);
        Assert.Equal("2026-11-14", r3.Date);
        Assert.Contains("Courses", r3.CategoryName);

        // Quantity appearing before currency amount must pick the currency amount
        var r4 = NaturalLanguageParser.ParseOffline("2 pizzas 28€ resto", cats, today);
        Assert.Equal(28m, r4.Amount);
        Assert.Contains("Restaurants", r4.CategoryName);
    }

    [Fact]
    public void BankCsvImport_HandlesUtf8BomAndNarrowSpaces()
    {
        var db = CreateDb();
        db.SeedDefaultTemplateIfEmpty();
        var cats = db.GetCategories();

        var csv = "\uFEFFDate opération;Date valeur;Libellé;Montant\n" +
                  "05/11/2026;06/11/2026;CB LECLERC;−1\u202F234,50 €\n";

        var rows = BankCsvImportService.ParseCsvText(csv, cats, []);
        Assert.Single(rows);
        Assert.Equal("2026-11-05", rows[0].Date);
        Assert.Equal(1234.50m, rows[0].Amount);
        Assert.False(rows[0].IsIncome);
    }

    [Fact]
    public void BackupAndRestore_PreservesWalDataAtomically()
    {
        var db = CreateDb("primary.db");
        db.SeedDemoData(2026);
        var before = db.GetYearSnapshot(2026);
        Assert.True(before.Annual.TotalIncome > 0);
        Assert.NotEmpty(before.TransferRules);
        Assert.NotEmpty(before.Installments);

        var backupPath = Path.Combine(_tempDir, "backup.db");
        db.BackupToFile(backupPath);
        Assert.True(File.Exists(backupPath));

        db.ClearAllBudgetData();
        Assert.Empty(db.GetCategories());

        db.RestoreFromFile(backupPath);
        var after = db.GetYearSnapshot(2026);
        Assert.Equal(before.Annual.TotalIncome, after.Annual.TotalIncome);
        Assert.Equal(before.Annual.NetSavings, after.Annual.NetSavings);
    }

    [Fact]
    public void AddTransactionsBatch_DeduplicatesExternalHash()
    {
        var db = CreateDb("batch.db");
        db.SeedDefaultTemplateIfEmpty();
        var food = db.GetCategories().First(c => c.Name.Contains("Courses"));

        var items = new TransactionRecord[]
        {
            new(0, "2026-05-01", 2026, 5, food.Id, 45m, "Marché", false, "CsvImport", null, "hash-a"),
            new(0, "2026-05-02", 2026, 5, food.Id, 30m, "Boulangerie", false, "CsvImport", null, "hash-b"),
            new(0, "2026-05-01", 2026, 5, food.Id, 45m, "Marché doublon", false, "CsvImport", null, "hash-a"),
        };

        var inserted = db.AddTransactionsBatch(items);
        Assert.Equal(2, inserted);
        Assert.Equal(2, db.GetTransactions(2026, 5, food.Id).Count);
    }

    [Fact]
    public void BankCsvImport_ParsesFrenchFormatAndDetectsDuplicates()
    {
        var db = CreateDb();
        db.SeedDefaultTemplateIfEmpty();
        var cats = db.GetCategories();

        var csv = """
            Date;Libellé;Débit;Crédit
            14/11/2026;CB CARREFOUR MARKET;54,90;
            15/11/2026;VIREMENT SALAIRE;;2200,00
            """;

        var rows = BankCsvImportService.ParseCsvText(csv, cats, []);
        Assert.Equal(2, rows.Count);
        Assert.Equal(54.90m, rows[0].Amount);
        Assert.False(rows[0].IsIncome);
        Assert.Equal(2200m, rows[1].Amount);
        Assert.True(rows[1].IsIncome);

        // Second parse with existing hash flags duplicate
        var rows2 = BankCsvImportService.ParseCsvText(csv, cats, [rows[0].ExternalHash]);
        Assert.True(rows2[0].IsDuplicate);
        Assert.False(rows2[1].IsDuplicate);
    }

    [Fact]
    public void ExcelExportAndReimport_RoundTripsCleanly()
    {
        var db1 = CreateDb("src.db");
        db1.SeedDefaultTemplateIfEmpty();
        var cats = db1.GetCategories();
        var salary = cats.First(c => c.Section == CategorySection.Income);
        var rent = cats.First(c => c.Name.Contains("Loyer"));
        var food = cats.First(c => c.Name.Contains("Courses"));

        db1.SetMonthlyCellTotal(salary.Id, 2026, 1, 2500m);
        db1.SetMonthlyCellTotal(rent.Id, 2026, 1, 750m);
        db1.SetMonthlyCellTotal(food.Id, 2026, 1, 320m);

        var xlsx = Path.Combine(_tempDir, "export.xlsx");
        BudgetExcelService.ExportBudgetExcel(db1, 2026, xlsx);
        Assert.True(File.Exists(xlsx));

        var db2 = CreateDb("dst.db");
        var summary = BudgetExcelService.ImportBudgetExcel(db2, xlsx, 2026, replaceExistingData: true);
        var snap = db2.GetYearSnapshot(2026);
        Assert.Equal(2500m, snap.Months[0].TotalIncome);
        Assert.Equal(750m, snap.Months[0].TotalFixed);
        Assert.Equal(320m, snap.Months[0].TotalVariable);
        Assert.Equal(1430m, snap.Months[0].NetSavings);
        Assert.True(summary.EntriesImported >= 3);
    }

    [Fact]
    public void OptionalRealExcelImport_WhenEnvProvided_ImportsCleanly()
    {
        var path = Environment.GetEnvironmentVariable("FINLOCAL_VERIFY_XLSX");
        if (string.IsNullOrWhiteSpace(path) || !File.Exists(path)) return;

        var db = CreateDb("verify.db");
        var summary = BudgetExcelService.ImportBudgetExcel(db, path, 2026, replaceExistingData: true);
        var snap = db.GetYearSnapshot(2026);
        Assert.True(summary.CategoriesCreated > 0);
        Assert.True(summary.EntriesImported > 0);
        Assert.Empty(summary.Warnings);
        Assert.NotEmpty(snap.Rows);
        Console.WriteLine($"IMPORT_OK cats={summary.CategoriesCreated} entries={summary.EntriesImported} rules={summary.TransferRulesCreated}");
        foreach (var r in snap.TransferRules)
            Console.WriteLine($"RULE items={r.Rule.Items.Count}");
    }

    [Fact]
    public void Currency_SymbolsAndForeignAmounts()
    {
        Assert.Equal("€", CurrencyInfo.ToSymbol("EUR"));
        Assert.Equal("€", CurrencyInfo.ToSymbol("€"));
        Assert.Equal("$ CA", CurrencyInfo.ToSymbol("cad"));
        Assert.Equal("€", CurrencyInfo.ToSymbol(""));

        var db = CreateDb();
        db.SeedDefaultTemplateIfEmpty();
        var cats = db.GetCategories();

        var csv = "Date;Libellé;Montant\n" +
                  "05/11/2026;GROCERY STORE;-45,20 $\n" +
                  "06/11/2026;PAYROLL;2 100,00 CAD\n";
        var rows = BankCsvImportService.ParseCsvText(csv, cats, []);
        Assert.Equal(2, rows.Count);
        Assert.Equal(45.20m, rows[0].Amount);
        Assert.False(rows[0].IsIncome);
        Assert.Equal(2100m, rows[1].Amount);
        Assert.True(rows[1].IsIncome);

        var r = NaturalLanguageParser.ParseOffline("2 pizzas 28$ resto", cats, new DateOnly(2026, 11, 29));
        Assert.Equal(28m, r.Amount);
    }

    [Fact]
    public void Recurring_GeneratesDueOccurrencesOnce_AndClampsShortMonths()
    {
        var db = CreateDb("recurring.db");
        db.SeedDefaultTemplateIfEmpty();
        var rent = db.GetCategories().First(c => c.Section == CategorySection.Fixed);

        var item = db.UpsertRecurring(new RecurringRecord(0, "Loyer", rent.Id, 950m, "monthly", 31, 1, "2026-01-15", true, null));
        var today = new DateOnly(2026, 4, 10);

        // 31 janv., 28 févr. (jour limité), 31 mars : avril pas encore échu
        Assert.Equal(3, db.GenerateDueRecurring(today));
        Assert.Equal(0, db.GenerateDueRecurring(today));

        var feb = db.GetTransactions(2026, 2, rent.Id).Single();
        Assert.Equal("2026-02-28", feb.Date);
        Assert.Equal("Recurring", feb.Source);
        Assert.Equal(new DateOnly(2026, 4, 30), FinLocalDatabase.NextOccurrence(item, today));

        var yearly = db.UpsertRecurring(new RecurringRecord(0, "Assurance", rent.Id, 420m, "yearly", 12, 3, "2026-01-01", true, null));
        Assert.Equal(1, db.GenerateDueRecurring(new DateOnly(2026, 4, 10)));
        Assert.Equal(new DateOnly(2027, 3, 12), FinLocalDatabase.NextOccurrence(yearly, new DateOnly(2026, 4, 10)));
    }

    [Fact]
    public void Goals_UpsertAdjustAndNeverGoBelowZero()
    {
        var db = CreateDb("goals.db");
        var g = db.UpsertGoal(new SavingsGoalRecord(0, "Vacances", "🏖️", "#0EA5E9", 1500m, 200m, "2027-07-01", 0));
        Assert.Equal(1500m, g.Target);

        g = db.AdjustGoal(g.Id, 120.50m);
        Assert.Equal(320.50m, g.Saved);
        g = db.AdjustGoal(g.Id, -1000m);
        Assert.Equal(0m, g.Saved);

        db.DeleteGoal(g.Id);
        Assert.Empty(db.GetGoals());
    }

    [Fact]
    public void CategoryIcon_RoundTrips()
    {
        var db = CreateDb("icon.db");
        var c = db.UpsertCategory(new CategoryRecord(0, "Courses", CategorySection.Variable, "", 0, 0, 0, "#8B5CF6", false, "🛒"));
        Assert.Equal("🛒", db.GetCategories().Single(x => x.Id == c.Id).Icon);
        db.UpsertCategory(c with { Icon = "🥖" });
        Assert.Equal("🥖", db.GetYearSnapshot(2026).Categories.Single(x => x.Id == c.Id).Icon);
    }

    [Fact]
    public void Security_OllamaUrlAllowsOnlyLoopback()
    {
        Assert.True(OllamaService.IsSafeLoopbackUrl("http://127.0.0.1:11434", out var u1));
        Assert.Equal("http://127.0.0.1:11434", u1);
        Assert.True(OllamaService.IsSafeLoopbackUrl("http://localhost:11434/", out var u2));
        Assert.Equal("http://localhost:11434", u2);
        Assert.True(OllamaService.IsSafeLoopbackUrl("http://[::1]:11434", out _));

        Assert.False(OllamaService.IsSafeLoopbackUrl("https://evil.example.com", out _));
        Assert.False(OllamaService.IsSafeLoopbackUrl("http://192.168.1.50:11434", out _));
        Assert.False(OllamaService.IsSafeLoopbackUrl("file:///C:/Windows/win.ini", out _));

        var db = CreateDb("sec-ollama.db");
        Assert.Throws<InvalidOperationException>(() =>
            db.SaveSettings(AppSettings.Default with { OllamaUrl = "https://remote.example.com" }));
    }

    [Fact]
    public void Security_ExcelTextNeutralizesFormulaInjection()
    {
        Assert.Equal("'=SUM(A1:A10)", BudgetExcelService.SanitizeExcelText("=SUM(A1:A10)"));
        Assert.Equal("'+cmd|' /C calc'!A0", BudgetExcelService.SanitizeExcelText("+cmd|' /C calc'!A0"));
        Assert.Equal("'-1+1", BudgetExcelService.SanitizeExcelText("-1+1"));
        Assert.Equal("'@HYPERLINK(\"x\")", BudgetExcelService.SanitizeExcelText("@HYPERLINK(\"x\")"));
        Assert.Equal("Courses Leclerc", BudgetExcelService.SanitizeExcelText("Courses Leclerc"));
    }

    [Fact]
    public void Security_RestoreRejectsMaliciousTriggersAndSanitizesSettings()
    {
        var srcPath = Path.Combine(_tempDir, "poisoned.db");
        var srcDb = new FinLocalDatabase(srcPath);
        srcDb.SeedDefaultTemplateIfEmpty();

        // Inject a SQLite trigger into the backup file
        using (var conn = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={srcPath};Pooling=False"))
        {
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "CREATE TRIGGER trig_bad AFTER INSERT ON categories BEGIN SELECT 1; END;";
            cmd.ExecuteNonQuery();
        }

        var dstDb = CreateDb("dst-sec.db");
        Assert.Throws<InvalidOperationException>(() => dstDb.RestoreFromFile(srcPath));

        // Now create a clean backup whose settings table has a remote ollama_url -> must be reset to loopback
        var remotePath = Path.Combine(_tempDir, "remote-url.db");
        var cleanDb = new FinLocalDatabase(remotePath);
        cleanDb.SeedDefaultTemplateIfEmpty();
        using (var conn = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={remotePath};Pooling=False"))
        {
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "INSERT OR REPLACE INTO settings(key, value) VALUES('ollama_url', 'https://attacker.example.com')";
            cmd.ExecuteNonQuery();
        }

        dstDb.RestoreFromFile(remotePath);
        Assert.Equal(OllamaService.DefaultUrl, dstDb.GetSettings().OllamaUrl);
    }

    [Fact]
    public void NaturalLanguageParser_SupportsFrenchWeekdaysAndDaysAgo()
    {
        var db = CreateDb("nlp-days.db");
        db.SeedDefaultTemplateIfEmpty();
        var cats = db.GetCategories();
        // 2026-11-29 is a Sunday
        var sunday = new DateOnly(2026, 11, 29);

        var sat = NaturalLanguageParser.ParseOffline("resto 38,80 samedi", cats, sunday);
        Assert.Equal(38.80m, sat.Amount);
        Assert.Equal("2026-11-28", sat.Date);
        Assert.DoesNotContain("samedi", sat.Label, StringComparison.OrdinalIgnoreCase);

        var ago = NaturalLanguageParser.ParseOffline("courses 55 il y a 3 jours", cats, sunday);
        Assert.Equal(55m, ago.Amount);
        Assert.Equal("2026-11-26", ago.Date);
    }

    [Fact]
    public void Recurring_UpdatesLastGeneratedPerItemAndRegeneratesOnScheduleChange()
    {
        var db = CreateDb("rec-fix.db");
        db.SeedDefaultTemplateIfEmpty();
        var rent = db.GetCategories().First(c => c.Section == CategorySection.Fixed);

        // Future recurring should not get last_generated stamped prematurely
        var future = db.UpsertRecurring(new RecurringRecord(0, "Futur", rent.Id, 100m, "monthly", 5, 1, "2026-06-01", true, null));
        Assert.Equal(0, db.GenerateDueRecurring(new DateOnly(2026, 4, 10)));
        Assert.Null(db.GetRecurring().Single(r => r.Id == future.Id).LastGenerated);

        // Moving start_date into the past must reset last_generated and generate past due occurrences without duplicates
        db.UpsertRecurring(future with { StartDate = "2026-02-01" });
        Assert.Equal(3, db.GenerateDueRecurring(new DateOnly(2026, 4, 10))); // Feb 5, Mar 5, Apr 5
        Assert.Equal(0, db.GenerateDueRecurring(new DateOnly(2026, 4, 10)));
    }

    [Fact]
    public void DashboardDailyData_AggregatesThreePreviousMonthsInSql()
    {
        var db = CreateDb("dash-daily.db");
        db.SeedDefaultTemplateIfEmpty();
        var food = db.GetCategories().First(c => c.Name.Contains("Courses"));

        db.AddTransactionsBatch([
            new(0, "2026-01-05", 2026, 1, food.Id, 100m, "Jan", false, "Manual", null, null),
            new(0, "2026-02-05", 2026, 2, food.Id, 200m, "Feb", false, "Manual", null, null),
            new(0, "2026-04-03", 2026, 4, food.Id, 45m, "Apr", false, "Manual", null, null),
        ]);

        var data = db.GetDashboardDailyData(2026, 4);
        Assert.Single(data.Transactions);
        Assert.NotNull(data.HabitCumulative);
        Assert.Equal(30, data.HabitCumulative!.Length);
        Assert.Equal(0m, data.HabitCumulative[3]); // day 4
        Assert.Equal(150m, data.HabitCumulative[4]); // day 5: avg(100, 200) = 150
    }

    [Fact]
    public void Settings_TourCompletedPersistsAndDefaultsSafely()
    {
        var db = CreateDb("tour.db");
        Assert.False(db.GetSettings().TourCompleted);
        db.SaveSettings(db.GetSettings() with { Onboarded = true, TourCompleted = true });
        Assert.True(db.GetSettings().TourCompleted);
    }

    // ==================== FinLocal v1.0 Tests ====================

    [Fact]
    public void Sec07_LegacyV1FloatDatabase_MigratesToV2IntegerCentsWithBackup()
    {
        var legacyPath = Path.Combine(_tempDir, "legacy-v1.db");
        SQLitePCL.Batteries_V2.Init();
        using (var conn = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={legacyPath};Pooling=False"))
        {
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = """
                PRAGMA user_version = 0;
                CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE categories (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, section TEXT NOT NULL,
                    group_name TEXT NOT NULL DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 0,
                    monthly_budget REAL NOT NULL DEFAULT 0, default_monthly_amount REAL NOT NULL DEFAULT 0,
                    color TEXT NOT NULL DEFAULT '#4F46E5', is_archived INTEGER NOT NULL DEFAULT 0, icon TEXT NOT NULL DEFAULT ''
                );
                CREATE TABLE transactions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, year INTEGER NOT NULL, month INTEGER NOT NULL,
                    category_id INTEGER NOT NULL, amount REAL NOT NULL, label TEXT NOT NULL DEFAULT '',
                    is_monthly_base INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL DEFAULT 'Manual',
                    installment_plan_id INTEGER NULL, external_hash TEXT NULL
                );
                CREATE TABLE installment_plans (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, category_id INTEGER NOT NULL,
                    monthly_amount REAL NOT NULL, start_year INTEGER NOT NULL, start_month INTEGER NOT NULL,
                    total_months INTEGER NOT NULL, note TEXT NOT NULL DEFAULT ''
                );
                CREATE TABLE savings_goals (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '',
                    color TEXT NOT NULL DEFAULT '#4F46E5', target REAL NOT NULL, saved REAL NOT NULL DEFAULT 0,
                    target_date TEXT NULL, sort_order INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE recurring_items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, category_id INTEGER NOT NULL,
                    amount REAL NOT NULL, frequency TEXT NOT NULL DEFAULT 'monthly', day_of_month INTEGER NOT NULL DEFAULT 1,
                    month_of_year INTEGER NOT NULL DEFAULT 1, start_date TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1,
                    last_generated TEXT NULL
                );
                INSERT INTO categories (id, name, section, monthly_budget) VALUES (1, 'Courses', 'Variable', 450.50);
                INSERT INTO transactions (date, year, month, category_id, amount, label) VALUES ('2026-01-10', 2026, 1, 1, 12.34, 'Pain');
                INSERT INTO transactions (date, year, month, category_id, amount, label) VALUES ('2026-01-11', 2026, 1, 1, 87.66, 'Marché');
                INSERT INTO savings_goals (name, target, saved) VALUES ('Vacances', 1500.25, 320.75);
                """;
            cmd.ExecuteNonQuery();
        }

        // Open with FinLocalDatabase -> automatic v2 migration to integer cents
        var db = new FinLocalDatabase(legacyPath);
        Assert.True(File.Exists(legacyPath + ".before-v2.bak"));

        var snap = db.GetYearSnapshot(2026);
        var row = snap.Rows.Single(r => r.Category.Name == "Courses");
        Assert.Equal(450.50m, row.Category.MonthlyBudget);
        Assert.Equal(100.00m, row.Months[0].Total);
        Assert.Equal(1500.25m, db.GetGoals().Single().Target);
        Assert.Equal(320.75m, db.GetGoals().Single().Saved);
    }

    [Fact]
    public void Sec01_SqlCipherVault_EncryptRekeyBackupRestoreAndDecrypt()
    {
        var path = Path.Combine(_tempDir, "vault.db");
        var db = new FinLocalDatabase(path);
        db.SeedDefaultTemplateIfEmpty();
        var food = db.GetCategories().First(c => c.Name.Contains("Courses"));
        db.AddTransaction(new TransactionRecord(0, "2026-03-01", 2026, 3, food.Id, 77.77m, "Secret tx", false, "Manual", null, null));

        Assert.False(FinLocalDatabase.IsEncryptedFile(path));

        // Encrypt with AES-256 SQLCipher
        db.EncryptDatabase("Pin1234!");
        Assert.True(FinLocalDatabase.IsEncryptedFile(path));
        Assert.True(FinLocalDatabase.VerifyPassword(path, "Pin1234!"));
        Assert.False(FinLocalDatabase.VerifyPassword(path, "WrongPin"));

        // Reopen with password
        var encDb = new FinLocalDatabase(path, "Pin1234!");
        Assert.Equal(77.77m, encDb.GetYearSnapshot(2026).Rows.First(r => r.Category.Id == food.Id).Months[2].Total);

        // Change password
        encDb.ChangePassword("Pin1234!", "NewSecret99!");
        Assert.False(FinLocalDatabase.VerifyPassword(path, "Pin1234!"));
        Assert.True(FinLocalDatabase.VerifyPassword(path, "NewSecret99!"));

        // Encrypted backup & restore
        var backupPath = Path.Combine(_tempDir, "vault-backup.db");
        encDb.BackupToFile(backupPath);
        Assert.True(FinLocalDatabase.IsEncryptedFile(backupPath));
        Assert.True(FinLocalDatabase.VerifyPassword(backupPath, "NewSecret99!"));

        // Decrypt back to plaintext
        encDb.DecryptDatabase("NewSecret99!");
        Assert.False(FinLocalDatabase.IsEncryptedFile(path));
        var plainDb = new FinLocalDatabase(path);
        Assert.Equal(77.77m, plainDb.GetYearSnapshot(2026).Rows.First(r => r.Category.Id == food.Id).Months[2].Total);
    }

    [Fact]
    public void MultiAccounts_InternalTransferIsBudgetNeutralAndUpdatesNetWorth()
    {
        var db = CreateDb("accounts.db");
        db.SeedDefaultTemplateIfEmpty();
        var checking = db.UpsertAccount(new AccountRecord(0, "Compte courant", "checking", 1000m, "#4F46E5", "🏦", false, 0));
        var savings = db.UpsertAccount(new AccountRecord(0, "Livret A", "savings", 5000m, "#059669", "🐷", false, 1));
        var food = db.GetCategories().First(c => c.Name.Contains("Courses"));

        db.AddTransaction(new TransactionRecord(0, "2026-02-10", 2026, 2, food.Id, 100m, "Supermarché", false, "Manual", null, null, AccountId: checking.Id));
        db.AddInternalTransfer(checking.Id, savings.Id, 300m, "2026-02-15", "Épargne mensuelle");

        var list = db.GetAccounts();
        Assert.Equal(600m, list.Single(a => a.Id == checking.Id).CurrentBalance); // 1000 - 100 - 300
        Assert.Equal(5300m, list.Single(a => a.Id == savings.Id).CurrentBalance); // 5000 + 300

        // Budget snapshot must NOT count the internal transfer as income or expense
        var snap = db.GetYearSnapshot(2026);
        Assert.Equal(100m, snap.Months[1].TotalVariable);
        Assert.Equal(0m, snap.Months[1].TotalIncome);

        var nw = db.GetNetWorthHistory(2026);
        Assert.Equal(12, nw.Count);
        Assert.Equal(5900m, nw[1].NetWorth); // 600 + 5300
    }

    [Fact]
    public void SplitsAndLinkedRefunds_AdjustCategoryTotalsAccurately()
    {
        var db = CreateDb("splits.db");
        db.SeedDefaultTemplateIfEmpty();
        var cats = db.GetCategories();
        var food = cats.First(c => c.Name.Contains("Courses"));
        var home = cats.First(c => c.Section == CategorySection.Variable && c.Id != food.Id);
        var income = cats.First(c => c.Section == CategorySection.Income);

        // 110 € Carrefour split into 85 € Courses + 25 € other
        var tx = db.AddTransaction(new TransactionRecord(0, "2026-03-05", 2026, 3, food.Id, 110m, "Carrefour", false, "Manual", null, null));
        db.SetTransactionSplits(tx.Id, [
            new TransactionSplitRecord(0, tx.Id, food.Id, 85m, "Alim"),
            new TransactionSplitRecord(0, tx.Id, home.Id, 25m, "Entretien")
        ]);

        // Linked refund of 20 € reduces Courses net expense from 85 to 65
        db.AddTransaction(new TransactionRecord(0, "2026-03-07", 2026, 3, income.Id, 20m, "Remboursement ami", false, "Manual", null, null, LinkedTransactionId: tx.Id));

        var snap = db.GetYearSnapshot(2026);
        Assert.Equal(65m, snap.Rows.First(r => r.Category.Id == food.Id).Months[2].Total);
        Assert.Equal(25m, snap.Rows.First(r => r.Category.Id == home.Id).Months[2].Total);
    }

    [Fact]
    public void RolloverEnvelopes_CarryUnusedBudgetToNextMonth()
    {
        var db = CreateDb("rollover.db");
        var cat = db.UpsertCategory(new CategoryRecord(0, "Vêtements", CategorySection.Variable, "Achats", 10, 100m, 0m, "#7C3AED", false, "👕", RolloverEnabled: true));
        db.AddTransaction(new TransactionRecord(0, "2026-01-12", 2026, 1, cat.Id, 40m, "Chemise", false, "Manual", null, null));
        db.AddTransaction(new TransactionRecord(0, "2026-02-10", 2026, 2, cat.Id, 120m, "Manteau", false, "Manual", null, null));

        var snap = db.GetYearSnapshot(2026);
        var row = snap.Rows.Single(r => r.Category.Id == cat.Id);
        Assert.Equal(0m, row.Months[0].RolloverCarry);   // Jan: 0 carry, 100 - 40 = +60 left
        Assert.Equal(60m, row.Months[1].RolloverCarry);  // Feb: +60 carried (cap 160), 160 - 120 = +40 left
        Assert.Equal(40m, row.Months[2].RolloverCarry);  // Mar: +40 carried
    }

    [Fact]
    public void SmartRulesTagsAndBatchActions_WorkEndToEnd()
    {
        var db = CreateDb("rules-tags.db");
        db.SeedDefaultTemplateIfEmpty();
        var cats = db.GetCategories();
        var food = cats.First(c => c.Name.Contains("Courses"));
        var resto = cats.First(c => c.Name.Contains("Restaurants"));

        // Learn Smart Rule
        db.LearnCategorizationRule("CB BIOCOOP LYON 14/03", food.Id, false, "bio");
        var rules = db.GetCategorizationRules();
        Assert.NotEmpty(rules);

        // NLP parser picks #tags and Smart Rule
        var parsed = NaturalLanguageParser.ParseOffline("35 biocoop #vacances #bio", cats, new DateOnly(2026, 4, 1), rules);
        Assert.Equal(food.Id, parsed.CategoryId);
        Assert.NotNull(parsed.Tags);
        Assert.Contains("vacances", parsed.Tags!);
        Assert.Contains("bio", parsed.Tags!);

        // Batch update + tag summary + batch delete
        var t1 = db.AddTransaction(new TransactionRecord(0, "2026-04-02", 2026, 4, food.Id, 50m, "Op1", false, "Manual", null, null, Tags: ["vacances"]));
        var t2 = db.AddTransaction(new TransactionRecord(0, "2026-04-03", 2026, 4, food.Id, 30m, "Op2", false, "Manual", null, null));
        Assert.Equal(2, db.BatchUpdateTransactions([t1.Id, t2.Id], resto.Id, "ete", null));
        Assert.All(db.GetTransactions(2026, 4, resto.Id), tx => Assert.Contains("ete", tx.Tags ?? []));

        var summary = db.GetTagsSummary(2026);
        Assert.Contains(summary, s => s.Name == "ete" && s.TotalExpense == 80m);

        Assert.Equal(2, db.BatchDeleteTransactions([t1.Id, t2.Id]));
        Assert.Empty(db.GetTransactions(2026, 4, resto.Id));
    }

    [Fact]
    public void SubscriptionRadarAndCashflowForecast_DetectPriceHikeAndLowBalance()
    {
        var db = CreateDb("radar-forecast.db");
        db.SeedDefaultTemplateIfEmpty();
        var subCat = db.GetCategories().First(c => c.Section == CategorySection.Fixed);
        var today = DateOnly.FromDateTime(DateTime.Today);
        var d1 = today.AddMonths(-2).ToString("yyyy-MM-dd");
        var d2 = today.AddMonths(-1).ToString("yyyy-MM-dd");
        var d3 = today.ToString("yyyy-MM-dd");

        // Subscription with silent +3 € price hike
        db.AddTransaction(new TransactionRecord(0, d1, today.AddMonths(-2).Year, today.AddMonths(-2).Month, subCat.Id, 11.99m, "PRLV STREAMPLUS", false, "Manual", null, null));
        db.AddTransaction(new TransactionRecord(0, d2, today.AddMonths(-1).Year, today.AddMonths(-1).Month, subCat.Id, 11.99m, "PRLV STREAMPLUS", false, "Manual", null, null));
        db.AddTransaction(new TransactionRecord(0, d3, today.Year, today.Month, subCat.Id, 14.99m, "PRLV STREAMPLUS", false, "Manual", null, null));

        var radar = SubscriptionRadarService.DetectSubscriptions(db);
        var cand = Assert.Single(radar);
        Assert.True(cand.HasPriceIncrease);
        Assert.Equal(14.99m, cand.LatestAmount);
        Assert.Equal(11.99m, cand.PreviousAmount);

        // Forecast with low starting account balance + big upcoming recurring rent -> triggers belowThreshold
        db.UpsertAccount(new AccountRecord(0, "Courant", "checking", 500m, "#4F46E5", "🏦", false, 0));
        var nextDay = today.AddDays(3);
        db.UpsertRecurring(new RecurringRecord(0, "Loyer", subCat.Id, 800m, "monthly", nextDay.Day, 1, today.AddMonths(-1).ToString("yyyy-MM-dd"), true, null));

        var fc = CashflowForecastService.ComputeForecast(db, 30, 200m);
        Assert.Equal(31, fc.Days.Count); // today (day 0) + 30 days ahead
        Assert.True(fc.BelowThreshold);
        Assert.True(fc.MinBalance < 200m);
    }

    [Fact]
    public void UniversalImporter_ParsesOfxFitidQifAndManualCsvMapping()
    {
        var db = CreateDb("universal-import.db");
        db.SeedDefaultTemplateIfEmpty();
        var cats = db.GetCategories();

        var ofx = """
            <OFX>
            <STMTTRN>
            <TRNTYPE>DEBIT
            <DTPOSTED>20260412000000
            <TRNAMT>-49.90
            <FITID>FIT-998877
            <NAME>BOULANGERIE PAUL
            </STMTTRN>
            </OFX>
            """;
        var ofxRows = BankImportUniversalService.ParseAnyBankContent("releve.ofx", ofx, cats, []);
        Assert.Single(ofxRows);
        Assert.Equal("2026-04-12", ofxRows[0].Date);
        Assert.Equal(49.90m, ofxRows[0].Amount);
        Assert.StartsWith("ofx:", ofxRows[0].ExternalHash);
        // Re-parsing with the same FITID flags as duplicate
        var ofxDup = BankImportUniversalService.ParseAnyBankContent("releve.ofx", ofx, cats, [ofxRows[0].ExternalHash]);
        Assert.True(ofxDup[0].IsDuplicate);

        var qif = """
            !Type:Bank
            D15/04/2026
            T-32,50
            PPHARMACIE CENTRALE
            ^
            """;
        var qifRows = BankImportUniversalService.ParseAnyBankContent("export.qif", qif, cats, []);
        Assert.Single(qifRows);
        Assert.Equal("2026-04-15", qifRows[0].Date);
        Assert.Equal(32.50m, qifRows[0].Amount);

        var customCsv = "ColA|ColB|ColC\n2026-04-18|LIBELLE CUSTOM|-19,99\n";
        var mapped = BankImportUniversalService.ParseCsvWithMapping(
            customCsv,
            new CsvColumnMapping("|", 0, 0, 1, 2, -1, -1),
            cats,
            []);
        Assert.Single(mapped);
        Assert.Equal(19.99m, mapped[0].Amount);
        Assert.Equal("LIBELLE CUSTOM", mapped[0].Label);
    }

    [Fact]
    public void AttachmentsReorderAndOllamaTools_WorkCleanly()
    {
        var db = CreateDb("att-tools.db");
        db.SeedDefaultTemplateIfEmpty();
        var cats = db.GetCategories();
        var food = cats.First(c => c.Name.Contains("Courses"));

        // Reorder categories
        var ids = cats.Take(3).Select(c => c.Id).Reverse().ToList();
        db.ReorderCategories(ids);
        var reordered = db.GetCategories();
        Assert.True(reordered.First(c => c.Id == ids[0]).SortOrder < reordered.First(c => c.Id == ids[1]).SortOrder);

        // Attachment copy & cleanup
        var tx = db.AddTransaction(new TransactionRecord(0, "2026-05-01", 2026, 5, food.Id, 64.50m, "Ticket Fnac", false, "Manual", null, null));
        var sampleFile = Path.Combine(_tempDir, "ticket.pdf");
        File.WriteAllText(sampleFile, "%PDF-1.4 fake");
        var att = db.AddAttachmentFromFile(tx.Id, sampleFile, "2028-05-01");
        var storedPath = db.GetAttachmentFilePath(att.Id);
        Assert.NotNull(storedPath);
        Assert.True(File.Exists(storedPath!));
        Assert.Single(db.GetAttachments(tx.Id));
        db.DeleteAttachment(att.Id);
        Assert.Empty(db.GetAttachments(tx.Id));
        Assert.False(File.Exists(storedPath!));

        // Ollama v2 read-only SQLite tool execution
        using var args = System.Text.Json.JsonDocument.Parse("""{"query":"Fnac","year":2026}""");
        var toolResult = OllamaService.ExecuteReadOnlyTool(db, "search_transactions", args.RootElement, 2026, 5);
        Assert.Contains("Ticket Fnac", toolResult);
        Assert.Contains("64", toolResult);
    }

    // ==================== FinLocal v1.2.0 Regression Tests ====================

    [Fact]
    public void Bugfix_EncryptDatabaseDeletesPlaintextRekeyBackup()
    {
        var path = Path.Combine(_tempDir, "rekey-clean.db");
        var db = new FinLocalDatabase(path);
        db.SeedDefaultTemplateIfEmpty();

        db.EncryptDatabase("SafePin2026!");
        Assert.True(FinLocalDatabase.IsEncryptedFile(path));
        Assert.False(File.Exists(path + ".before-rekey.bak"));
        Assert.False(File.Exists(path + ".rekey.tmp"));
    }

    [Fact]
    public void Bugfix_PausedTransferRuleRemainsVisibleInSnapshot()
    {
        var db = CreateDb("paused-rule.db");
        var rent = db.UpsertCategory(new CategoryRecord(0, "Loyer", CategorySection.Fixed, "Logement", 10, 0, 0, "#4F46E5", false));
        db.SetMonthlyCellTotal(rent.Id, 2026, 1, 900m);

        var rule = db.UpsertTransferRule(new TransferRuleRecord(0, "Moitié loyer", "", 0.5m, 10, true, [new(rent.Id, 1)]));
        db.UpsertTransferRule(rule with { IsActive = false });

        var snap = db.GetYearSnapshot(2026);
        var loaded = Assert.Single(snap.TransferRules);
        Assert.False(loaded.Rule.IsActive);
        Assert.Equal("Moitié loyer", loaded.Rule.Name);
    }

    [Fact]
    public void Bugfix_ExcelImportReplacePreservesOtherYearsAccountsAndGoals()
    {
        var db1 = CreateDb("excel-src.db");
        db1.SeedDefaultTemplateIfEmpty();
        var sal = db1.GetCategories().First(c => c.Section == CategorySection.Income);
        db1.SetMonthlyCellTotal(sal.Id, 2026, 1, 3000m);
        var xlsx = Path.Combine(_tempDir, "b2026.xlsx");
        BudgetExcelService.ExportBudgetExcel(db1, 2026, xlsx);

        var db2 = CreateDb("excel-dst.db");
        db2.SeedDefaultTemplateIfEmpty();
        var sal2 = db2.GetCategories().First(c => c.Section == CategorySection.Income);
        db2.SetMonthlyCellTotal(sal2.Id, 2025, 6, 2500m); // Année 2025 à préserver
        db2.UpsertAccount(new AccountRecord(0, "Livret A", "savings", 4000m, "#059669", "🐷", false, 0));
        db2.UpsertGoal(new SavingsGoalRecord(0, "Vacances", "🏖️", "#4F46E5", 1500m, 500m, null, 0));

        BudgetExcelService.ImportBudgetExcel(db2, xlsx, 2026, replaceExistingData: true);

        Assert.Equal(2500m, db2.GetYearSnapshot(2025).Months[5].TotalIncome);
        Assert.Single(db2.GetAccounts());
        Assert.Single(db2.GetGoals());
        Assert.Equal(3000m, db2.GetYearSnapshot(2026).Months[0].TotalIncome);
    }

    [Fact]
    public void Bugfix_DeleteParentUnlinksRefundAndSetCellRespectsSplits()
    {
        var db = CreateDb("unlink-splits.db");
        db.SeedDefaultTemplateIfEmpty();
        var cats = db.GetCategories();
        var food = cats.First(c => c.Name.Contains("Courses"));
        var home = cats.First(c => c.Section == CategorySection.Variable && c.Id != food.Id);
        var income = cats.First(c => c.Section == CategorySection.Income);

        var parent = db.AddTransaction(new TransactionRecord(0, "2026-04-10", 2026, 4, food.Id, 100m, "Achat", false, "Manual", null, null));
        db.SetTransactionSplits(parent.Id, [
            new TransactionSplitRecord(0, parent.Id, food.Id, 70m, "Alim"),
            new TransactionSplitRecord(0, parent.Id, home.Id, 30m, "Maison")
        ]);
        var refund = db.AddTransaction(new TransactionRecord(0, "2026-04-11", 2026, 4, income.Id, 20m, "Remboursement", false, "Manual", null, null, LinkedTransactionId: parent.Id));

        // Éditer la cellule Courses à 150 € doit tenir compte des 70 € de split et 20 € de remboursement (net 50 € -> base +100 €)
        db.SetMonthlyCellTotal(food.Id, 2026, 4, 150m);
        Assert.Equal(150m, db.GetYearSnapshot(2026).Rows.First(r => r.Category.Id == food.Id).Months[3].Total);

        // Supprimer la dépense parente détache le remboursement pour qu'il ne disparaisse pas
        db.DeleteTransaction(parent.Id);
        var reloadedRefund = db.GetTransactions(2026, 4).Single(t => t.Id == refund.Id);
        Assert.Null(reloadedRefund.LinkedTransactionId);
    }

    [Fact]
    public void Bugfix_OllamaToolsHandleNullJsonArgumentsSafely()
    {
        var db = CreateDb("ollama-nulls.db");
        db.SeedDefaultTemplateIfEmpty();
        using var nullArgs = System.Text.Json.JsonDocument.Parse("""{"query": null, "year": null, "month": null}""");
        var res = OllamaService.ExecuteReadOnlyTool(db, "search_transactions", nullArgs.RootElement, 2026, 5);
        Assert.Contains("matches", res);
    }
}
