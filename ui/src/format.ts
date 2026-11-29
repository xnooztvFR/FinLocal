import type { CategorySection } from './types';

export const MONTHS_SHORT = [
  'Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin',
  'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc',
];

export const MONTHS_LONG = [
  'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre',
];

// Cached formatters — avoids creating hundreds of Intl.NumberFormat instances per render
const FMT_INT = new Intl.NumberFormat('fr-FR', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const FMT_DEC = new Intl.NumberFormat('fr-FR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatMoney(value: number, currency = '€', showPlus = false): string {
  const safe = Number.isFinite(value) ? value : 0;
  const abs = Math.abs(safe);
  const rounded = Math.round(abs * 100) / 100;
  const formatted = rounded % 1 === 0 ? FMT_INT.format(rounded) : FMT_DEC.format(rounded);
  const sign = safe < -0.004 ? '−' : showPlus && safe > 0.004 ? '+' : '';
  return `${sign}${formatted} ${currency}`;
}

export function formatMoneyExact(value: number, currency = '€'): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `${FMT_DEC.format(safe)} ${currency}`;
}

export function formatDateFr(iso: string): string {
  if (!iso || iso.length < 10) return iso;
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export function getLocalTodayIso(yearOverride?: number, monthOverride?: number): string {
  const now = new Date();
  const y = yearOverride ?? now.getFullYear();
  const m = monthOverride ?? now.getMonth() + 1;
  const maxDay = new Date(y, m, 0).getDate();
  const d =
    y === now.getFullYear() && m === now.getMonth() + 1
      ? now.getDate()
      : Math.min(now.getDate(), maxDay);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function formatSectionFr(section: CategorySection): string {
  switch (section) {
    case 'income':
      return 'Revenus';
    case 'fixed':
      return 'Dépenses fixes';
    case 'variable':
      return 'Dépenses variables';
  }
}

export function formatSourceFr(source: string, isMonthlyBase: boolean): string {
  if (isMonthlyBase) {
    if (source === 'ExcelImport') return 'Import Excel';
    if (source === 'Recurring') return 'Reconduit';
    if (source === 'Demo') return 'Exemple';
    return 'Tableau mensuel';
  }
  switch (source) {
    case 'Manual':
      return 'Manuel';
    case 'QuickEntry':
      return 'Saisie rapide';
    case 'AiQuickEntry':
      return 'Saisie IA';
    case 'CsvImport':
      return 'Import CSV';
    case 'ExcelImport':
      return 'Import Excel';
    case 'Installment':
      return 'Paiement N×';
    case 'Recurring':
      return 'Reconduit';
    case 'Demo':
      return 'Exemple';
    default:
      return source || 'Manuel';
  }
}

/**
 * Evaluates a simple numeric or additive expression like "42,50", "45+12.5", "=120-15".
 * Safe parser (no eval) supporting +, -, * and French comma decimals.
 */
export function evalSimpleAmount(input: string): number | null {
  const clean = input
    .trim()
    .replace(/^=/, '')
    .replace(/€/g, '')
    .replace(/\u2212/g, '-')
    .replace(/\s+/g, '')
    .replace(/,/g, '.');

  if (clean === '') return 0;

  // Allow only digits, dots, +, -
  if (!/^[0-9.+\-]+$/.test(clean)) return null;

  const tokens = clean.match(/[+-]?[0-9]*\.?[0-9]+/g);
  if (!tokens || tokens.join('') !== clean) return null;

  let sum = 0;
  for (const tok of tokens) {
    const n = Number(tok);
    if (!Number.isFinite(n)) return null;
    sum += n;
  }
  return Math.round(sum * 100) / 100;
}
