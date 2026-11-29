import { useEffect, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Download,
  LayoutDashboard,
  ListOrdered,
  Moon,
  Settings,
  SlidersHorizontal,
  Sun,
  Table2,
} from 'lucide-react';
import { callHost, onHostEvent } from './api';
import { AnnualSheetView } from './components/AnnualSheetView';
import { AssistantView } from './components/AssistantView';
import { DashboardView } from './components/DashboardView';
import { OnboardingModal } from './components/OnboardingModal';
import { RulesAndPlansView } from './components/RulesAndPlansView';
import { SettingsView } from './components/SettingsView';
import { TransactionsView } from './components/TransactionsView';
import type {
  AppSettings,
  BootstrapPayload,
  ExcelImportSummary,
  OllamaStatus,
  UpdateCheckResult,
  YearSnapshot,
} from './types';

type PageId = 'dashboard' | 'sheet' | 'transactions' | 'rules' | 'assistant' | 'settings';

const NAV: { id: PageId; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Synthèse', icon: LayoutDashboard },
  { id: 'sheet', label: 'Tableau annuel', icon: Table2 },
  { id: 'transactions', label: 'Opérations', icon: ListOrdered },
  { id: 'rules', label: 'Règles & Échéances', icon: SlidersHorizontal },
  { id: 'assistant', label: 'Assistant IA', icon: Bot },
  { id: 'settings', label: 'Paramètres', icon: Settings },
];

export function App() {
  const [boot, setBoot] = useState<BootstrapPayload | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [snapshot, setSnapshot] = useState<YearSnapshot | null>(null);
  const [page, setPage] = useState<PageId>('dashboard');
  const [month, setMonth] = useState<number>(() => new Date().getMonth() + 1);
  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateProgress, setUpdateProgress] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3400);
  }

  async function refreshOllama() {
    try {
      const st = await callHost<OllamaStatus>('ai.status');
      setOllamaStatus(st);
    } catch {
      setOllamaStatus(null);
    }
  }

  async function checkUpdates(silent = false) {
    try {
      const res = await callHost<UpdateCheckResult>('updates.check');
      setUpdateInfo(res);
      if (!silent) {
        if (res.updateAvailable) showToast(`Nouvelle version v${res.newVersion} disponible !`);
        else if (res.isInstalled) showToast('FinLocal est déjà à jour.');
        else showToast('Mode dev : auto-update actif via Setup.exe.');
      }
    } catch (err) {
      if (!silent) showToast(err instanceof Error ? err.message : 'Erreur vérification MAJ');
    }
  }

  async function applyUpdate() {
    setUpdateProgress(0);
    try {
      await callHost('updates.apply');
    } catch (err) {
      setUpdateProgress(null);
      showToast(err instanceof Error ? err.message : 'Échec de la mise à jour');
    }
  }

  useEffect(() => {
    const off = onHostEvent('update.progress', (d) => {
      const pct = (d as { percent?: number })?.percent;
      if (typeof pct === 'number') setUpdateProgress(pct);
    });

    (async () => {
      try {
        const b = await callHost<BootstrapPayload>('app.bootstrap');
        setBoot(b);
        setSettings(b.settings);
        setSnapshot(b.yearSnapshot);
        document.documentElement.setAttribute('data-theme', b.settings.theme);

        // Pick latest month that has data in active year, else current month
        const activeMonths = b.yearSnapshot.months.filter(
          (m) => m.totalIncome > 0 || m.totalFixed > 0 || m.totalVariable > 0
        );
        if (activeMonths.length > 0 && b.yearSnapshot.year === new Date().getFullYear()) {
          const cur = new Date().getMonth() + 1;
          const hasCur = activeMonths.some((m) => m.month === cur);
          setMonth(hasCur ? cur : activeMonths[activeMonths.length - 1].month);
        }

        refreshOllama();
        if (b.settings.autoCheckUpdates) checkUpdates(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erreur d’initialisation');
      }
    })();

    return off;
  }, []);

  async function saveSettings(next: AppSettings) {
    const saved = await callHost<AppSettings>('settings.save', next as unknown as Record<string, unknown>);
    setSettings(saved);
    document.documentElement.setAttribute('data-theme', saved.theme);
  }

  async function changeYear(year: number) {
    if (!settings) return;
    const snap = await callHost<YearSnapshot>('budget.getYear', { year });
    setSnapshot(snap);
    await saveSettings({ ...settings, activeYear: year });
  }

  async function handleStartFresh(displayName: string) {
    const res = await callHost<{ settings: AppSettings; snapshot: YearSnapshot }>('onboarding.startFresh', {
      displayName,
    });
    setSettings(res.settings);
    setSnapshot(res.snapshot);
    showToast('Budget initialisé avec succès !');
  }

  async function handleImportExcel(filePath: string | null, year: number) {
    const res = await callHost<{
      cancelled: boolean;
      summary?: ExcelImportSummary;
      settings?: AppSettings;
      snapshot?: YearSnapshot;
    }>('excel.pickAndImport', { filePath, year, replace: true });

    if (res.cancelled || !res.snapshot || !res.settings) return;
    setSettings(res.settings);
    setSnapshot(res.snapshot);
    const s = res.summary!;
    showToast(
      `Importé : ${s.categoriesCreated} catégories, ${s.entriesImported} montants` +
        (s.transferRulesCreated > 0 ? `, ${s.transferRulesCreated} règle(s)` : '')
    );
  }

  if (error) {
    return (
      <div style={{ padding: 40, maxWidth: 520, margin: '60px auto' }} className="card">
        <h2 style={{ marginTop: 0 }}>FinLocal</h2>
        <p style={{ color: 'var(--text-2)' }}>{error}</p>
      </div>
    );
  }

  if (!boot || !settings || !snapshot) {
    return (
      <div style={{ display: 'grid', placeItems: 'center', height: '100vh', color: 'var(--text-2)' }}>
        Chargement de FinLocal…
      </div>
    );
  }

  const yearChoices = Array.from(
    new Set([...snapshot.availableYears, snapshot.year - 1, snapshot.year, snapshot.year + 1])
  ).sort((a, b) => a - b);

  const pageTitle = NAV.find((n) => n.id === page)?.label ?? 'FinLocal';

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">F</div>
          <div>
            <div className="brand-name">FinLocal</div>
            <div className="brand-sub">100 % local · v{boot.version}</div>
          </div>
        </div>

        <nav className="nav-list">
          {NAV.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`nav-item ${page === item.id ? 'active' : ''}`}
                onClick={() => setPage(item.id)}
              >
                <Icon size={17} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          {updateInfo?.updateAvailable && (
            <button className="btn btn-primary btn-sm" onClick={applyUpdate}>
              <Download size={14} /> Mettre à jour v{updateInfo.newVersion}
            </button>
          )}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px' }}>
            <span className={`pill ${ollamaStatus?.available ? 'pill-green' : 'pill-neutral'}`}>
              <Bot size={12} /> {ollamaStatus?.available ? 'Ollama prêt' : 'Mode hors-IA'}
            </span>
            <button
              className="btn btn-ghost icon-btn"
              title="Basculer thème clair / sombre"
              onClick={() => saveSettings({ ...settings, theme: settings.theme === 'light' ? 'dark' : 'light' })}
            >
              {settings.theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
            </button>
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <h1 className="page-title">{pageTitle}</h1>
          </div>
          <div className="topbar-right">
            <select
              className="select num"
              value={snapshot.year}
              onChange={(e) => changeYear(Number(e.target.value))}
            >
              {yearChoices.map((y) => (
                <option key={y} value={y}>
                  Année {y}
                </option>
              ))}
            </select>
          </div>
        </header>

        <main className="content-scroll">
          {page === 'dashboard' && (
            <DashboardView
              snapshot={snapshot}
              month={month}
              currency={settings.currency}
              ollamaStatus={ollamaStatus}
              onSelectMonth={setMonth}
              onSnapshotUpdated={setSnapshot}
              onToast={showToast}
            />
          )}
          {page === 'sheet' && (
            <AnnualSheetView
              snapshot={snapshot}
              currency={settings.currency}
              activeMonth={month}
              onSnapshotUpdated={setSnapshot}
              onToast={showToast}
            />
          )}
          {page === 'transactions' && (
            <TransactionsView
              snapshot={snapshot}
              currency={settings.currency}
              activeMonth={month}
              onSnapshotUpdated={setSnapshot}
              onToast={showToast}
            />
          )}
          {page === 'rules' && (
            <RulesAndPlansView
              snapshot={snapshot}
              currency={settings.currency}
              activeMonth={month}
              onSnapshotUpdated={setSnapshot}
              onToast={showToast}
            />
          )}
          {page === 'assistant' && (
            <AssistantView
              year={snapshot.year}
              month={month}
              ollamaStatus={ollamaStatus}
              onRefreshOllama={refreshOllama}
            />
          )}
          {page === 'settings' && (
            <SettingsView
              version={boot.version}
              dbPath={boot.dbPath}
              settings={settings}
              ollamaStatus={ollamaStatus}
              updateInfo={updateInfo}
              updateProgress={updateProgress}
              onSaveSettings={saveSettings}
              onImportExcel={handleImportExcel}
              onRefreshOllama={refreshOllama}
              onCheckUpdates={() => checkUpdates(false)}
              onApplyUpdate={applyUpdate}
              onToast={showToast}
              onSnapshotUpdated={setSnapshot}
            />
          )}
        </main>
      </div>

      {!settings.onboarded && (
        <OnboardingModal
          desktopBudgetPath={boot.desktopBudgetPath}
          defaultYear={settings.activeYear}
          onImportExcel={handleImportExcel}
          onStartFresh={handleStartFresh}
        />
      )}

      {toast && (
        <div className="toast">
          <CheckCircle2 size={16} />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
