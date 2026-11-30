using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace FinLocal.Core;

/// <summary>
/// #15 — Import bancaire universel : OFX / QFX (FITID unique), QIF, et assistant de mapping CSV manuel,
/// enrichi avec les Smart Rules apprises (#02).
/// </summary>
public static partial class BankImportUniversalService
{
    public static List<CsvPreviewRow> ParseAnyBankFile(
        string filePath,
        List<CategoryRecord> categories,
        HashSet<string> existingHashes,
        List<CategorizationRuleRecord>? rules = null)
    {
        var info = new FileInfo(filePath);
        if (!info.Exists) throw new FileNotFoundException("Fichier introuvable.", filePath);
        if (info.Length > BankCsvImportService.MaxCsvFileBytes)
            throw new InvalidOperationException("Le fichier dépasse la taille maximale autorisée (25 Mo).");

        var text = ReadTextSmart(filePath);
        var ext = info.Extension.ToLowerInvariant();

        List<CsvPreviewRow> rows = ext switch
        {
            ".ofx" or ".qfx" => ParseOfxText(text, categories, existingHashes, rules),
            ".qif" => ParseQifText(text, categories, existingHashes, rules),
            _ => ApplySmartRules(BankCsvImportService.ParseCsvText(text, categories, existingHashes), categories, rules)
        };

        return rows;
    }

    public static List<CsvPreviewRow> ParseAnyBankContent(
        string fileName,
        string content,
        List<CategoryRecord> categories,
        HashSet<string> existingHashes,
        List<CategorizationRuleRecord>? rules = null)
    {
        if ((content?.Length ?? 0) > BankCsvImportService.MaxCsvFileBytes)
            throw new InvalidOperationException("Le contenu dépasse la taille maximale autorisée.");

        var ext = Path.GetExtension(fileName ?? "").ToLowerInvariant();
        return ext switch
        {
            ".ofx" or ".qfx" => ParseOfxText(content ?? "", categories, existingHashes, rules),
            ".qif" => ParseQifText(content ?? "", categories, existingHashes, rules),
            _ => ApplySmartRules(BankCsvImportService.ParseCsvText(content ?? "", categories, existingHashes), categories, rules)
        };
    }

    /// <summary>Prévisualise les en-têtes et 6 premières lignes brutes d'un CSV pour le mapping manuel.</summary>
    public static RawCsvPreview PreviewRawCsv(string filePath)
    {
        var text = ReadTextSmart(filePath);
        return PreviewRawCsvText(Path.GetFileName(filePath), text);
    }

    public static RawCsvPreview PreviewRawCsvText(string fileName, string csvText)
    {
        var cleaned = (csvText ?? "").TrimStart('\uFEFF');
        var lines = cleaned.Replace("\r\n", "\n").Replace("\r", "\n")
            .Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

        var headerIdx = 0;
        var bestScore = -1;
        var probeCount = Math.Min(15, lines.Length);
        for (var i = 0; i < probeCount; i++)
        {
            var s = DetectSeparator(lines[i]);
            var cols = SplitLine(lines[i], s);
            if (cols.Length < 2) continue;
            var norm = BudgetExcelService.Normalize(lines[i]);
            var score = cols.Length;
            if (norm.Contains("date")) score += 5;
            if (norm.Contains("libelle") || norm.Contains("label") || norm.Contains("operation") || norm.Contains("description")) score += 5;
            if (norm.Contains("montant") || norm.Contains("debit") || norm.Contains("credit") || norm.Contains("amount")) score += 5;
            if (score > bestScore) { bestScore = score; headerIdx = i; }
        }

        var headerLine = lines.Length > headerIdx ? lines[headerIdx] : "";
        var sep = DetectSeparator(headerLine);
        var headers = lines.Length > headerIdx ? SplitLine(headerLine, sep) : [];
        var samples = lines.Skip(headerIdx + 1).Take(6).Select(l => SplitLine(l, sep)).ToList();
        return new RawCsvPreview(fileName, sep.ToString(), headers, samples, lines.Length);
    }

    public static List<CsvPreviewRow> ParseCsvWithMapping(
        string csvText,
        CsvColumnMapping map,
        List<CategoryRecord> categories,
        HashSet<string> existingHashes,
        List<CategorizationRuleRecord>? rules = null)
    {
        var cleaned = (csvText ?? "").TrimStart('\uFEFF');
        var lines = cleaned.Replace("\r\n", "\n").Replace("\r", "\n")
            .Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (lines.Length <= map.HeaderRowIndex + 1) return [];

        var sep = map.Separator is "\\t" or "\t" ? '\t' : (string.IsNullOrEmpty(map.Separator) ? ';' : map.Separator[0]);
        var results = new List<CsvPreviewRow>();
        var seenInBatch = new HashSet<string>(StringComparer.Ordinal);

        for (var i = Math.Max(0, map.HeaderRowIndex) + 1; i < lines.Length; i++)
        {
            var cols = SplitLine(lines[i], sep);
            if (map.DateCol < 0 || map.LabelCol < 0) continue;
            if (cols.Length <= Math.Max(map.DateCol, map.LabelCol)) continue;
            if (!TryParseAnyDate(cols[map.DateCol], out var date)) continue;

            var label = cols[map.LabelCol].Trim();
            if (string.IsNullOrWhiteSpace(label)) continue;

            decimal signed = 0;
            if (map.AmountCol >= 0 && map.AmountCol < cols.Length && TryParseAnyAmount(cols[map.AmountCol], out var a))
            {
                signed = a;
            }
            else
            {
                decimal deb = 0, cred = 0;
                if (map.DebitCol >= 0 && map.DebitCol < cols.Length) TryParseAnyAmount(cols[map.DebitCol], out deb);
                if (map.CreditCol >= 0 && map.CreditCol < cols.Length) TryParseAnyAmount(cols[map.CreditCol], out cred);
                signed = Math.Abs(cred) - Math.Abs(deb);
            }
            if (signed == 0) continue;

            var isIncome = signed > 0;
            var absAmt = Math.Round(Math.Abs(signed), 2);
            var dateStr = date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            var hash = UniqueHash($"{dateStr}|{BudgetExcelService.Normalize(label)}|{signed.ToString("0.00", CultureInfo.InvariantCulture)}", seenInBatch);

            var (catId, catName, cleanLabel, tag) = SuggestCategory(label, isIncome, categories, rules);
            results.Add(new CsvPreviewRow(dateStr, cleanLabel, absAmt, isIncome, catId, catName, hash, existingHashes.Contains(hash), tag));
        }
        return results;
    }

    /// <summary>Parseur OFX / QFX (SGML 1.x et XML 2.x) avec empreinte FITID sans doublon.</summary>
    public static List<CsvPreviewRow> ParseOfxText(
        string ofxText,
        List<CategoryRecord> categories,
        HashSet<string> existingHashes,
        List<CategorizationRuleRecord>? rules = null)
    {
        if (string.IsNullOrWhiteSpace(ofxText)) return [];
        var results = new List<CsvPreviewRow>();
        var seenInBatch = new HashSet<string>(StringComparer.Ordinal);

        foreach (Match block in OfxTrnRegex().Matches(ofxText))
        {
            var body = block.Groups[1].Value;
            var dtRaw = ExtractOfxTag(body, "DTPOSTED");
            var amtRaw = ExtractOfxTag(body, "TRNAMT");
            var name = ExtractOfxTag(body, "NAME");
            var memo = ExtractOfxTag(body, "MEMO");
            var fitId = ExtractOfxTag(body, "FITID");

            if (!TryParseOfxDate(dtRaw, out var date)) continue;
            if (!TryParseAnyAmount(amtRaw, out var signed) || signed == 0) continue;

            var label = string.IsNullOrWhiteSpace(name)
                ? memo
                : (string.IsNullOrWhiteSpace(memo) || memo.Equals(name, StringComparison.OrdinalIgnoreCase) ? name : $"{name} — {memo}");
            label = (label ?? "").Trim();
            if (string.IsNullOrWhiteSpace(label)) label = "Opération OFX";

            var isIncome = signed > 0;
            var absAmt = Math.Round(Math.Abs(signed), 2);
            var dateStr = date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

            string hash;
            if (!string.IsNullOrWhiteSpace(fitId))
            {
                hash = $"ofx:{ShortSha256(fitId.Trim())}";
                if (!seenInBatch.Add(hash)) continue;
            }
            else
            {
                hash = UniqueHash($"{dateStr}|{BudgetExcelService.Normalize(label)}|{signed.ToString("0.00", CultureInfo.InvariantCulture)}", seenInBatch);
            }

            var (catId, catName, cleanLabel, tag) = SuggestCategory(label, isIncome, categories, rules);
            results.Add(new CsvPreviewRow(dateStr, cleanLabel, absAmt, isIncome, catId, catName, hash, existingHashes.Contains(hash), tag));
        }

        return results;
    }

    /// <summary>Parseur QIF (Quicken Interchange Format : D=Date, T=Montant, P=Payee, M=Memo, ^=fin).</summary>
    public static List<CsvPreviewRow> ParseQifText(
        string qifText,
        List<CategoryRecord> categories,
        HashSet<string> existingHashes,
        List<CategorizationRuleRecord>? rules = null)
    {
        if (string.IsNullOrWhiteSpace(qifText)) return [];
        var lines = qifText.Replace("\r\n", "\n").Replace("\r", "\n").Split('\n');
        var results = new List<CsvPreviewRow>();
        var seenInBatch = new HashSet<string>(StringComparer.Ordinal);

        string? curDate = null, curAmt = null, curPayee = null, curMemo = null;

        void Flush()
        {
            if (curDate is not null && curAmt is not null &&
                TryParseAnyDate(curDate, out var date) &&
                TryParseAnyAmount(curAmt, out var signed) && signed != 0)
            {
                var payee = (curPayee ?? "").Trim();
                var memo = (curMemo ?? "").Trim();
                var label = string.IsNullOrWhiteSpace(payee)
                    ? (string.IsNullOrWhiteSpace(memo) ? "Opération QIF" : memo)
                    : (string.IsNullOrWhiteSpace(memo) || memo.Equals(payee, StringComparison.OrdinalIgnoreCase) ? payee : $"{payee} — {memo}");
                var isIncome = signed > 0;
                var absAmt = Math.Round(Math.Abs(signed), 2);
                var dateStr = date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                var hash = UniqueHash($"qif|{dateStr}|{BudgetExcelService.Normalize(label)}|{signed.ToString("0.00", CultureInfo.InvariantCulture)}", seenInBatch);
                var (catId, catName, cleanLabel, tag) = SuggestCategory(label, isIncome, categories, rules);
                results.Add(new CsvPreviewRow(dateStr, cleanLabel, absAmt, isIncome, catId, catName, hash, existingHashes.Contains(hash), tag));
            }
            curDate = curAmt = curPayee = curMemo = null;
        }

        foreach (var raw in lines)
        {
            var line = raw.Trim();
            if (line.Length == 0 || line.StartsWith('!')) continue;
            if (line == "^") { Flush(); continue; }
            var code = line[0];
            var val = line.Length > 1 ? line[1..].Trim() : "";
            switch (code)
            {
                case 'D': curDate = val; break;
                case 'T': curAmt = val; break;
                case 'P': curPayee = val; break;
                case 'M': curMemo = val; break;
            }
        }
        Flush();
        return results;
    }

    private static List<CsvPreviewRow> ApplySmartRules(
        List<CsvPreviewRow> rows,
        List<CategoryRecord> categories,
        List<CategorizationRuleRecord>? rules)
    {
        if (rules is null || rules.Count == 0) return rows;
        var catById = categories.ToDictionary(c => c.Id);
        var outList = new List<CsvPreviewRow>(rows.Count);
        foreach (var r in rows)
        {
            var matched = FinLocalDatabase.MatchRule(r.Label, r.IsIncome, rules);
            if (matched is not null && catById.TryGetValue(matched.CategoryId, out var cat))
            {
                var cleanLbl = string.IsNullOrWhiteSpace(matched.CleanLabel) ? r.Label : matched.CleanLabel;
                var tag = string.IsNullOrWhiteSpace(matched.Tag) ? r.SuggestedTag : matched.Tag;
                outList.Add(r with { Label = cleanLbl, SuggestedCategoryId = cat.Id, SuggestedCategoryName = cat.Name, SuggestedTag = tag });
            }
            else
            {
                outList.Add(r);
            }
        }
        return outList;
    }

    private static (long? CatId, string CatName, string Label, string? Tag) SuggestCategory(
        string rawLabel, bool isIncome, List<CategoryRecord> categories, List<CategorizationRuleRecord>? rules)
    {
        if (rules is { Count: > 0 })
        {
            var matched = FinLocalDatabase.MatchRule(rawLabel, isIncome, rules);
            if (matched is not null)
            {
                var cat = categories.FirstOrDefault(c => c.Id == matched.CategoryId);
                if (cat is not null)
                {
                    var lbl = string.IsNullOrWhiteSpace(matched.CleanLabel) ? rawLabel : matched.CleanLabel;
                    var tg = string.IsNullOrWhiteSpace(matched.Tag) ? null : matched.Tag;
                    return (cat.Id, cat.Name, lbl, tg);
                }
            }
        }
        var (fallbackCat, _) = NaturalLanguageParser.MatchCategory(BudgetExcelService.Normalize(rawLabel), categories, isIncome);
        return (fallbackCat?.Id, fallbackCat?.Name ?? "", rawLabel, null);
    }

    private static string ReadTextSmart(string filePath)
    {
        var info = new FileInfo(filePath);
        if (!info.Exists) throw new FileNotFoundException("Fichier introuvable.", filePath);
        if (info.Length > BankCsvImportService.MaxCsvFileBytes)
            throw new InvalidOperationException("Le fichier dépasse la taille maximale autorisée (25 Mo).");
        var bytes = File.ReadAllBytes(filePath);
        try { return new UTF8Encoding(false, true).GetString(bytes); }
        catch { return Encoding.Latin1.GetString(bytes); }
    }

    private static string ExtractOfxTag(string block, string tag)
    {
        var m = Regex.Match(block, $@"<{tag}>([^<\r\n]+)", RegexOptions.IgnoreCase);
        return m.Success ? System.Net.WebUtility.HtmlDecode(m.Groups[1].Value.Trim()) : "";
    }

    private static bool TryParseOfxDate(string raw, out DateOnly date)
    {
        date = default;
        if (string.IsNullOrWhiteSpace(raw) || raw.Length < 8) return false;
        return DateOnly.TryParseExact(raw[..8], "yyyyMMdd", CultureInfo.InvariantCulture, DateTimeStyles.None, out date);
    }

    private static char DetectSeparator(string line)
    {
        var semi = line.Count(c => c == ';');
        var comma = line.Count(c => c == ',');
        var tab = line.Count(c => c == '\t');
        return tab > semi && tab > comma ? '\t' : (semi >= comma ? ';' : ',');
    }

    private static string[] SplitLine(string line, char sep)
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
            else sb.Append(ch);
        }
        list.Add(sb.ToString().Trim());
        return list.ToArray();
    }

    private static bool TryParseAnyDate(string raw, out DateOnly date)
    {
        var clean = raw.Trim().Trim('"').Replace("'", "/");
        string[] fmts = ["dd/MM/yyyy", "d/M/yyyy", "yyyy-MM-dd", "dd-MM-yyyy", "dd/MM/yy", "d/M/yy", "MM/dd/yyyy", "M/d/yyyy", "MM/dd/yy", "M/d/yy", "yyyy/MM/dd"];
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

    private static bool TryParseAnyAmount(string raw, out decimal val)
    {
        var trimmed = (raw ?? "").Trim().Trim('"');
        var isAccountingNeg = trimmed.StartsWith('(') && trimmed.EndsWith(')');
        var clean = trimmed
            .Replace("\u00A0", "").Replace("\u202F", "").Replace("\u2212", "-").Replace(" ", "");
        clean = new string(clean.Where(c => char.IsDigit(c) || c is ',' or '.' or '-' or '+').ToArray());
        if (string.IsNullOrWhiteSpace(clean)) { val = 0; return false; }
        if (clean.Contains(',') && clean.Contains('.'))
            clean = clean.LastIndexOf(',') > clean.LastIndexOf('.') ? clean.Replace(".", "").Replace(",", ".") : clean.Replace(",", "");
        else if (clean.Contains(','))
            clean = clean.Replace(",", ".");
        if (!decimal.TryParse(clean, NumberStyles.Any, CultureInfo.InvariantCulture, out val))
            return false;
        if (isAccountingNeg && val > 0) val = -val;
        return true;
    }

    private static string UniqueHash(string baseKey, HashSet<string> seen)
    {
        var occ = 0;
        string hash;
        do { hash = ShortSha256($"{baseKey}#{occ++}"); } while (!seen.Add(hash));
        return hash;
    }

    private static string ShortSha256(string text)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(text));
        return Convert.ToHexString(bytes)[..24].ToLowerInvariant();
    }

    [GeneratedRegex(@"<STMTTRN>(.*?)</STMTTRN>", RegexOptions.IgnoreCase | RegexOptions.Singleline)]
    private static partial Regex OfxTrnRegex();
}
