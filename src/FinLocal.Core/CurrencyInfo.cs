namespace FinLocal.Core;

/// <summary>Correspondance code ISO 4217 → symbole affiché (exports Excel). Accepte aussi les anciens réglages « € ».</summary>
public static class CurrencyInfo
{
    private static readonly Dictionary<string, string> Symbols = new(StringComparer.OrdinalIgnoreCase)
    {
        ["EUR"] = "€", ["USD"] = "$", ["CAD"] = "$ CA", ["CHF"] = "CHF", ["GBP"] = "£",
        ["AUD"] = "$ AU", ["JPY"] = "¥", ["CNY"] = "¥", ["MAD"] = "MAD", ["TND"] = "DT",
        ["DZD"] = "DA", ["XOF"] = "F CFA", ["XAF"] = "F CFA", ["XPF"] = "F CFP", ["BRL"] = "R$",
        ["MXN"] = "$ MX", ["SEK"] = "kr", ["NOK"] = "kr", ["DKK"] = "kr", ["PLN"] = "zł", ["INR"] = "₹",
    };

    public static string ToSymbol(string? codeOrSymbol)
    {
        var v = (codeOrSymbol ?? "").Trim();
        if (v.Length == 0) return "€";
        return Symbols.TryGetValue(v, out var sym) ? sym : v;
    }
}
