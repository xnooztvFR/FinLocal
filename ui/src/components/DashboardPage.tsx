import { memo, type ReactNode, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, Search, SlidersHorizontal, TrendingDown } from 'lucide-react';
import { callHost } from '../api';
import { catIcon, sectionWash } from '../categories';
import { formatMoney, formatShortDate, MONTHS_LONG, relativeDayLabel, safeHexColor, splitMoney } from '../format';
import { useApp } from '../store';
import type { CashflowForecastResult, DashboardDailyData, TransactionRecord } from '../types';
import { MonthHeader } from './MonthHeader';
import { useCountUp } from './motion';
import { Modal, Segmented } from './ui';

type DashBlockId = 'hero' | 'forecast' | 'envelopes' | 'bottom';
interface DashLayoutItem {
  id: DashBlockId;
  visible: boolean;
}
const DEFAULT_LAYOUT: DashLayoutItem[] = [
  { id: 'hero', visible: true },
  { id: 'forecast', visible: true },
  { id: 'envelopes', visible: true },
  { id: 'bottom', visible: true },
];
const BLOCK_LABELS: Record<DashBlockId, string> = {
  hero: 'Solde du mois & À faire',
  forecast: 'Prévision de trésorerie (30 / 90 j)',
  envelopes: 'Enveloppes budgétaires',
  bottom: 'Dernières opérations, objectifs & à venir',
};

function parseLayout(raw: string | undefined): DashLayoutItem[] {
  if (!raw) return DEFAULT_LAYOUT;
  try {
    const parsed = JSON.parse(raw) as DashLayoutItem[];
    if (!Array.isArray(parsed)) return DEFAULT_LAYOUT;
    const validIds = new Set<DashBlockId>(['hero', 'forecast', 'envelopes', 'bottom']);
    const seen = new Set<DashBlockId>();
    const out: DashLayoutItem[] = [];
    for (const it of parsed) {
      if (it && validIds.has(it.id) && !seen.has(it.id)) {
        seen.add(it.id);
        out.push({ id: it.id, visible: it.visible !== false });
      }
    }
    for (const d of DEFAULT_LAYOUT) {
      if (!seen.has(d.id)) out.push(d);
    }
    return out;
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export function installmentIndex(plan: { startYear: number; startMonth: number; totalMonths: number }, y: number, m: number): number | null {
  const k = y * 12 + m - (plan.startYear * 12 + plan.startMonth) + 1;
  return k >= 1 && k <= plan.totalMonths ? k : null;
}

const WEEKDAY = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' });
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const rowBtn = { width: '100%', border: 0, background: 'none', padding: 0, color: 'inherit', textAlign: 'left' as const };
const SPEND_COLORS = ['#6366F1', '#A855F7', '#EC4899', '#0EA5E9', '#14B8A6', '#22C55E', '#94A3B8', '#C084FC'];
const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

interface DayData {
  day: number;
  total: number;
  fixed: boolean;
  ops: { label: string; icon: string; amount: number }[];
}

/** PERF-01 : isole l'animation 60 FPS useCountUp pour éviter ~40 re-renders complets de DashboardPage. */
const AnimatedBalance = memo(function AnimatedBalance({ amount, currency, negative }: { amount: number; currency: string; negative: boolean }) {
  const shown = useCountUp(Math.abs(amount));
  const split = splitMoney(shown, currency);
  return (
    <div className={`big-left num ${negative ? 'neg' : ''}`}>
      {split.head}
      <span className="tail">{split.tail}</span>
    </div>
  );
});

export function DashboardPage() {
  const { snapshot, allCategories, accounts, settings, saveSettings, month, year, currency, navigate, openQuickAdd, goals, recurring } = useApp();
  const [list, setList] = useState<TransactionRecord[]>([]);
  const [habit, setHabit] = useState<number[] | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [forecastDays, setForecastDays] = useState<'30' | '90'>('30');
  const [forecastThreshold, setForecastThreshold] = useState<number>(200);
  const [forecast, setForecast] = useState<CashflowForecastResult | null>(null);
  const [forecastHover, setForecastHover] = useState<number | null>(null);
  const [showCustomize, setShowCustomize] = useState(false);

  const layout = useMemo(() => parseLayout(settings.dashboardLayout), [settings.dashboardLayout]);

  useEffect(() => {
    let alive = true;
    callHost<CashflowForecastResult>('forecast.get', { days: Number(forecastDays), threshold: forecastThreshold })
      .then((res) => alive && setForecast(res))
      .catch(() => alive && setForecast(null));
    return () => {
      alive = false;
    };
  }, [snapshot, recurring, accounts, forecastDays, forecastThreshold]);

  useEffect(() => {
    let alive = true;
    // PERF-02 : un seul appel RPC SQL agrégé remplace 4 appels transactions.list (mois courant + 3 précédents)
    callHost<DashboardDailyData>('dashboard.getDailyData', { year, month })
      .then((res) => {
        if (!alive) return;
        setList(res.transactions ?? []);
        setHabit(res.habitCumulative ?? null);
      })
      .catch(() => {
        if (!alive) return;
        setList([]);
        setHabit(null);
      });
    return () => {
      alive = false;
    };
  }, [snapshot, year, month]);

  const catById = useMemo(() => new Map(allCategories.map((c) => [c.id, c])), [allCategories]);
  const sectionOf = (t: TransactionRecord) => catById.get(t.categoryId)?.section;
  const isExpense = (t: TransactionRecord) => {
    if (t.isInternalTransfer || t.linkedTransactionId) return false;
    const s = sectionOf(t);
    return s === 'fixed' || s === 'variable';
  };

  const now = new Date();
  const isCurrent = year === now.getFullYear() && month === now.getMonth() + 1;
  const isFuture = year * 12 + month > now.getFullYear() * 12 + now.getMonth() + 1;
  const daysInMonth = new Date(year, month, 0).getDate();
  const elapsed = isCurrent ? now.getDate() : isFuture ? 0 : daysInMonth;

  /* ───── Jour par jour ───── */
  const days = useMemo<DayData[]>(() => {
    const arr: DayData[] = Array.from({ length: daysInMonth }, (_, i) => ({ day: i + 1, total: 0, fixed: false, ops: [] }));
    const fixedPart = Array.from({ length: daysInMonth }, () => 0);
    for (const t of list) {
      if (t.isMonthlyBase || !isExpense(t)) continue;
      const d = Number(t.date.slice(8, 10));
      if (!d || d > daysInMonth) continue;
      const cat = catById.get(t.categoryId);
      arr[d - 1].total += t.amount;
      arr[d - 1].ops.push({ label: t.label || cat?.name || '', icon: catIcon(cat), amount: t.amount });
      if (cat?.section === 'fixed') fixedPart[d - 1] += t.amount;
    }
    arr.forEach((d, i) => {
      d.ops.sort((a, b) => b.amount - a.amount);
      d.fixed = fixedPart[i] > d.total / 2;
    });
    return arr;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, daysInMonth, catById]);

  const hasDaily = days.some((d) => d.total > 0);
  const scaleMax = Math.max(1, ...days.filter((d) => !d.fixed).map((d) => d.total));
  const bigThreshold = scaleMax * 0.65;

  const cumul = useMemo(() => {
    let acc = 0;
    return days.map((d) => (acc += d.total));
  }, [days]);

  const lineMax = Math.max(1, ...cumul, ...(habit ?? [0]));
  const xOf = (i: number) => ((i + 0.5) / daysInMonth) * 1000;
  const pathFor = (vals: number[], upTo: number) =>
    vals
      .slice(0, Math.max(1, upTo))
      .map((v, i) => `${i ? 'L' : 'M'}${xOf(i)} ${160 - (v / lineMax) * 150}`)
      .join(' ');
  const shownDays = elapsed || daysInMonth;
  const cumPath = hasDaily ? pathFor(cumul, shownDays) : '';
  const habitPath = habit && habit.length > 0 && hasDaily ? pathFor(habit, Math.min(daysInMonth, habit.length)) : '';
  const vsHabit = habit && habit.length >= elapsed && isCurrent && elapsed > 0 ? cumul[elapsed - 1] - habit[elapsed - 1] : null;

  /* ───── Chiffres du mois ───── */
  const m = snapshot.months[month - 1];
  const prevM = month > 1 ? snapshot.months[month - 2] : null;
  const hasData = m.totalIncome !== 0 || m.totalFixed !== 0 || m.totalVariable !== 0;
  const delta = prevM && hasData && (prevM.totalIncome || prevM.totalFixed || prevM.totalVariable) ? m.netSavings - prevM.netSavings : null;
  const negative = m.netSavings < 0;

  const variableDated = list.filter((t) => !t.isMonthlyBase && !t.isInternalTransfer && !t.linkedTransactionId && sectionOf(t) === 'variable');
  const varTotal = variableDated.reduce((s, t) => s + t.amount, 0);
  const daysWithout =
    elapsed > 0 && variableDated.length > 0
      ? days.slice(0, elapsed).filter((d) => !variableDated.some((t) => Number(t.date.slice(8, 10)) === d.day)).length
      : null;
  const biggest = days.reduce<DayData | null>((b, d) => (!b || d.total > b.total ? d : b), null);

  /* ───── À faire ───── */
  const effectiveCap = (cat: { monthlyBudget: number; rolloverEnabled?: boolean }, cell: { rolloverCarry?: number }) =>
    Math.max(1, cat.monthlyBudget + (cat.rolloverEnabled ? cell.rolloverCarry ?? 0 : 0));

  const overBudgets = snapshot.rows
    .filter((r) => {
      if (r.category.section === 'income' || r.category.monthlyBudget <= 0) return false;
      const c = r.months[month - 1];
      return c.total > effectiveCap(r.category, c);
    })
    .sort((a, b) => {
      const ca = a.months[month - 1];
      const cb = b.months[month - 1];
      return cb.total / effectiveCap(b.category, cb) - ca.total / effectiveCap(a.category, ca);
    });

  const todos: { key: string; icon: string; title: string; sub: string; cta: string; hot?: boolean; run: () => void }[] = [];
  if (overBudgets.length) {
    const top = overBudgets[0];
    const topCap = effectiveCap(top.category, top.months[month - 1]);
    todos.push({
      key: 'over',
      icon: catIcon(top.category),
      title: overBudgets.length > 1 ? `${overBudgets.length} plafonds dépassés` : `${top.category.name} : plafond dépassé`,
      sub: `+${formatMoney(top.months[month - 1].total - topCap, currency)} sur ${formatMoney(topCap, currency, { decimals: 'auto' })}`,
      cta: 'Voir',
      hot: true,
      run: () => navigate('operations', { categoryId: top.category.id }),
    });
  }
  if ((isCurrent || isFuture) && m.totalFixed + m.totalIncome === 0 && prevM && prevM.totalFixed + prevM.totalIncome > 0) {
    todos.push({ key: 'copy', icon: '📋', title: 'Reprendre le mois précédent', sub: 'Revenus et charges fixes en un clic', cta: 'Ouvrir', run: () => navigate('year') });
  }
  if (isCurrent) {
    const lastImport = list.filter((t) => t.source === 'CsvImport').reduce((d, t) => (t.date > d ? t.date : d), '');
    const ageDays = lastImport ? Math.round((now.getTime() - new Date(lastImport + 'T00:00:00').getTime()) / 86400000) : null;
    if (ageDays === null || ageDays > 10)
      todos.push({
        key: 'import',
        icon: '📥',
        title: 'Importer votre relevé',
        sub: lastImport ? `Dernière opération importée le ${formatShortDate(lastImport)}` : 'Aucun relevé importé ce mois-ci',
        cta: 'Importer',
        run: () => navigate('operations', { openImport: true }),
      });
  }
  if (!recurring.length) todos.push({ key: 'rec', icon: '🔁', title: 'Automatiser loyer et salaire', sub: 'Ajoutés seuls chaque mois', cta: 'Créer', run: () => navigate('goals') });
  if (!goals.length) todos.push({ key: 'goal', icon: '🎯', title: 'Créer un objectif d’épargne', sub: 'Vacances, voiture, coussin de sécurité…', cta: 'Créer', run: () => navigate('goals') });
  if (!snapshot.categories.some((c) => c.monthlyBudget > 0))
    todos.push({ key: 'caps', icon: '✉️', title: 'Fixer des plafonds', sub: 'Pour suivre vos enveloppes du mois', cta: 'Fixer', run: () => navigate('rules') });
  const shownTodos = todos.slice(0, 3);

  /* ───── Enveloppes (#06 Rollover inclus) ───── */
  const timeFrac = daysInMonth ? elapsed / daysInMonth : 0;
  const envelopes = snapshot.rows
    .filter((r) => r.category.section !== 'income' && r.category.monthlyBudget > 0 && !r.category.isArchived)
    .map((r) => {
      const cell = r.months[month - 1];
      const spent = cell.total;
      const carry = r.category.rolloverEnabled ? cell.rolloverCarry ?? 0 : 0;
      const capv = Math.max(1, r.category.monthlyBudget + carry);
      const ratio = spent / capv;
      const pace: [string, string] =
        ratio > 1 ? ['Dépassé', 'pill-neg'] : ratio > timeFrac + 0.1 ? ['Serré', 'pill-warn'] : ratio < timeFrac - 0.15 ? ['Large', 'pill-pos'] : ['OK', 'pill-pos'];
      return { cat: r.category, spent, cap: capv, carry, ratio, pace };
    })
    .sort((a, b) => b.ratio - a.ratio);

  /* ───── Répartition du mois (montants du tableau inclus) ───── */
  const topSpend = snapshot.rows
    .filter((r) => r.category.section !== 'income' && r.months[month - 1].total > 0)
    .sort((a, b) => b.months[month - 1].total - a.months[month - 1].total);
  const spentMonth = Math.max(1, topSpend.reduce((s, r) => s + r.months[month - 1].total, 0));

  /* ───── Bas de page ───── */
  const recent = list.filter((t) => !t.isMonthlyBase).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).slice(0, 5);
  const todayIso = isoOf(now);
  const weekIso = isoOf(new Date(now.getTime() + 7 * 86400000));
  const upcoming = recurring
    .filter((r) => r.isActive && r.nextDate && r.nextDate >= todayIso && r.nextDate <= weekIso)
    .sort((a, b) => (a.nextDate ?? '').localeCompare(b.nextDate ?? ''));
  const upcomingSigned = upcoming.reduce((s, r) => s + (catById.get(r.categoryId)?.section === 'income' ? r.amount : -r.amount), 0);
  const signed = (t: TransactionRecord) => (sectionOf(t) === 'income' ? t.amount : -t.amount);

  const heroBlock = (
    <div className="dash-top">
        {/* Le mois */}
        <section className="card" data-tour="dash-hero" style={{ padding: '24px 28px 18px' }}>
          <div className="row" style={{ alignItems: 'flex-end', gap: 40, flexWrap: 'wrap' }}>
            <div>
              <div className="stat-k" style={{ fontSize: 14 }}>{!hasData ? 'Rien de saisi ce mois-ci' : negative ? 'Vous dépassez de' : 'Il vous reste'}</div>
              <AnimatedBalance amount={m.netSavings} currency={currency} negative={negative} />
            </div>
            <div className="row num" style={{ gap: 30, paddingBottom: 6 }}>
              <div>
                <div className="stat-k">Reçu</div>
                <div className="stat-v">{formatMoney(m.totalIncome, currency, { decimals: 'none' })}</div>
              </div>
              <div>
                <div className="stat-k">Dépensé</div>
                <div className="stat-v">{formatMoney(m.totalFixed + m.totalVariable, currency, { decimals: 'none' })}</div>
              </div>
              <div>
                <div className="stat-k">Épargné</div>
                <div className="stat-v">{m.totalIncome > 0 ? `${Math.round(m.savingsRatePct)} %` : '—'}</div>
              </div>
            </div>
            <div className="grow" />
            <div className="num" style={{ textAlign: 'right', paddingBottom: 6, fontSize: 13 }}>
              {delta !== null && Math.abs(delta) >= 1 && (
                <div style={{ fontWeight: 650, color: delta >= 0 ? 'var(--pos)' : 'var(--neg)' }}>
                  {delta >= 0 ? '▲' : '▼'} {formatMoney(Math.abs(delta), currency, { decimals: 'none' })} {delta >= 0 ? 'de mieux' : 'de moins'} qu’en {MONTHS_LONG[month - 2]}
                </div>
              )}
              {vsHabit !== null && Math.abs(vsHabit) >= 1 && (
                <div className="muted" style={{ marginTop: 2 }}>
                  {formatMoney(Math.abs(vsHabit), currency, { decimals: 'none' })} {vsHabit < 0 ? 'sous' : 'au-dessus de'} votre rythme habituel
                </div>
              )}
            </div>
          </div>

          {hasDaily ? (
            <>
              <div className="daychart" onMouseLeave={() => setHover(null)}>
                <svg viewBox="0 0 1000 170" preserveAspectRatio="none" aria-hidden="true">
                  {habitPath && <path d={habitPath} fill="none" stroke="var(--ink-3)" strokeWidth="2" strokeDasharray="5 6" vectorEffect="non-scaling-stroke" />}
                  {cumPath && (
                    <>
                      <path d={`${cumPath} L${xOf(shownDays - 1)} 170 L${xOf(0)} 170 Z`} fill="var(--accent-soft)" />
                      <path d={cumPath} fill="none" stroke="var(--accent-ink)" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                    </>
                  )}
                </svg>
                <div className="daybars" style={{ gridTemplateColumns: `repeat(${daysInMonth}, minmax(0, 1fr))` }}>
                  {days.map((d, i) => {
                    const future = isCurrent ? d.day > elapsed : isFuture;
                    const h = d.fixed ? 120 : Math.max(4, Math.round((Math.min(d.total, scaleMax) / scaleMax) * 118));
                    const cls = future ? 'future' : d.total === 0 ? 'zero' : d.fixed ? 'fixed' : d.total >= bigThreshold ? 'big' : '';
                    return (
                      <button
                        key={d.day}
                        className={`daybar ${cls} ${isCurrent && d.day === elapsed ? 'today' : ''}`}
                        style={{ height: future || d.total === 0 ? 6 : h, animationDelay: `${i * 12}ms` }}
                        aria-label={`${d.day} ${MONTHS_LONG[month - 1]} : ${formatMoney(d.total, currency)}`}
                        onMouseEnter={() => setHover(i)}
                        onFocus={() => setHover(i)}
                        onBlur={() => setHover(null)}
                        onClick={() => navigate('operations')}
                      />
                    );
                  })}
                </div>
                {hover !== null && days[hover].total > 0 && (
                  <div className="daytip num" style={{ left: `clamp(0px, calc(${((hover + 0.5) / daysInMonth) * 100}% - 125px), calc(100% - 250px))`, top: -8 }}>
                    <div style={{ fontWeight: 750, marginBottom: 6 }}>
                      {cap(WEEKDAY.format(new Date(year, month - 1, days[hover].day)))} {days[hover].day} {MONTHS_LONG[month - 1]}, {formatMoney(days[hover].total, currency)}
                    </div>
                    {days[hover].ops.slice(0, 4).map((o, k) => (
                      <div key={k} className="row" style={{ gap: 6 }}>
                        <span>{o.icon}</span>
                        <span className="grow ellipsis">{o.label}</span>
                        <strong style={{ fontWeight: 650 }}>{formatMoney(o.amount, currency)}</strong>
                      </div>
                    ))}
                    {days[hover].ops.length > 4 && <div style={{ opacity: 0.7, marginTop: 2 }}>et {days[hover].ops.length - 4} autre(s)</div>}
                  </div>
                )}
              </div>
              <div className="daylabels num" style={{ gridTemplateColumns: `repeat(${daysInMonth}, minmax(0, 1fr))` }}>
                {days.map((d) => {
                  const dow = new Date(year, month - 1, d.day).getDay();
                  return (
                    <span key={d.day} className={isCurrent && d.day === elapsed ? 'td' : dow === 0 || dow === 6 ? 'we' : ''}>
                      {d.day}
                    </span>
                  );
                })}
              </div>
              <div className="legend">
                <span><span className="dot" style={{ background: 'var(--bar-day)' }} />Dépenses du jour</span>
                <span><span className="dot" style={{ background: 'var(--bar-fixed)' }} />Prélèvements</span>
                <span><span className="dot" style={{ background: 'var(--bar-big)' }} />Grosse journée</span>
                <span><span style={{ width: 14, height: 2, background: 'var(--accent-ink)', display: 'inline-block' }} />Cumul du mois</span>
                {habitPath && <span><span style={{ width: 14, borderTop: '2px dashed var(--ink-3)', display: 'inline-block' }} />Votre rythme habituel</span>}
              </div>
            </>
          ) : (
            <>
              {topSpend.length > 0 && (
                <div style={{ marginTop: 22 }}>
                  <div className="row" style={{ marginBottom: 10, fontSize: 13 }}>
                    <span className="grow muted">Où part l’argent en {MONTHS_LONG[month - 1]}</span>
                    <span className="faint num">{formatMoney(spentMonth, currency, { decimals: 'none' })} dépensés</span>
                  </div>
                  <div style={{ display: 'flex', height: 14, gap: 3, borderRadius: 6, overflow: 'hidden' }} aria-hidden="true">
                    {topSpend.map((r, i) => (
                      <span key={r.category.id} style={{ width: `${(r.months[month - 1].total / spentMonth) * 100}%`, background: SPEND_COLORS[i % SPEND_COLORS.length], transformOrigin: 'left', animation: 'barIn 0.7s cubic-bezier(0.2,0.8,0.2,1) both', animationDelay: `${i * 40}ms` }} />
                    ))}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '10px 24px', marginTop: 16 }}>
                    {topSpend.slice(0, 8).map((r, i) => (
                      <button key={r.category.id} className="row num" style={{ ...rowBtn, gap: 10, fontSize: 14 }} onClick={() => navigate('year')} title="Voir dans l’année">
                        <span className="dot" style={{ background: SPEND_COLORS[i % SPEND_COLORS.length] }} />
                        <span style={{ fontFamily: 'var(--emoji)' }}>{catIcon(r.category)}</span>
                        <span className="grow ellipsis" style={{ fontWeight: 550 }}>{r.category.name}</span>
                        <strong style={{ fontWeight: 700 }}>{formatMoney(r.months[month - 1].total, currency, { decimals: 'none' })}</strong>
                        <span className="faint" style={{ width: 38, textAlign: 'right', fontSize: 12 }}>{Math.round((r.months[month - 1].total / spentMonth) * 100)} %</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="well row" style={{ marginTop: 20, gap: 14, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 22, fontFamily: 'var(--emoji)' }}>📊</span>
                <div className="grow" style={{ fontSize: 13 }}>
                  <strong style={{ fontWeight: 650 }}>Le détail jour par jour apparaîtra ici</strong>
                  <span className="muted"> dès que vous ajouterez des opérations datées (Ctrl K) ou importerez votre relevé.</span>
                </div>
                <button className="btn btn-sm" onClick={() => navigate('operations', { openImport: true })}>Importer un relevé</button>
              </div>
            </>
          )}
        </section>

        {/* À faire */}
        <section className="card stack" style={{ gap: 10 }}>
          <div className="card-head" style={{ marginBottom: 2 }}>
            <h2 className="card-title">À faire</h2>
            <span className="faint" style={{ fontSize: 13 }}>{shownTodos.length ? `${shownTodos.length} point${shownTodos.length > 1 ? 's' : ''}` : ''}</span>
          </div>
          {shownTodos.length === 0 ? (
            <div className="todo">
              <span className="ico sm">✅</span>
              <div className="grow">
                <div className="t">Tout est à jour</div>
                <div className="s">Rien ne demande votre attention.</div>
              </div>
            </div>
          ) : (
            shownTodos.map((t) => (
              <div key={t.key} className={`todo ${t.hot ? 'hot' : ''}`}>
                <span className="ico sm" style={{ background: 'color-mix(in srgb, var(--ink) 8%, transparent)' }}>{t.icon}</span>
                <div className="grow">
                  <div className="t">{t.title}</div>
                  <div className="s num">{t.sub}</div>
                </div>
                <button className="btn btn-ink btn-sm" onClick={t.run}>{t.cta}</button>
              </div>
            ))
          )}
          <div className="divider" style={{ margin: '6px 0' }} />
          <div className="facts num">
            <div>
              <div className="v">{daysWithout ?? '—'}</div>
              <div className="k">jour{daysWithout === 1 ? '' : 's'} sans dépense courante</div>
            </div>
            <div>
              <div className="v">{elapsed > 0 && varTotal > 0 ? formatMoney(varTotal / elapsed, currency, { decimals: 'none' }) : '—'}</div>
              <div className="k">dépensés par jour en moyenne</div>
            </div>
            <div>
              <div className="v">{biggest && biggest.total > 0 ? formatMoney(biggest.total, currency, { decimals: 'none' }) : '—'}</div>
              <div className="k">{biggest && biggest.total > 0 ? `plus grosse journée, le ${biggest.day}` : 'plus grosse journée'}</div>
            </div>
          </div>
        </section>
      </div>
  );

  const forecastEnd = forecast && forecast.days.length > 0 ? forecast.days[forecast.days.length - 1] : null;

  const forecastBlock = (
    <section className="card">
      <div className="row" style={{ gap: 12, marginBottom: 10, flexWrap: 'wrap' }}>
        <div className="grow">
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <h2 className="card-title" style={{ flex: 'none' }}>Prévision de trésorerie</h2>
            {forecastEnd && (
              <span className={`pill num ${forecast?.belowThreshold ? 'pill-neg' : 'pill-pos'}`}>
                {forecast?.belowThreshold ? (
                  <>
                    <TrendingDown size={12} style={{ marginRight: 4 }} />
                    Sous {formatMoney(forecast.threshold, currency, { decimals: 'none' })} le {forecast.minBalanceDate ? formatShortDate(forecast.minBalanceDate) : ''}
                  </>
                ) : (
                  `Dans ${forecastDays} j : ${formatMoney(forecastEnd.projectedBalance, currency, { decimals: 'none' })}`
                )}
              </span>
            )}
          </div>
          <p className="faint num" style={{ fontSize: 12, marginTop: 2 }}>
            Solde actuel + récurrences + échéances N× + rythme moyen ({forecast ? formatMoney(forecast.dailyVariableAverage, currency) : '—'}/j).
          </p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <label className="faint" style={{ fontSize: 12 }}>Alerte sous</label>
          <input
            className="input num"
            style={{ width: 82, height: 32, fontSize: 13 }}
            type="number"
            step="50"
            value={forecastThreshold}
            onChange={(e) => setForecastThreshold(Number(e.target.value) || 0)}
            aria-label="Seuil d'alerte trésorerie"
          />
          <Segmented<'30' | '90'>
            label="Horizon de prévision"
            value={forecastDays}
            onChange={setForecastDays}
            options={[
              { value: '30', label: '30 j' },
              { value: '90', label: '90 j' },
            ]}
          />
        </div>
      </div>

      {forecast && forecast.days.length > 0 ? (
        <ForecastChart
          forecast={forecast}
          currency={currency}
          hover={forecastHover}
          onHover={setForecastHover}
        />
      ) : (
        <p className="faint" style={{ fontSize: 13 }}>Ajoutez vos comptes ou récurrences pour projeter votre solde sur 30 à 90 jours.</p>
      )}
    </section>
  );

  const envelopesBlock = (
      <section data-tour="dash-envelopes">
        <div className="row" style={{ alignItems: 'baseline', gap: 14, marginBottom: 12, flexWrap: 'wrap' }}>
          <h2 className="section-title">Enveloppes</h2>
          {envelopes.length > 0 && elapsed > 0 && elapsed < daysInMonth && (
            <span className="faint" style={{ fontSize: 13 }}>Le trait marque où vous devriez en être aujourd’hui</span>
          )}
          <span className="grow" />
          <button className="link-btn" onClick={() => navigate('rules')}>{envelopes.length ? 'Modifier les plafonds' : 'Fixer des plafonds'}</button>
        </div>
        {envelopes.length === 0 ? (
          <div className="card empty">
            <strong>Pas encore d’enveloppe</strong>
            Donnez un plafond à vos dépenses courantes (courses, sorties…) : chaque enveloppe se vide au fil du mois.
            <button className="btn btn-primary" onClick={() => navigate('rules')}>Fixer des plafonds</button>
          </div>
        ) : (
          <div className="envs">
            {envelopes.map((e, i) => {
              const over = e.spent > e.cap;
              const left = Math.max(0, e.cap - e.spent);
              const fill = over ? 100 : Math.round((left / e.cap) * 100);
              const color = over ? 'var(--neg)' : safeHexColor(e.cat.color, '#4F46E5');
              return (
                <button key={e.cat.id} className="env num" onClick={() => navigate('operations', { categoryId: e.cat.id })} title="Voir les opérations">
                  <span className="liquid" style={{ height: `${fill}%`, background: `color-mix(in srgb, ${color} ${over ? 20 : 17}%, transparent)`, animationDelay: `${i * 60}ms` }} />
                  <span className="surface" style={{ bottom: `${fill}%`, background: color }} />
                  <span className="row" style={{ gap: 8 }}>
                    <span style={{ fontSize: 22 }}>{catIcon(e.cat)}</span>
                    <span className="grow ellipsis" style={{ fontSize: 15, fontWeight: 650 }}>{e.cat.name}</span>
                    <span className={`pill ${e.pace[1]}`}>{e.pace[0]}</span>
                  </span>
                  <span className="grow" />
                  <span className="amt" style={over ? { color: 'var(--neg)' } : undefined}>
                    {over ? `−${formatMoney(e.spent - e.cap, currency, { decimals: 'none' })}` : formatMoney(left, currency, { decimals: 'none' })}
                  </span>
                  <span className="sub">
                    {over
                      ? `${formatMoney(e.spent, currency, { decimals: 'none' })} sur ${formatMoney(e.cap, currency, { decimals: 'none' })}`
                      : `restent sur ${formatMoney(e.cap, currency, { decimals: 'none' })}`}
                    {e.cat.rolloverEnabled && Math.abs(e.carry) >= 1 && (
                      <span style={{ marginLeft: 6, color: e.carry >= 0 ? 'var(--pos)' : 'var(--neg)', fontWeight: 600 }}>
                        ({e.carry >= 0 ? '+' : '−'}{formatMoney(Math.abs(e.carry), currency, { decimals: 'none' })} reportés)
                      </span>
                    )}
                  </span>
                  <span className="pace">
                    <i style={{ width: `${Math.min(100, e.ratio * 100)}%`, background: color }} />
                    {elapsed > 0 && elapsed < daysInMonth && <b style={{ left: `${timeFrac * 100}%` }} />}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>
  );

  const bottomBlock = (
      <div className="dash-bottom">
        <section className="card">
          <div className="card-head">
            <h2 className="card-title">Dernières opérations</h2>
            <button className="link-btn" onClick={() => navigate('operations')}>Tout voir</button>
          </div>
          {recent.length === 0 ? (
            <p className="faint" style={{ fontSize: 14 }}>
              Aucune opération datée ce mois-ci. <button className="link-btn" onClick={() => openQuickAdd()}>Ajouter</button>
            </p>
          ) : (
            recent.map((t) => {
              const cat = catById.get(t.categoryId);
              const v = signed(t);
              return (
                <button key={t.id} className="list-row" style={rowBtn} onClick={() => navigate('operations', { transactionId: t.id })}>
                  <span className="ico sm" style={{ background: sectionWash(cat?.section) }}>{catIcon(cat)}</span>
                  <span className="grow">
                    <span className="row" style={{ gap: 6 }}>
                      <span className="ellipsis" style={{ fontSize: 14, fontWeight: 600 }}>{t.label || cat?.name}</span>
                      {t.source === 'Recurring' && <span className="pill pill-accent" style={{ fontSize: 10, padding: '2px 7px' }}>🔁</span>}
                    </span>
                    <span className="faint" style={{ display: 'block', fontSize: 12 }}>{cat?.name}, {relativeDayLabel(t.date)}</span>
                  </span>
                  <span className="num" style={{ fontSize: 14, fontWeight: 700, color: v > 0 ? 'var(--pos)' : undefined }}>{formatMoney(v, currency, { sign: 'always' })}</span>
                </button>
              );
            })
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <h2 className="card-title">Objectifs</h2>
            <button className="link-btn" onClick={() => navigate('goals')}>{goals.length ? 'Tout voir' : 'Créer'}</button>
          </div>
          {goals.length === 0 ? (
            <p className="faint" style={{ fontSize: 14 }}>Mettez de l’argent de côté pour un projet et suivez votre progression ici.</p>
          ) : (
            <div className="stack" style={{ gap: 14 }}>
              {goals.slice(0, 3).map((g) => {
                const pct = Math.min(100, Math.round((g.saved / g.target) * 100));
                return (
                  <div key={g.id}>
                    <div className="row num" style={{ fontSize: 14, gap: 10 }}>
                      <span style={{ fontSize: 19 }}>{g.icon || '🎯'}</span>
                      <span className="grow ellipsis" style={{ fontWeight: 600 }}>{g.name}</span>
                      <strong style={{ fontWeight: 750 }}>{pct} %</strong>
                    </div>
                    <div className="progress" style={{ height: 6, margin: '8px 0 5px' }}>
                      <span style={{ width: `${pct}%`, background: safeHexColor(g.color, '#4F46E5') }} />
                    </div>
                    <div className="faint num" style={{ fontSize: 12 }}>
                      {formatMoney(g.saved, currency, { decimals: 'auto' })} sur {formatMoney(g.target, currency, { decimals: 'auto' })}
                      {g.targetDate ? `, pour le ${formatShortDate(g.targetDate)}` : ''}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="card">
          <div className="card-head">
            <h2 className="card-title">7 prochains jours</h2>
            {upcoming.length > 0 && (
              <span className="faint num" style={{ fontSize: 13 }}>{formatMoney(upcomingSigned, currency, { sign: 'always', decimals: 'none' })}</span>
            )}
          </div>
          {upcoming.length === 0 ? (
            <p className="faint" style={{ fontSize: 14 }}>
              Rien de prévu.{' '}
              <button className="link-btn" onClick={() => navigate('goals')}>{recurring.length ? 'Voir les récurrences' : 'Automatiser vos prélèvements'}</button>
            </p>
          ) : (
            upcoming.slice(0, 6).map((r) => {
              const cat = catById.get(r.categoryId);
              const d = new Date(r.nextDate + 'T00:00:00');
              const income = cat?.section === 'income';
              return (
                <div key={r.id} className="list-row num" style={{ minHeight: 40 }}>
                  <span className="when">{r.nextDate === todayIso ? 'Auj.' : `${WEEKDAY.format(d)} ${d.getDate()}`}</span>
                  <span style={{ fontSize: 16 }}>{catIcon(cat)}</span>
                  <span className="grow ellipsis" style={{ fontSize: 14, fontWeight: 600 }}>{r.name}</span>
                  <strong style={{ fontSize: 14, fontWeight: 700, color: income ? 'var(--pos)' : undefined }}>
                    {formatMoney(income ? r.amount : -r.amount, currency, { sign: 'always', decimals: 'auto' })}
                  </strong>
                </div>
              );
            })
          )}
        </section>
      </div>
  );

  const blocks: Record<DashBlockId, ReactNode> = {
    hero: heroBlock,
    forecast: forecastBlock,
    envelopes: envelopesBlock,
    bottom: bottomBlock,
  };

  return (
    <div className="page">
      <header className="page-head">
        <div className="grow">
          <MonthHeader />
        </div>
        <button className="search search-btn" data-tour="quick-add" style={{ width: 380, maxWidth: '100%' }} onClick={() => openQuickAdd()}>
          <Search size={17} />
          <span className="grow">Ajouter ou commande (&gt;)…</span>
          <kbd className="kbd">Ctrl K</kbd>
        </button>
        <button className="icon-btn boxed" onClick={() => setShowCustomize(true)} title="Personnaliser la synthèse" aria-label="Personnaliser la synthèse">
          <SlidersHorizontal size={17} />
        </button>
      </header>

      {layout
        .filter((b) => b.visible)
        .map((b) => (
          <div key={b.id}>{blocks[b.id]}</div>
        ))}

      {showCustomize && (
        <CustomizeDashboardModal
          layout={layout}
          onClose={() => setShowCustomize(false)}
          onSave={async (next) => {
            await saveSettings({ dashboardLayout: JSON.stringify(next) });
            setShowCustomize(false);
          }}
        />
      )}
    </div>
  );
}

function ForecastChart({
  forecast,
  currency,
  hover,
  onHover,
}: {
  forecast: CashflowForecastResult;
  currency: string;
  hover: number | null;
  onHover: (idx: number | null) => void;
}) {
  const days = forecast.days;
  const vals = days.map((d) => d.projectedBalance);
  const min = Math.min(...vals, forecast.threshold, forecast.startingBalance) - 20;
  const max = Math.max(...vals, forecast.threshold, forecast.startingBalance) + 20;
  const span = Math.max(1, max - min);
  const W = 960;
  const H = 160;
  const xOf = (i: number) => 12 + (i / Math.max(1, days.length - 1)) * (W - 24);
  const yOf = (v: number) => H - 16 - ((v - min) / span) * (H - 32);
  const line = days.map((d, i) => `${i ? 'L' : 'M'}${xOf(i).toFixed(1)} ${yOf(d.projectedBalance).toFixed(1)}`).join(' ');
  const threshY = yOf(forecast.threshold);
  const endDay = days[days.length - 1];
  const active = hover !== null ? days[hover] : null;

  return (
    <div className="forecast-chart" onMouseLeave={() => onHover(null)}>
      <div className="row num" style={{ gap: 24, marginBottom: 8, fontSize: 13, flexWrap: 'wrap' }}>
        <span>Aujourd’hui : <strong>{formatMoney(forecast.startingBalance, currency, { decimals: 'none' })}</strong></span>
        <span>Point bas : <strong style={{ color: forecast.belowThreshold ? 'var(--neg)' : undefined }}>{formatMoney(forecast.minBalance, currency, { decimals: 'none' })}</strong></span>
        <span>Fin de période : <strong>{formatMoney(endDay.projectedBalance, currency, { decimals: 'none' })}</strong></span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 150, display: 'block' }} aria-label="Courbe de prévision de trésorerie">
        <line x1={12} y1={threshY} x2={W - 12} y2={threshY} stroke="var(--neg)" strokeDasharray="5 5" strokeWidth="1.5" opacity="0.6" />
        <path d={`${line} L${xOf(days.length - 1)} ${H - 12} L${xOf(0)} ${H - 12} Z`} fill={forecast.belowThreshold ? 'color-mix(in srgb, var(--neg) 12%, transparent)' : 'var(--accent-soft)'} />
        <path d={line} fill="none" stroke={forecast.belowThreshold ? 'var(--neg)' : 'var(--accent)'} strokeWidth="2.5" strokeLinejoin="round" />
        {days.map((d, i) => (
          <g key={d.date} onMouseEnter={() => onHover(i)}>
            <rect x={xOf(i) - W / (days.length * 2)} y={0} width={W / days.length} height={H} fill="transparent" />
            {(hover === i || d.events.length > 0) && (
              <circle
                cx={xOf(i)}
                cy={yOf(d.projectedBalance)}
                r={hover === i ? 5 : 3}
                fill={d.projectedBalance < forecast.threshold ? 'var(--neg)' : 'var(--accent)'}
              />
            )}
          </g>
        ))}
      </svg>
      {active && (
        <div className="well row num" style={{ marginTop: 8, gap: 14, fontSize: 13, flexWrap: 'wrap' }}>
          <strong>{formatShortDate(active.date)}</strong>
          <span>Solde projeté : <strong>{formatMoney(active.projectedBalance, currency)}</strong></span>
          <span className="muted">Variation : {formatMoney(active.delta, currency, { sign: 'always' })}</span>
          {active.events.length > 0 && <span className="pill pill-accent">{active.events.slice(0, 3).join(' · ')}</span>}
        </div>
      )}
    </div>
  );
}

function CustomizeDashboardModal({
  layout,
  onClose,
  onSave,
}: {
  layout: DashLayoutItem[];
  onClose: () => void;
  onSave: (next: DashLayoutItem[]) => Promise<void>;
}) {
  const [items, setItems] = useState<DashLayoutItem[]>(layout);

  function move(idx: number, dir: -1 | 1) {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= items.length) return;
    const copy = [...items];
    const [picked] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, picked);
    setItems(copy);
  }

  function toggle(idx: number) {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, visible: !it.visible } : it)));
  }

  return (
    <Modal
      title="Personnaliser la Synthèse"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={() => setItems(DEFAULT_LAYOUT)}>Réinitialiser</button>
          <div className="grow" />
          <button className="btn" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={() => onSave(items)}>Enregistrer</button>
        </>
      }
    >
      <p className="muted" style={{ fontSize: 13, marginBottom: 14 }}>
        Choisissez l’ordre et la visibilité des cartes sur votre écran de Synthèse.
      </p>
      <div className="stack" style={{ gap: 8 }}>
        {items.map((it, idx) => (
          <div key={it.id} className="well row" style={{ gap: 10, opacity: it.visible ? 1 : 0.55 }}>
            <button type="button" className="icon-btn" onClick={() => toggle(idx)} title={it.visible ? 'Masquer' : 'Afficher'} aria-label={it.visible ? 'Masquer' : 'Afficher'}>
              {it.visible ? <Eye size={16} /> : <EyeOff size={16} />}
            </button>
            <span className="grow" style={{ fontWeight: 600, fontSize: 14 }}>{BLOCK_LABELS[it.id]}</span>
            <button type="button" className="icon-btn" disabled={idx === 0} onClick={() => move(idx, -1)} aria-label="Monter">
              <ArrowUp size={15} />
            </button>
            <button type="button" className="icon-btn" disabled={idx === items.length - 1} onClick={() => move(idx, 1)} aria-label="Descendre">
              <ArrowDown size={15} />
            </button>
          </div>
        ))}
      </div>
    </Modal>
  );
}
