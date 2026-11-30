using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace FinLocal.Core;

public static class BankCsvImportService
{
    public const long MaxCsvFileBytes = 25L * 1024 * 1024; // 25 Mo

    public static List<CsvPreviewRow> ParseCsv(string filePath, List<CategoryRecord> categories, HashSet<string> existingHashes)
    {
        var info = new FileInfo(filePath);
        if (!info.Exists)
            throw new FileNotFoundException("Fichier CSV introuvable.", filePath);
        if (info.Length > MaxCsvFileBytes)
            throw new InvalidOperationException("Le fichier CSV dépasse la taille maximale autorisée (25 Mo).");

        var bytes = File.ReadAllBytes(filePath);
        string text;
        try
        {
            text = new UTF8Encoding(false, true).GetString(bytes);
        }
        catch
        {
            text = Encoding.Latin1.GetString(bytes);
        }

        return ParseCsvText(text, categories, existingHashes);
    }

    public static List<CsvPreviewRow> ParseCsvText(string csvText, List<CategoryRecord> categories, HashSet<string> existingHashes)
    {
        var cleaned = (csvText ?? "").TrimStart('\uFEFF');
        var lines = cleaned.Replace("\r\n", "\n").Replace("\r", "\n")
            .Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (lines.Length < 2) return [];

        // Detect delimiter (French banks mostly use ';', ',' or '\t')
        var headerIdx = FindHeaderLine(lines);
        if (headerIdx < 0 || headerIdx >= lines.Length - 1) return [];

        var headerLine = lines[headerIdx];
        var semiCount = headerLine.Count(c => c == ';');
        var commaCount = headerLine.Count(c => c == ',');
        var tabCount = headerLine.Count(c => c == '\t');
        var sep = tabCount > semiCount && tabCount > commaCount ? '\t' : (semiCount >= commaCount ? ';' : ',');
        var headers = SplitCsvLine(headerLine, sep).Select(BudgetExcelService.Normalize).ToArray();

        var dateCol = FindCol(headers, "date operation", "date comptable", "date", "date valeur");
        var labelCol = FindCol(headers, "libelle", "label", "description", "intitule", "operation", "tiers");
        var amountCol = FindCol(headers, "montant", "amount", "valeur", "somme");
        var debitCol = FindCol(headers, "debit", "depense", "sortie");
        var creditCol = FindCol(headers, "credit", "recette", "entree");

        if (dateCol < 0 || labelCol < 0 || (amountCol < 0 && debitCol < 0 && creditCol < 0))
            return [];

        var results = new List<CsvPreviewRow>();
        var seenInBatch = new HashSet<string>(StringComparer.Ordinal);

        for (var i = headerIdx + 1; i < lines.Length; i++)
        {
            var cols = SplitCsvLine(lines[i], sep);
            if (cols.Length <= Math.Max(dateCol, labelCol)) continue;

            if (!TryParseDate(cols[dateCol], out var date)) continue;
            var label = cols[labelCol].Trim();
            if (string.IsNullOrWhiteSpace(label)) continue;

            decimal signedAmount = 0;
            if (amountCol >= 0 && amountCol < cols.Length && TryParseAmount(cols[amountCol], out var a))
            {
                signedAmount = a;
            }
            else
            {
                decimal deb = 0, cred = 0;
                if (debitCol >= 0 && debitCol < cols.Length) TryParseAmount(cols[debitCol], out deb);
                if (creditCol >= 0 && creditCol < cols.Length) TryParseAmount(cols[creditCol], out cred);
                signedAmount = Math.Abs(cred) - Math.Abs(deb);
            }

            if (signedAmount == 0) continue;

            var isIncome = signedAmount > 0;
            var absAmount = Math.Round(Math.Abs(signedAmount), 2);
            var dateStr = date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

            // Stable dedup hash (include occurrence index in batch if same day+label+amount repeats)
            var baseKey = $"{dateStr}|{BudgetExcelService.Normalize(label)}|{signedAmount.ToString("0.00", CultureInfo.InvariantCulture)}";
            var occ = 0;
            string hash;
            do
            {
                hash = ComputeHash($"{baseKey}#{occ}");
                occ++;
            } while (!seenInBatch.Add(hash));

            var (cat, _) = NaturalLanguageParser.MatchCategory(BudgetExcelService.Normalize(label), categories, isIncome);

            results.Add(new CsvPreviewRow(
                Date: dateStr,
                Label: label,
                Amount: absAmount,
                IsIncome: isIncome,
                SuggestedCategoryId: cat?.Id,
                SuggestedCategoryName: cat?.Name ?? "",
                ExternalHash: hash,
                IsDuplicate: existingHashes.Contains(hash)));
        }

        return results;
    }

    private static int FindHeaderLine(string[] lines)
    {
        for (var i = 0; i < Math.Min(lines.Length, 12); i++)
        {
            var norm = BudgetExcelService.Normalize(lines[i]);
            if (norm.Contains("date") && (norm.Contains("montant") || norm.Contains("debit") || norm.Contains("credit") || norm.Contains("amount")))
                return i;
        }
        return 0;
    }

    private static int FindCol(string[] headers, params string[] names)
    {
        foreach (var n in names)
        {
            for (var i = 0; i < headers.Length; i++)
                if (headers[i] == n) return i;
        }
        foreach (var n in names)
        {
            for (var i = 0; i < headers.Length; i++)
                if (headers[i].StartsWith(n, StringComparison.Ordinal)) return i;
        }
        foreach (var n in names)
        {
            for (var i = 0; i < headers.Length; i++)
                if (headers[i].Contains(n, StringComparison.Ordinal)) return i;
        }
        return -1;
    }

    private static string[] SplitCsvLine(string line, char sep)
    {
        var list = new List<string>();
        var sb = new StringBuilder();
        var inQuotes = false;
        for (var i = 0; i < line.Length; i++)
        {
            var ch = line[i];
            if (ch == '"')
            {
                if (inQuotes && i + 1 < line.Length && line[i + 1] == '"') { sb.Append('"'); i++; }
                else inQuotes = !inQuotes;
            }
            else if (ch == sep && !inQuotes)
            {
                list.Add(sb.ToString().Trim());
                sb.Clear();
            }
            else
            {
                sb.Append(ch);
            }
        }
        list.Add(sb.ToString().Trim());
        return list.ToArray();
    }

    private static bool TryParseDate(string raw, out DateOnly date)
    {
        var clean = raw.Trim().Trim('"');
        string[] fmts = ["dd/MM/yyyy", "d/M/yyyy", "yyyy-MM-dd", "dd-MM-yyyy", "dd/MM/yy"];
        if (DateOnly.TryParseExact(clean, fmts, CultureInfo.InvariantCulture, DateTimeStyles.None, out date))
            return true;
        if (DateTime.TryParse(clean, CultureInfo.GetCultureInfo("fr-FR"), DateTimeStyles.None, out var dt))
        {
            date = DateOnly.FromDateTime(dt);
            return true;
        }
        date = default;
        return false;
    }

    private static bool TryParseAmount(string raw, out decimal val)
    {
        var clean = raw.Trim().Trim('"')
            .Replace("€", "")
            .Replace("\u00A0", "")
            .Replace("\u202F", "")
            .Replace("\u2212", "-")
            .Replace(" ", "");
        // Retire tout symbole ou code de devise (€, $, £, EUR, CAD, CHF…)
        clean = new string(clean.Where(c => char.IsDigit(c) || c is ',' or '.' or '-' or '+').ToArray());
        if (string.IsNullOrWhiteSpace(clean)) { val = 0; return false; }
        // Handle European format 1.234,56 or 1234,56
        if (clean.Contains(',') && clean.Contains('.'))
        {
            if (clean.LastIndexOf(',') > clean.LastIndexOf('.'))
                clean = clean.Replace(".", "").Replace(",", ".");
            else
                clean = clean.Replace(",", "");
        }
        else if (clean.Contains(','))
        {
            clean = clean.Replace(",", ".");
        }
        return decimal.TryParse(clean, NumberStyles.Any, CultureInfo.InvariantCulture, out val);
    }

    private static string ComputeHash(string text)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(text));
        return Convert.ToHexString(bytes)[..24].ToLowerInvariant();
    }
}
