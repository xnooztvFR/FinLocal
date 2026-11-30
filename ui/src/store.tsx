import { createContext, useContext } from 'react';
import type { AccountRecord, AppSettings, BootstrapPayload, CategoryRecord, OllamaStatus, RecurringItem, SavingsGoal, UpdateCheckResult, VaultStatus, YearSnapshot } from './types';

export type PageId = 'dashboard' | 'year' | 'operations' | 'accounts' | 'goals' | 'rules' | 'analysis' | 'settings';

export type ToastKind = 'success' | 'error' | 'info';
export interface ToastOptions {
  kind?: ToastKind;
  action?: { label: string; run: () => void };
  duration?: number;
}

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
}

export interface QuickAddPrefill {
  text?: string;
  categoryId?: number;
}

export interface NavigateOptions {
  categoryId?: number;
  month?: number;
  transactionId?: number;
  openImport?: boolean;
}

export interface AppCtx {
  boot: BootstrapPayload;
  settings: AppSettings;
  snapshot: YearSnapshot;
  allCategories: CategoryRecord[];
  currency: string;
  year: number;
  month: number;
  setMonth: (m: number) => void;
  changeYear: (y: number, month?: number) => Promise<void>;
  setSnapshot: (s: YearSnapshot) => void;
  saveSettings: (patch: Partial<AppSettings>) => Promise<void>;
  replaceAll: (settings: AppSettings, snapshot: YearSnapshot) => void;
  navigate: (page: PageId, opts?: NavigateOptions) => void;
  navState: NavigateOptions;
  clearNavState: () => void;
  toast: (msg: string, opts?: ToastOptions) => void;
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
  openQuickAdd: (prefill?: QuickAddPrefill) => void;
  ollama: OllamaStatus | null;
  refreshOllama: (force?: boolean) => Promise<void>;
  updateInfo: UpdateCheckResult | null;
  checkUpdates: (silent: boolean) => Promise<void>;
  goals: SavingsGoal[];
  setGoals: (g: SavingsGoal[]) => void;
  recurring: RecurringItem[];
  refreshRecurring: () => Promise<void>;
  accounts: AccountRecord[];
  refreshAccounts: () => Promise<void>;
  vault: VaultStatus;
  refreshVault: () => Promise<void>;
  lockVault: () => Promise<void>;
  privacy: boolean;
  togglePrivacy: () => void;
  startTour: () => void;
  openWhatsNew: () => void;
  /** Exécute une action hôte et affiche l’erreur en toast si besoin. */
  run: <T>(fn: () => Promise<T>, errorPrefix?: string) => Promise<T | undefined>;
}

export const AppContext = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('AppContext manquant');
  return ctx;
}

/** Dernier mois qui contient des données (ou mois courant si l’année est l’année en cours). */
export function pickSmartMonth(snap: YearSnapshot): number {
  const now = new Date();
  const cur = now.getMonth() + 1;
  if (snap.year === now.getFullYear()) return cur;
  const active = snap.months.filter((m) => m.totalIncome !== 0 || m.totalFixed !== 0 || m.totalVariable !== 0);
  return active.length ? active[active.length - 1].month : snap.year < now.getFullYear() ? 12 : 1;
}

/** Index (1-12) du dernier mois « écoulé » de l’année affichée : les suivants sont « à venir ». */
export function lastElapsedMonth(year: number): number {
  const now = new Date();
  if (year < now.getFullYear()) return 12;
  if (year > now.getFullYear()) return 0;
  return now.getMonth() + 1;
}

/** Nombre de mois servant aux moyennes : mois écoulés qui contiennent des données (au moins 1). */
export function activeMonthCount(months: { month: number; totalIncome: number; totalFixed: number; totalVariable: number }[], last: number): number {
  const withData = months.filter((m) => m.totalIncome !== 0 || m.totalFixed !== 0 || m.totalVariable !== 0);
  const elapsed = last > 0 ? withData.filter((m) => m.month <= last) : withData;
  return Math.max(1, (elapsed.length ? elapsed : withData).length);
}
