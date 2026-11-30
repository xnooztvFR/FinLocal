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
    string Icon = "");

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
    string? ExternalHash);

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
    bool TourCompleted = false)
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
        TourCompleted: false);
}

public sealed record DashboardDailyData(
    List<TransactionRecord> Transactions,
    decimal[]? HabitCumulative);

public sealed record CategoryMonthlyCell(
    decimal Total,
    int TransactionCount,
    bool HasDetailedTransactions);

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
    double Confidence);

public sealed record CsvPreviewRow(
    string Date,
    string Label,
    decimal Amount,
    bool IsIncome,
    long? SuggestedCategoryId,
    string SuggestedCategoryName,
    string ExternalHash,
    bool IsDuplicate);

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
