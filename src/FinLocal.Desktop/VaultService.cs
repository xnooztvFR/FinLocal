using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using FinLocal.Core;
using Microsoft.Data.Sqlite;

namespace FinLocal.Desktop;

/// <summary>
/// #17 / SEC-01 — Gestion du coffre-fort chiffré SQLCipher (AES-256) + déverrouillage rapide Windows Hello / DPAPI.
/// </summary>
public sealed class VaultService
{
    private static readonly byte[] DpapiEntropy = Encoding.UTF8.GetBytes("FinLocal.Vault.v1.DPAPI");

    public string DbPath { get; }
    private string DpapiKeyPath => Path.Combine(Path.GetDirectoryName(DbPath) ?? ".", "vault.dpapi");
    private readonly object _lock = new();
    private FinLocalDatabase? _db;

    public VaultService(string dbPath)
    {
        DbPath = dbPath;
        if (!FinLocalDatabase.IsEncryptedFile(dbPath))
        {
            _db = new FinLocalDatabase(dbPath);
        }
    }

    public bool IsEncrypted => FinLocalDatabase.IsEncryptedFile(DbPath);
    public bool IsLocked { get { lock (_lock) return _db is null; } }
    public bool WindowsHelloEnabled => File.Exists(DpapiKeyPath);

    public FinLocalDatabase RequireUnlockedDb()
    {
        lock (_lock)
            return _db ?? throw new InvalidOperationException("Le coffre-fort FinLocal est verrouillé. Déverrouillez-le d'abord.");
    }

    public FinLocalDatabase? TryGetDb()
    {
        lock (_lock) return _db;
    }

    public VaultStatus GetStatus()
    {
        var db = TryGetDb();
        var autoLock = db is not null ? db.GetSettings().AutoLockMinutes : 0;
        return new VaultStatus(IsEncrypted, IsLocked, WindowsHelloEnabled, autoLock);
    }

    public bool UnlockWithPassword(string password)
    {
        if (string.IsNullOrEmpty(password)) return false;
        if (!FinLocalDatabase.IsEncryptedFile(DbPath))
        {
            lock (_lock) _db ??= new FinLocalDatabase(DbPath);
            return true;
        }
        if (!FinLocalDatabase.VerifyPassword(DbPath, password))
            return false;

        lock (_lock)
            _db = new FinLocalDatabase(DbPath, password);
        return true;
    }

    public bool UnlockWithWindowsHello(IntPtr hwnd)
    {
        if (!WindowsHelloEnabled) return false;
        if (!PromptWindowsCredentials(hwnd, "FinLocal — Déverrouillage", "Confirmez votre identité Windows pour déverrouiller votre coffre-fort FinLocal."))
            return false;

        var password = UnprotectStoredPassword();
        if (string.IsNullOrEmpty(password)) return false;
        return UnlockWithPassword(password);
    }

    public void EnableEncryption(string password, bool enableWindowsHello)
    {
        var db = RequireUnlockedDb();
        db.EncryptDatabase(password);
        if (enableWindowsHello) ProtectPassword(password);
        else DeleteStoredPassword();
    }

    public void ChangePassword(string currentPassword, string newPassword)
    {
        var db = RequireUnlockedDb();
        db.ChangePassword(currentPassword, newPassword);
        if (WindowsHelloEnabled) ProtectPassword(newPassword);
    }

    public void DisableEncryption(string currentPassword)
    {
        var db = RequireUnlockedDb();
        db.DecryptDatabase(currentPassword);
        DeleteStoredPassword();
    }

    public void SetWindowsHello(string currentPassword, bool enabled)
    {
        if (!IsEncrypted)
            throw new InvalidOperationException("Activez d'abord le chiffrement par code/mot de passe.");
        if (enabled)
        {
            if (!FinLocalDatabase.VerifyPassword(DbPath, currentPassword))
                throw new InvalidOperationException("Code actuel incorrect.");
            ProtectPassword(currentPassword);
        }
        else
        {
            DeleteStoredPassword();
        }
    }

    public void Lock()
    {
        if (!IsEncrypted) return;
        lock (_lock)
        {
            _db = null;
        }
        SqliteConnection.ClearAllPools();
    }

    private void ProtectPassword(string password)
    {
        var dir = Path.GetDirectoryName(DpapiKeyPath);
        if (!string.IsNullOrWhiteSpace(dir)) Directory.CreateDirectory(dir);
        var plain = Encoding.UTF8.GetBytes(password);
        var cipher = ProtectedData.Protect(plain, DpapiEntropy, DataProtectionScope.CurrentUser);
        File.WriteAllBytes(DpapiKeyPath, cipher);
    }

    private string? UnprotectStoredPassword()
    {
        try
        {
            if (!File.Exists(DpapiKeyPath)) return null;
            var cipher = File.ReadAllBytes(DpapiKeyPath);
            var plain = ProtectedData.Unprotect(cipher, DpapiEntropy, DataProtectionScope.CurrentUser);
            return Encoding.UTF8.GetString(plain);
        }
        catch
        {
            return null;
        }
    }

    private void DeleteStoredPassword()
    {
        try { if (File.Exists(DpapiKeyPath)) File.Delete(DpapiKeyPath); } catch { }
    }

    // ---- Native Windows Hello / Windows Credentials prompt (credui.dll, zéro dépendance WinRT) ----

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct CREDUI_INFO
    {
        public int cbSize;
        public IntPtr hwndParent;
        public string pszMessageText;
        public string pszCaptionText;
        public IntPtr hbmBanner;
    }

    [DllImport("credui.dll", CharSet = CharSet.Unicode)]
    private static extern uint CredUIPromptForWindowsCredentialsW(
        ref CREDUI_INFO pUiInfo,
        uint dwAuthError,
        ref uint pulAuthPackage,
        IntPtr pvInAuthBuffer,
        uint ulInAuthBufferSize,
        out IntPtr ppvOutAuthBuffer,
        out uint pulOutAuthBufferSize,
        ref bool pfSave,
        uint dwFlags);

    [DllImport("credui.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredUnPackAuthenticationBufferW(
        uint dwFlags,
        IntPtr pAuthBuffer,
        uint cbAuthBuffer,
        StringBuilder pszUserName,
        ref uint pcchMaxUserName,
        StringBuilder pszDomainName,
        ref uint pcchMaxDomainName,
        StringBuilder pszPassword,
        ref uint pcchMaxPassword);

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool LogonUserW(
        string lpszUsername,
        string? lpszDomain,
        string lpszPassword,
        int dwLogonType,
        int dwLogonProvider,
        out IntPtr phToken);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    [DllImport("ole32.dll")]
    private static extern void CoTaskMemFree(IntPtr pv);

    private const uint CREDUIWIN_ENUMERATE_CURRENT_USER = 0x200;
    private const int LOGON32_LOGON_INTERACTIVE = 2;
    private const int LOGON32_LOGON_NETWORK = 3;
    private const int LOGON32_PROVIDER_DEFAULT = 0;

    private static bool PromptWindowsCredentials(IntPtr hwnd, string caption, string message)
    {
        IntPtr outBuf = IntPtr.Zero;
        try
        {
            var info = new CREDUI_INFO
            {
                cbSize = Marshal.SizeOf<CREDUI_INFO>(),
                hwndParent = hwnd,
                pszCaptionText = caption,
                pszMessageText = message
            };
            uint authPackage = 0;
            bool save = false;
            var res = CredUIPromptForWindowsCredentialsW(
                ref info, 0, ref authPackage, IntPtr.Zero, 0,
                out outBuf, out var outBufSize, ref save,
                CREDUIWIN_ENUMERATE_CURRENT_USER);
            if (res != 0 || outBuf == IntPtr.Zero || outBufSize == 0)
                return false;

            // Vérifier réellement les identifiants saisis auprès de Windows (LogonUserW + correspondance SID de la session courante)
            uint userLen = 256, domLen = 256, pwdLen = 256;
            var userSb = new StringBuilder((int)userLen);
            var domSb = new StringBuilder((int)domLen);
            var pwdSb = new StringBuilder((int)pwdLen);

            if (!CredUnPackAuthenticationBufferW(0, outBuf, outBufSize, userSb, ref userLen, domSb, ref domLen, pwdSb, ref pwdLen))
                return false;

            var user = userSb.ToString();
            var domain = domSb.ToString();
            var password = pwdSb.ToString();
            if (string.IsNullOrEmpty(user))
                return false;

            // Extraire domaine\utilisateur si combiné dans user
            if (string.IsNullOrEmpty(domain) && user.Contains('\\'))
            {
                var parts = user.Split('\\', 2);
                domain = parts[0];
                user = parts[1];
            }

            IntPtr token = IntPtr.Zero;
            try
            {
                var ok = LogonUserW(user, string.IsNullOrEmpty(domain) ? "." : domain, password, LOGON32_LOGON_INTERACTIVE, LOGON32_PROVIDER_DEFAULT, out token)
                      || LogonUserW(user, string.IsNullOrEmpty(domain) ? null : domain, password, LOGON32_LOGON_NETWORK, LOGON32_PROVIDER_DEFAULT, out token);
                if (!ok || token == IntPtr.Zero)
                    return false;

                using var current = WindowsIdentity.GetCurrent();
                using var verified = new WindowsIdentity(token);
                return current.User is not null && verified.User is not null && current.User.Equals(verified.User);
            }
            finally
            {
                if (token != IntPtr.Zero) CloseHandle(token);
            }
        }
        catch
        {
            return false;
        }
        finally
        {
            if (outBuf != IntPtr.Zero) CoTaskMemFree(outBuf);
        }
    }
}
