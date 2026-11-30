using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using ClosedXML.Excel;

namespace FinLocal.Core;

public static partial class BudgetExcelService
{
    private static readonly string[] FrenchMonths =
    [
        "Janvier", "Février", "Mars", "Avril", "Mai", "Juin",
        "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"
    ];

    private static readonly string[] FixedPalette =
    [
        "#3B82F6", "#2563EB", "#6366F1", "#0EA5E9", "#4F46E5", "#7C3AED", "#0284C7", "#1D4ED8"
    ];

    private static readonly string[] VariablePalette =
    [
        "#0D9488", "#E11D48", "#8B5CF6", "#EC4899", "#14B8A6", "#64748B", "#475569", "#059669"
    ];

    private static readonly string[] IncomePalette =
    [
        "#10B981", "#059669", "#34D399", "#047857"
    ];

    public const long MaxExcelFileBytes = 50L * 1024 * 1024; // 50 Mo

    /// <summary>Neutralise l'injection de formules Excel (CWE-1236) sur les cellules textuelles.</summary>
    public static string SanitizeExcelText(string? value)
    {
        if (string.IsNullOrEmpty(value)) return "";
        return value[0] is '=' or '+' or '-' or '@' or '\t' or '\r' ? "'" + value : value;
    }

    public static ExcelImportSummary ImportBudgetExcel(FinLocalDatabase db, string filePath, int year, bool replaceExistingData = true)
    {
        var info = new FileInfo(filePath);
        if (!info.Exists)
            throw new FileNotFoundException("Fichier Excel introuvable.", filePath);
        if (info.Length > MaxExcelFileBytes)
            throw new InvalidOperationException("Le classeur Excel dépasse la taille maximale autorisée (50 Mo).");

        var warnings = new List<string>();
        using var wb = new XLWorkbook(filePath);
        var ws = wb.Worksheets.FirstOrDefault(s => Normalize(s.Name).Contains("budget"))
                 ?? wb.Worksheets.First();

        var lastRow = ws.LastRowUsed()?.RowNumber() ?? 0;
        var lastCol = ws.LastColumnUsed()?.ColumnNumber() ?? 0;
        if (lastRow == 0 || lastCol == 0)
            throw new InvalidOperationException("La feuille Excel semble vide.");

        // Detect month columns (Janvier..Décembre)
        var monthCols = new Dictionary<int, int>(); // month (1..12) -> col index
        for (var r = 1; r <= Math.Min(lastRow, 15); r++)
        {
            for (var c = 2; c <= lastCol; c++)
            {
                var norm = Normalize(ws.Cell(r, c).GetString());
                for (var m = 1; m <= 12; m++)
                {
                    if (!monthCols.ContainsKey(m) && norm.StartsWith(Normalize(FrenchMonths[m - 1])[..3]))
                    {
                        monthCols[m] = c;
                        break;
                    }
                }
            }
            if (monthCols.Count >= 6) break;
        }

        if (monthCols.Count == 0)
        {
            // Fallback B..M
            for (var m = 1; m <= 12; m++) monthCols[m] = m + 1;
            warnings.Add("Colonnes de mois déduites par défaut (B à M).");
        }

        // Remplace uniquement les montants de l'année importée (préserve comptes, autres années, objectifs, récurrences et pièces jointes)
        if (replaceExistingData)
            db.ClearYearTransactions(year);

        var existingCats = db.GetCategories(includeArchived: true);
        var rowToCategory = new Dictionary<int, CategoryRecord>();
        var pendingTransferRows = new List<(int Row, string Name)>();
        var pendingCells = new List<(long CategoryId, int Year, int Month, decimal Total, string Source, string? Note)>();

        CategorySection? currentSection = null;
        var currentGroup = "";
        int incomeIdx = 0, fixedIdx = 0, varIdx = 0;
        int categoriesCreated = 0, entriesImported = 0, rulesCreated = 0;

        for (var r = 1; r <= lastRow; r++)
        {
            var rawLabel = ws.Cell(r, 1).GetString().Replace("\r", " ").Replace("\n", " ").Trim();
            rawLabel = MultiSpaceRegex().Replace(rawLabel, " ");
            if (string.IsNullOrWhiteSpace(rawLabel)) continue;

            var norm = Normalize(rawLabel);

            // Section switches
            if (norm == "revenus" || norm.StartsWith("revenus "))
            {
                currentSection = CategorySection.Income;
                currentGroup = "Revenus";
                continue;
            }
            if (norm.Contains("depenses fixes") && !norm.StartsWith("total"))
            {
                currentSection = CategorySection.Fixed;
                currentGroup = "Général";
                continue;
            }
            if (norm.Contains("depenses variables") && !norm.StartsWith("total") && !norm.StartsWith("reste"))
            {
                currentSection = CategorySection.Variable;
                currentGroup = "Quotidien";
                continue;
            }

            if (currentSection is null) continue;

            // Skip computed summary rows
            if (norm.StartsWith("total ") || norm.StartsWith("reste "))
                continue;

            // Check if this row is a custom transfer/split formula row (e.g. "A ENVOYER A ...")
            var formulasInRow = monthCols.Values
                .Select(c => ws.Cell(r, c).FormulaA1)
                .Where(f => !string.IsNullOrWhiteSpace(f))
                .ToList();

            var hasRowValues = monthCols.Values.Any(c => TryGetCellDecimal(ws.Cell(r, c), out var v) && v != 0);

            if (formulasInRow.Count > 0 && (norm.Contains("envoyer") || norm.Contains("virement") || norm.Contains("partag") || formulasInRow.Any(f => f.Contains('-'))))
            {
                pendingTransferRows.Add((r, rawLabel));
                continue;
            }

            // Detect subgroup header row (e.g. "Logement", "Transport", "Abonnements et cotisations"):
            // In Fixed section, a row with no numeric values across all months AND followed by data rows is a subgroup header
            // Wait: some empty variable rows like "Vêtements" or "Restaurants / bars" ALSO have no values yet — distinguish them!
            if (currentSection == CategorySection.Fixed && !hasRowValues && IsLikelySubgroupHeader(norm))
            {
                currentGroup = rawLabel;
                continue;
            }

            // Create or reuse category
            var color = currentSection switch
            {
                CategorySection.Income => IncomePalette[incomeIdx++ % IncomePalette.Length],
                CategorySection.Fixed => FixedPalette[fixedIdx++ % FixedPalette.Length],
                _ => VariablePalette[varIdx++ % VariablePalette.Length]
            };

            var groupForCat = currentSection == CategorySection.Fixed
                ? (string.IsNullOrWhiteSpace(currentGroup) ? "Fixes" : currentGroup)
                : currentSection == CategorySection.Income ? "Revenus" : "Variables";

            // Disambiguate duplicate names like "Autres" by prefixing group if needed
            var catName = rawLabel;
            if (Normalize(catName) == "autres" && !string.IsNullOrWhiteSpace(currentGroup))
                catName = $"Autres ({currentGroup})";

            var existing = existingCats.FirstOrDefault(c =>
                c.Section == currentSection && Normalize(c.Name) == Normalize(catName));

            CategoryRecord cat;
            if (existing is not null)
            {
                cat = existing;
            }
            else
            {
                cat = db.UpsertCategory(new CategoryRecord(
                    Id: 0,
                    Name: catName,
                    Section: currentSection.Value,
                    GroupName: groupForCat,
                    SortOrder: r * 10,
                    MonthlyBudget: 0,
                    DefaultMonthlyAmount: 0,
                    Color: color,
                    IsArchived: false));
                existingCats.Add(cat);
                categoriesCreated++;
            }

            rowToCategory[r] = cat;

            // Import monthly values (collected and committed in a single batch below)
            var nonZeroValues = new List<decimal>();
            foreach (var (month, col) in monthCols)
            {
                var cell = ws.Cell(r, col);
                if (TryGetCellDecimal(cell, out var amount) && amount != 0)
                {
                    pendingCells.Add((cat.Id, year, month, Math.Round(amount, 2), "ExcelImport", "Importé depuis Excel"));
                    nonZeroValues.Add(Math.Round(amount, 2));
                    entriesImported++;
                }
            }

            // Set default monthly amount to median/most recent value for convenience
            if (nonZeroValues.Count > 0)
            {
                var latest = nonZeroValues[^1];
                db.UpsertCategory(cat with { DefaultMonthlyAmount = latest });
            }
        }

        if (pendingCells.Count > 0)
            db.SetMonthlyCellTotalsBatch(pendingCells);

        // Convert custom transfer formula rows into configurable TransferRules
        foreach (var (row, rawName) in pendingTransferRows)
        {
            // Pick the richest formula across months (e.g., May/June often includes all categories)
            var bestFormula = monthCols.Values
                .Select(c => ws.Cell(row, c).FormulaA1)
                .Where(f => !string.IsNullOrWhiteSpace(f))
                .OrderByDescending(f => f.Length)
                .FirstOrDefault();

            if (string.IsNullOrWhiteSpace(bestFormula)) continue;

            var items = ParseTransferFormulaRows(bestFormula, rowToCategory);
            if (items.Count > 0)
            {
                var prettyName = CultureInfo.CurrentCulture.TextInfo.ToTitleCase(rawName.ToLowerInvariant());
                db.UpsertTransferRule(new TransferRuleRecord(
                    Id: 0,
                    Name: prettyName,
                    Description: "Règle détectée automatiquement depuis la formule Excel",
                    Multiplier: 1m,
                    SortOrder: (rulesCreated + 1) * 10,
                    IsActive: true,
                    Items: items));
                rulesCreated++;
            }
            else
            {
                warnings.Add($"Formule non reconnue sur la ligne '{rawName}' ({bestFormula}).");
            }
        }

        return new ExcelImportSummary(year, categoriesCreated, entriesImported, rulesCreated, warnings);
    }

    private static List<TransferRuleItem> ParseTransferFormulaRows(string formula, Dictionary<int, CategoryRecord> rowToCategory)
    {
        var items = new Dictionary<long, int>();

        // Split on '-' at top level (simple additive/subtractive Excel budget formulas like SUM(E12:E13,E20:E24) - E5)
        var clean = formula.TrimStart('=').Replace(" ", "");
        var parts = Regex.Split(clean, @"(?=[+-])");

        foreach (var part in parts)
        {
            if (string.IsNullOrWhiteSpace(part)) continue;
            var sign = part.StartsWith('-') ? -1 : 1;
            var body = part.TrimStart('+', '-');

            // Extract ranges like B12:B13
            foreach (Match m in RangeRefRegex().Matches(body))
            {
                var r1 = int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture);
                var r2 = int.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture);
                for (var r = Math.Min(r1, r2); r <= Math.Max(r1, r2); r++)
                {
                    if (rowToCategory.TryGetValue(r, out var cat))
                        items[cat.Id] = sign;
                }
            }

            // Remove matched ranges before matching single cells
            var withoutRanges = RangeRefRegex().Replace(body, "");
            foreach (Match m in CellRefRegex().Matches(withoutRanges))
            {
                var r = int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture);
                if (rowToCategory.TryGetValue(r, out var cat))
                    items[cat.Id] = sign;
            }
        }

        return items.Select(kv => new TransferRuleItem(kv.Key, kv.Value)).ToList();
    }

    public static void ExportBudgetExcel(FinLocalDatabase db, int year, string outputPath, string currency = "€")
    {
        var snap = db.GetYearSnapshot(year);
        var txs = db.GetTransactions(year);
        var catNames = db.GetAllCategories().ToDictionary(c => c.Id, c => c.Name);
        var moneyFmt = $"#,##0.00 \"{currency.Replace("\"", "")}\"";

        using var wb = new XLWorkbook();

        // ---- Sheet 1: Budget mensuel ----
        var ws = wb.Worksheets.Add($"Budget {year}");
        ws.Style.Font.FontName = "Segoe UI";
        ws.Style.Font.FontSize = 10;

        ws.Cell(1, 1).Value = $"FinLocal — Budget mensuel {year}";
        ws.Cell(1, 1).Style.Font.Bold = true;
        ws.Cell(1, 1).Style.Font.FontSize = 15;
        ws.Cell(1, 1).Style.Font.FontColor = XLColor.FromHtml("#0F172A");

        var row = 3;
        var catRowMap = new Dictionary<long, int>();

        void WriteHeaderRow(string title, string fillHex, string textHex)
        {
            ws.Cell(row, 1).Value = title;
            for (var m = 1; m <= 12; m++) ws.Cell(row, m + 1).Value = FrenchMonths[m - 1];
            ws.Cell(row, 14).Value = "Total";
            var rng = ws.Range(row, 1, row, 14);
            rng.Style.Fill.BackgroundColor = XLColor.FromHtml(fillHex);
            rng.Style.Font.FontColor = XLColor.FromHtml(textHex);
            rng.Style.Font.Bold = true;
            ws.Range(row, 2, row, 14).Style.Alignment.Horizontal = XLAlignmentHorizontalValues.Right;
            row++;
        }

        int WriteSectionRows(CategorySection section)
        {
            var startRow = row;
            var sectionRows = snap.Rows.Where(r => r.Category.Section == section).ToList();
            var lastGroup = "";
            foreach (var r in sectionRows)
            {
                if (section == CategorySection.Fixed && !string.IsNullOrWhiteSpace(r.Category.GroupName) && r.Category.GroupName != lastGroup)
                {
                    lastGroup = r.Category.GroupName;
                    ws.Cell(row, 1).Value = SanitizeExcelText(lastGroup);
                    ws.Cell(row, 1).Style.Font.Bold = true;
                    ws.Cell(row, 1).Style.Font.FontColor = XLColor.FromHtml("#475569");
                    ws.Range(row, 1, row, 14).Style.Fill.BackgroundColor = XLColor.FromHtml("#F8FAFC");
                    row++;
                }

                catRowMap[r.Category.Id] = row;
                ws.Cell(row, 1).Value = SanitizeExcelText(r.Category.Name);
                for (var m = 0; m < 12; m++)
                {
                    if (r.Months[m].Total != 0)
                        ws.Cell(row, m + 2).Value = (double)r.Months[m].Total;
                    ws.Cell(row, m + 2).Style.NumberFormat.Format = moneyFmt;
                }
                ws.Cell(row, 14).FormulaA1 = $"SUM(B{row}:M{row})";
                ws.Cell(row, 14).Style.NumberFormat.Format = moneyFmt;
                ws.Cell(row, 14).Style.Font.Bold = true;
                row++;
            }
            return startRow;
        }

        int WriteTotalRow(string label, int fromRow, int toRow, string fillHex, string textHex)
        {
            var targetRow = row;
            ws.Cell(row, 1).Value = label;
            for (var c = 2; c <= 14; c++)
            {
                var colLetter = XLHelper.GetColumnLetterFromNumber(c);
                ws.Cell(row, c).FormulaA1 = fromRow <= toRow ? $"SUM({colLetter}{fromRow}:{colLetter}{toRow})" : "0";
                ws.Cell(row, c).Style.NumberFormat.Format = moneyFmt;
            }
            var rng = ws.Range(row, 1, row, 14);
            rng.Style.Fill.BackgroundColor = XLColor.FromHtml(fillHex);
            rng.Style.Font.FontColor = XLColor.FromHtml(textHex);
            rng.Style.Font.Bold = true;
            row++;
            return targetRow;
        }

        // REVENUS
        WriteHeaderRow("REVENUS", "#0F172A", "#FFFFFF");
        var incStart = WriteSectionRows(CategorySection.Income);
        var incTotalRow = WriteTotalRow("TOTAL REVENUS", incStart, row - 1, "#ECFDF5", "#065F46");
        row++;

        // DÉPENSES FIXES
        WriteHeaderRow("DÉPENSES FIXES", "#0F172A", "#FFFFFF");
        var fixStart = WriteSectionRows(CategorySection.Fixed);
        var fixTotalRow = WriteTotalRow("TOTAL DÉPENSES FIXES", fixStart, row - 1, "#EFF6FF", "#1E40AF");
        row++;

        // RESTE POUR VARIABLES
        var remVarRow = row;
        ws.Cell(row, 1).Value = "RESTE POUR DÉPENSES VARIABLES";
        for (var c = 2; c <= 14; c++)
        {
            var col = XLHelper.GetColumnLetterFromNumber(c);
            ws.Cell(row, c).FormulaA1 = $"{col}{incTotalRow}-{col}{fixTotalRow}";
            ws.Cell(row, c).Style.NumberFormat.Format = moneyFmt;
        }
        ws.Range(row, 1, row, 14).Style.Fill.BackgroundColor = XLColor.FromHtml("#F1F5F9");
        ws.Range(row, 1, row, 14).Style.Font.Bold = true;
        row++;

        // TRANSFER RULES : réserver les lignes ici puis écrire les formules après Variable afin d'inclure aussi les catégories Variables
        var activeTransferRules = snap.TransferRules.Where(tr => tr.Rule.IsActive).ToList();
        var reservedTransferRows = new List<(int Row, TransferRuleYearRow Tr)>();
        foreach (var tr in activeTransferRules)
        {
            reservedTransferRows.Add((row, tr));
            row++;
        }

        row++;

        // DÉPENSES VARIABLES
        WriteHeaderRow("DÉPENSES VARIABLES", "#0F172A", "#FFFFFF");
        var varStart = WriteSectionRows(CategorySection.Variable);
        var varTotalRow = WriteTotalRow("TOTAL DÉPENSES VARIABLES", varStart, row - 1, "#FFF1F2", "#9F1239");
        row++;

        // Remplir les formules des règles de virement maintenant que toutes les sections (Income, Fixed, Variable) sont dans catRowMap
        foreach (var (ruleRow, tr) in reservedTransferRows)
        {
            ws.Cell(ruleRow, 1).Value = SanitizeExcelText(tr.Rule.Name);
            for (var c = 2; c <= 13; c++)
            {
                var col = XLHelper.GetColumnLetterFromNumber(c);
                var terms = new List<string>();
                foreach (var item in tr.Rule.Items)
                {
                    if (!catRowMap.TryGetValue(item.CategoryId, out var catR)) continue;
                    var prefix = item.Sign < 0 ? "-" : (terms.Count > 0 ? "+" : "");
                    terms.Add($"{prefix}{col}{catR}");
                }
                if (terms.Count > 0)
                {
                    var expr = string.Concat(terms);
                    ws.Cell(ruleRow, c).FormulaA1 = tr.Rule.Multiplier == 1m
                        ? expr
                        : $"({expr})*{tr.Rule.Multiplier.ToString(CultureInfo.InvariantCulture)}";
                }
                else
                {
                    ws.Cell(ruleRow, c).Value = 0;
                }
                ws.Cell(ruleRow, c).Style.NumberFormat.Format = moneyFmt;
            }
            ws.Cell(ruleRow, 14).FormulaA1 = $"SUM(B{ruleRow}:M{ruleRow})";
            ws.Cell(ruleRow, 14).Style.NumberFormat.Format = moneyFmt;
            ws.Range(ruleRow, 1, ruleRow, 14).Style.Fill.BackgroundColor = XLColor.FromHtml("#EEF2FF");
            ws.Range(ruleRow, 1, ruleRow, 14).Style.Font.FontColor = XLColor.FromHtml("#3730A3");
            ws.Range(ruleRow, 1, ruleRow, 14).Style.Font.Bold = true;
        }

        // RESTE AU TOTAL / ÉPARGNE
        ws.Cell(row, 1).Value = "RESTE AU TOTAL (ÉPARGNE / EXCEPTIONNEL)";
        for (var c = 2; c <= 14; c++)
        {
            var col = XLHelper.GetColumnLetterFromNumber(c);
            ws.Cell(row, c).FormulaA1 = $"{col}{remVarRow}-{col}{varTotalRow}";
            ws.Cell(row, c).Style.NumberFormat.Format = moneyFmt;
        }
        ws.Range(row, 1, row, 14).Style.Fill.BackgroundColor = XLColor.FromHtml("#10B981");
        ws.Range(row, 1, row, 14).Style.Font.FontColor = XLColor.White;
        ws.Range(row, 1, row, 14).Style.Font.Bold = true;

        ws.SheetView.Freeze(3, 1);
        ws.Columns().AdjustToContents();
        ws.Column(1).Width = Math.Max(ws.Column(1).Width, 34);

        // ---- Sheet 2: Opérations détaillées ----
        var txSheet = wb.Worksheets.Add("Opérations");
        txSheet.Style.Font.FontName = "Segoe UI";
        txSheet.Cell(1, 1).Value = "Date";
        txSheet.Cell(1, 2).Value = "Catégorie";
        txSheet.Cell(1, 3).Value = "Libellé";
        txSheet.Cell(1, 4).Value = "Montant";
        txSheet.Cell(1, 5).Value = "Source";
        var hdr = txSheet.Range(1, 1, 1, 5);
        hdr.Style.Fill.BackgroundColor = XLColor.FromHtml("#0F172A");
        hdr.Style.Font.FontColor = XLColor.White;
        hdr.Style.Font.Bold = true;

        var trRow = 2;
        foreach (var t in txs)
        {
            txSheet.Cell(trRow, 1).Value = t.Date;
            txSheet.Cell(trRow, 2).Value = SanitizeExcelText(catNames.GetValueOrDefault(t.CategoryId, "?"));
            txSheet.Cell(trRow, 3).Value = SanitizeExcelText(t.Label);
            txSheet.Cell(trRow, 4).Value = (double)t.Amount;
            txSheet.Cell(trRow, 4).Style.NumberFormat.Format = moneyFmt;
            txSheet.Cell(trRow, 5).Value = SanitizeExcelText(t.Source);
            trRow++;
        }
        txSheet.Columns().AdjustToContents();

        wb.SaveAs(outputPath);
    }

    private static bool TryGetCellDecimal(IXLCell cell, out decimal value)
    {
        value = 0;
        if (cell.IsEmpty()) return false;
        try
        {
            if (cell.CachedValue.IsNumber)
            {
                value = Convert.ToDecimal(cell.CachedValue.GetNumber());
                return true;
            }
            if (cell.DataType == XLDataType.Number)
            {
                value = Convert.ToDecimal(cell.GetDouble());
                return true;
            }
            var raw = cell.GetString().Replace("€", "").Replace(" ", "").Replace("\u00A0", "").Replace(",", ".").Trim();
            return decimal.TryParse(raw, NumberStyles.Any, CultureInfo.InvariantCulture, out value);
        }
        catch
        {
            return false;
        }
    }

    private static bool IsLikelySubgroupHeader(string normalized) =>
        normalized is "logement" or "transport" or "transports" or "abonnements et cotisations" or "abonnements"
            or "banque" or "assurances" or "impots" or "famille" or "sante";

    public static string Normalize(string input)
    {
        if (string.IsNullOrWhiteSpace(input)) return "";
        var formD = input.Trim('\uFEFF', ' ', '\t', '\r', '\n').ToLowerInvariant().Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(formD.Length);
        foreach (var ch in formD)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(ch) != UnicodeCategory.NonSpacingMark)
                sb.Append(ch);
        }
        return sb.ToString().Normalize(NormalizationForm.FormC);
    }

    [GeneratedRegex(@"\s+")]
    private static partial Regex MultiSpaceRegex();

    [GeneratedRegex(@"[A-Z]+(\d+):[A-Z]+(\d+)", RegexOptions.IgnoreCase)]
    private static partial Regex RangeRefRegex();

    [GeneratedRegex(@"\b[A-Z]+(\d+)\b", RegexOptions.IgnoreCase)]
    private static partial Regex CellRefRegex();
}
