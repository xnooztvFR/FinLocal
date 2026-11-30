using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using FinLocal.Core;
using Microsoft.Web.WebView2.Core;

namespace FinLocal.Desktop;

public partial class MainWindow : Window
{
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    private readonly BridgeController _bridge;
    private readonly VaultService _vault;

    public MainWindow()
    {
        InitializeComponent();
        _vault = new VaultService(FinLocalDatabase.GetDefaultDbPath());
        _bridge = new BridgeController(_vault, this, ApplyNativeTheme, EmitEventToUi, PrintCurrentViewToPdfAsync);
        var initialTheme = _vault.TryGetDb()?.GetSettings().Theme ?? "light";
        var isDark = string.Equals(initialTheme, "dark", StringComparison.OrdinalIgnoreCase);
        Background = new SolidColorBrush(isDark ? Color.FromRgb(12, 12, 20) : Color.FromRgb(244, 244, 248));
        SourceInitialized += (_, _) => ApplyNativeTheme(initialTheme);
        Loaded += OnLoaded;
    }

    private async Task<bool> PrintCurrentViewToPdfAsync(string outputPath)
    {
        return await Dispatcher.InvokeAsync(async () =>
        {
            if (WebView.CoreWebView2 is null) return false;
            var settings = WebView.CoreWebView2.Environment.CreatePrintSettings();
            settings.ShouldPrintBackgrounds = true;
            settings.ShouldPrintHeaderAndFooter = false;
            settings.Orientation = CoreWebView2PrintOrientation.Portrait;
            return await WebView.CoreWebView2.PrintToPdfAsync(outputPath, settings);
        }).Task.Unwrap();
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        try
        {
            await InitializeWebViewAsync();
        }
        catch (Exception ex)
        {
            LogUnexpectedError(ex);
            MessageBox.Show(
                this,
                "Impossible d'initialiser Microsoft Edge WebView2 Runtime. Vérifiez qu'il est installé sur Windows puis relancez FinLocal.\n\nDétail : " + ex.Message,
                "FinLocal — Erreur de démarrage",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
        }
    }

    private async Task InitializeWebViewAsync()
    {
        var userDataDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "FinLocal", "WebView2");

        var env = await CoreWebView2Environment.CreateAsync(userDataFolder: userDataDir);
        await WebView.EnsureCoreWebView2Async(env);

        var core = WebView.CoreWebView2;
        var dev = IsDevMode();
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = dev;
        core.Settings.AreDevToolsEnabled = dev;
        core.Settings.AreBrowserAcceleratorKeysEnabled = dev;
        core.Settings.IsGeneralAutofillEnabled = false;
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.IsSwipeNavigationEnabled = false;

        core.NavigationStarting += OnNavigationStarting;
        core.NewWindowRequested += OnNewWindowRequested;
        core.WebMessageReceived += OnWebMessageReceived;

        if (dev)
        {
            core.Navigate("http://localhost:5175");
        }
        else
        {
            var wwwroot = Path.Combine(AppContext.BaseDirectory, "wwwroot");
            if (Directory.Exists(wwwroot))
            {
                core.SetVirtualHostNameToFolderMapping(
                    "finlocal.app",
                    wwwroot,
                    CoreWebView2HostResourceAccessKind.Allow);
                core.Navigate("https://finlocal.app/index.html");
            }
            else
            {
                core.NavigateToString("""
                    <html><body style="font-family:Segoe UI;padding:40px;background:#f6f7f9;color:#0f172a">
                    <h2>Interface FinLocal non compilée</h2>
                    <p>Lancez <code>npm run build</code> dans le dossier <code>ui/</code> puis redémarrez l'application.</p>
                    </body></html>
                    """);
            }
        }
    }

    private static bool IsAllowedOrigin(string? uri)
    {
        if (string.IsNullOrWhiteSpace(uri)) return false;
        if (uri.StartsWith("https://finlocal.app/", StringComparison.OrdinalIgnoreCase)
            || uri.Equals("https://finlocal.app", StringComparison.OrdinalIgnoreCase))
            return true;

        return IsDevMode() && (
            uri.StartsWith("http://localhost:5175/", StringComparison.OrdinalIgnoreCase)
            || uri.Equals("http://localhost:5175", StringComparison.OrdinalIgnoreCase));
    }

    private static void OnNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs e)
    {
        if (e.Uri.StartsWith("data:", StringComparison.OrdinalIgnoreCase)) return;
        if (!IsAllowedOrigin(e.Uri))
            e.Cancel = true;
    }

    private static void OnNewWindowRequested(object? sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        e.Handled = true;
    }

    private static bool IsDevMode()
    {
#if DEBUG
        var env = Environment.GetEnvironmentVariable("FINLOCAL_DEV");
        if (env == "1") return true;
        return Environment.GetCommandLineArgs().Any(a => a.Equals("--dev", StringComparison.OrdinalIgnoreCase));
#else
        return false;
#endif
    }

    private async void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!IsAllowedOrigin(e.Source))
            return;

        string? reqId = null;
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var root = doc.RootElement;
            reqId = root.GetProperty("id").GetString();
            var method = root.GetProperty("method").GetString() ?? "";
            var param = root.TryGetProperty("params", out var p) ? p.Clone() : default;

            var result = await _bridge.DispatchAsync(method, param);
            PostResponse(reqId, result, null);
        }
        catch (OperationCanceledException)
        {
            PostResponse(reqId, null, "Opération annulée.");
        }
        catch (Exception ex) when (ex is InvalidOperationException or FileNotFoundException or ArgumentException)
        {
            PostResponse(reqId, null, ex.Message);
        }
        catch (Exception ex)
        {
            LogUnexpectedError(ex);
            PostResponse(reqId, null, "Une erreur interne est survenue. Consultez le journal local FinLocal si le problème persiste.");
        }
    }

    private static void LogUnexpectedError(Exception ex)
    {
        try
        {
            var logDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "FinLocal", "logs");
            Directory.CreateDirectory(logDir);
            var line = $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] {ex.GetType().Name}: {ex.Message}{Environment.NewLine}{ex.StackTrace}{Environment.NewLine}";
            File.AppendAllText(Path.Combine(logDir, "finlocal.log"), line);
        }
        catch { }
    }

    private void PostResponse(string? id, object? result, string? error)
    {
        if (string.IsNullOrEmpty(id)) return;
        var payload = JsonSerializer.Serialize(new { type = "response", id, result, error }, BridgeController.JsonOpts);
        Dispatcher.InvokeAsync(() => WebView.CoreWebView2?.PostWebMessageAsJson(payload));
    }

    private void EmitEventToUi(string eventName, object? data)
    {
        var payload = JsonSerializer.Serialize(new { type = "event", @event = eventName, data }, BridgeController.JsonOpts);
        Dispatcher.InvokeAsync(() => WebView.CoreWebView2?.PostWebMessageAsJson(payload));
    }

    private void ApplyNativeTheme(string theme)
    {
        Dispatcher.InvokeAsync(() =>
        {
            var isDark = string.Equals(theme, "dark", StringComparison.OrdinalIgnoreCase);
            Background = new SolidColorBrush(isDark ? Color.FromRgb(12, 12, 20) : Color.FromRgb(244, 244, 248));
            var hwnd = new WindowInteropHelper(this).Handle;
            if (hwnd != IntPtr.Zero)
            {
                int val = isDark ? 1 : 0;
                _ = DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ref val, sizeof(int));
            }
        });
    }

    [DllImport("dwmapi.dll", PreserveSig = true)]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);
}
