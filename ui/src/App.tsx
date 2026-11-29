import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Info,
  LayoutDashboard,
  ListOrdered,
  Moon,
  Plus,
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
import { QuickAddModal } from './components/QuickAddModal';
import { RulesAndPlansView } from './components/RulesAndPlansView';
import { SettingsView } from './components/SettingsView';
import { TransactionsView } from './components/TransactionsView';
import { formatMoney, MONTHS_LONG } from './format';
import type {
  AppSettings,
  BootstrapPayload,
  ExcelImportSummary,
  OllamaStatus,
  UpdateCheckResult,
  YearSnapshot,
} from './types';

export type PageId = 'dashboard' | 'sheet' | 'transactions' | 'rules' | 'assistant' | 'settings';
export type ToastKind = 'success' | 'error' | 'info';

interface NavItem {
  id: PageId;
  label: string;
  subtitle: string;
  group: 'main' | 'tools';
  icon: typeof LayoutDashboard;
}

const NAV: NavItem[] = [
  {
    id: 'dashboard',
    label: 'Synthèse',
    subtitle: 'Vue claire de vos revenus, charges et épargne du mois',
    group: 'main',
    icon: LayoutDashboard,
  },
  {
    id: 'sheet',
    label: 'Tableau annuel',
    subtitle: 'Vue Janvier à Décembre façon Excel · cliquez pour éditer',
    group: 'main',
    icon: Table2,
  },
  {
    id: 'transactions',
    label: 'Opérations',
    subtitle: 'Historique détaillé, édition rapide et import bancaire CSV',
    group: 'main',
    icon: ListOrdered,
  },
  {
    id: 'rules',
    label: 'Règles & Échéances',
    subtitle: 'Virements partagés, paiements en N fois et plafonds budgétaires',
    group: 'tools',
    icon: SlidersHorizontal,
  },
  {
    id: 'assistant',
    label: 'Analyse & IA',
    subtitle: 'Bilan automatique hors-ligne et assistant local Ollama',
    group: 'tools',
    icon: Bot,
  },
  {
    id: 'settings',
    label: 'Paramètres',
    subtitle: 'Apparence, devise, sauvegardes SQLite, Excel et mises à jour',
    group: 'tools',
    icon: Settings,
  },
];

export function App() {
  const [boot, setBoot] = useState<BootstrapPayload | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [snapshot, setSnapshot] = useState<YearSnapshot | null>(null);
  const [page, setPage] = useState<PageId>('dashboard');
  const [month, setMonth] = useState<number>(() => new Date().getMonth() + 1);
  const [txInitialCategory, setTxInitialCategory] = useState<number>(0);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateProgress, setUpdateProgress] = useState<number | null>(null);
  const [toast, setToast] = useState<{ msg: string; kind: ToastKind } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);

  const showToast = useCallback((msg: string, kind: ToastKind = 'success') => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToast({ msg, kind });
    toastTimer.current = window.setTimeout(() => setToast(null), 3800);
  }, []);

  const navigateTo = useCallback((target: PageId, opts?: { categoryId?: number; month?: number }) => {
    if (opts?.month) setMonth(opts.month);
    if (target === 'transactions') {
      setTxInitialCategory(opts?.categoryId ?? 0);
    }
    setPage(target);
  }, []);

  const refreshOllama = useCallback(async () => {
    try {
      const st = await callHost<OllamaStatus>('ai.status');
      setOllamaStatus(st);
    } catch {
      setOllamaStatus(null);
    }
  }, []);

  const checkUpdates = useCallback(
    async (silent = false) => {
      try {
        const res = await callHost<UpdateCheckResult>('updates.check');
        setUpdateInfo(res);
        if (!silent) {
          if (res.updateAvailable) showToast(`Nouvelle version v${res.newVersion} disponible !`, 'info');
          else if (res.isInstalled) showToast('FinLocal est déjà à jour.', 'success');
          else showToast('Mode dev : auto-update actif via Setup.exe.', 'info');
        }
      } catch (err) {
        if (!silent) showToast(err instanceof Error ? err.message : 'Erreur vérification MAJ', 'error');
      }
    },
    [showToast]
  );

  async function applyUpdate() {
    setUpdateProgress(0);
    try {
      await callHost('updates.apply');
    } catch (err) {
      setUpdateProgress(null);
      showToast(err instanceof Error ? err.message : 'Échec de la mise à jour', 'error');
    }
  }

  function pickSmartMonth(snap: YearSnapshot): number {
    const activeMonths = snap.months.filter(
      (m) => m.totalIncome !== 0 || m.totalFixed !== 0 || m.totalVariable !== 0
    );
    const cur = new Date().getMonth() + 1;
    if (activeMonths.length === 0) return cur;
    if (snap.year === new Date().getFullYear() && activeMonths.some((m) => m.month === cur)) {
      return cur;
    }
    return activeMonths[activeMonths.length - 1].month;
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
        setMonth(pickSmartMonth(b.yearSnapshot));

        refreshOllama();
        if (b.settings.autoCheckUpdates) checkUpdates(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erreur d’initialisation');
      }
    })();

    return off;
  }, [refreshOllama, checkUpdates]);

  // Global keyboard shortcuts: Ctrl+K -> quick add, Alt+1..6 -> navigate
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (settings?.onboarded) setQuickAddOpen((v) => !v);
      } else if (e.altKey && !e.ctrlKey && !e.shiftKey) {
        const idx = Number(e.key) - 1;
        if (idx >= 0 && idx < NAV.length) {
          e.preventDefault();
          setPage(NAV[idx].id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settings?.onboarded]);

  async function saveSettings(next: AppSettings) {
    try {
      const saved = await callHost<AppSettings>('settings.save', next as unknown as Record<string, unknown>);
      setSettings(saved);
      document.documentElement.setAttribute('data-theme', saved.theme);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Impossible d’enregistrer les paramètres', 'error');
    }
  }

  async function changeYear(year: number) {
    if (!settings) return;
    try {
      const snap = await callHost<YearSnapshot>('budget.getYear', { year });
      setSnapshot(snap);
      setMonth(pickSmartMonth(snap));
      await saveSettings({ ...settings, activeYear: year });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Impossible de changer d’année', 'error');
    }
  }

  function stepMonth(delta: number) {
    if (!snapshot) return;
    let nextM = month + delta;
    if (nextM < 1) {
      nextM = 12;
      changeYear(snapshot.year - 1);
      setMonth(12);
      return;
    }
    if (nextM > 12) {
      nextM = 1;
      changeYear(snapshot.year + 1);
      setMonth(1);
      return;
    }
    setMonth(nextM);
  }

  async function handleStartFresh(displayName: string) {
    try {
      const res = await callHost<{ settings: AppSettings; snapshot: YearSnapshot }>('onboarding.startFresh', {
        displayName,
      });
      setSettings(res.settings);
      setSnapshot(res.snapshot);
      showToast('Budget initialisé ! Commence par saisir tes revenus ou tes charges fixes.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erreur d’initialisation', 'error');
    }
  }

  async function handleLoadDemo(displayName: string, year: number) {
    try {
      const res = await callHost<{ settings: AppSettings; snapshot: YearSnapshot }>('onboarding.loadDemo', {
        displayName,
        year,
      });
      setSettings(res.settings);
      setSnapshot(res.snapshot);
      setMonth(pickSmartMonth(res.snapshot));
      showToast('Budget d’exemple chargé ! Explore toutes les vues librement.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erreur chargement exemple', 'error');
    }
  }

  async function handleImportExcel(filePath: string | null, year: number, replace = true) {
    try {
      const res = await callHost<{
        cancelled: boolean;
        summary?: ExcelImportSummary;
        settings?: AppSettings;
        snapshot?: YearSnapshot;
      }>('excel.pickAndImport', { filePath, year, replace });

      if (res.cancelled || !res.snapshot || !res.settings) return;
      setSettings(res.settings);
      setSnapshot(res.snapshot);
      setMonth(pickSmartMonth(res.snapshot));
      const s = res.summary!;
      showToast(
        `Importé : ${s.categoriesCreated} catégories, ${s.entriesImported} montants` +
          (s.transferRulesCreated > 0 ? `, ${s.transferRulesCreated} règle(s)` : ''),
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erreur import Excel', 'error');
    }
  }

  const yearChoices = useMemo(() => {
    if (!snapshot) return [];
    return Array.from(
      new Set([...snapshot.availableYears, snapshot.year - 1, snapshot.year, snapshot.year + 1])
    ).sort((a, b) => a - b);
  }, [snapshot]);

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

  const currentNav = NAV.find((n) => n.id === page) ?? NAV[0];
  const mSummary = snapshot.months[month - 1];
  const greeting =
    page === 'dashboard' && settings.displayName.trim()
      ? `Bonjour ${settings.displayName.trim()}`
      : currentNav.label;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <img src="./finlocal-icon.png" alt="FinLocal" className="brand-logo" />
          <div>
            <div className="brand-name">FinLocal</div>
            <div className="brand-sub">100 % local · v{boot.version}</div>
          </div>
        </div>

        <nav className="nav-list">
          <div className="nav-section-label">Mon budget</div>
          {NAV.filter((n) => n.group === 'main').map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`nav-item ${page === item.id ? 'active' : ''}`}
                onClick={() => navigateTo(item.id)}
              >
                <span className="nav-item-left">
                  <Icon size={17} />
                  <span>{item.label}</span>
                </span>
              </button>
            );
          })}

          <div className="nav-section-label" style={{ marginTop: 10 }}>
            Outils & réglages
          </div>
          {NAV.filter((n) => n.group === 'tools').map((item) => {
            const Icon = item.icon;
            const badge =
              item.id === 'rules' && snapshot.transferRules.length + snapshot.installments.length > 0
                ? snapshot.transferRules.length + snapshot.installments.length
                : null;
            return (
              <button
                key={item.id}
                className={`nav-item ${page === item.id ? 'active' : ''}`}
                onClick={() => navigateTo(item.id)}
              >
                <span className="nav-item-left">
                  <Icon size={17} />
                  <span>{item.label}</span>
                </span>
                {badge !== null && <span className="nav-badge num">{badge}</span>}
              </button>
            );
          })}
        </nav>

        {/* Live Month Balance Mini-Card */}
        <div className="sidebar-summary">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--text-2)' }}>
            <span>Épargne · {MONTHS_LONG[month - 1]}</span>
            <span className={`num ${mSummary.savingsRatePct >= 0 ? '' : ''}`} style={{ fontWeight: 600 }}>
              {mSummary.totalIncome > 0 ? `${mSummary.savingsRatePct.toFixed(0)} %` : '—'}
            </span>
          </div>
          <div
            className="num"
            style={{
              fontSize: 18,
              fontWeight: 750,
              letterSpacing: '-0.02em',
              color: mSummary.netSavings >= 0 ? 'var(--green)' : 'var(--red)',
            }}
          >
            {formatMoney(mSummary.netSavings, settings.currency, true)}
          </div>
          <div className="progress-track" style={{ height: 5 }}>
            <div
              className="progress-fill"
              style={{
                width: `${Math.max(0, Math.min(100, mSummary.savingsRatePct))}%`,
                background: mSummary.netSavings >= 0 ? 'var(--green)' : 'var(--red)',
              }}
            />
          </div>
        </div>

        <div className="sidebar-footer">
          {updateInfo?.updateAvailable && (
            <button className="btn btn-blue btn-sm" onClick={applyUpdate}>
              <Download size={14} /> Mettre à jour v{updateInfo.newVersion}
            </button>
          )}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 2px' }}>
            <button
              className={`pill ${ollamaStatus?.available ? 'pill-green' : 'pill-neutral'}`}
              style={{ border: 'none', cursor: 'pointer' }}
              title="Configurer ou ouvrir l’assistant local"
              onClick={() => navigateTo('assistant')}
            >
              <Bot size={12} /> {ollamaStatus?.available ? 'IA locale prête' : '100 % hors-IA'}
            </button>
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
            <h1 className="page-title">{greeting}</h1>
            <p className="page-subtitle">{currentNav.subtitle}</p>
          </div>

          <div className="topbar-right">
            {page !== 'settings' && (
              <div className="month-stepper" title="Changer de mois">
                <button className="btn btn-ghost icon-btn" style={{ width: 28, height: 28 }} onClick={() => stepMonth(-1)} aria-label="Mois précédent">
                  <ChevronLeft size={15} />
                </button>
                <span className="month-stepper-label">{MONTHS_LONG[month - 1]}</span>
                <button className="btn btn-ghost icon-btn" style={{ width: 28, height: 28 }} onClick={() => stepMonth(1)} aria-label="Mois suivant">
                  <ChevronRight size={15} />
                </button>
              </div>
            )}

            <select
              className="select num"
              value={snapshot.year}
              onChange={(e) => changeYear(Number(e.target.value))}
              aria-label="Année active"
            >
              {yearChoices.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>

            <button
              className="btn btn-primary"
              onClick={() => setQuickAddOpen(true)}
              title="Ajouter une dépense ou un revenu (Ctrl+K)"
            >
              <Plus size={15} />
              <span>Ajouter</span>
              <span className="kbd">Ctrl+K</span>
            </button>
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
              onNavigate={navigateTo}
              onOpenQuickAdd={() => setQuickAddOpen(true)}
              onImportExcel={() => handleImportExcel(null, snapshot.year, true)}
              onLoadDemo={() => handleLoadDemo(settings.displayName, snapshot.year)}
            />
          )}
          {page === 'sheet' && (
            <AnnualSheetView
              snapshot={snapshot}
              currency={settings.currency}
              activeMonth={month}
              onSelectMonth={setMonth}
              onSnapshotUpdated={setSnapshot}
              onToast={showToast}
              onNavigate={navigateTo}
            />
          )}
          {page === 'transactions' && (
            <TransactionsView
              snapshot={snapshot}
              currency={settings.currency}
              activeMonth={month}
              initialCategoryId={txInitialCategory}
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
              snapshot={snapshot}
              month={month}
              currency={settings.currency}
              ollamaStatus={ollamaStatus}
              onRefreshOllama={refreshOllama}
              onNavigate={navigateTo}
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
              onLoadDemo={() => handleLoadDemo(settings.displayName, snapshot.year)}
              onRefreshOllama={refreshOllama}
              onCheckUpdates={() => checkUpdates(false)}
              onApplyUpdate={applyUpdate}
              onToast={showToast}
              onSnapshotUpdated={setSnapshot}
              onSettingsReplaced={(nextSettings, nextSnap) => {
                setSettings(nextSettings);
                setSnapshot(nextSnap);
                document.documentElement.setAttribute('data-theme', nextSettings.theme);
                setMonth(pickSmartMonth(nextSnap));
              }}
            />
          )}
        </main>
      </div>

      {quickAddOpen && (
        <QuickAddModal
          snapshot={snapshot}
          activeMonth={month}
          currency={settings.currency}
          ollamaStatus={ollamaStatus}
          onClose={() => setQuickAddOpen(false)}
          onSnapshotUpdated={setSnapshot}
          onToast={showToast}
        />
      )}

      {!settings.onboarded && (
        <OnboardingModal
          desktopBudgetPath={boot.desktopBudgetPath}
          defaultYear={settings.activeYear}
          onImportExcel={(p, y) => handleImportExcel(p, y, true)}
          onStartFresh={handleStartFresh}
          onLoadDemo={handleLoadDemo}
        />
      )}

      {toast && (
        <div className={`toast ${toast.kind === 'error' ? 'toast-error' : 'toast-success'}`}>
          {toast.kind === 'error' ? (
            <AlertCircle size={16} />
          ) : toast.kind === 'info' ? (
            <Info size={16} />
          ) : (
            <CheckCircle2 size={16} />
          )}
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}
