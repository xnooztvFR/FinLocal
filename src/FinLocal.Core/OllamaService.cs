using System.Globalization;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;

namespace FinLocal.Core;

public sealed class OllamaService
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(45) };

    public async Task<OllamaStatus> GetStatusAsync(string baseUrl, string selectedModel, CancellationToken ct = default)
    {
        var url = (baseUrl ?? "http://127.0.0.1:11434").TrimEnd('/');
        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(TimeSpan.FromSeconds(3));
            var resp = await Http.GetAsync($"{url}/api/tags", cts.Token);
            if (!resp.IsSuccessStatusCode)
                return new OllamaStatus(false, url, selectedModel, [], $"HTTP {(int)resp.StatusCode}");

            var json = await resp.Content.ReadFromJsonAsync<JsonElement>(cancellationToken: cts.Token);
            var models = new List<string>();
            if (json.TryGetProperty("models", out var arr) && arr.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in arr.EnumerateArray())
                {
                    if (item.TryGetProperty("name", out var n) && n.GetString() is { Length: > 0 } name)
                        models.Add(name);
                }
            }

            var activeModel = models.Contains(selectedModel)
                ? selectedModel
                : (models.FirstOrDefault() ?? selectedModel);

            return new OllamaStatus(true, url, activeModel, models, null);
        }
        catch (Exception ex)
        {
            return new OllamaStatus(false, url, selectedModel, [], ex.Message);
        }
    }

    public async Task<ParsedQuickEntry> ParseQuickEntryWithAiAsync(
        string baseUrl,
        string model,
        string input,
        List<CategoryRecord> categories,
        CancellationToken ct = default)
    {
        var offline = NaturalLanguageParser.ParseOffline(input, categories);
        var url = (baseUrl ?? "http://127.0.0.1:11434").TrimEnd('/');

        try
        {
            var catList = string.Join("\n", categories.Select(c =>
                $"- id={c.Id} | {c.Name} ({c.Section})"));
            var today = DateOnly.FromDateTime(DateTime.Today).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

            var prompt = $$"""
                Tu es un parseur de dépenses personnelles en français. Date d'aujourd'hui : {{today}}.
                Catégories disponibles :
                {{catList}}

                Texte utilisateur : "{{input}}"

                Réponds UNIQUEMENT en JSON valide avec exactement ces clés :
                {"amount": 42.50, "categoryId": 1, "label": "Courses Leclerc", "date": "YYYY-MM-DD"}
                - amount doit être un nombre positif (sans symbole).
                - categoryId doit être un id de la liste ci-dessus qui correspond le mieux.
                - label doit être court et propre en français.
                - date au format YYYY-MM-DD.
                """;

            var body = new
            {
                model,
                stream = false,
                format = "json",
                messages = new[]
                {
                    new { role = "system", content = "Tu réponds uniquement en JSON strict, sans texte autour." },
                    new { role = "user", content = prompt }
                },
                options = new { temperature = 0.1 }
            };

            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(TimeSpan.FromSeconds(15));
            var resp = await Http.PostAsJsonAsync($"{url}/api/chat", body, cts.Token);
            if (!resp.IsSuccessStatusCode) return offline;

            var doc = await resp.Content.ReadFromJsonAsync<JsonElement>(cancellationToken: cts.Token);
            var content = doc.GetProperty("message").GetProperty("content").GetString() ?? "";
            var parsed = JsonDocument.Parse(content).RootElement;

            var amount = parsed.TryGetProperty("amount", out var aEl) && aEl.TryGetDecimal(out var dec) && dec > 0
                ? Math.Round(dec, 2)
                : offline.Amount;

            var catId = parsed.TryGetProperty("categoryId", out var cEl) && cEl.TryGetInt64(out var cid)
                ? categories.FirstOrDefault(c => c.Id == cid)?.Id
                : offline.CategoryId;

            var catName = categories.FirstOrDefault(c => c.Id == catId)?.Name ?? offline.CategoryName;
            var label = parsed.TryGetProperty("label", out var lEl) && !string.IsNullOrWhiteSpace(lEl.GetString())
                ? lEl.GetString()!.Trim()
                : offline.Label;

            var date = parsed.TryGetProperty("date", out var dEl) && DateOnly.TryParseExact(dEl.GetString(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsedDate)
                ? parsedDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
                : offline.Date;

            return new ParsedQuickEntry(amount, catId ?? offline.CategoryId, catName, label, date, UsedAi: true, Confidence: 0.96);
        }
        catch
        {
            return offline;
        }
    }

    public async Task<string> ChatAboutBudgetAsync(
        string baseUrl,
        string model,
        string budgetContextJson,
        List<ChatMessageDto> history,
        string userQuestion,
        CancellationToken ct = default)
    {
        var url = (baseUrl ?? "http://127.0.0.1:11434").TrimEnd('/');
        var systemPrompt = $"""
            Tu es l'assistant finances personnelles local de FinLocal.
            Tu réponds en français, de manière claire, concise, bienveillante et chiffrée.
            Toutes les données ci-dessous proviennent directement de la base SQLite locale de l'utilisateur (montants en euros).
            Ne fabrique jamais de chiffres : appuie-toi strictement sur ce JSON.

            DONNÉES BUDGET ACTUELLES :
            {budgetContextJson}
            """;

        var messages = new List<object> { new { role = "system", content = systemPrompt } };
        foreach (var h in history.TakeLast(8))
            messages.Add(new { role = h.Role == "assistant" ? "assistant" : "user", content = h.Content });
        messages.Add(new { role = "user", content = userQuestion });

        var body = new
        {
            model,
            stream = false,
            messages,
            options = new { temperature = 0.25 }
        };

        var resp = await Http.PostAsJsonAsync($"{url}/api/chat", body, ct);
        resp.EnsureSuccessStatusCode();
        var doc = await resp.Content.ReadFromJsonAsync<JsonElement>(cancellationToken: ct);
        return doc.GetProperty("message").GetProperty("content").GetString()?.Trim()
               ?? "Je n'ai pas pu formuler de réponse.";
    }
}
