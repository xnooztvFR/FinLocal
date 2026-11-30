import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, Upload, X } from 'lucide-react';
import { callHost } from './api';
import { normalizeCurrency } from './format';
import {
  AppContext,
  pickSmartMonth,
  type AppCtx,
  type ConfirmOptions,
  type NavigateOptions,
  type PageId,
  type QuickAddPrefill,
  type ToastOptions,
} from './store';
import type {
  AccountRecord,
  AppSettings,
  BootstrapPayload,
  CategoryRecord,
  OllamaStatus,
  RecurringItem,
  SavingsGoal,
  UpdateCheckResult,
  VaultStatus,
  YearSnapshot,
} from './types';
import { NAV, Rail } from './components/Rail';
import { anyModalOpen, isTyping, Modal } from './components/ui';
import { DashboardPage } from './components/DashboardPage';
import { QuickAddModal } from './components/QuickAddModal';
import { OnboardingModal } from './components/OnboardingModal';
import { UpdateModal } from './components/UpdateModal';
import { VaultLockScreen } from './components/VaultLockScreen';
import { WhatsNewModal } from './components/WhatsNewModal';
import { ImportCsvModal } from './components/ImportCsvModal';

const YearPage = lazy(() => import('./components/YearPage').then((m) => ({ default: m.YearPage })));
const OperationsPage = lazy(() => import('./components/OperationsPage').then((m) => ({ default: m.OperationsPage })));
const AccountsPage = lazy(() => import('./components/AccountsPage').then((m) => ({ default: m.AccountsPage })));
const GoalsPage = lazy(() => import('./components/GoalsPage').then((m) => ({ default: m.GoalsPage })));
const RulesPage = lazy(() => import('./components/RulesPage').then((m) => ({ default: m.RulesPage })));
const AnalysisPage = lazy(() => import('./components/AnalysisPage').then((m) => ({ default: m.AnalysisPage })));
const SettingsPage = lazy(() => import('./components/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const GuidedTour = lazy(() => import('./components/GuidedTour').then((m) => ({ default: m.GuidedTour })));

interface ToastItem extends ToastOptions {
  id: number;
  msg: string;
}

const UPDATE_RECHECK_MS = 4 * 60 * 60 * 1000;
const LAST_SEEN_VER_KEY = 'fl.lastSeenVersion';
const DEFAULT_VAULT: VaultStatus = { isEncrypted: false, isLocked: false, windowsHelloEnabled: false, autoLockMinutes: 0 };

export function App() {
  const [boot, setBoot] = useState<BootstrapPayload | null>(null);
  const [vault, setVault] = useState<VaultStatus>(DEFAULT_VAULT);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [snapshot, setSnapshot] = useState<YearSnapshot | null>(null);
  const [page, setPage] = useState<PageId>('dashboard');
  const [month, setMonth] = useState(() => new Date().getMonth() + 1);
  const [navState, setNavState] = useState<NavigateOptions>({});
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);
  const [quickAdd, setQuickAdd] = useState<QuickAddPrefill | null>(null);
  const [ollama, setOllama] = useState<OllamaStatus | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [goals, setGoals] = useState<SavingsGoal[]>([]);
  const [recurring, setRecurring] = useState<RecurringItem[]>([]);
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [allCategories, setAllCategories] = useState<CategoryRecord[]>([]);
  const [tourOpen, setTourOpen] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const privacyRef = useRef(false);
  privacyRef.current = privacy;
  const [globalDrag, setGlobalDrag] = useState(false);
  const [droppedFile, setDroppedFile] = useState<File | null>(null);
  const dragDepth = useRef(0);

  const toastSeq = useRef(0);
  const settingsRef = useRef<AppSettings | null>(null);
  settingsRef.current = settings;

  /* ───────────── Toasts / confirm ───────────── */

  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  const toast = useCallback(
    (msg: string, opts: ToastOptions = {}) => {
      const id = ++toastSeq.current;
      setToasts((t) => [...t.slice(-2), { id, msg, ...opts }]);
      const ms = opts.duration ?? (opts.action ? 7000 : opts.kind === 'error' ? 6000 : 3500);
      window.setTimeout(() => dismissToast(id), ms);
    },
    [dismissToast]
  );

  const confirm = useCallback(
    (opts: ConfirmOptions) => new Promise<boolean>((resolve) => setConfirmState({ ...opts, resolve })),
    []
  );

  const run = useCallback(
    async <T,>(fn: () => Promise<T>, errorPrefix?: string): Promise<T | undefined> => {
      try {
        return await fn();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        toast(errorPrefix ? `${errorPrefix} : ${msg}` : msg, { kind: 'error' });
        return undefined;
      }
    },
    [toast]
  );

  /* ───────────── Hôte ───────────── */

  const applyTheme = (theme: string) => document.documentElement.setAttribute('data-theme', theme === 'dark' ? 'dark' : 'light');

  useEffect(() => {
    document.documentElement.setAttribute('data-privacy', privacy ? 'true' : 'false');
  }, [privacy]);

  const refreshOllama = useCallback(async (force = false) => {
    try {
      setOllama(await callHost<OllamaStatus>('ai.status', force ? { force: true } : {}));
    } catch {
      setOllama(null);
    }
  }, []);

  const refreshVault = useCallback(async () => {
    try {
      setVault(await callHost<VaultStatus>('vault.status'));
    } catch {
      /* hôte indisponible */
    }
  }, []);

  const checkUpdates = useCallback(
    async (silent: boolean) => {
      try {
        const res = await callHost<UpdateCheckResult>('updates.check');
        setUpdateInfo(res);
        if (res.updateAvailable) setUpdateDismissed(false);
        if (!silent) {
          if (res.updateAvailable) toast(`La version ${res.newVersion} est disponible.`, { kind: 'info' });
          else if (res.error) toast(`Vérification impossible : ${res.error}`, { kind: 'error' });
          else if (res.isInstalled) toast('FinLocal est à jour.');
          else toast('Mode développement : les mises à jour passent par l’installeur.', { kind: 'info' });
        }
      } catch (err) {
        if (!silent) toast(err instanceof Error ? err.message : 'Vérification impossible', { kind: 'error' });
      }
    },
    [toast]
  );

  const refreshGoals = useCallback(async () => {
    try {
      setGoals(await callHost<SavingsGoal[]>('goals.list'));
    } catch {}
  }, []);

  const refreshRecurring = useCallback(async () => {
    try {
      setRecurring(await callHost<RecurringItem[]>('recurring.list'));
    } catch {}
  }, []);

  const refreshAccounts = useCallback(async () => {
    try {
      setAccounts(await callHost<AccountRecord[]>('accounts.list', { includeArchived: true }));
    } catch {}
  }, []);

  const hydrateFromBootstrap = useCallback(
    (b: BootstrapPayload) => {
      setBoot(b);
      if (b.vault) setVault(b.vault);
      if (b.locked || !b.settings || !b.yearSnapshot) return;

      setSettings(b.settings);
      setSnapshot(b.yearSnapshot);
      setPrivacy(Boolean(b.settings.privacyMode));
      applyTheme(b.settings.theme);
      setMonth(pickSmartMonth(b.yearSnapshot));
      refreshGoals();
      refreshRecurring();
      refreshAccounts();
      refreshOllama();

      if (b.recurringGenerated && b.recurringGenerated > 0)
        window.setTimeout(() => toast(`${b.recurringGenerated} opération(s) récurrente(s) ajoutée(s) automatiquement.`, { kind: 'info' }), 600);

      // Popup Nouveautés : affichée automatiquement une seule fois après une mise à jour de version
      if (b.settings.onboarded && b.settings.tourCompleted && b.version) {
        try {
          const seen = localStorage.getItem(LAST_SEEN_VER_KEY);
          if (seen && seen !== b.version) {
            setWhatsNewOpen(true);
          }
          localStorage.setItem(LAST_SEEN_VER_KEY, b.version);
        } catch {}
      }
    },
    [refreshGoals, refreshRecurring, refreshAccounts, refreshOllama, toast]
  );

  useEffect(() => {
    (async () => {
      try {
        const b = await callHost<BootstrapPayload>('app.bootstrap');
        hydrateFromBootstrap(b);
        checkUpdates(true);
      } catch (err) {
        setFatal(err instanceof Error ? err.message : 'Erreur au démarrage');
      }
    })();
    const timer = window.setInterval(() => checkUpdates(true), UPDATE_RECHECK_MS);
    return () => window.clearInterval(timer);
  }, [hydrateFromBootstrap, checkUpdates]);

  useEffect(() => {
    if (!snapshot) return;
    let alive = true;
    callHost<CategoryRecord[]>('categories.all')
      .then((list) => alive && setAllCategories(list ?? snapshot.categories))
      .catch(() => alive && setAllCategories(snapshot.categories));
    return () => {
      alive = false;
    };
  }, [snapshot]);

  const lockVault = useCallback(async () => {
    if (!vault.isEncrypted) return;
    try {
      const status = await callHost<VaultStatus>('vault.lock');
      setVault(status);
      setSettings(null);
      setSnapshot(null);
      setGoals([]);
      setRecurring([]);
      setAccounts([]);
      setAllCategories([]);
      setQuickAdd(null);
      setDroppedFile(null);
      setConfirmState(null);
      setBoot((b) => (b ? { ...b, locked: true, vault: status } : b));
    } catch {}
  }, [vault.isEncrypted]);

  // #17 : Auto-verrouillage après inactivité configurée
  useEffect(() => {
    const mins = settings?.autoLockMinutes ?? 0;
    if (!vault.isEncrypted || vault.isLocked || mins <= 0) return;
    let timer = window.setTimeout(() => lockVault(), mins * 60_000);
    const bump = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => lockVault(), mins * 60_000);
    };
    window.addEventListener('mousemove', bump, { passive: true });
    window.addEventListener('keydown', bump, { passive: true });
    window.addEventListener('mousedown', bump, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('mousemove', bump);
      window.removeEventListener('keydown', bump);
      window.removeEventListener('mousedown', bump);
    };
  }, [settings?.autoLockMinutes, vault.isEncrypted, vault.isLocked, lockVault]);

  const saveSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      const cur = settingsRef.current;
      if (!cur) return;
      const next = { ...cur, ...patch };
      setSettings(next);
      if (patch.theme) applyTheme(patch.theme);
      if (patch.privacyMode !== undefined) setPrivacy(patch.privacyMode);
      try {
        const saved = await callHost<AppSettings>('settings.save', next as unknown as Record<string, unknown>);
        setSettings(saved);
      } catch (err) {
        setSettings(cur);
        applyTheme(cur.theme);
        setPrivacy(Boolean(cur.privacyMode));
        toast(err instanceof Error ? err.message : 'Enregistrement impossible', { kind: 'error' });
      }
    },
    [toast]
  );

  const togglePrivacy = useCallback(() => {
    const next = !privacyRef.current;
    setPrivacy(next);
    saveSettings({ privacyMode: next });
  }, [saveSettings]);

  const changeYear = useCallback(
    async (y: number, m?: number) => {
      const snap = await run(() => callHost<YearSnapshot>('budget.getYear', { year: y }), 'Changement d’année');
      if (!snap) return;
      setSnapshot(snap);
      setMonth(m ?? pickSmartMonth(snap));
      await saveSettings({ activeYear: y });
    },
    [run, saveSettings]
  );

  const navigate = useCallback((target: PageId, opts: NavigateOptions = {}) => {
    if (opts.month) setMonth(opts.month);
    setNavState(opts);
    setPage(target);
    document.querySelector('.main')?.scrollTo({ top: 0 });
  }, []);

  const startTour = useCallback(() => {
    setPage('dashboard');
    setTourOpen(true);
  }, []);

  // Glisser-déposer global de relevés bancaires (.csv, .ofx, .qfx, .qif) partout dans la fenêtre
  useEffect(() => {
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const onEnter = (e: DragEvent) => {
      if (!settingsRef.current?.onboarded || !hasFiles(e) || anyModalOpen()) return;
      e.preventDefault();
      dragDepth.current++;
      setGlobalDrag(true);
    };
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e) || anyModalOpen()) return;
      e.preventDefault();
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setGlobalDrag(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current = 0;
      setGlobalDrag(false);
      if (!settingsRef.current?.onboarded || anyModalOpen()) return;
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      if (/\.(csv|ofx|qfx|qif|txt)$/i.test(file.name)) {
        setDroppedFile(file);
      } else {
        toast('Format non pris en charge ici. Déposez un relevé CSV, OFX, QFX ou QIF.', { kind: 'info' });
      }
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [toast]);

  /* ───────────── Raccourcis globaux ───────────── */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!settingsRef.current?.onboarded) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickAdd((v) => {
          if (v) return null;
          return anyModalOpen() ? null : {};
        });
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        togglePrivacy();
        return;
      }
      if (anyModalOpen()) return;
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        const cur = settingsRef.current;
        if (cur) saveSettings({ theme: cur.theme === 'dark' ? 'light' : 'dark' });
        return;
      }
      if (e.altKey && !e.ctrlKey && /^[1-8]$/.test(e.key)) {
        e.preventDefault();
        const idx = Number(e.key) - 1;
        navigate(idx < NAV.length ? NAV[idx].id : 'settings');
        return;
      }
      if (isTyping() || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key === 'PageUp' || e.key === 'PageDown') {
        e.preventDefault();
        setMonth((m) => Math.min(12, Math.max(1, m + (e.key === 'PageDown' ? 1 : -1))));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, saveSettings, togglePrivacy]);

  /* ───────────── Contexte ───────────── */

  const ctx = useMemo<AppCtx | null>(() => {
    if (!boot || !settings || !snapshot) return null;
    return {
      boot,
      settings,
      snapshot,
      allCategories: allCategories.length ? allCategories : snapshot.categories,
      currency: normalizeCurrency(settings.currency),
      year: snapshot.year,
      month,
      setMonth,
      changeYear,
      setSnapshot,
      saveSettings,
      replaceAll: (s, snap) => {
        setSettings(s);
        setSnapshot(snap);
        applyTheme(s.theme);
        setPrivacy(Boolean(s.privacyMode));
        setMonth(pickSmartMonth(snap));
        refreshGoals();
        refreshRecurring();
        refreshAccounts();
      },
      navigate,
      navState,
      clearNavState: () => setNavState({}),
      toast,
      confirm,
      openQuickAdd: (prefill) => setQuickAdd(prefill ?? {}),
      ollama,
      refreshOllama,
      updateInfo,
      checkUpdates,
      goals,
      setGoals,
      recurring,
      refreshRecurring,
      accounts,
      refreshAccounts,
      vault,
      refreshVault,
      lockVault,
      privacy,
      togglePrivacy,
      startTour,
      openWhatsNew: () => setWhatsNewOpen(true),
      run,
    };
  }, [
    boot, settings, snapshot, allCategories, month, changeYear, saveSettings, navigate, navState, toast, confirm,
    ollama, refreshOllama, updateInfo, checkUpdates, run, goals, recurring, accounts, vault, privacy,
    refreshGoals, refreshRecurring, refreshAccounts, refreshVault, lockVault, togglePrivacy, startTour,
  ]);

  const overBudgetCount = useMemo(() => {
    if (!snapshot) return 0;
    return snapshot.rows.filter((r) => {
      if (r.category.section === 'income' || r.category.monthlyBudget <= 0) return false;
      const cell = r.months[month - 1];
      const cap = Math.max(1, r.category.monthlyBudget + (r.category.rolloverEnabled ? cell.rolloverCarry ?? 0 : 0));
      return cell.total > cap;
    }).length;
  }, [snapshot, month]);

  if (fatal) {
    return (
      <div className="empty" style={{ height: '100%' }}>
        <AlertCircle size={28} color="var(--neg)" />
        <strong>FinLocal n’a pas pu démarrer</strong>
        <span>{fatal}</span>
      </div>
    );
  }

  if (boot?.locked) {
    return <VaultLockScreen vault={vault} version={boot.version} onUnlocked={hydrateFromBootstrap} />;
  }

  if (!ctx) {
    return (
      <div className="empty" style={{ height: '100%' }}>
        Chargement…
      </div>
    );
  }

  const showUpdate = Boolean(updateInfo?.updateAvailable && updateInfo.isInstalled && !updateDismissed);
  const showAutoTour = Boolean(settings?.onboarded && !settings?.tourCompleted && !showUpdate);
  const showTour = tourOpen || showAutoTour;

  return (
    <AppContext.Provider value={ctx}>
      <div className="shell">
        <Rail page={page} alerts={overBudgetCount} />
        <div className="main">
          <Suspense fallback={<div className="empty" style={{ height: '100%' }}>Chargement…</div>}>
            {page === 'dashboard' && <DashboardPage />}
            {page === 'year' && <YearPage />}
            {page === 'operations' && <OperationsPage />}
            {page === 'accounts' && <AccountsPage />}
            {page === 'goals' && <GoalsPage />}
            {page === 'rules' && <RulesPage />}
            {page === 'analysis' && <AnalysisPage />}
            {page === 'settings' && <SettingsPage />}
          </Suspense>
        </div>
      </div>

      {quickAdd && <QuickAddModal prefill={quickAdd} onClose={() => setQuickAdd(null)} />}

      {droppedFile && <ImportCsvModal initialFile={droppedFile} onClose={() => setDroppedFile(null)} />}

      {globalDrag && (
        <div className="global-drop-overlay" aria-hidden="true">
          <div className="global-drop-box">
            <Upload size={34} />
            <strong>Déposez votre relevé bancaire</strong>
            <span>Formats acceptés : CSV, OFX, QFX, QIF</span>
          </div>
        </div>
      )}

      {!settings!.onboarded && <OnboardingModal />}

      {showTour && (
        <Suspense fallback={null}>
          <GuidedTour onClose={() => setTourOpen(false)} />
        </Suspense>
      )}

      {whatsNewOpen && !showTour && (
        <WhatsNewModal version={boot?.version || '1.0.0'} onClose={() => setWhatsNewOpen(false)} />
      )}

      {confirmState && (
        <Modal
          title={confirmState.title}
          onClose={() => {
            confirmState.resolve(false);
            setConfirmState(null);
          }}
          footer={
            <>
              <div className="grow" />
              <button
                className="btn btn-ghost"
                onClick={() => {
                  confirmState.resolve(false);
                  setConfirmState(null);
                }}
              >
                Annuler
              </button>
              <button
                className={`btn ${confirmState.danger ? 'btn-dark' : 'btn-primary'}`}
                style={confirmState.danger ? { background: 'var(--neg)', color: '#fff' } : undefined}
                autoFocus
                onClick={() => {
                  confirmState.resolve(true);
                  setConfirmState(null);
                }}
              >
                {confirmState.confirmLabel}
              </button>
            </>
          }
        >
          <p className="muted" style={{ lineHeight: 1.55 }}>
            {confirmState.message}
          </p>
        </Modal>
      )}

      {showUpdate && updateInfo && <UpdateModal info={updateInfo} onSkip={() => setUpdateDismissed(true)} />}

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind === 'error' ? 'error' : ''}`} role={t.kind === 'error' ? 'alert' : 'status'}>
            {t.kind === 'error' ? <AlertCircle size={17} /> : t.kind === 'info' ? <Info size={17} /> : <CheckCircle2 size={17} />}
            <span className="grow">{t.msg}</span>
            {t.action && (
              <button
                onClick={() => {
                  t.action!.run();
                  dismissToast(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
            <button aria-label="Fermer la notification" style={{ width: 32, padding: 0, background: 'transparent' }} onClick={() => dismissToast(t.id)}>
              <X size={15} />
            </button>
          </div>
        ))}
      </div>
    </AppContext.Provider>
  );
}
