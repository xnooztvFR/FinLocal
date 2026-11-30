using System.Globalization;

namespace FinLocal.Core;

/// <summary>
/// #05 — Prévision de trésorerie à 30 / 90 jours : combine solde liquide actuel, récurrences à venir,
/// paiements en N fois et rythme moyen des dépenses courantes pour anticiper tout passage sous le seuil d'alerte.
/// </summary>
public static class CashflowForecastService
{
    public static CashflowForecastResult ComputeForecast(
        FinLocalDatabase db,
        int horizonDays = 30,
        decimal alertThreshold = 200m,
        DateOnly? today = null)
    {
        horizonDays = Math.Clamp(horizonDays, 7, 180);
        var now = today ?? DateOnly.FromDateTime(DateTime.Today);
        var end = now.AddDays(horizonDays);

        var cats = db.GetCategories(includeArchived: true).ToDictionary(c => c.Id);
        var accounts = db.GetAccounts(includeArchived: false);
        var liquidAccounts = accounts.Where(a => a.Type is "checking" or "joint" or "cash").ToList();

        decimal startingBalance;
        if (liquidAccounts.Count > 0)
        {
            startingBalance = liquidAccounts.Sum(a => a.CurrentBalance);
        }
        else
        {
            var snap = db.GetYearSnapshot(now.Year);
            startingBalance = snap.Months[now.Month - 1].NetSavings;
        }

        // 1. Rythme journalier moyen des dépenses variables (hors récurrences & échéances) sur les 90 derniers jours
        var cutoff = now.AddDays(-90);
        decimal varSum = 0m;
        var seenDays = new HashSet<DateOnly>();
        foreach (var y in new[] { cutoff.Year, now.Year }.Distinct())
        {
            foreach (var tx in db.GetTransactions(y))
            {
                if (tx.IsMonthlyBase || tx.IsInternalTransfer || tx.LinkedTransactionId.HasValue) continue;
                if (tx.Source == "Recurring" || tx.InstallmentPlanId.HasValue) continue;
                if (!cats.TryGetValue(tx.CategoryId, out var cat) || cat.Section != CategorySection.Variable) continue;
                if (!DateOnly.TryParseExact(tx.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)) continue;
                if (d < cutoff || d > now) continue;
                varSum += tx.Amount;
                seenDays.Add(d);
            }
        }
        var spanDays = seenDays.Count > 0 ? Math.Max(14, now.DayNumber - seenDays.Min().DayNumber + 1) : 90;
        var dailyVarAvg = seenDays.Count > 0 ? Math.Round(varSum / Math.Min(90, spanDays), 2) : 0m;

        // 2. Planifier les récurrences actives dans (now, end]
        var scheduledByDay = new Dictionary<DateOnly, List<(decimal SignedAmount, string Label)>>();
        void AddEvent(DateOnly d, decimal signedAmt, string label)
        {
            if (d <= now || d > end) return;
            if (!scheduledByDay.TryGetValue(d, out var list)) { list = []; scheduledByDay[d] = list; }
            list.Add((signedAmt, label));
        }

        foreach (var rec in db.GetRecurring().Where(r => r.IsActive))
        {
            var isInc = cats.TryGetValue(rec.CategoryId, out var cat) && cat.Section == CategorySection.Income;
            var start = DateOnly.TryParseExact(rec.StartDate, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var sd) ? sd : now;
            var from = start > now.AddDays(1) ? start : now.AddDays(1);
            foreach (var occ in FinLocalDatabase.Occurrences(rec, from, end))
                AddEvent(occ, isInc ? rec.Amount : -rec.Amount, rec.Name);
        }

        // 3. Planifier les échéances futures (installments)
        foreach (var plan in db.GetInstallmentPlans())
        {
            var cur = new DateOnly(plan.StartYear, Math.Clamp(plan.StartMonth, 1, 12), 1);
            for (var i = 0; i < plan.TotalMonths; i++)
            {
                if (cur > now && cur <= end)
                    AddEvent(cur, -plan.MonthlyAmount, $"{plan.Name} ({i + 1}/{plan.TotalMonths})");
                cur = cur.AddMonths(1);
            }
        }

        // 4. Simulation jour par jour
        var days = new List<CashflowForecastDay>(horizonDays + 1);
        var bal = Math.Round(startingBalance, 2);
        var minBal = bal;
        string? minDate = now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

        days.Add(new CashflowForecastDay(minDate, bal, 0m, ["Aujourd'hui"]));

        for (var i = 1; i <= horizonDays; i++)
        {
            var d = now.AddDays(i);
            decimal delta = -dailyVarAvg;
            var evs = new List<string>();
            if (scheduledByDay.TryGetValue(d, out var list))
            {
                foreach (var (amt, lbl) in list)
                {
                    delta += amt;
                    evs.Add($"{lbl} ({(amt >= 0 ? "+" : "")}{amt:0.##})");
                }
            }
            bal = Math.Round(bal + delta, 2);
            var dStr = d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            if (bal < minBal)
            {
                minBal = bal;
                minDate = dStr;
            }
            days.Add(new CashflowForecastDay(dStr, bal, Math.Round(delta, 2), evs));
        }

        return new CashflowForecastResult(
            StartingBalance: Math.Round(startingBalance, 2),
            MinBalance: minBal,
            MinBalanceDate: minDate,
            Threshold: alertThreshold,
            BelowThreshold: minBal < alertThreshold,
            DailyVariableAverage: dailyVarAvg,
            Days: days);
    }
}
