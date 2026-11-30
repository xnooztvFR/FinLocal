namespace FinLocal.Core;

public enum CategorySection
{
    Income = 0,
    Fixed = 1,
    Variable = 2
}

public sealed record CategoryRecord(
    long Id,
    string Name,
    CategorySection Section,
    string GroupName,
    int SortOrder,
    decimal MonthlyBudget,
    decimal DefaultMonthlyAmount,
    string Color,
    bool IsArchived,
    string Icon = "",
    bool RolloverEnabled = false);

public sealed record TransactionSplitRecord(
    long Id,
    long TransactionId,
    long CategoryId,
    decimal Amount,
    string Label);

public sealed record TransactionRecord(
    long Id,
    string Date,
    int Year,
    int Month,
    long CategoryId,
    decimal Amount,
    string Label,
    bool IsMonthlyBase,
    string Source,
    long? InstallmentPlanId,
    string? ExternalHash,
    long? AccountId = null,
    bool IsInternalTransfer = false,
    long? LinkedTransactionId = null,
    List<string>? Tags = null,
    List<TransactionSplitRecord>? Splits = null,
    int AttachmentCount = 0);

public sealed record TransferRuleItem(long CategoryId, int Sign);

public sealed record TransferRuleRecord(
    long Id,
    string Name,
    string Description,
    decimal Multiplier,
    int SortOrder,
    bool IsActive,
    List<TransferRuleItem> Items);

public sealed record InstallmentPlanRecord(
    long Id,
    string Name,
    long CategoryId,
    decimal MonthlyAmount,
    int StartYear,
    int StartMonth,
    int TotalMonths,
    string Note);

public sealed record AppSettings(
    string Theme,
    string Currency,
    int ActiveYear,
    string OllamaUrl,
    string OllamaModel,
    bool AiEnabled,
    bool AutoCheckUpdates,
    bool Onboarded,
    string DisplayName,
    bool TourCompleted = false,
    int AutoLockMinutes = 0,
    bool PrivacyMode = false,
    string DashboardLayout = "")
{
    public static AppSettings Default => new(
        Theme: "light",
        Currency: "EUR",
        ActiveYear: DateTime.Today.Year,
        OllamaUrl: "http://127.0.0.1:11434",
        OllamaModel: "qwen2.5:7b",
        AiEnabled: true,
        AutoCheckUpdates: true,
        Onboarded: false,
        DisplayName: "",
        TourCompleted: false,
        AutoLockMinutes: 0,
        PrivacyMode: false,
        DashboardLayout: "");
}

public sealed record DashboardDailyData(
    List<TransactionRecord> Transactions,
    decimal[]? HabitCumulative);

public sealed record CategoryMonthlyCell(
    decimal Total,
    int TransactionCount,
    bool HasDetailedTransactions,
    decimal RolloverCarry = 0m);

public sealed record CategoryYearRow(
    CategoryRecord Category,
    CategoryMonthlyCell[] Months,
    decimal AnnualTotal);

public sealed record TransferRuleYearRow(
    TransferRuleRecord Rule,
    decimal[] Months,
    decimal AnnualTotal);

public sealed record MonthSummary(
    int Month,
    decimal TotalIncome,
    decimal TotalFixed,
    decimal RemainingForVariable,
    decimal TotalVariable,
    decimal NetSavings,
    decimal SavingsRatePct);

public sealed record YearSnapshot(
    int Year,
    int[] AvailableYears,
    List<CategoryRecord> Categories,
    List<CategoryYearRow> Rows,
    List<TransferRuleYearRow> TransferRules,
    MonthSummary[] Months,
    MonthSummary Annual,
    List<InstallmentPlanRecord> Installments);

public sealed record ExcelImportSummary(
    int Year,
    int CategoriesCreated,
    int EntriesImported,
    int TransferRulesCreated,
    List<string> Warnings);

public sealed record ParsedQuickEntry(
    decimal Amount,
    long? CategoryId,
    string CategoryName,
    string Label,
    string Date,
    bool UsedAi,
    double Confidence,
    List<string>? Tags = null);

public sealed record CsvPreviewRow(
    string Date,
    string Label,
    decimal Amount,
    bool IsIncome,
    long? SuggestedCategoryId,
    string SuggestedCategoryName,
    string ExternalHash,
    bool IsDuplicate,
    string? SuggestedTag = null);

public sealed record OllamaStatus(
    bool Available,
    string Url,
    string SelectedModel,
    List<string> InstalledModels,
    string? Error);

public sealed record ChatMessageDto(string Role, string Content);

/// <summary>Objectif d'épargne : montant visé, montant déjà mis de côté, échéance facultative.</summary>
public sealed record SavingsGoalRecord(
    long Id,
    string Name,
    string Icon,
    string Color,
    decimal Target,
    decimal Saved,
    string? TargetDate,
    int SortOrder);

/// <summary>
/// Opération récurrente (salaire, loyer, abonnement…) générée automatiquement en transaction datée
/// à chaque échéance. Frequency : "monthly" ou "yearly".
/// </summary>
public sealed record RecurringRecord(
    long Id,
    string Name,
    long CategoryId,
    decimal Amount,
    string Frequency,
    int DayOfMonth,
    int MonthOfYear,
    string StartDate,
    bool IsActive,
    string? LastGenerated);

// ---- FinLocal v1.0 : Comptes, Patrimoine, Smart Rules, Radar, Forecast, Tags, Pièces jointes, Coffre-fort ----

public sealed record AccountRecord(
    long Id,
    string Name,
    string Type,
    decimal InitialBalance,
    string Color,
    string Icon,
    bool IsArchived,
    int SortOrder,
    decimal CurrentBalance = 0m);

public sealed record NetWorthPoint(
    int Month,
    decimal TotalAssets,
    decimal TotalLiabilities,
    decimal NetWorth);

public sealed record CategorizationRuleRecord(
    long Id,
    string Pattern,
    long CategoryId,
    string CleanLabel,
    string Tag,
    bool IsIncome,
    int HitCount,
    bool IsActive);

public sealed record TagSummaryRecord(
    long Id,
    string Name,
    string Color,
    int TransactionCount,
    decimal TotalExpense,
    decimal TotalIncome);

public sealed record AttachmentRecord(
    long Id,
    long TransactionId,
    string FileName,
    string MimeType,
    long SizeBytes,
    string? WarrantyUntil,
    string CreatedAt);

public sealed record SubscriptionCandidate(
    string MerchantKey,
    string DisplayName,
    long? CategoryId,
    decimal LatestAmount,
    decimal PreviousAmount,
    decimal AnnualCost,
    int Occurrences,
    string LastDate,
    bool HasPriceIncrease,
    bool AlreadyRecurring);

public sealed record CashflowForecastDay(
    string Date,
    decimal ProjectedBalance,
    decimal Delta,
    List<string> Events);

public sealed record CashflowForecastResult(
    decimal StartingBalance,
    decimal MinBalance,
    string? MinBalanceDate,
    decimal Threshold,
    bool BelowThreshold,
    decimal DailyVariableAverage,
    List<CashflowForecastDay> Days);

public sealed record RawCsvPreview(
    string FileName,
    string DetectedSeparator,
    string[] Headers,
    List<string[]> SampleRows,
    int TotalLines);

public sealed record CsvColumnMapping(
    string Separator,
    int HeaderRowIndex,
    int DateCol,
    int LabelCol,
    int AmountCol,
    int DebitCol,
    int CreditCol);

public sealed record ReceiptOcrResult(
    decimal? Amount,
    string? Date,
    string? Label,
    long? SuggestedCategoryId,
    bool UsedAi);

public sealed record MultiYearSummary(
    int Year,
    decimal TotalIncome,
    decimal TotalFixed,
    decimal TotalVariable,
    decimal NetSavings,
    decimal SavingsRatePct);

public sealed record DailyHeatmapPoint(
    string Date,
    decimal Amount,
    int Count);

public sealed record VaultStatus(
    bool IsEncrypted,
    bool IsLocked,
    bool WindowsHelloEnabled,
    int AutoLockMinutes);
