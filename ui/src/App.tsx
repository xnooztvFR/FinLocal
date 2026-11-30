import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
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
import type { AppSettings, BootstrapPayload, OllamaStatus, RecurringItem, SavingsGoal, UpdateCheckResult, YearSnapshot } from './types';
import { NAV, Rail } from './components/Rail';
import { GoalsPage } from './components/GoalsPage';
import { anyModalOpen, isTyping, Modal } from './components/ui';
import { DashboardPage } from './components/DashboardPage';
import { YearPage } from './components/YearPage';
import { OperationsPage } from './components/OperationsPage';
import { RulesPage } from './components/RulesPage';
import { AnalysisPage } from './components/AnalysisPage';
import { SettingsPage } from './components/SettingsPage';
import { QuickAddModal } from './components/QuickAddModal';
import { OnboardingModal } from './components/OnboardingModal';
import { UpdateModal } from './components/UpdateModal';

interface ToastItem extends ToastOptions {
  id: number;
  msg: string;
}

const UPDATE_RECHECK_MS = 4 * 60 * 60 * 1000;

export function App() {
  const [boot, setBoot] = useState<BootstrapPayload | null>(null);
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

  const refreshOllama = useCallback(async () => {
    try {
      setOllama(await callHost<OllamaStatus>('ai.status'));
    } catch {
      setOllama(null);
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

  const refreshRecurring = useCallback(async () => {
    try {
      setRecurring(await callHost<RecurringItem[]>('recurring.list'));
    } catch {
      /* hôte indisponible */
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const b = await callHost<BootstrapPayload>('app.bootstrap');
        callHost<SavingsGoal[]>('goals.list').then(setGoals).catch(() => undefined);
        refreshRecurring();
        if (b.recurringGenerated && b.recurringGenerated > 0)
          window.setTimeout(() => toast(`${b.recurringGenerated} opération(s) récurrente(s) ajoutée(s) automatiquement.`, { kind: 'info' }), 600);
        setBoot(b);
        setSettings(b.settings);
        setSnapshot(b.yearSnapshot);
        applyTheme(b.settings.theme);
        setMonth(pickSmartMonth(b.yearSnapshot));
        refreshOllama();
        // La vérification des mises à jour est systématique : une nouvelle version est imposée.
        checkUpdates(true);
      } catch (err) {
        setFatal(err instanceof Error ? err.message : 'Erreur au démarrage');
      }
    })();
    const timer = window.setInterval(() => checkUpdates(true), UPDATE_RECHECK_MS);
    return () => window.clearInterval(timer);
  }, [refreshOllama, checkUpdates, refreshRecurring, toast]);

  const saveSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      const cur = settingsRef.current;
      if (!cur) return;
      const next = { ...cur, ...patch };
      setSettings(next);
      if (patch.theme) applyTheme(patch.theme);
      try {
        const saved = await callHost<AppSettings>('settings.save', next as unknown as Record<string, unknown>);
        setSettings(saved);
      } catch (err) {
        setSettings(cur);
        applyTheme(cur.theme);
        toast(err instanceof Error ? err.message : 'Enregistrement impossible', { kind: 'error' });
      }
    },
    [toast]
  );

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

  /* ───────────── Raccourcis ───────────── */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!settingsRef.current?.onboarded) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickAdd((v) => (v ? null : {}));
        return;
      }
      if (anyModalOpen()) return;
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        const cur = settingsRef.current;
        if (cur) saveSettings({ theme: cur.theme === 'dark' ? 'light' : 'dark' });
        return;
      }
      if (e.altKey && !e.ctrlKey && /^[1-7]$/.test(e.key)) {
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
  }, [navigate, saveSettings]);

  /* ───────────── Contexte ───────────── */

  const ctx = useMemo<AppCtx | null>(() => {
    if (!boot || !settings || !snapshot) return null;
    return {
      boot,
      settings,
      snapshot,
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
        setMonth(pickSmartMonth(snap));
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
      run,
    };
  }, [boot, settings, snapshot, month, changeYear, saveSettings, navigate, navState, toast, confirm, ollama, refreshOllama, updateInfo, checkUpdates, run, goals, recurring, refreshRecurring]);

  const overBudgetCount = useMemo(() => {
    if (!snapshot) return 0;
    return snapshot.rows.filter(
      (r) => r.category.section !== 'income' && r.category.monthlyBudget > 0 && r.months[month - 1].total > r.category.monthlyBudget
    ).length;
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

  if (!ctx) {
    return (
      <div className="empty" style={{ height: '100%' }}>
        Chargement…
      </div>
    );
  }

  const showUpdate = Boolean(updateInfo?.updateAvailable && updateInfo.isInstalled && !updateDismissed);

  return (
    <AppContext.Provider value={ctx}>
      <div className="shell">
        <Rail page={page} alerts={overBudgetCount} />
        <div className="main">
          {page === 'dashboard' && <DashboardPage />}
          {page === 'year' && <YearPage />}
          {page === 'operations' && <OperationsPage />}
          {page === 'goals' && <GoalsPage />}
          {page === 'rules' && <RulesPage />}
          {page === 'analysis' && <AnalysisPage />}
          {page === 'settings' && <SettingsPage />}
        </div>
      </div>

      {quickAdd && <QuickAddModal prefill={quickAdd} onClose={() => setQuickAdd(null)} />}

      {!settings!.onboarded && <OnboardingModal />}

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
