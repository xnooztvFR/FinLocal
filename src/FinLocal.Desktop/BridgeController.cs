using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Windows;
using FinLocal.Core;
using Microsoft.Win32;

namespace FinLocal.Desktop;

public sealed class BridgeController
{
    public static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) }
    };

    private readonly FinLocalDatabase _db;
    private readonly OllamaService _ollama = new();
    private readonly UpdateService _updates = new();
    private readonly Window _owner;
    private readonly Action<string> _onThemeChanged;
    private readonly Action<string, object?> _emitEvent;
    private CancellationTokenSource? _quickParseCts;
    private readonly object _quickParseLock = new();

    public BridgeController(
        FinLocalDatabase db,
        Window owner,
        Action<string> onThemeChanged,
        Action<string, object?> emitEvent)
    {
        _db = db;
        _owner = owner;
        _onThemeChanged = onThemeChanged;
        _emitEvent = emitEvent;
    }

    public async Task<object?> DispatchAsync(string method, JsonElement p)
    {
        return method switch
        {
            "app.bootstrap" => await Task.Run(Bootstrap),
            "settings.save" => await Task.Run(() => SaveSettings(p)),
            "budget.getYear" => await Task.Run(() => _db.GetYearSnapshot(GetInt(p, "year", DateTime.Today.Year))),
            "budget.setCell" => await Task.Run(() => SetCell(p)),
            "budget.copyPrevMonth" => await Task.Run(() => CopyPrevMonth(p)),
            "budget.copyMonth" => await Task.Run(() => CopyMonth(p)),
            "dashboard.getDailyData" => await Task.Run(() => GetDashboardDailyData(p)),
            "categories.upsert" => await Task.Run(() => UpsertCategory(p)),
            "categories.delete" => await Task.Run(() => DeleteCategory(p)),
            "categories.all" => await Task.Run(_db.GetAllCategories),
            "goals.list" => await Task.Run(_db.GetGoals),
            "goals.upsert" => await Task.Run(() => UpsertGoal(p)),
            "goals.adjust" => await Task.Run(() => AdjustGoal(p)),
            "goals.delete" => await Task.Run(() => DeleteGoal(p)),
            "recurring.list" => await Task.Run(ListRecurring),
            "recurring.upsert" => await Task.Run(() => UpsertRecurring(p)),
            "recurring.delete" => await Task.Run(() => DeleteRecurring(p)),
            "transactions.list" => await Task.Run(() => ListTransactions(p)),
            "transactions.add" => await Task.Run(() => AddTransaction(p)),
            "transactions.update" => await Task.Run(() => UpdateTransaction(p)),
            "transactions.delete" => await Task.Run(() => DeleteTransaction(p)),
            "rules.upsert" => await Task.Run(() => UpsertRule(p)),
            "rules.delete" => await Task.Run(() => DeleteRule(p)),
            "installments.create" => await Task.Run(() => CreateInstallment(p)),
            "installments.delete" => await Task.Run(() => DeleteInstallment(p)),
            "onboarding.startFresh" => await Task.Run(() => StartFresh(p)),
            "onboarding.loadDemo" => await Task.Run(() => LoadDemo(p)),
            "data.resetAll" => await Task.Run(() => ResetAllData(p)),
            "excel.pickAndImport" => await PickAndImportExcelAsync(p),
            "excel.export" => await ExportExcelAsync(p),
            "csv.pickAndPreview" => await PickAndPreviewCsvAsync(),
            "csv.commit" => await Task.Run(() => CommitCsv(p)),
            "ai.status" => await GetOllamaStatusAsync(p),
            "ai.parseQuick" => await ParseQuickEntryAsync(p),
            "ai.chat" => await ChatAsync(p),
            "ai.openOllamaDownload" => OpenUrl("https://ollama.com/download/windows"),
            "updates.check" => await _updates.CheckForUpdatesAsync(),
            "updates.apply" => await _updates.DownloadAndApplyAsync(pct => _emitEvent("update.progress", new { percent = pct })),
            "backup.exportDb" => await ExportDbBackupAsync(),
            "backup.restoreDb" => await RestoreDbBackupAsync(),
            "backup.openDataFolder" => OpenDataFolder(),
            _ => throw new InvalidOperationException($"Méthode inconnue : {method}")
        };
    }

    private object GetDashboardDailyData(JsonElement p)
    {
        var year = GetInt(p, "year", DateTime.Today.Year);
        var month = Math.Clamp(GetInt(p, "month", DateTime.Today.Month), 1, 12);
        return _db.GetDashboardDailyData(year, month);
    }

    private object Bootstrap()
    {
        var settings = _db.GetSettings();
        _onThemeChanged(settings.Theme);

        var recurringGenerated = 0;
        try { recurringGenerated = _db.GenerateDueRecurring(DateOnly.FromDateTime(DateTime.Today)); }
        catch { /* une récurrence invalide ne doit jamais empêcher le démarrage */ }

        var desktopBudget = FindDesktopBudgetExcel();
        var hasCats = _db.HasAnyCategories();
        var snap = _db.GetYearSnapshot(settings.ActiveYear);

        return new
        {
            version = _updates.GetCurrentVersion(),
            repoUrl = UpdateService.RepoUrl,
            dbPath = _db.DbPath,
            desktopBudgetPath = desktopBudget,
            hasCategories = hasCats,
            settings,
            yearSnapshot = snap,
            recurringGenerated
        };
    }

    private object SaveSettings(JsonElement p)
    {
        var s = p.Deserialize<AppSettings>(JsonOpts) ?? _db.GetSettings();
        _db.SaveSettings(s);
        _onThemeChanged(s.Theme);
        return s;
    }

    private object SetCell(JsonElement p)
    {
        var categoryId = p.GetProperty("categoryId").GetInt64();
        var year = p.GetProperty("year").GetInt32();
        var month = p.GetProperty("month").GetInt32();
        var amount = p.GetProperty("amount").GetDecimal();
        var note = p.TryGetProperty("note", out var n) ? n.GetString() : null;
        _db.SetMonthlyCellTotal(categoryId, year, month, amount, "Manual", note);
        return _db.GetYearSnapshot(year);
    }

    private object CopyPrevMonth(JsonElement p)
    {
        var year = p.GetProperty("year").GetInt32();
        var month = p.GetProperty("month").GetInt32();
        var overwrite = p.TryGetProperty("overwrite", out var o) && o.GetBoolean();
        var prevDate = new DateOnly(year, month, 1).AddMonths(-1);
        var copied = _db.CopyFixedAndIncomeToMonth(prevDate.Year, prevDate.Month, year, month, overwrite);
        return new { copied, snapshot = _db.GetYearSnapshot(year) };
    }

    private object CopyMonth(JsonElement p)
    {
        var fromYear = GetInt(p, "fromYear", DateTime.Today.Year);
        var fromMonth = Math.Clamp(GetInt(p, "fromMonth", 1), 1, 12);
        var toYear = GetInt(p, "toYear", fromYear);
        var toMonth = Math.Clamp(GetInt(p, "toMonth", 1), 1, 12);
        var overwrite = p.TryGetProperty("overwrite", out var o) && o.GetBoolean();
        var copied = _db.CopyFixedAndIncomeToMonth(fromYear, fromMonth, toYear, toMonth, overwrite);
        return new { copied, snapshot = _db.GetYearSnapshot(toYear) };
    }

    private object UpsertCategory(JsonElement p)
    {
        var cat = p.GetProperty("category").Deserialize<CategoryRecord>(JsonOpts)
                  ?? throw new InvalidOperationException("Catégorie invalide.");
        var year = GetInt(p, "year", DateTime.Today.Year);
        var saved = _db.UpsertCategory(cat);
        return new { category = saved, snapshot = _db.GetYearSnapshot(year) };
    }

    private object DeleteCategory(JsonElement p)
    {
        var id = p.GetProperty("id").GetInt64();
        var year = GetInt(p, "year", DateTime.Today.Year);
        _db.DeleteCategory(id);
        return _db.GetYearSnapshot(year);
    }

    private object UpsertGoal(JsonElement p)
    {
        var goal = p.GetProperty("goal").Deserialize<SavingsGoalRecord>(JsonOpts)
                   ?? throw new InvalidOperationException("Objectif invalide.");
        _db.UpsertGoal(goal);
        return _db.GetGoals();
    }

    private object AdjustGoal(JsonElement p)
    {
        _db.AdjustGoal(p.GetProperty("id").GetInt64(), p.GetProperty("delta").GetDecimal());
        return _db.GetGoals();
    }

    private object DeleteGoal(JsonElement p)
    {
        _db.DeleteGoal(p.GetProperty("id").GetInt64());
        return _db.GetGoals();
    }

    private object ListRecurring()
    {
        var today = DateOnly.FromDateTime(DateTime.Today);
        return _db.GetRecurring().Select(r => new
        {
            r.Id, r.Name, r.CategoryId, r.Amount, r.Frequency, r.DayOfMonth, r.MonthOfYear, r.StartDate, r.IsActive, r.LastGenerated,
            NextDate = r.IsActive ? FinLocalDatabase.NextOccurrence(r, today)?.ToString("yyyy-MM-dd") : null
        }).ToList();
    }

    private object UpsertRecurring(JsonElement p)
    {
        var item = p.GetProperty("item").Deserialize<RecurringRecord>(JsonOpts)
                   ?? throw new InvalidOperationException("Récurrence invalide.");
        var year = GetInt(p, "year", DateTime.Today.Year);
        _db.UpsertRecurring(item);
        var generated = _db.GenerateDueRecurring(DateOnly.FromDateTime(DateTime.Today));
        return new { items = ListRecurring(), generated, snapshot = _db.GetYearSnapshot(year) };
    }

    private object DeleteRecurring(JsonElement p)
    {
        _db.DeleteRecurring(p.GetProperty("id").GetInt64());
        return ListRecurring();
    }

    private object ListTransactions(JsonElement p)
    {
        var year = GetInt(p, "year", DateTime.Today.Year);
        int? month = p.TryGetProperty("month", out var m) && m.ValueKind == JsonValueKind.Number ? m.GetInt32() : null;
        long? catId = p.TryGetProperty("categoryId", out var c) && c.ValueKind == JsonValueKind.Number ? c.GetInt64() : null;
        return _db.GetTransactions(year, month, catId);
    }

    private object AddTransaction(JsonElement p)
    {
        var tx = p.GetProperty("transaction").Deserialize<TransactionRecord>(JsonOpts)
                 ?? throw new InvalidOperationException("Opération invalide.");
        var activeYear = GetInt(p, "activeYear", tx.Year > 0 ? tx.Year : DateTime.Today.Year);
        var added = _db.AddTransaction(tx);
        return new { transaction = added, snapshot = _db.GetYearSnapshot(activeYear) };
    }

    private object UpdateTransaction(JsonElement p)
    {
        var tx = p.GetProperty("transaction").Deserialize<TransactionRecord>(JsonOpts)
                 ?? throw new InvalidOperationException("Opération invalide.");
        var activeYear = GetInt(p, "activeYear", tx.Year);
        _db.UpdateTransaction(tx);
        return _db.GetYearSnapshot(activeYear);
    }

    private object DeleteTransaction(JsonElement p)
    {
        var id = p.GetProperty("id").GetInt64();
        var year = GetInt(p, "year", DateTime.Today.Year);
        _db.DeleteTransaction(id);
        return _db.GetYearSnapshot(year);
    }

    private object UpsertRule(JsonElement p)
    {
        var rule = p.GetProperty("rule").Deserialize<TransferRuleRecord>(JsonOpts)
                   ?? throw new InvalidOperationException("Règle invalide.");
        var year = GetInt(p, "year", DateTime.Today.Year);
        var saved = _db.UpsertTransferRule(rule);
        return new { rule = saved, snapshot = _db.GetYearSnapshot(year) };
    }

    private object DeleteRule(JsonElement p)
    {
        var id = p.GetProperty("id").GetInt64();
        var year = GetInt(p, "year", DateTime.Today.Year);
        _db.DeleteTransferRule(id);
        return _db.GetYearSnapshot(year);
    }

    private object CreateInstallment(JsonElement p)
    {
        var plan = p.GetProperty("plan").Deserialize<InstallmentPlanRecord>(JsonOpts)
                   ?? throw new InvalidOperationException("Échéancier invalide.");
        var year = GetInt(p, "year", plan.StartYear);
        var saved = _db.CreateInstallmentPlan(plan);
        return new { plan = saved, snapshot = _db.GetYearSnapshot(year) };
    }

    private object DeleteInstallment(JsonElement p)
    {
        var id = p.GetProperty("id").GetInt64();
        var year = GetInt(p, "year", DateTime.Today.Year);
        _db.DeleteInstallmentPlan(id);
        return _db.GetYearSnapshot(year);
    }

    private object StartFresh(JsonElement p)
    {
        var displayName = p.TryGetProperty("displayName", out var d) ? d.GetString() ?? "" : "";
        _db.SeedDefaultTemplateIfEmpty();
        var settings = _db.GetSettings() with { Onboarded = true, DisplayName = displayName };
        _db.SaveSettings(settings);
        return new { settings, snapshot = _db.GetYearSnapshot(settings.ActiveYear) };
    }

    private object LoadDemo(JsonElement p)
    {
        var year = GetInt(p, "year", DateTime.Today.Year);
        var displayName = p.TryGetProperty("displayName", out var d) ? d.GetString() ?? "" : _db.GetSettings().DisplayName;
        _db.SeedDemoData(year);
        var settings = _db.GetSettings() with { Onboarded = true, ActiveYear = year, DisplayName = displayName };
        _db.SaveSettings(settings);
        return new { settings, snapshot = _db.GetYearSnapshot(year) };
    }

    private object ResetAllData(JsonElement p)
    {
        var year = GetInt(p, "year", DateTime.Today.Year);
        _db.ClearAllBudgetData();
        _db.SeedDefaultTemplateIfEmpty();
        return _db.GetYearSnapshot(year);
    }

    private async Task<object> PickAndImportExcelAsync(JsonElement p)
    {
        var year = GetInt(p, "year", DateTime.Today.Year);
        var replace = !p.TryGetProperty("replace", out var rep) || rep.GetBoolean();
        var useDesktopBudget = p.TryGetProperty("useDesktopBudget", out var udb) && udb.ValueKind == JsonValueKind.True;

        // Sécurité (SEC-06) : jamais de chemin arbitraire venu du JS ; seul le Budget.xlsx détecté côté C# ou un dialogue natif Windows est accepté.
        var path = useDesktopBudget ? FindDesktopBudgetExcel() : null;

        if (string.IsNullOrWhiteSpace(path))
        {
            path = await _owner.Dispatcher.InvokeAsync(() =>
            {
                var dlg = new OpenFileDialog
                {
                    Title = "Choisir un tableau Excel de budget (.xlsx)",
                    Filter = "Classeurs Excel (*.xlsx)|*.xlsx|Tous les fichiers (*.*)|*.*",
                    InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.Desktop)
                };
                return dlg.ShowDialog(_owner) == true ? dlg.FileName : null;
            });
        }

        if (string.IsNullOrWhiteSpace(path))
            return new { cancelled = true };

        var summary = await Task.Run(() => BudgetExcelService.ImportBudgetExcel(_db, path, year, replace));
        var settings = _db.GetSettings() with { Onboarded = true, ActiveYear = year };
        _db.SaveSettings(settings);

        return new
        {
            cancelled = false,
            summary,
            settings,
            snapshot = _db.GetYearSnapshot(year)
        };
    }

    private async Task<object> ExportExcelAsync(JsonElement p)
    {
        var year = GetInt(p, "year", DateTime.Today.Year);
        var path = await _owner.Dispatcher.InvokeAsync(() =>
        {
            var dlg = new SaveFileDialog
            {
                Title = "Exporter le budget vers Excel",
                Filter = "Classeur Excel (*.xlsx)|*.xlsx",
                FileName = $"FinLocal_Budget_{year}.xlsx",
                InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.Desktop)
            };
            return dlg.ShowDialog(_owner) == true ? dlg.FileName : null;
        });

        if (string.IsNullOrWhiteSpace(path))
            return new { cancelled = true };

        var currency = CurrencyInfo.ToSymbol(_db.GetSettings().Currency);
        await Task.Run(() => BudgetExcelService.ExportBudgetExcel(_db, year, path, currency));
        return new { cancelled = false, path };
    }

    private async Task<object> PickAndPreviewCsvAsync()
    {
        var path = await _owner.Dispatcher.InvokeAsync(() =>
        {
            var dlg = new OpenFileDialog
            {
                Title = "Importer un relevé bancaire (.csv)",
                Filter = "Fichiers CSV (*.csv)|*.csv|Tous les fichiers (*.*)|*.*",
                InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile)
            };
            return dlg.ShowDialog(_owner) == true ? dlg.FileName : null;
        });

        if (string.IsNullOrWhiteSpace(path))
            return new { cancelled = true };

        var cats = _db.GetCategories();
        var hashes = _db.GetExistingExternalHashes();
        var rows = await Task.Run(() => BankCsvImportService.ParseCsv(path, cats, hashes));
        return new { cancelled = false, fileName = Path.GetFileName(path), rows };
    }

    private object CommitCsv(JsonElement p)
    {
        var year = GetInt(p, "year", DateTime.Today.Year);
        var rows = p.GetProperty("rows").Deserialize<List<CsvCommitItem>>(JsonOpts) ?? [];
        var toInsert = rows
            .Where(r => r.CategoryId > 0 && r.Amount > 0)
            .Select(r => new TransactionRecord(
                Id: 0,
                Date: r.Date,
                Year: 0,
                Month: 0,
                CategoryId: r.CategoryId,
                Amount: r.Amount,
                Label: r.Label,
                IsMonthlyBase: false,
                Source: "CsvImport",
                InstallmentPlanId: null,
                ExternalHash: r.ExternalHash));

        var added = _db.AddTransactionsBatch(toInsert);
        return new { added, snapshot = _db.GetYearSnapshot(year) };
    }

    private async Task<object> GetOllamaStatusAsync(JsonElement p)
    {
        var s = _db.GetSettings();
        var url = p.TryGetProperty("url", out var u) && !string.IsNullOrWhiteSpace(u.GetString()) ? u.GetString()! : s.OllamaUrl;
        var model = p.TryGetProperty("model", out var m) && !string.IsNullOrWhiteSpace(m.GetString()) ? m.GetString()! : s.OllamaModel;
        var force = p.TryGetProperty("force", out var f) && f.ValueKind == JsonValueKind.True;
        return await _ollama.GetStatusAsync(url, model, forceRefresh: force);
    }

    private async Task<object> ParseQuickEntryAsync(JsonElement p)
    {
        var text = p.GetProperty("text").GetString() ?? "";
        var useAi = !p.TryGetProperty("useAi", out var a) || a.GetBoolean();
        var cats = await Task.Run(() => _db.GetCategories());

        if (!useAi)
            return NaturalLanguageParser.ParseOffline(text, cats);

        var settings = await Task.Run(_db.GetSettings);
        if (!settings.AiEnabled)
            return NaturalLanguageParser.ParseOffline(text, cats);

        // Annule toute analyse IA précédente encore en vol pour ne pas saturer le GPU pendant la frappe
        CancellationTokenSource cts;
        lock (_quickParseLock)
        {
            _quickParseCts?.Cancel();
            _quickParseCts?.Dispose();
            _quickParseCts = new CancellationTokenSource();
            cts = _quickParseCts;
        }

        var status = await _ollama.GetStatusAsync(settings.OllamaUrl, settings.OllamaModel, forceRefresh: false, ct: cts.Token);
        if (status.Available && status.InstalledModels.Count > 0)
            return await _ollama.ParseQuickEntryWithAiAsync(status.Url, status.SelectedModel, text, cats, cts.Token);

        return NaturalLanguageParser.ParseOffline(text, cats);
    }

    private async Task<object> ChatAsync(JsonElement p)
    {
        var question = p.GetProperty("question").GetString() ?? "";
        var year = GetInt(p, "year", DateTime.Today.Year);
        var month = GetInt(p, "month", DateTime.Today.Month);
        var history = p.TryGetProperty("history", out var h)
            ? h.Deserialize<List<ChatMessageDto>>(JsonOpts) ?? []
            : [];

        var settings = await Task.Run(_db.GetSettings);
        var status = await _ollama.GetStatusAsync(settings.OllamaUrl, settings.OllamaModel, forceRefresh: false);
        if (!status.Available)
            throw new InvalidOperationException(status.Error ?? "Ollama n'est pas détecté en local. Lance Ollama puis réessaie.");
        if (status.InstalledModels.Count == 0)
            throw new InvalidOperationException("Aucun modèle installé dans Ollama (lance : ollama pull qwen2.5:7b).");

        var ctx = await Task.Run(() => _db.BuildCompactAiContext(year, month));
        var reply = await _ollama.ChatAboutBudgetAsync(status.Url, status.SelectedModel, ctx, history, question, settings.Currency);
        return new { reply, model = status.SelectedModel };
    }

    private async Task<object> ExportDbBackupAsync()
    {
        var path = await _owner.Dispatcher.InvokeAsync(() =>
        {
            var dlg = new SaveFileDialog
            {
                Title = "Sauvegarder la base FinLocal",
                Filter = "Base SQLite (*.db)|*.db",
                FileName = $"FinLocal_Backup_{DateTime.Today:yyyy-MM-dd}.db",
                InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.Desktop)
            };
            return dlg.ShowDialog(_owner) == true ? dlg.FileName : null;
        });

        if (string.IsNullOrWhiteSpace(path)) return new { cancelled = true };
        await Task.Run(() => _db.BackupToFile(path));
        return new { cancelled = false, path };
    }

    private async Task<object> RestoreDbBackupAsync()
    {
        var path = await _owner.Dispatcher.InvokeAsync(() =>
        {
            var dlg = new OpenFileDialog
            {
                Title = "Restaurer une sauvegarde FinLocal (.db)",
                Filter = "Base SQLite (*.db)|*.db|Tous les fichiers (*.*)|*.*",
                InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.Desktop)
            };
            return dlg.ShowDialog(_owner) == true ? dlg.FileName : null;
        });

        if (string.IsNullOrWhiteSpace(path)) return new { cancelled = true };
        await Task.Run(() => _db.RestoreFromFile(path));
        var settings = _db.GetSettings();
        _onThemeChanged(settings.Theme);
        return new
        {
            cancelled = false,
            path,
            settings,
            snapshot = _db.GetYearSnapshot(settings.ActiveYear)
        };
    }

    private object OpenDataFolder()
    {
        var dir = Path.GetDirectoryName(_db.DbPath);
        if (!string.IsNullOrWhiteSpace(dir) && Directory.Exists(dir))
            Process.Start(new ProcessStartInfo("explorer.exe", dir) { UseShellExecute = true });
        return new { ok = true };
    }

    private static object OpenUrl(string url)
    {
        Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
        return new { ok = true };
    }

    private static string? FindDesktopBudgetExcel()
    {
        var candidates = new[]
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Desktop), "Budget.xlsx"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Desktop", "Budget.xlsx"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "OneDrive", "Desktop", "Budget.xlsx"),
        };
        return candidates.FirstOrDefault(File.Exists);
    }

    private static int GetInt(JsonElement p, string prop, int fallback) =>
        p.ValueKind == JsonValueKind.Object && p.TryGetProperty(prop, out var el) && el.TryGetInt32(out var v) ? v : fallback;

    private sealed record CsvCommitItem(string Date, string Label, decimal Amount, long CategoryId, string? ExternalHash);
}
