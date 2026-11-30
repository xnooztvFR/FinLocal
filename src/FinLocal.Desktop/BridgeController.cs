using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Windows;
using System.Windows.Interop;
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

    private readonly VaultService _vault;
    private readonly OllamaService _ollama = new();
    private readonly UpdateService _updates = new();
    private readonly Window _owner;
    private readonly Action<string> _onThemeChanged;
    private readonly Action<string, object?> _emitEvent;
    private readonly Func<string, Task<bool>> _exportPdf;
    private CancellationTokenSource? _quickParseCts;
    private readonly object _quickParseLock = new();
    private string? _lastImportedRawText;
    private string? _lastImportedFileName;

    private FinLocalDatabase Db => _vault.RequireUnlockedDb();

    public BridgeController(
        VaultService vault,
        Window owner,
        Action<string> onThemeChanged,
        Action<string, object?> emitEvent,
        Func<string, Task<bool>> exportPdf)
    {
        _vault = vault;
        _owner = owner;
        _onThemeChanged = onThemeChanged;
        _emitEvent = emitEvent;
        _exportPdf = exportPdf;
    }

    public async Task<object?> DispatchAsync(string method, JsonElement p)
    {
        return method switch
        {
            // Coffre-fort & Bootstrap (autorisés même verrouillé)
            "app.bootstrap" => await Task.Run(Bootstrap),
            "vault.status" => await Task.Run(_vault.GetStatus),
            "vault.unlock" => await Task.Run(() => UnlockVault(p)),
            "vault.unlockHello" => await UnlockVaultHelloAsync(),
            "vault.lock" => await Task.Run(() =>
            {
                _lastImportedRawText = null;
                _lastImportedFileName = null;
                _vault.Lock();
                return _vault.GetStatus();
            }),
            "vault.enable" => await Task.Run(() => EnableVault(p)),
            "vault.changePassword" => await Task.Run(() => ChangeVaultPassword(p)),
            "vault.disable" => await Task.Run(() => DisableVault(p)),
            "vault.setHello" => await Task.Run(() => SetVaultHello(p)),

            // Réglages & Budget
            "settings.save" => await Task.Run(() => SaveSettings(p)),
            "budget.getYear" => await Task.Run(() => Db.GetYearSnapshot(GetInt(p, "year", DateTime.Today.Year))),
            "budget.setCell" => await Task.Run(() => SetCell(p)),
            "budget.copyPrevMonth" => await Task.Run(() => CopyPrevMonth(p)),
            "budget.copyMonth" => await Task.Run(() => CopyMonth(p)),
            "dashboard.getDailyData" => await Task.Run(() => GetDashboardDailyData(p)),

            // Catégories
            "categories.upsert" => await Task.Run(() => UpsertCategory(p)),
            "categories.delete" => await Task.Run(() => DeleteCategory(p)),
            "categories.all" => await Task.Run(Db.GetAllCategories),
            "categories.reorder" => await Task.Run(() => ReorderCategories(p)),

            // Multi-comptes & Patrimoine (#01)
            "accounts.list" => await Task.Run(() => Db.GetAccounts(p.TryGetProperty("includeArchived", out var ia) && ia.ValueKind == JsonValueKind.True)),
            "accounts.upsert" => await Task.Run(() => UpsertAccount(p)),
            "accounts.delete" => await Task.Run(() => DeleteAccount(p)),
            "accounts.transfer" => await Task.Run(() => InternalTransfer(p)),
            "accounts.netWorth" => await Task.Run(() => Db.GetNetWorthHistory(GetInt(p, "year", DateTime.Today.Year))),

            // Smart Rules (#02), Radar abonnements (#03), Forecast (#05)
            "smartRules.list" => await Task.Run(Db.GetCategorizationRules),
            "smartRules.upsert" => await Task.Run(() => UpsertSmartRule(p)),
            "smartRules.delete" => await Task.Run(() => DeleteSmartRule(p)),
            "subscriptions.radar" => await Task.Run(() => SubscriptionRadarService.DetectSubscriptions(Db)),
            "forecast.get" => await Task.Run(() => GetForecast(p)),

            // Objectifs & Récurrences
            "goals.list" => await Task.Run(Db.GetGoals),
            "goals.upsert" => await Task.Run(() => UpsertGoal(p)),
            "goals.adjust" => await Task.Run(() => AdjustGoal(p)),
            "goals.delete" => await Task.Run(() => DeleteGoal(p)),
            "recurring.list" => await Task.Run(ListRecurring),
            "recurring.upsert" => await Task.Run(() => UpsertRecurring(p)),
            "recurring.delete" => await Task.Run(() => DeleteRecurring(p)),

            // Opérations, Batch (#11), Splits (#04), Tags (#07), Pièces jointes (#08)
            "transactions.list" => await Task.Run(() => ListTransactions(p)),
            "transactions.add" => await Task.Run(() => AddTransaction(p)),
            "transactions.update" => await Task.Run(() => UpdateTransaction(p)),
            "transactions.delete" => await Task.Run(() => DeleteTransaction(p)),
            "transactions.batchUpdate" => await Task.Run(() => BatchUpdateTransactions(p)),
            "transactions.batchDelete" => await Task.Run(() => BatchDeleteTransactions(p)),
            "transactions.setSplits" => await Task.Run(() => SetTransactionSplits(p)),
            "tags.summary" => await Task.Run(() => Db.GetTagsSummary(p.ValueKind == JsonValueKind.Object && p.TryGetProperty("year", out var ty) && ty.ValueKind == JsonValueKind.Number && ty.TryGetInt32(out var yv) ? yv : null)),
            "attachments.list" => await Task.Run(() => Db.GetAttachments(p.GetProperty("transactionId").GetInt64())),
            "attachments.pickAndAdd" => await PickAndAddAttachmentAsync(p),
            "attachments.open" => await Task.Run(() => OpenAttachment(p)),
            "attachments.delete" => await Task.Run(() => DeleteAttachment(p)),
            "attachments.ocrReceipt" => await OcrReceiptAsync(p),

            // Règles & Échéances
            "rules.upsert" => await Task.Run(() => UpsertRule(p)),
            "rules.delete" => await Task.Run(() => DeleteRule(p)),
            "installments.create" => await Task.Run(() => CreateInstallment(p)),
            "installments.delete" => await Task.Run(() => DeleteInstallment(p)),

            // Onboarding & Données
            "onboarding.startFresh" => await Task.Run(() => StartFresh(p)),
            "onboarding.loadDemo" => await Task.Run(() => LoadDemo(p)),
            "data.resetAll" => await Task.Run(() => ResetAllData(p)),
            "excel.pickAndImport" => await PickAndImportExcelAsync(p),
            "excel.export" => await ExportExcelAsync(p),

            // Import universel CSV / OFX / QFX / QIF (#15)
            "csv.pickAndPreview" => await PickAndPreviewBankFileAsync(),
            "csv.previewDrop" => await Task.Run(() => PreviewDroppedBankFile(p)),
            "csv.reparseWithMapping" => await Task.Run(() => ReparseCsvWithMapping(p)),
            "csv.commit" => await Task.Run(() => CommitCsv(p)),

            // Analyse avancée & PDF (#12)
            "analysis.multiYear" => await Task.Run(Db.GetMultiYearSummaries),
            "analysis.heatmap" => await Task.Run(() => Db.GetDailyHeatmap(GetInt(p, "year", DateTime.Today.Year))),
            "analysis.exportPdf" => await ExportPdfAsync(p),

            // IA Locale Ollama v2 (#18)
            "ai.status" => await GetOllamaStatusAsync(p),
            "ai.parseQuick" => await ParseQuickEntryAsync(p),
            "ai.chat" => await ChatAsync(p),
            "ai.chatStream" => await ChatStreamAsync(p),
            "ai.openOllamaDownload" => OpenUrl("https://ollama.com/download/windows"),

            // Mises à jour & Sauvegardes
            "updates.check" => await _updates.CheckForUpdatesAsync(),
            "updates.apply" => await _updates.DownloadAndApplyAsync(pct => _emitEvent("update.progress", new { percent = pct })),
            "backup.exportDb" => await ExportDbBackupAsync(),
            "backup.restoreDb" => await RestoreDbBackupAsync(),
            "backup.openDataFolder" => OpenDataFolder(),
            _ => throw new InvalidOperationException($"Méthode inconnue : {method}")
        };
    }

    // ---- Coffre-fort & Bootstrap ----

    private object Bootstrap()
    {
        var vaultStatus = _vault.GetStatus();
        if (_vault.IsLocked)
        {
            return new
            {
                locked = true,
                vault = vaultStatus,
                version = _updates.GetCurrentVersion(),
                repoUrl = UpdateService.RepoUrl,
                dbPath = _vault.DbPath
            };
        }

        var db = Db;
        var settings = db.GetSettings();
        _onThemeChanged(settings.Theme);

        var recurringGenerated = 0;
        try { recurringGenerated = db.GenerateDueRecurring(DateOnly.FromDateTime(DateTime.Today)); }
        catch { /* une récurrence invalide ne doit jamais empêcher le démarrage */ }

        var desktopBudget = FindDesktopBudgetExcel();
        var hasCats = db.HasAnyCategories();
        var snap = db.GetYearSnapshot(settings.ActiveYear);

        return new
        {
            locked = false,
            vault = vaultStatus,
            version = _updates.GetCurrentVersion(),
            repoUrl = UpdateService.RepoUrl,
            dbPath = db.DbPath,
            desktopBudgetPath = desktopBudget,
            hasCategories = hasCats,
            settings,
            yearSnapshot = snap,
            recurringGenerated
        };
    }

    private object UnlockVault(JsonElement p)
    {
        var pwd = p.TryGetProperty("password", out var el) ? el.GetString() ?? "" : "";
        if (!_vault.UnlockWithPassword(pwd))
            throw new InvalidOperationException("Code ou mot de passe incorrect.");
        return Bootstrap();
    }

    private async Task<object> UnlockVaultHelloAsync()
    {
        var hwnd = await _owner.Dispatcher.InvokeAsync(() => new WindowInteropHelper(_owner).Handle);
        var ok = await Task.Run(() => _vault.UnlockWithWindowsHello(hwnd));
        if (!ok)
            throw new InvalidOperationException("Authentification Windows Hello annulée ou refusée.");
        return await Task.Run(Bootstrap);
    }

    private object EnableVault(JsonElement p)
    {
        var pwd = p.GetProperty("password").GetString() ?? "";
        var hello = p.TryGetProperty("windowsHello", out var h) && h.ValueKind == JsonValueKind.True;
        _vault.EnableEncryption(pwd, hello);
        return _vault.GetStatus();
    }

    private object ChangeVaultPassword(JsonElement p)
    {
        var cur = p.GetProperty("currentPassword").GetString() ?? "";
        var next = p.GetProperty("newPassword").GetString() ?? "";
        _vault.ChangePassword(cur, next);
        return _vault.GetStatus();
    }

    private object DisableVault(JsonElement p)
    {
        var cur = p.GetProperty("currentPassword").GetString() ?? "";
        _vault.DisableEncryption(cur);
        return _vault.GetStatus();
    }

    private object SetVaultHello(JsonElement p)
    {
        var cur = p.TryGetProperty("currentPassword", out var c) ? c.GetString() ?? "" : "";
        var enabled = p.TryGetProperty("enabled", out var e) && e.ValueKind == JsonValueKind.True;
        _vault.SetWindowsHello(cur, enabled);
        return _vault.GetStatus();
    }

    // ---- Réglages, Budget & Catégories ----

    private object GetDashboardDailyData(JsonElement p)
    {
        var year = GetInt(p, "year", DateTime.Today.Year);
        var month = Math.Clamp(GetInt(p, "month", DateTime.Today.Month), 1, 12);
        return Db.GetDashboardDailyData(year, month);
    }

    private object SaveSettings(JsonElement p)
    {
        var s = p.Deserialize<AppSettings>(JsonOpts) ?? Db.GetSettings();
        Db.SaveSettings(s);
        var saved = Db.GetSettings();
        _onThemeChanged(saved.Theme);
        return saved;
    }

    private object SetCell(JsonElement p)
    {
        var categoryId = p.GetProperty("categoryId").GetInt64();
        var year = p.GetProperty("year").GetInt32();
        var month = p.GetProperty("month").GetInt32();
        var amount = p.GetProperty("amount").GetDecimal();
        var note = p.TryGetProperty("note", out var n) ? n.GetString() : null;
        Db.SetMonthlyCellTotal(categoryId, year, month, amount, "Manual", note);
        return Db.GetYearSnapshot(year);
    }

    private object CopyPrevMonth(JsonElement p)
    {
        var year = p.GetProperty("year").GetInt32();
        var month = p.GetProperty("month").GetInt32();
        var overwrite = p.TryGetProperty("overwrite", out var o) && o.GetBoolean();
        var prevDate = new DateOnly(year, month, 1).AddMonths(-1);
        var copied = Db.CopyFixedAndIncomeToMonth(prevDate.Year, prevDate.Month, year, month, overwrite);
        return new { copied, snapshot = Db.GetYearSnapshot(year) };
    }

    private object CopyMonth(JsonElement p)
    {
        var fromYear = GetInt(p, "fromYear", DateTime.Today.Year);
        var fromMonth = Math.Clamp(GetInt(p, "fromMonth", 1), 1, 12);
        var toYear = GetInt(p, "toYear", fromYear);
        var toMonth = Math.Clamp(GetInt(p, "toMonth", 1), 1, 12);
        var overwrite = p.TryGetProperty("overwrite", out var o) && o.GetBoolean();
        var copied = Db.CopyFixedAndIncomeToMonth(fromYear, fromMonth, toYear, toMonth, overwrite);
        return new { copied, snapshot = Db.GetYearSnapshot(toYear) };
    }

    private object UpsertCategory(JsonElement p)
    {
        var cat = p.GetProperty("category").Deserialize<CategoryRecord>(JsonOpts)
                  ?? throw new InvalidOperationException("Catégorie invalide.");
        var year = GetInt(p, "year", DateTime.Today.Year);
        var saved = Db.UpsertCategory(cat);
        return new { category = saved, snapshot = Db.GetYearSnapshot(year) };
    }

    private object DeleteCategory(JsonElement p)
    {
        var id = p.GetProperty("id").GetInt64();
        var year = GetInt(p, "year", DateTime.Today.Year);
        Db.DeleteCategory(id);
        return Db.GetYearSnapshot(year);
    }

    private object ReorderCategories(JsonElement p)
    {
        var ids = p.GetProperty("orderedIds").Deserialize<List<long>>(JsonOpts) ?? [];
        var year = GetInt(p, "year", DateTime.Today.Year);
        Db.ReorderCategories(ids);
        return Db.GetYearSnapshot(year);
    }

    // ---- Multi-comptes & Patrimoine (#01) ----

    private object UpsertAccount(JsonElement p)
    {
        var acc = p.GetProperty("account").Deserialize<AccountRecord>(JsonOpts)
                  ?? throw new InvalidOperationException("Compte invalide.");
        Db.UpsertAccount(acc);
        return Db.GetAccounts(includeArchived: true);
    }

    private object DeleteAccount(JsonElement p)
    {
        Db.DeleteAccount(p.GetProperty("id").GetInt64());
        return Db.GetAccounts(includeArchived: true);
    }

    private object InternalTransfer(JsonElement p)
    {
        var fromId = p.GetProperty("fromAccountId").GetInt64();
        var toId = p.GetProperty("toAccountId").GetInt64();
        var amount = p.GetProperty("amount").GetDecimal();
        var date = p.TryGetProperty("date", out var d) ? d.GetString() ?? "" : "";
        var label = p.TryGetProperty("label", out var l) ? l.GetString() ?? "" : "";
        Db.AddInternalTransfer(fromId, toId, amount, date, label);
        return Db.GetAccounts(includeArchived: true);
    }

    // ---- Smart Rules (#02) & Forecast (#05) ----

    private object UpsertSmartRule(JsonElement p)
    {
        var rule = p.GetProperty("rule").Deserialize<CategorizationRuleRecord>(JsonOpts)
                   ?? throw new InvalidOperationException("Règle invalide.");
        Db.UpsertCategorizationRule(rule);
        return Db.GetCategorizationRules();
    }

    private object DeleteSmartRule(JsonElement p)
    {
        Db.DeleteCategorizationRule(p.GetProperty("id").GetInt64());
        return Db.GetCategorizationRules();
    }

    private object GetForecast(JsonElement p)
    {
        var days = GetInt(p, "days", 30);
        var threshold = p.ValueKind == JsonValueKind.Object && p.TryGetProperty("threshold", out var t) && t.ValueKind == JsonValueKind.Number && t.TryGetDecimal(out var td) ? td : 200m;
        return CashflowForecastService.ComputeForecast(Db, days, threshold);
    }

    // ---- Objectifs & Récurrences ----

    private object UpsertGoal(JsonElement p)
    {
        var goal = p.GetProperty("goal").Deserialize<SavingsGoalRecord>(JsonOpts)
                   ?? throw new InvalidOperationException("Objectif invalide.");
        Db.UpsertGoal(goal);
        return Db.GetGoals();
    }

    private object AdjustGoal(JsonElement p)
    {
        Db.AdjustGoal(p.GetProperty("id").GetInt64(), p.GetProperty("delta").GetDecimal());
        return Db.GetGoals();
    }

    private object DeleteGoal(JsonElement p)
    {
        Db.DeleteGoal(p.GetProperty("id").GetInt64());
        return Db.GetGoals();
    }

    private object ListRecurring()
    {
        var today = DateOnly.FromDateTime(DateTime.Today);
        return Db.GetRecurring().Select(r => new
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
        Db.UpsertRecurring(item);
        var generated = Db.GenerateDueRecurring(DateOnly.FromDateTime(DateTime.Today));
        return new { items = ListRecurring(), generated, snapshot = Db.GetYearSnapshot(year) };
    }

    private object DeleteRecurring(JsonElement p)
    {
        Db.DeleteRecurring(p.GetProperty("id").GetInt64());
        return ListRecurring();
    }

    // ---- Transactions, Batch, Splits, Pièces jointes ----

    private object ListTransactions(JsonElement p)
    {
        var year = GetInt(p, "year", DateTime.Today.Year);
        int? month = p.TryGetProperty("month", out var m) && m.ValueKind == JsonValueKind.Number ? m.GetInt32() : null;
        long? catId = p.TryGetProperty("categoryId", out var c) && c.ValueKind == JsonValueKind.Number ? c.GetInt64() : null;
        long? accId = p.TryGetProperty("accountId", out var a) && a.ValueKind == JsonValueKind.Number ? a.GetInt64() : null;
        string? tag = p.TryGetProperty("tag", out var tg) && tg.ValueKind == JsonValueKind.String ? tg.GetString() : null;
        return Db.GetTransactions(year, month, catId, accId, tag);
    }

    private object AddTransaction(JsonElement p)
    {
        var tx = p.GetProperty("transaction").Deserialize<TransactionRecord>(JsonOpts)
                 ?? throw new InvalidOperationException("Opération invalide.");
        var activeYear = GetInt(p, "activeYear", tx.Year > 0 ? tx.Year : DateTime.Today.Year);
        var added = Db.AddTransaction(tx);
        return new { transaction = added, snapshot = Db.GetYearSnapshot(activeYear) };
    }

    private object UpdateTransaction(JsonElement p)
    {
        var tx = p.GetProperty("transaction").Deserialize<TransactionRecord>(JsonOpts)
                 ?? throw new InvalidOperationException("Opération invalide.");
        var activeYear = GetInt(p, "activeYear", tx.Year);
        var learnRule = p.TryGetProperty("learnRule", out var lr) && lr.ValueKind == JsonValueKind.True;
        Db.UpdateTransaction(tx);
        if (learnRule && !string.IsNullOrWhiteSpace(tx.Label))
        {
            var cat = Db.GetCategories(true).FirstOrDefault(c => c.Id == tx.CategoryId);
            if (cat is not null)
                Db.LearnCategorizationRule(tx.Label, tx.CategoryId, cat.Section == CategorySection.Income, tx.Tags?.FirstOrDefault());
        }
        return Db.GetYearSnapshot(activeYear);
    }

    private object DeleteTransaction(JsonElement p)
    {
        var id = p.GetProperty("id").GetInt64();
        var year = GetInt(p, "year", DateTime.Today.Year);
        Db.DeleteTransaction(id);
        return Db.GetYearSnapshot(year);
    }

    private object BatchUpdateTransactions(JsonElement p)
    {
        var ids = p.GetProperty("ids").Deserialize<List<long>>(JsonOpts) ?? [];
        long? catId = p.TryGetProperty("categoryId", out var c) && c.ValueKind == JsonValueKind.Number ? c.GetInt64() : null;
        long? accId = p.TryGetProperty("accountId", out var a) && a.ValueKind == JsonValueKind.Number ? a.GetInt64() : null;
        string? addTag = p.TryGetProperty("addTag", out var tg) && tg.ValueKind == JsonValueKind.String ? tg.GetString() : null;
        var year = GetInt(p, "year", DateTime.Today.Year);
        var updated = Db.BatchUpdateTransactions(ids, catId, addTag, accId);
        return new { updated, snapshot = Db.GetYearSnapshot(year) };
    }

    private object BatchDeleteTransactions(JsonElement p)
    {
        var ids = p.GetProperty("ids").Deserialize<List<long>>(JsonOpts) ?? [];
        var year = GetInt(p, "year", DateTime.Today.Year);
        var deleted = Db.BatchDeleteTransactions(ids);
        return new { deleted, snapshot = Db.GetYearSnapshot(year) };
    }

    private object SetTransactionSplits(JsonElement p)
    {
        var txId = p.GetProperty("transactionId").GetInt64();
        var splits = p.GetProperty("splits").Deserialize<List<TransactionSplitRecord>>(JsonOpts) ?? [];
        var year = GetInt(p, "year", DateTime.Today.Year);
        Db.SetTransactionSplits(txId, splits);
        return Db.GetYearSnapshot(year);
    }

    private async Task<object> PickAndAddAttachmentAsync(JsonElement p)
    {
        var txId = p.GetProperty("transactionId").GetInt64();
        var warranty = p.TryGetProperty("warrantyUntil", out var w) ? w.GetString() : null;
        var path = await _owner.Dispatcher.InvokeAsync(() =>
        {
            var dlg = new OpenFileDialog
            {
                Title = "Joindre un ticket ou une facture (PDF / Image)",
                Filter = "Reçus et factures (*.pdf;*.png;*.jpg;*.jpeg;*.webp)|*.pdf;*.png;*.jpg;*.jpeg;*.webp|Tous les fichiers (*.*)|*.*",
                InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments)
            };
            return dlg.ShowDialog(_owner) == true ? dlg.FileName : null;
        });

        if (string.IsNullOrWhiteSpace(path)) return new { cancelled = true };
        var att = await Task.Run(() => Db.AddAttachmentFromFile(txId, path, warranty));
        return new { cancelled = false, attachment = att, attachments = await Task.Run(() => Db.GetAttachments(txId)) };
    }

    private object OpenAttachment(JsonElement p)
    {
        var id = p.GetProperty("id").GetInt64();
        var path = Db.GetAttachmentFilePath(id) ?? throw new FileNotFoundException("Pièce jointe introuvable.");
        Process.Start(new ProcessStartInfo(path) { UseShellExecute = true });
        return new { ok = true };
    }

    private object DeleteAttachment(JsonElement p)
    {
        var id = p.GetProperty("id").GetInt64();
        var txId = p.GetProperty("transactionId").GetInt64();
        Db.DeleteAttachment(id);
        return Db.GetAttachments(txId);
    }

    private async Task<object> OcrReceiptAsync(JsonElement p)
    {
        var attId = p.TryGetProperty("attachmentId", out var aEl) && aEl.ValueKind == JsonValueKind.Number ? aEl.GetInt64() : 0L;
        string? imagePath = attId > 0 ? Db.GetAttachmentFilePath(attId) : null;

        if (string.IsNullOrWhiteSpace(imagePath))
        {
            imagePath = await _owner.Dispatcher.InvokeAsync(() =>
            {
                var dlg = new OpenFileDialog
                {
                    Title = "Choisir une photo de ticket / facture à analyser (Ollama Vision)",
                    Filter = "Images (*.png;*.jpg;*.jpeg;*.webp)|*.png;*.jpg;*.jpeg;*.webp",
                    InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures)
                };
                return dlg.ShowDialog(_owner) == true ? dlg.FileName : null;
            });
        }

        if (string.IsNullOrWhiteSpace(imagePath)) return new { cancelled = true };

        var settings = await Task.Run(Db.GetSettings);
        var status = await _ollama.GetStatusAsync(settings.OllamaUrl, settings.OllamaModel);
        if (!status.Available || status.InstalledModels.Count == 0)
            throw new InvalidOperationException("Ollama n'est pas disponible localement. Installez un modèle vision (ex. ollama pull qwen2.5vl).");

        var visionModel = status.InstalledModels.FirstOrDefault(m =>
            m.Contains("vl", StringComparison.OrdinalIgnoreCase) ||
            m.Contains("vision", StringComparison.OrdinalIgnoreCase) ||
            m.Contains("llava", StringComparison.OrdinalIgnoreCase)) ?? status.SelectedModel;

        var cats = await Task.Run(() => Db.GetCategories());
        var res = await _ollama.ExtractReceiptWithVisionAsync(status.Url, visionModel, imagePath, cats);
        return new { cancelled = false, result = res, model = visionModel };
    }

    // ---- Règles & Échéances ----

    private object UpsertRule(JsonElement p)
    {
        var rule = p.GetProperty("rule").Deserialize<TransferRuleRecord>(JsonOpts)
                   ?? throw new InvalidOperationException("Règle invalide.");
        var year = GetInt(p, "year", DateTime.Today.Year);
        var saved = Db.UpsertTransferRule(rule);
        return new { rule = saved, snapshot = Db.GetYearSnapshot(year) };
    }

    private object DeleteRule(JsonElement p)
    {
        var id = p.GetProperty("id").GetInt64();
        var year = GetInt(p, "year", DateTime.Today.Year);
        Db.DeleteTransferRule(id);
        return Db.GetYearSnapshot(year);
    }

    private object CreateInstallment(JsonElement p)
    {
        var plan = p.GetProperty("plan").Deserialize<InstallmentPlanRecord>(JsonOpts)
                   ?? throw new InvalidOperationException("Échéancier invalide.");
        var year = GetInt(p, "year", plan.StartYear);
        var saved = Db.CreateInstallmentPlan(plan);
        return new { plan = saved, snapshot = Db.GetYearSnapshot(year) };
    }

    private object DeleteInstallment(JsonElement p)
    {
        var id = p.GetProperty("id").GetInt64();
        var year = GetInt(p, "year", DateTime.Today.Year);
        Db.DeleteInstallmentPlan(id);
        return Db.GetYearSnapshot(year);
    }

    // ---- Onboarding & Excel ----

    private object StartFresh(JsonElement p)
    {
        var displayName = p.TryGetProperty("displayName", out var d) ? d.GetString() ?? "" : "";
        Db.SeedDefaultTemplateIfEmpty();
        var settings = Db.GetSettings() with { Onboarded = true, DisplayName = displayName };
        Db.SaveSettings(settings);
        return new { settings, snapshot = Db.GetYearSnapshot(settings.ActiveYear) };
    }

    private object LoadDemo(JsonElement p)
    {
        var year = GetInt(p, "year", DateTime.Today.Year);
        var displayName = p.TryGetProperty("displayName", out var d) ? d.GetString() ?? "" : Db.GetSettings().DisplayName;
        Db.SeedDemoData(year);
        var settings = Db.GetSettings() with { Onboarded = true, ActiveYear = year, DisplayName = displayName };
        Db.SaveSettings(settings);
        return new { settings, snapshot = Db.GetYearSnapshot(year) };
    }

    private object ResetAllData(JsonElement p)
    {
        var year = GetInt(p, "year", DateTime.Today.Year);
        Db.ClearAllBudgetData();
        Db.SeedDefaultTemplateIfEmpty();
        return Db.GetYearSnapshot(year);
    }

    private async Task<object> PickAndImportExcelAsync(JsonElement p)
    {
        var year = GetInt(p, "year", DateTime.Today.Year);
        var replace = !p.TryGetProperty("replace", out var rep) || rep.GetBoolean();
        var useDesktopBudget = p.TryGetProperty("useDesktopBudget", out var udb) && udb.ValueKind == JsonValueKind.True;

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

        var summary = await Task.Run(() => BudgetExcelService.ImportBudgetExcel(Db, path, year, replace));
        var settings = Db.GetSettings() with { Onboarded = true, ActiveYear = year };
        Db.SaveSettings(settings);

        return new
        {
            cancelled = false,
            summary,
            settings,
            snapshot = Db.GetYearSnapshot(year)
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

        var currency = CurrencyInfo.ToSymbol(Db.GetSettings().Currency);
        await Task.Run(() => BudgetExcelService.ExportBudgetExcel(Db, year, path, currency));
        return new { cancelled = false, path };
    }

    // ---- Import universel CSV / OFX / QFX / QIF (#15) ----

    private async Task<object> PickAndPreviewBankFileAsync()
    {
        var path = await _owner.Dispatcher.InvokeAsync(() =>
        {
            var dlg = new OpenFileDialog
            {
                Title = "Importer un relevé bancaire (CSV, OFX, QFX, QIF)",
                Filter = "Relevés bancaires (*.csv;*.ofx;*.qfx;*.qif)|*.csv;*.ofx;*.qfx;*.qif|Tous les fichiers (*.*)|*.*",
                InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile)
            };
            return dlg.ShowDialog(_owner) == true ? dlg.FileName : null;
        });

        if (string.IsNullOrWhiteSpace(path))
            return new { cancelled = true };

        var cats = await Task.Run(() => Db.GetCategories());
        var hashes = await Task.Run(Db.GetExistingExternalHashes);
        var rules = await Task.Run(Db.GetCategorizationRules);

        var fileName = Path.GetFileName(path);
        var ext = Path.GetExtension(path).ToLowerInvariant();
        var rawText = await Task.Run(() =>
        {
            var info = new FileInfo(path);
            if (!info.Exists) throw new FileNotFoundException("Fichier introuvable.", path);
            if (info.Length > BankCsvImportService.MaxCsvFileBytes)
                throw new InvalidOperationException("Le fichier dépasse la taille maximale autorisée (25 Mo).");
            var bytes = File.ReadAllBytes(path);
            try { return new UTF8Encoding(false, true).GetString(bytes); }
            catch { return Encoding.Latin1.GetString(bytes); }
        });

        _lastImportedRawText = rawText;
        _lastImportedFileName = fileName;

        var rows = await Task.Run(() => BankImportUniversalService.ParseAnyBankContent(fileName, rawText, cats, hashes, rules));
        var rawPreview = ext is ".csv" or ".txt" ? BankImportUniversalService.PreviewRawCsvText(fileName, rawText) : null;
        return new { cancelled = false, fileName, format = ext.TrimStart('.').ToUpperInvariant(), rows, rawPreview };
    }

    private object PreviewDroppedBankFile(JsonElement p)
    {
        var fileName = p.GetProperty("fileName").GetString() ?? "releve.csv";
        var content = p.GetProperty("content").GetString() ?? "";
        _lastImportedRawText = content;
        _lastImportedFileName = fileName;

        var cats = Db.GetCategories();
        var hashes = Db.GetExistingExternalHashes();
        var rules = Db.GetCategorizationRules();
        var ext = Path.GetExtension(fileName).ToLowerInvariant();

        var rows = BankImportUniversalService.ParseAnyBankContent(fileName, content, cats, hashes, rules);
        var rawPreview = ext is ".csv" or ".txt" or "" ? BankImportUniversalService.PreviewRawCsvText(fileName, content) : null;
        return new { cancelled = false, fileName, format = (ext.TrimStart('.') is { Length: > 0 } e ? e : "csv").ToUpperInvariant(), rows, rawPreview };
    }

    private object ReparseCsvWithMapping(JsonElement p)
    {
        if (string.IsNullOrWhiteSpace(_lastImportedRawText))
            throw new InvalidOperationException("Aucun fichier CSV en mémoire. Choisissez d'abord un fichier.");
        var mapping = p.GetProperty("mapping").Deserialize<CsvColumnMapping>(JsonOpts)
                      ?? throw new InvalidOperationException("Mapping de colonnes invalide.");
        var cats = Db.GetCategories();
        var hashes = Db.GetExistingExternalHashes();
        var rules = Db.GetCategorizationRules();
        var rows = BankImportUniversalService.ParseCsvWithMapping(_lastImportedRawText, mapping, cats, hashes, rules);
        return new { fileName = _lastImportedFileName ?? "releve.csv", rows };
    }

    private object CommitCsv(JsonElement p)
    {
        var year = GetInt(p, "year", DateTime.Today.Year);
        long? accountId = p.TryGetProperty("accountId", out var a) && a.ValueKind == JsonValueKind.Number && a.GetInt64() > 0 ? a.GetInt64() : null;
        var learnRules = !p.TryGetProperty("learnRules", out var lr) || lr.GetBoolean();
        var rows = p.GetProperty("rows").Deserialize<List<CsvCommitItem>>(JsonOpts) ?? [];
        var catById = Db.GetCategories(true).ToDictionary(c => c.Id);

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
                ExternalHash: r.ExternalHash,
                AccountId: accountId,
                Tags: string.IsNullOrWhiteSpace(r.Tag) ? null : [r.Tag!]))
            .ToList();

        var added = Db.AddTransactionsBatch(toInsert);

        // #02 : apprentissage automatique des Smart Rules depuis l'import validé
        if (learnRules)
        {
            foreach (var r in rows.Where(x => x.CategoryId > 0 && !string.IsNullOrWhiteSpace(x.Label)))
            {
                if (catById.TryGetValue(r.CategoryId, out var cat))
                    Db.LearnCategorizationRule(r.Label, r.CategoryId, cat.Section == CategorySection.Income, r.Tag);
            }
        }

        return new { added, snapshot = Db.GetYearSnapshot(year) };
    }

    // ---- Export PDF natif (#12) ----

    private async Task<object> ExportPdfAsync(JsonElement p)
    {
        var year = GetInt(p, "year", DateTime.Today.Year);
        var path = await _owner.Dispatcher.InvokeAsync(() =>
        {
            var dlg = new SaveFileDialog
            {
                Title = "Exporter le bilan en PDF",
                Filter = "Document PDF (*.pdf)|*.pdf",
                FileName = $"FinLocal_Bilan_{year}.pdf",
                InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.Desktop)
            };
            return dlg.ShowDialog(_owner) == true ? dlg.FileName : null;
        });

        if (string.IsNullOrWhiteSpace(path))
            return new { cancelled = true };

        var ok = await _exportPdf(path);
        return new { cancelled = !ok, path };
    }

    // ---- Ollama v2 (#18) ----

    private async Task<object> GetOllamaStatusAsync(JsonElement p)
    {
        var s = await Task.Run(Db.GetSettings);
        var url = p.TryGetProperty("url", out var u) && !string.IsNullOrWhiteSpace(u.GetString()) ? u.GetString()! : s.OllamaUrl;
        var model = p.TryGetProperty("model", out var m) && !string.IsNullOrWhiteSpace(m.GetString()) ? m.GetString()! : s.OllamaModel;
        var force = p.TryGetProperty("force", out var f) && f.ValueKind == JsonValueKind.True;
        return await _ollama.GetStatusAsync(url, model, forceRefresh: force);
    }

    private async Task<object> ParseQuickEntryAsync(JsonElement p)
    {
        var text = p.GetProperty("text").GetString() ?? "";
        var useAi = !p.TryGetProperty("useAi", out var a) || a.GetBoolean();
        var cats = await Task.Run(() => Db.GetCategories());
        var rules = await Task.Run(Db.GetCategorizationRules);

        if (!useAi)
            return NaturalLanguageParser.ParseOffline(text, cats, rules: rules);

        var settings = await Task.Run(Db.GetSettings);
        if (!settings.AiEnabled)
            return NaturalLanguageParser.ParseOffline(text, cats, rules: rules);

        CancellationTokenSource cts;
        CancellationToken token;
        lock (_quickParseLock)
        {
            try { _quickParseCts?.Cancel(); } catch { }
            cts = new CancellationTokenSource();
            _quickParseCts = cts;
            token = cts.Token;
        }

        try
        {
            var status = await _ollama.GetStatusAsync(settings.OllamaUrl, settings.OllamaModel, forceRefresh: false, ct: token);
            if (status.Available && status.InstalledModels.Count > 0)
            {
                var offline = NaturalLanguageParser.ParseOffline(text, cats, rules: rules);
                var aiRes = await _ollama.ParseQuickEntryWithAiAsync(status.Url, status.SelectedModel, text, cats, token);
                return aiRes with { Tags = offline.Tags };
            }

            return NaturalLanguageParser.ParseOffline(text, cats, rules: rules);
        }
        finally
        {
            lock (_quickParseLock)
            {
                if (ReferenceEquals(_quickParseCts, cts))
                    _quickParseCts = null;
            }
            cts.Dispose();
        }
    }

    private async Task<object> ChatAsync(JsonElement p)
    {
        var question = p.GetProperty("question").GetString() ?? "";
        var year = GetInt(p, "year", DateTime.Today.Year);
        var month = GetInt(p, "month", DateTime.Today.Month);
        var history = p.TryGetProperty("history", out var h)
            ? h.Deserialize<List<ChatMessageDto>>(JsonOpts) ?? []
            : [];

        var settings = await Task.Run(Db.GetSettings);
        var status = await _ollama.GetStatusAsync(settings.OllamaUrl, settings.OllamaModel, forceRefresh: false);
        if (!status.Available)
            throw new InvalidOperationException(status.Error ?? "Ollama n'est pas détecté en local. Lance Ollama puis réessaie.");
        if (status.InstalledModels.Count == 0)
            throw new InvalidOperationException("Aucun modèle installé dans Ollama (lance : ollama pull qwen2.5:7b).");

        var ctx = await Task.Run(() => Db.BuildCompactAiContext(year, month));
        var reply = await _ollama.ChatAboutBudgetAsync(status.Url, status.SelectedModel, ctx, history, question, settings.Currency);
        return new { reply, model = status.SelectedModel };
    }

    private async Task<object> ChatStreamAsync(JsonElement p)
    {
        var streamId = p.TryGetProperty("streamId", out var sid) ? sid.GetString() ?? "" : "";
        var question = p.GetProperty("question").GetString() ?? "";
        var year = GetInt(p, "year", DateTime.Today.Year);
        var month = GetInt(p, "month", DateTime.Today.Month);
        var history = p.TryGetProperty("history", out var h)
            ? h.Deserialize<List<ChatMessageDto>>(JsonOpts) ?? []
            : [];

        var settings = await Task.Run(Db.GetSettings);
        var status = await _ollama.GetStatusAsync(settings.OllamaUrl, settings.OllamaModel, forceRefresh: false);
        if (!status.Available)
            throw new InvalidOperationException(status.Error ?? "Ollama n'est pas détecté en local.");
        if (status.InstalledModels.Count == 0)
            throw new InvalidOperationException("Aucun modèle installé dans Ollama (lance : ollama pull qwen2.5:7b).");

        var (reply, toolsUsed) = await _ollama.ChatStreamWithToolsAsync(
            status.Url,
            status.SelectedModel,
            Db,
            year,
            month,
            history,
            question,
            settings.Currency,
            chunk => _emitEvent("ai.chunk", new { streamId, chunk }),
            tool => _emitEvent("ai.tool", new { streamId, tool }));

        return new { reply, model = status.SelectedModel, toolsUsed };
    }

    // ---- Sauvegardes ----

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
        await Task.Run(() => Db.BackupToFile(path));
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
        await Task.Run(() => Db.RestoreFromFile(path));
        var settings = Db.GetSettings();
        _onThemeChanged(settings.Theme);
        return new
        {
            cancelled = false,
            path,
            settings,
            snapshot = Db.GetYearSnapshot(settings.ActiveYear)
        };
    }

    private object OpenDataFolder()
    {
        var dir = Path.GetDirectoryName(_vault.DbPath);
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
        p.ValueKind == JsonValueKind.Object && p.TryGetProperty(prop, out var el) && el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out var v) ? v : fallback;

    private sealed record CsvCommitItem(string Date, string Label, decimal Amount, long CategoryId, string? ExternalHash, string? Tag = null);
}
