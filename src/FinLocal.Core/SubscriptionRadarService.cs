using System.Globalization;

namespace FinLocal.Core;

/// <summary>
/// #03 — Radar d'abonnements 100 % déterministe : détecte les prélèvements récurrents dans l'historique SQLite,
/// calcule leur coût annuel cumulé et signale les hausses silencieuses de tarif.
/// </summary>
public static class SubscriptionRadarService
{
    public static List<SubscriptionCandidate> DetectSubscriptions(FinLocalDatabase db, DateOnly? today = null)
    {
        var now = today ?? DateOnly.FromDateTime(DateTime.Today);
        var years = new[] { now.Year - 1, now.Year }.Distinct();
        var cats = db.GetCategories(includeArchived: true).ToDictionary(c => c.Id);
        var recurring = db.GetRecurring();

        var cutoff = now.AddMonths(-12);
        var expenses = new List<TransactionRecord>();
        foreach (var y in years)
        {
            foreach (var tx in db.GetTransactions(y))
            {
                if (tx.IsMonthlyBase || tx.IsInternalTransfer || tx.LinkedTransactionId.HasValue) continue;
                if (tx.InstallmentPlanId.HasValue) continue;
                if (!cats.TryGetValue(tx.CategoryId, out var cat) || cat.Section == CategorySection.Income) continue;
                if (!DateOnly.TryParseExact(tx.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)) continue;
                if (d < cutoff || d > now) continue;
                expenses.Add(tx);
            }
        }

        var groups = new Dictionary<string, List<TransactionRecord>>(StringComparer.OrdinalIgnoreCase);
        foreach (var tx in expenses)
        {
            var key = FinLocalDatabase.ExtractMerchantPattern(tx.Label);
            if (string.IsNullOrWhiteSpace(key) || key.Length < 3) continue;
            if (!groups.TryGetValue(key, out var list)) { list = []; groups[key] = list; }
            list.Add(tx);
        }

        var candidates = new List<SubscriptionCandidate>();
        foreach (var (key, list) in groups)
        {
            // Regrouper par (year, month) — un abonnement apparaît au plus 1-2 fois par mois sur >= 2 mois distincts
            var byMonth = list
                .GroupBy(t => (t.Year, t.Month))
                .OrderBy(g => g.Key.Year).ThenBy(g => g.Key.Month)
                .ToList();

            if (byMonth.Count < 2) continue;
            if (list.Count > byMonth.Count * 2) continue; // Trop fréquent dans un même mois (ex. boulangerie / supermarché)

            // Vérifier la stabilité du montant (variation <= 45 % autour de la médiane — tolère les hausses de prix)
            var amounts = byMonth.Select(g => g.OrderByDescending(x => x.Date).First().Amount).ToList();
            var sortedAmts = amounts.OrderBy(x => x).ToList();
            var median = sortedAmts[sortedAmts.Count / 2];
            if (median <= 0) continue;

            var stableCount = amounts.Count(a => Math.Abs(a - median) / median <= 0.45m);
            if (stableCount < 2 || (double)stableCount / amounts.Count < 0.7) continue;

            var latest = byMonth[^1].OrderByDescending(t => t.Date).ThenByDescending(t => t.Id).First();
            var previous = byMonth[^2].OrderByDescending(t => t.Date).ThenByDescending(t => t.Id).First();

            // Vérifier si l'abonnement est toujours actif (vu dans les 95 derniers jours)
            if (!DateOnly.TryParseExact(latest.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var lastDate)) continue;
            if (now.DayNumber - lastDate.DayNumber > 95) continue;

            var hasIncrease = previous.Amount > 0m
                && latest.Amount > previous.Amount + 0.05m
                && (latest.Amount - previous.Amount) / previous.Amount <= 0.6m;

            var normKey = BudgetExcelService.Normalize(key);
            var alreadyRecurring = recurring.Any(r =>
            {
                if (!r.IsActive) return false;
                var normRec = BudgetExcelService.Normalize(r.Name);
                var nameMatch = normRec.Length >= 3 && normKey.Length >= 3 &&
                    (normRec.Contains(normKey, StringComparison.Ordinal) || normKey.Contains(normRec, StringComparison.Ordinal));
                return nameMatch || (r.CategoryId == latest.CategoryId && Math.Abs(r.Amount - latest.Amount) < 1m);
            });

            var displayName = CultureInfo.CurrentCulture.TextInfo.ToTitleCase(key.ToLowerInvariant());
            candidates.Add(new SubscriptionCandidate(
                MerchantKey: key,
                DisplayName: displayName,
                CategoryId: latest.CategoryId,
                LatestAmount: latest.Amount,
                PreviousAmount: previous.Amount,
                AnnualCost: Math.Round(latest.Amount * 12m, 2),
                Occurrences: byMonth.Count,
                LastDate: latest.Date,
                HasPriceIncrease: hasIncrease,
                AlreadyRecurring: alreadyRecurring));
        }

        return candidates
            .OrderByDescending(c => c.HasPriceIncrease)
            .ThenByDescending(c => c.AnnualCost)
            .ToList();
    }
}
