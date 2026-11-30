import type { CategorySection } from './types';

export const MONTHS_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
export const MONTHS_LONG = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** Valide une couleur hexadécimale (#RRGGBB) avant insertion dans un style inline (anti-CSS injection). */
export function safeHexColor(color: string | null | undefined, fallback = '#4F46E5'): string {
  const c = (color ?? '').trim();
  return /^#[0-9A-Fa-f]{6}$/.test(c) ? c : fallback;
}

/* ───────────── Devises ───────────── */

export interface CurrencyDef {
  code: string;
  name: string;
}

export const CURRENCIES: CurrencyDef[] = [
  { code: 'EUR', name: 'Euro' },
  { code: 'USD', name: 'Dollar américain' },
  { code: 'CAD', name: 'Dollar canadien' },
  { code: 'CHF', name: 'Franc suisse' },
  { code: 'GBP', name: 'Livre sterling' },
  { code: 'AUD', name: 'Dollar australien' },
  { code: 'JPY', name: 'Yen japonais' },
  { code: 'CNY', name: 'Yuan chinois' },
  { code: 'MAD', name: 'Dirham marocain' },
  { code: 'TND', name: 'Dinar tunisien' },
  { code: 'DZD', name: 'Dinar algérien' },
  { code: 'XOF', name: 'Franc CFA (UEMOA)' },
  { code: 'XAF', name: 'Franc CFA (CEMAC)' },
  { code: 'XPF', name: 'Franc Pacifique' },
  { code: 'BRL', name: 'Réal brésilien' },
  { code: 'MXN', name: 'Peso mexicain' },
  { code: 'SEK', name: 'Couronne suédoise' },
  { code: 'NOK', name: 'Couronne norvégienne' },
  { code: 'DKK', name: 'Couronne danoise' },
  { code: 'PLN', name: 'Złoty polonais' },
  { code: 'INR', name: 'Roupie indienne' },
];

const LEGACY_SYMBOLS: Record<string, string> = { '€': 'EUR', $: 'USD', '£': 'GBP', '¥': 'JPY', 'CA$': 'CAD', 'C$': 'CAD', 'US$': 'USD', 'CHF': 'CHF' };

/** Accepte un code ISO (EUR) ou un ancien symbole (€) et renvoie un code ISO valide. */
export function normalizeCurrency(value: string | null | undefined): string {
  const v = (value ?? '').trim();
  if (LEGACY_SYMBOLS[v]) return LEGACY_SYMBOLS[v];
  const up = v.toUpperCase();
  if (/^[A-Z]{3}$/.test(up)) {
    try {
      new Intl.NumberFormat('fr-FR', { style: 'currency', currency: up });
      return up;
    } catch {
      /* code inconnu */
    }
  }
  return 'EUR';
}

const fmtCache = new Map<string, Intl.NumberFormat>();
function getFmt(currency: string, decimals: number): Intl.NumberFormat {
  const key = `${currency}|${decimals}`;
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    fmtCache.set(key, f);
  }
  return f;
}

const decCache = new Map<string, number>();
function currencyDecimals(currency: string): number {
  let d = decCache.get(currency);
  if (d === undefined) {
    d = new Intl.NumberFormat('fr-FR', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
    decCache.set(currency, d);
  }
  return d;
}

export interface MoneyOptions {
  /** 'auto' : signe − seulement ; 'always' : + / − ; 'never' : valeur absolue */
  sign?: 'auto' | 'always' | 'never';
  /** 'auto' : décimales masquées si nulles ; 'exact' : toujours les décimales de la devise */
  decimals?: 'auto' | 'exact' | 'none';
}

export function formatMoney(value: number, currency: string, opts: MoneyOptions = {}): string {
  const code = normalizeCurrency(currency);
  const safe = Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
  const abs = Math.abs(safe);
  const maxDec = currencyDecimals(code);
  const mode = opts.decimals ?? 'exact';
  const dec = mode === 'none' ? 0 : mode === 'auto' && abs % 1 === 0 ? 0 : maxDec;
  const body = getFmt(code, dec).format(abs);
  const sign = opts.sign ?? 'auto';
  if (sign === 'never') return body;
  if (safe < -0.004) return `−${body}`;
  if (sign === 'always' && safe > 0.004) return `+${body}`;
  return body;
}

/** Découpe un montant pour l’affichage géant : partie entière / reste (« ,60 € »). */
export function splitMoney(value: number, currency: string): { head: string; tail: string } {
  const full = formatMoney(value, currency);
  const comma = full.lastIndexOf(',');
  if (comma > 0) return { head: full.slice(0, comma), tail: full.slice(comma) };
  const m = full.match(/^(.*\d)(\D*)$/);
  return m ? { head: m[1], tail: m[2] } : { head: full, tail: '' };
}

export function currencySymbol(currency: string): string {
  const code = normalizeCurrency(currency);
  return getFmt(code, 0).formatToParts(0).find((p) => p.type === 'currency')?.value ?? code;
}

/* ───────────── Dates ───────────── */

export function todayIso(): string {
  const d = new Date();
  return toIso(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

export function toIso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Date par défaut pour une saisie dans (année, mois) : aujourd’hui si c’est le mois courant, sinon le jour équivalent. */
export function defaultDateFor(year: number, month: number): string {
  const now = new Date();
  const maxDay = new Date(year, month, 0).getDate();
  const day = year === now.getFullYear() && month === now.getMonth() + 1 ? now.getDate() : Math.min(now.getDate(), maxDay);
  return toIso(year, month, day);
}

function parseIso(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

const DAY_FMT = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const SHORT_FMT = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const FULL_FMT = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

export function formatDayHeading(iso: string): string {
  const d = parseIso(iso);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((today.getTime() - d.getTime()) / 86400000);
  const base = DAY_FMT.format(d);
  if (diff === 0) return `Aujourd’hui, ${base}`;
  if (diff === 1) return `Hier, ${base}`;
  return capitalize(base);
}

export function formatShortDate(iso: string): string {
  return SHORT_FMT.format(parseIso(iso));
}

export function formatFullDate(iso: string): string {
  return capitalize(FULL_FMT.format(parseIso(iso)));
}

export function relativeDayLabel(iso: string): string {
  const d = parseIso(iso);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((today.getTime() - d.getTime()) / 86400000);
  if (diff === 0) return 'aujourd’hui';
  if (diff === 1) return 'hier';
  return formatShortDate(iso);
}

/* ───────────── Libellés ───────────── */

export function sectionLabel(section: CategorySection): string {
  switch (section) {
    case 'income':
      return 'Revenus';
    case 'fixed':
      return 'Charges fixes';
    case 'variable':
      return 'Dépenses courantes';
  }
}

export function sectionTone(section: CategorySection): string {
  return section === 'income' ? 'tone-income' : section === 'fixed' ? 'tone-fixed' : 'tone-variable';
}

export function sectionColorVar(section: CategorySection): string {
  return section === 'income' ? 'var(--sec-income)' : section === 'fixed' ? 'var(--accent)' : 'var(--sec-variable)';
}

export function sourceLabel(source: string, isMonthlyBase: boolean): string {
  if (isMonthlyBase) return 'Montant libre du tableau';
  switch (source) {
    case 'CsvImport':
      return 'Importée depuis un relevé bancaire';
    case 'ExcelImport':
      return 'Importée depuis Excel';
    case 'Installment':
      return 'Générée par un paiement en plusieurs fois';
    case 'QuickEntry':
    case 'AiQuickEntry':
      return 'Ajoutée avec l’ajout rapide';
    case 'Demo':
      return 'Donnée d’exemple';
    case 'Recurring':
      return 'Reconduite automatiquement';
    default:
      return 'Ajoutée à la main';
  }
}

/* ───────────── Saisie de montants ───────────── */

/**
 * Évalue une saisie simple : « 42,50 », « 45+12,5 », « =120-15 », « 1 200 € », « 3*12 ».
 * Parseur sûr (sans eval) : + − × et virgule décimale.
 */
export function evalSimpleAmount(input: string): number | null {
  const clean = input
    .trim()
    .replace(/^=/, '')
    .replace(/[^\d.,+\-*×x−\s]/gi, '')
    .replace(/−/g, '-')
    .replace(/[×x]/gi, '*')
    .replace(/\s+/g, '')
    .replace(/,/g, '.');

  if (clean === '') return null;
  if (!/^[0-9.+\-*]+$/.test(clean)) return null;

  // termes séparés par + ou -, chaque terme peut contenir des *
  const terms = clean.match(/[+-]?[^+-]+/g);
  if (!terms || terms.join('') !== clean) return null;

  let sum = 0;
  for (const term of terms) {
    const sign = term.startsWith('-') ? -1 : 1;
    const factors = term.replace(/^[+-]/, '').split('*');
    let prod = 1;
    for (const f of factors) {
      if (!/^\d*\.?\d+$/.test(f)) return null;
      prod *= Number(f);
    }
    sum += sign * prod;
  }
  return Number.isFinite(sum) ? Math.round(sum * 100) / 100 : null;
}

/** Montant éditable sans symbole : « 412,30 ». */
export function toEditable(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '';
  return value.toLocaleString('fr-FR', { minimumFractionDigits: value % 1 === 0 ? 0 : 2, maximumFractionDigits: 2, useGrouping: false });
}
