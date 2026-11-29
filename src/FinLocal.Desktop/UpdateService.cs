using System.Reflection;
using Velopack;
using Velopack.Sources;

namespace FinLocal.Desktop;

public sealed record UpdateCheckResult(
    bool IsInstalled,
    bool UpdateAvailable,
    string CurrentVersion,
    string? NewVersion,
    string? ReleaseNotes,
    string? Error);

public sealed class UpdateService
{
    public const string RepoUrl = "https://github.com/xnooztvFR/FinLocal";
    private UpdateInfo? _pending;

    public string GetCurrentVersion()
    {
        try
        {
            var mgr = CreateManager();
            if (mgr.IsInstalled && mgr.CurrentVersion is not null)
                return mgr.CurrentVersion.ToString();
        }
        catch { }

        var asmVer = Assembly.GetExecutingAssembly().GetName().Version;
        return asmVer is not null ? $"{asmVer.Major}.{asmVer.Minor}.{asmVer.Build}" : "0.1.0";
    }

    private static UpdateManager CreateManager() =>
        new(new GithubSource(RepoUrl, accessToken: null, prerelease: false));

    public async Task<UpdateCheckResult> CheckForUpdatesAsync()
    {
        var current = GetCurrentVersion();
        try
        {
            var mgr = CreateManager();
            if (!mgr.IsInstalled)
            {
                return new UpdateCheckResult(
                    IsInstalled: false,
                    UpdateAvailable: false,
                    CurrentVersion: current,
                    NewVersion: null,
                    ReleaseNotes: null,
                    Error: null);
            }

            var info = await mgr.CheckForUpdatesAsync();
            _pending = info;
            if (info is null)
            {
                return new UpdateCheckResult(true, false, current, null, null, null);
            }

            return new UpdateCheckResult(
                IsInstalled: true,
                UpdateAvailable: true,
                CurrentVersion: current,
                NewVersion: info.TargetFullRelease.Version.ToString(),
                ReleaseNotes: info.TargetFullRelease.NotesMarkdown,
                Error: null);
        }
        catch (Exception ex)
        {
            return new UpdateCheckResult(false, false, current, null, null, ex.Message);
        }
    }

    public async Task<bool> DownloadAndApplyAsync(Action<int>? onProgress = null)
    {
        var mgr = CreateManager();
        if (!mgr.IsInstalled) return false;
        var info = _pending ?? await mgr.CheckForUpdatesAsync();
        if (info is null) return false;

        await mgr.DownloadUpdatesAsync(info, progress => onProgress?.Invoke(progress));
        mgr.ApplyUpdatesAndRestart(info);
        return true;
    }
}
