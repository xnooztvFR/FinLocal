using System.Globalization;
using System.Text.RegularExpressions;

namespace FinLocal.Core;

public static partial class NaturalLanguageParser
{
    private static readonly (string[] Keywords, string[] CategoryHints)[] BuiltInHints =
    [
        (["leclerc", "carrefour", "auchan", "lidl", "aldi", "intermarche", "monoprix", "franprix", "super u", "hyper u", "courses", "boulangerie", "supermarche", "picard", "biocoop", "grand frais", "marche", "primeur", "epicerie"],
            ["courses", "aliment", "supermarche"]),
        (["tabac", "clope", "cigarette", "vape", "civette"],
            ["cigarette", "tabac"]),
        (["resto", "restaurant", "mcdo", "burger", "kebab", "pizza", "sushi", "uber eats", "deliveroo", "bar", "cafe", "bistrot", "brasserie", "dejeuner", "diner", "snack"],
            ["restaurant", "bar", "sortie"]),
        (["edf", "engie", "totalenergies", "electricite", "gaz", "enedis", "eau", "veolia", "suez"],
            ["electricite", "gaz", "energie"]),
        (["loyer", "bail", "foncia", "nexity", "hlm", "charges copro", "credit immo"],
            ["loyer", "logement"]),
        (["orange", "sfr", "bouygues", "free mobile", "sosh", "red by sfr", "forfait", "b&you"],
            ["mobile", "forfait", "telephone"]),
        (["freebox", "bbox", "livebox", "fibre", "internet", "box"],
            ["internet", "fibre"]),
        (["veto", "veterinaire", "croquette", "animalis", "maxi zoo", "chat", "chien"],
            ["animaux", "chat", "chien"]),
        (["pharmacie", "medecin", "docteur", "doctolib", "dentiste", "optique", "hopital", "sante", "mutuelle", "kine", "osteo", "laboratoire"],
            ["sante", "pharmacie", "mutuelle"]),
        (["sncf", "navigo", "ratp", "uber", "bolt", "essence", "gasoil", "carburant", "total", "peage", "parking", "metro", "bus", "tram", "garage", "controle technique"],
            ["transport", "auto"]),
        (["zara", "hm", "uniqlo", "nike", "decathlon", "kiabi", "vetement", "chaussure", "vinted", "action", "ikea", "maison", "deco", "coiffeur"],
            ["vetement", "achat"]),
        (["salaire", "paie", "virement employeur", "prime", "remboursement", "freelance", "facture client"],
            ["salaire", "revenu"]),
        (["caf", "apl", "alloc", "france travail", "pole emploi", "bourse"],
            ["allocation", "aide", "prestation"]),
        (["cpam", "ameli", "ij ", "indemnite"],
            ["cpam", "ij"]),
        (["netflix", "spotify", "disney", "amazon prime", "apple", "xbox", "playstation", "steam", "icloud", "chatgpt", "claude", "youtube", "canal", "deezer", "basic-fit", "salle de sport"],
            ["abonnement", "xbox", "loisir", "numerique"]),
        (["fnac", "darty", "boulanger", "ldlc", "amazon", "cinema", "concert", "livre", "jeu", "sport"],
            ["loisir", "high-tech", "achat"]),
        (["train", "avion", "hotel", "airbnb", "booking", "vacances", "voyage"],
            ["vacance", "voyage"]),
    ];

    public static ParsedQuickEntry ParseOffline(string input, List<CategoryRecord> categories, DateOnly? today = null, List<CategorizationRuleRecord>? rules = null)
    {
        var now = today ?? DateOnly.FromDateTime(DateTime.Today);
        var raw = (input ?? "").Trim();

        // 0. Extraire les #tags (#vacances, #pro, #japon) avant l'analyse du montant et du libellé
        var tags = new List<string>();
        foreach (Match tm in HashtagRegex().Matches(raw))
        {
            var tg = tm.Groups[1].Value.Trim().ToLowerInvariant();
            if (tg.Length > 0 && !tags.Contains(tg)) tags.Add(tg);
        }
        raw = HashtagRegex().Replace(raw, " ").Trim();
        var norm = BudgetExcelService.Normalize(raw);

        // 1. Extract date hints first and remove matched date span so date digits are never mistaken for amounts
        var date = now;
        var textWithoutDate = raw;
        var daysAgoMatch = DaysAgoRegex().Match(raw);
        var weekdayMatch = WeekdayRegex().Match(raw);

        if (norm.Contains("avant-hier") || norm.Contains("avant hier"))
        {
            date = now.AddDays(-2);
        }
        else if (norm.Contains("hier"))
        {
            date = now.AddDays(-1);
        }
        else if (norm.Contains("demain"))
        {
            date = now.AddDays(1);
        }
        else if (daysAgoMatch.Success && int.TryParse(daysAgoMatch.Groups[1].Value, CultureInfo.InvariantCulture, out var nDays) && nDays is >= 1 and <= 365)
        {
            date = now.AddDays(-nDays);
            textWithoutDate = raw.Remove(daysAgoMatch.Index, daysAgoMatch.Length);
        }
        else if (weekdayMatch.Success && TryMapWeekday(weekdayMatch.Groups[1].Value, out var targetDow))
        {
            var delta = ((int)now.DayOfWeek - (int)targetDow + 7) % 7;
            // Si "dernier/dernière" est précisé ou si le jour correspond à aujourd'hui avec "dernier", remonter d'une semaine
            if (delta == 0 && !string.IsNullOrEmpty(weekdayMatch.Groups[2].Value))
                delta = 7;
            date = now.AddDays(-delta);
            textWithoutDate = raw.Remove(weekdayMatch.Index, weekdayMatch.Length);
        }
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
                {
                    date = new DateOnly(y, m, d);
                    textWithoutDate = raw.Remove(dm.Index, dm.Length);
                }
            }
        }

        // 2. Extract amount — prefer explicit currency/sign, then decimal amounts, then last plausible number
        decimal amount = 0;
        var explicitIncome = false;
        Match? bestAmountMatch = null;
        var bestAmountScore = -1;

        foreach (Match m in AmountRegex().Matches(textWithoutDate))
        {
            var signStr = m.Groups[1].Value;
            var numStr = m.Groups[2].Value.Replace(" ", "").Replace(",", ".");
            var currStr = m.Groups[3].Value;
            if (!decimal.TryParse(numStr, NumberStyles.Any, CultureInfo.InvariantCulture, out var candidate))
                continue;

            var score = 0;
            if (!string.IsNullOrEmpty(currStr)) score += 40;
            if (!string.IsNullOrEmpty(signStr)) score += 30;
            if (numStr.Contains('.')) score += 20;
            if (m.Index == 0) score += 5;
            if (candidate >= 10) score += 4;

            if (score >= bestAmountScore)
            {
                bestAmountScore = score;
                bestAmountMatch = m;
                amount = candidate;
                explicitIncome = signStr == "+";
            }
        }

        // 3. Clean label
        var label = textWithoutDate;
        if (bestAmountMatch is not null)
            label = label.Remove(bestAmountMatch.Index, bestAmountMatch.Length);
        label = DateRegex().Replace(label, "");
        label = RelativeDateWordRegex().Replace(label, "");
        label = CurrencyTokenRegex().Replace(label, "");
        label = MultiSpaceRegex().Replace(label, " ").Trim(' ', '-', ':', ',');
        if (string.IsNullOrWhiteSpace(label))
            label = "Opération";

        // 4. Match category (Smart Rules apprises en priorité, puis dictionnaire hors-ligne)
        CategoryRecord? cat = null;
        double score2 = 0;
        if (rules is { Count: > 0 })
        {
            var matched = FinLocalDatabase.MatchRule(label, explicitIncome, rules)
                          ?? (!explicitIncome ? FinLocalDatabase.MatchRule(label, true, rules) : null);
            if (matched is not null)
            {
                cat = categories.FirstOrDefault(c => c.Id == matched.CategoryId);
                if (cat is not null)
                {
                    score2 = 0.94;
                    if (!string.IsNullOrWhiteSpace(matched.Tag) && !tags.Contains(matched.Tag.ToLowerInvariant()))
                        tags.Add(matched.Tag.ToLowerInvariant());
                }
            }
        }
        if (cat is null)
            (cat, score2) = MatchCategory(norm, categories, explicitIncome);

        return new ParsedQuickEntry(
            Amount: Math.Round(Math.Abs(amount), 2),
            CategoryId: cat?.Id,
            CategoryName: cat?.Name ?? "",
            Label: char.ToUpper(label[0]) + label[1..],
            Date: date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            UsedAi: false,
            Confidence: score2,
            Tags: tags.Count > 0 ? tags : null);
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

    private static bool TryMapWeekday(string raw, out DayOfWeek dow)
    {
        switch (BudgetExcelService.Normalize(raw))
        {
            case "lundi": dow = DayOfWeek.Monday; return true;
            case "mardi": dow = DayOfWeek.Tuesday; return true;
            case "mercredi": dow = DayOfWeek.Wednesday; return true;
            case "jeudi": dow = DayOfWeek.Thursday; return true;
            case "vendredi": dow = DayOfWeek.Friday; return true;
            case "samedi": dow = DayOfWeek.Saturday; return true;
            case "dimanche": dow = DayOfWeek.Sunday; return true;
            default: dow = default; return false;
        }
    }

    [GeneratedRegex(@"([+-]?)\s*(\d+(?:[.,]\d{1,2})?)\s*(€|\$|£|eur|euros?|dollars?|usd|cad|chf)?", RegexOptions.IgnoreCase)]
    private static partial Regex AmountRegex();

    [GeneratedRegex(@"\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b")]
    private static partial Regex DateRegex();

    [GeneratedRegex(@"\b(avant[- ]hier|hier|aujourd'?hui|demain)\b", RegexOptions.IgnoreCase)]
    private static partial Regex RelativeDateWordRegex();

    [GeneratedRegex(@"\bil\s+y\s+a\s+(\d{1,3})\s+jours?\b", RegexOptions.IgnoreCase)]
    private static partial Regex DaysAgoRegex();

    [GeneratedRegex(@"\b(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?:\s+(dernier|derni[èe]re|pass[ée]e?))?\b", RegexOptions.IgnoreCase)]
    private static partial Regex WeekdayRegex();

    [GeneratedRegex(@"\b(euros?|eur|dollars?|usd|cad|chf)\b|€|\$|£", RegexOptions.IgnoreCase)]
    private static partial Regex CurrencyTokenRegex();

    [GeneratedRegex(@"#([\p{L}\p{N}_\-]{1,40})")]
    private static partial Regex HashtagRegex();

    [GeneratedRegex(@"\s+")]
    private static partial Regex MultiSpaceRegex();
}
