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
    private readonly FinLocalDatabase _db;

    public MainWindow()
    {
        InitializeComponent();
        _db = new FinLocalDatabase(FinLocalDatabase.GetDefaultDbPath());
        _bridge = new BridgeController(_db, this, ApplyNativeTheme, EmitEventToUi);
        var initialTheme = _db.GetSettings().Theme;
        var isDark = string.Equals(initialTheme, "dark", StringComparison.OrdinalIgnoreCase);
        Background = new SolidColorBrush(isDark ? Color.FromRgb(11, 15, 20) : Color.FromRgb(245, 246, 248));
        SourceInitialized += (_, _) => ApplyNativeTheme(initialTheme);
        Loaded += OnLoaded;
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        var userDataDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "FinLocal", "WebView2");

        var env = await CoreWebView2Environment.CreateAsync(userDataFolder: userDataDir);
        await WebView.EnsureCoreWebView2Async(env);

        var core = WebView.CoreWebView2;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = IsDevMode();
        core.Settings.AreDevToolsEnabled = IsDevMode();

        core.WebMessageReceived += OnWebMessageReceived;

        if (IsDevMode())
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

    private static bool IsDevMode()
    {
        var env = Environment.GetEnvironmentVariable("FINLOCAL_DEV");
        if (env == "1") return true;
        return Environment.GetCommandLineArgs().Any(a => a.Equals("--dev", StringComparison.OrdinalIgnoreCase));
    }

    private async void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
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
        catch (Exception ex)
        {
            PostResponse(reqId, null, ex.Message);
        }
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
            Background = new SolidColorBrush(isDark ? Color.FromRgb(12, 17, 23) : Color.FromRgb(246, 247, 249));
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
