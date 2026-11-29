using System.Globalization;
using System.Text.RegularExpressions;

namespace FinLocal.Core;

public static partial class NaturalLanguageParser
{
    private static readonly (string[] Keywords, string[] CategoryHints)[] BuiltInHints =
    [
        (["leclerc", "carrefour", "auchan", "lidl", "aldi", "intermarche", "monoprix", "franprix", "super u", "hyper u", "courses", "boulangerie", "supermarche", "picard", "biocoop"],
            ["courses", "aliment", "supermarche"]),
        (["tabac", "clope", "cigarette", "vape", "civette"],
            ["cigarette", "tabac"]),
        (["resto", "restaurant", "mcdo", "burger", "kebab", "pizza", "sushi", "uber eats", "deliveroo", "bar", "cafe", "bistrot", "brasserie"],
            ["restaurant", "bar", "sortie"]),
        (["edf", "engie", "totalenergies", "electricite", "gaz", "enedis"],
            ["electricite", "gaz", "energie"]),
        (["loyer", "bail", "foncia", "nexity", "hlm"],
            ["loyer", "logement"]),
        (["orange", "sfr", "bouygues", "free mobile", "sosh", "red by sfr", "forfait"],
            ["mobile", "forfait", "telephone"]),
        (["freebox", "bbox", "livebox", "fibre", "internet"],
            ["internet", "fibre"]),
        (["veto", "veterinaire", "croquette", "animalis", "maxi zoo", "chat", "chien"],
            ["animaux", "chat", "chien"]),
        (["pharmacie", "medecin", "doctolib", "dentiste", "optique", "hopital", "sante", "mutuelle"],
            ["sante", "pharmacie", "mutuelle"]),
        (["sncf", "navigo", "ratp", "uber", "essence", "total", "peage", "parking", "metro", "bus", "tram"],
            ["transport", "auto"]),
        (["zara", "hm", "uniqlo", "nike", "decathlon", "kiabi", "vetement", "chaussure"],
            ["vetement", "achat"]),
        (["salaire", "paie", "virement employeur", "prime"],
            ["salaire", "revenu"]),
        (["caf", "apl", "alloc", "france travail", "pole emploi"],
            ["allocation", "aide", "prestation"]),
        (["cpam", "ameli", "ij ", "indemnite"],
            ["cpam", "ij"]),
        (["netflix", "spotify", "disney", "amazon prime", "apple", "xbox", "playstation", "steam", "icloud", "chatgpt", "claude"],
            ["abonnement", "xbox", "loisir", "numerique"]),
        (["train", "avion", "hotel", "airbnb", "booking", "vacances", "voyage"],
            ["vacance", "voyage"]),
    ];

    public static ParsedQuickEntry ParseOffline(string input, List<CategoryRecord> categories, DateOnly? today = null)
    {
        var now = today ?? DateOnly.FromDateTime(DateTime.Today);
        var raw = (input ?? "").Trim();
        var norm = BudgetExcelService.Normalize(raw);

        // Extract date hints
        var date = now;
        if (norm.Contains("avant-hier") || norm.Contains("avant hier"))
            date = now.AddDays(-2);
        else if (norm.Contains("hier"))
            date = now.AddDays(-1);
        else
        {
            var dm = DateRegex().Match(raw);
            if (dm.Success)
            {
                var d = int.Parse(dm.Groups[1].Value, CultureInfo.InvariantCulture);
                var m = int.Parse(dm.Groups[2].Value, CultureInfo.InvariantCulture);
                var y = dm.Groups[3].Success ? int.Parse(dm.Groups[3].Value, CultureInfo.InvariantCulture) : now.Year;
                if (y < 100) y += 2000;
                if (m is >= 1 and <= 12 && d >= 1 && d <= DateTime.DaysInMonth(y, m))
                    date = new DateOnly(y, m, d);
            }
        }

        // Extract amount
        decimal amount = 0;
        var explicitIncome = false;
        var am = AmountRegex().Match(raw);
        if (am.Success)
        {
            var signStr = am.Groups[1].Value;
            explicitIncome = signStr == "+";
            var numStr = am.Groups[2].Value.Replace(" ", "").Replace(",", ".");
            decimal.TryParse(numStr, NumberStyles.Any, CultureInfo.InvariantCulture, out amount);
        }

        // Clean label
        var label = raw;
        if (am.Success)
            label = label.Remove(am.Index, am.Length);
        label = DateRegex().Replace(label, "");
        label = RelativeDateWordRegex().Replace(label, "");
        label = CurrencyTokenRegex().Replace(label, "");
        label = MultiSpaceRegex().Replace(label, " ").Trim(' ', '-', ':', ',');
        if (string.IsNullOrWhiteSpace(label))
            label = "Opération";

        // Match category
        var (cat, score) = MatchCategory(norm, categories, explicitIncome);

        return new ParsedQuickEntry(
            Amount: Math.Round(Math.Abs(amount), 2),
            CategoryId: cat?.Id,
            CategoryName: cat?.Name ?? "",
            Label: char.ToUpper(label[0]) + label[1..],
            Date: date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            UsedAi: false,
            Confidence: score);
    }

    public static (CategoryRecord? Category, double Score) MatchCategory(string normalizedText, List<CategoryRecord> categories, bool preferIncome)
    {
        if (categories.Count == 0) return (null, 0);

        CategoryRecord? best = null;
        double bestScore = 0;

        foreach (var cat in categories)
        {
            var catNorm = BudgetExcelService.Normalize(cat.Name);
            double score = 0;

            if (preferIncome && cat.Section == CategorySection.Income) score += 0.25;
            if (!preferIncome && cat.Section != CategorySection.Income) score += 0.05;

            // Direct token overlap with category name
            var tokens = catNorm.Split([' ', '/', '-', '(', ')'], StringSplitOptions.RemoveEmptyEntries)
                .Where(t => t.Length >= 3);
            foreach (var tok in tokens)
            {
                if (normalizedText.Contains(tok))
                    score += 0.65;
            }

            // Keyword dictionary
            foreach (var (keywords, hints) in BuiltInHints)
            {
                if (keywords.Any(normalizedText.Contains))
                {
                    if (hints.Any(h => catNorm.Contains(h)))
                        score += 0.85;
                }
            }

            if (score > bestScore)
            {
                bestScore = score;
                best = cat;
            }
        }

        if (bestScore < 0.35)
        {
            var fallback = preferIncome
                ? categories.FirstOrDefault(c => c.Section == CategorySection.Income)
                : categories.LastOrDefault(c => c.Section == CategorySection.Variable)
                  ?? categories.FirstOrDefault(c => c.Section != CategorySection.Income);
            return (fallback, 0.25);
        }

        return (best, Math.Min(0.95, bestScore));
    }

    [GeneratedRegex(@"([+-]?)\s*(\d+(?:[.,]\d{1,2})?)\s*(?:€|eur|euros)?", RegexOptions.IgnoreCase)]
    private static partial Regex AmountRegex();

    [GeneratedRegex(@"\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b")]
    private static partial Regex DateRegex();

    [GeneratedRegex(@"\b(avant[- ]hier|hier|aujourd'?hui)\b", RegexOptions.IgnoreCase)]
    private static partial Regex RelativeDateWordRegex();

    [GeneratedRegex(@"\b(euros?|eur)\b|€", RegexOptions.IgnoreCase)]
    private static partial Regex CurrencyTokenRegex();

    [GeneratedRegex(@"\s+")]
    private static partial Regex MultiSpaceRegex();
}
