import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { ArrowDown, ArrowUp, FileSpreadsheet, Plus, Upload } from 'lucide-react';
import { callHost } from '../api';
import { formatMoney, MONTHS_LONG, MONTHS_SHORT, relativeDayLabel, sectionTone, splitMoney } from '../format';
import { useApp } from '../store';
import type { ExcelImportResult, TransactionRecord } from '../types';
import { MonthRibbon } from './MonthRibbon';
import { initialOf } from './ui';

export function installmentIndex(plan: { startYear: number; startMonth: number; totalMonths: number }, y: number, m: number): number | null {
  const k = y * 12 + m - (plan.startYear * 12 + plan.startMonth) + 1;
  return k >= 1 && k <= plan.totalMonths ? k : null;
}

export function DashboardPage() {
  const { snapshot, month, year, currency, navigate, openQuickAdd, run, replaceAll, toast } = useApp();
  const [recent, setRecent] = useState<TransactionRecord[]>([]);

  useEffect(() => {
    let alive = true;
    callHost<TransactionRecord[]>('transactions.list', { year, month })
      .then((list) => {
        if (!alive) return;
        setRecent(
          list
            .filter((t) => !t.isMonthlyBase)
            .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
            .slice(0, 4)
        );
      })
      .catch(() => alive && setRecent([]));
    return () => {
      alive = false;
    };
  }, [snapshot, year, month]);

  const m = snapshot.months[month - 1];
  const prev = month > 1 ? snapshot.months[month - 2] : null;
  const hasData = m.totalIncome !== 0 || m.totalFixed !== 0 || m.totalVariable !== 0;
  const prevHasData = prev && (prev.totalIncome !== 0 || prev.totalFixed !== 0 || prev.totalVariable !== 0);
  const delta = prevHasData && hasData ? m.netSavings - prev!.netSavings : null;
  const monthName = MONTHS_LONG[month - 1];
  const split = splitMoney(Math.abs(m.netSavings), currency);
  const negative = m.netSavings < 0;

  // Montant par jour restant : uniquement pour le mois en cours.
  const now = new Date();
  const isCurrent = year === now.getFullYear() && month === now.getMonth() + 1;
  const daysLeft = isCurrent ? new Date(year, month, 0).getDate() - now.getDate() + 1 : 0;

  const total = Math.max(m.totalIncome, m.totalFixed + m.totalVariable, 1);
  const pct = (v: number) => `${Math.max(0, (v / total) * 100)}%`;
  const rest = Math.max(0, m.totalIncome - m.totalFixed - m.totalVariable);

  const budgets = useMemo(
    () =>
      snapshot.rows
        .filter((r) => r.category.section !== 'income' && r.category.monthlyBudget > 0 && !r.category.isArchived)
        .map((r) => {
          const spent = r.months[month - 1].total;
          const cap = r.category.monthlyBudget;
          return { cat: r.category, spent, cap, ratio: spent / cap };
        })
        .sort((a, b) => b.ratio - a.ratio),
    [snapshot, month]
  );

  const upcoming = useMemo(() => {
    const ny = month === 12 ? year + 1 : year;
    const nm = month === 12 ? 1 : month + 1;
    const items: { key: string; name: string; detail: string; amount: number }[] = [];
    if (month < 12) {
      for (const r of snapshot.transferRules) {
        if (!r.rule.isActive) continue;
        const v = r.months[nm - 1];
        if (v) items.push({ key: `r${r.rule.id}`, name: r.rule.name, detail: 'Virement calculé', amount: v });
      }
    }
    for (const p of snapshot.installments) {
      const k = installmentIndex(p, ny, nm);
      if (k) items.push({ key: `p${p.id}`, name: p.name, detail: k === p.totalMonths ? `Dernier paiement, ${k} sur ${p.totalMonths}` : `Paiement ${k} sur ${p.totalMonths}`, amount: p.monthlyAmount });
    }
    return { items: items.slice(0, 4), label: MONTHS_SHORT[nm - 1] };
  }, [snapshot, month, year]);

  const catById = useMemo(() => new Map(snapshot.categories.map((c) => [c.id, c])), [snapshot.categories]);

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title grow">Synthèse</h1>
        <MonthRibbon />
      </header>

      <section className="hero" aria-label={`Bilan de ${monthName}`}>
        <div className="grow">
          <div className="muted" style={{ fontSize: 16 }}>
            {!hasData ? `Rien de saisi en ${monthName} pour l’instant` : negative ? `Vous dépassez en ${monthName} de` : `Il vous reste en ${monthName}`}
          </div>
          <div className="hero-amount num" style={negative ? { color: 'var(--neg)' } : undefined}>
            <span className="big">{split.head}</span>
            <span className="small">{split.tail}</span>
          </div>
          <div className="row muted num" style={{ marginTop: 14, fontSize: 14, flexWrap: 'wrap' }}>
            {delta !== null && Math.abs(delta) >= 1 && (
              <span className={`pill ${delta >= 0 ? 'pill-pos' : 'pill-neg'}`}>
                {delta >= 0 ? <ArrowUp size={14} strokeWidth={2.4} /> : <ArrowDown size={14} strokeWidth={2.4} />}
                {formatMoney(Math.abs(delta), currency, { decimals: 'none' })}
              </span>
            )}
            <span>
              {[
                delta !== null && Math.abs(delta) >= 1 ? `${delta >= 0 ? 'de plus' : 'de moins'} qu’en ${MONTHS_LONG[month - 2]}` : '',
                isCurrent && hasData && !negative && daysLeft > 0
                  ? `soit ${formatMoney(m.netSavings / daysLeft, currency, { decimals: 'none' })} par jour jusqu’à la fin du mois`
                  : '',
              ]
                .filter(Boolean)
                .join(', ')}
            </span>
          </div>
        </div>

        {hasData ? (
          <div className="flow">
            <div className="row muted num" style={{ fontSize: 14, alignItems: 'baseline' }}>
              <span className="grow">Revenus du mois</span>
              <strong style={{ fontSize: 18, fontWeight: 600, color: 'var(--ink)' }}>{formatMoney(m.totalIncome, currency)}</strong>
            </div>
            <div className="flow-bar" aria-hidden="true">
              <span style={{ width: pct(m.totalFixed), background: 'var(--accent)' }} />
              <span style={{ width: pct(m.totalVariable), background: 'var(--lilac-bar)' }} />
              {rest > 0 && <span style={{ flex: 1, background: 'var(--pos-bright)' }} />}
            </div>
            <div className="flow-legend num">
              <button onClick={() => navigate('year')} style={legendBtn}>
                <div className="k"><span className="dot" style={{ background: 'var(--accent)' }} />Charges fixes</div>
                <div className="v">{formatMoney(m.totalFixed, currency)}</div>
              </button>
              <button onClick={() => navigate('operations')} style={legendBtn}>
                <div className="k"><span className="dot" style={{ background: 'var(--lilac-bar)' }} />Dépenses courantes</div>
                <div className="v">{formatMoney(m.totalVariable, currency)}</div>
              </button>
              <div>
                <div className="k">
                  <span className="dot" style={{ background: 'var(--pos-bright)' }} />
                  Épargne{m.totalIncome > 0 ? `, ${Math.round(m.savingsRatePct)} %` : ''}
                </div>
                <div className="v" style={negative ? { color: 'var(--neg)' } : undefined}>{formatMoney(m.netSavings, currency)}</div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flow" style={{ gap: 10 }}>
            <button className="btn btn-primary" onClick={() => openQuickAdd()}>
              <Plus size={17} /> Ajouter une dépense ou un revenu
            </button>
            <div className="row">
              <button className="btn grow" onClick={() => navigate('operations', { openImport: true })}>
                <Upload size={16} /> Importer un relevé
              </button>
              <button
                className="btn grow"
                onClick={() =>
                  run(async () => {
                    const res = await callHost<ExcelImportResult>('excel.pickAndImport', { filePath: null, year, replace: false });
                    if (res.cancelled || !res.settings || !res.snapshot) return;
                    replaceAll(res.settings, res.snapshot);
                    toast(`Excel importé : ${res.summary?.entriesImported ?? 0} montants.`);
                  }, 'Import Excel')
                }
              >
                <FileSpreadsheet size={16} /> Importer Excel
              </button>
            </div>
          </div>
        )}
      </section>

      <div className="dash-grid">
        <section className="card">
          <div className="card-head">
            <h2 className="card-title">Budgets du mois</h2>
            <button className="link-btn" onClick={() => navigate('rules')}>
              {budgets.length ? 'Modifier les plafonds' : 'Fixer des plafonds'}
            </button>
          </div>
          {budgets.length === 0 ? (
            <div className="empty">
              <strong>Aucun plafond défini</strong>
              Fixez un montant maximum par catégorie : FinLocal vous prévient avant de le dépasser.
            </div>
          ) : (
            budgets.map((b) => {
              const over = b.spent > b.cap;
              const warn = !over && b.ratio >= 0.85;
              return (
                <div className="budget-row" key={b.cat.id}>
                  <button className="name" onClick={() => navigate('operations', { categoryId: b.cat.id })} title="Voir les opérations">
                    <div style={{ fontSize: 15, fontWeight: 500 }}>{b.cat.name}</div>
                    <div className="num" style={{ fontSize: 13, marginTop: 2, color: over ? 'var(--neg)' : 'var(--ink-3)', fontWeight: over ? 600 : 400 }}>
                      {over ? `Dépassé de ${formatMoney(b.spent - b.cap, currency)}` : `Reste ${formatMoney(b.cap - b.spent, currency)}`}
                    </div>
                  </button>
                  <div className="progress" aria-hidden="true">
                    <span style={{ width: `${Math.min(100, b.ratio * 100)}%`, background: over ? 'var(--neg)' : warn ? 'var(--lilac-bar)' : 'var(--accent)' }} />
                  </div>
                  <div className="num" style={{ textAlign: 'right', fontSize: 15 }}>
                    <strong style={{ fontWeight: 600 }}>{formatMoney(b.spent, currency, { decimals: 'auto' })}</strong>
                    <span className="faint"> / {formatMoney(b.cap, currency, { decimals: 'auto' })}</span>
                  </div>
                </div>
              );
            })
          )}
        </section>

        <div className="stack" style={{ gap: 20 }}>
          <section className="card">
            <div className="card-head">
              <h2 className="card-title">Le mois prochain</h2>
              <button className="link-btn" onClick={() => navigate('rules')}>Échéances</button>
            </div>
            {upcoming.items.length === 0 ? (
              <p className="faint" style={{ fontSize: 14, padding: '6px 0 4px' }}>
                Aucun virement calculé ni paiement en plusieurs fois prévu.
              </p>
            ) : (
              upcoming.items.map((u) => (
                <div className="list-row" key={u.key}>
                  <div className="when">{upcoming.label}</div>
                  <div className="grow">
                    <div style={{ fontSize: 15, fontWeight: 500 }}>{u.name}</div>
                    <div className="faint" style={{ fontSize: 13 }}>{u.detail}</div>
                  </div>
                  <div className="num" style={{ fontSize: 15, fontWeight: 600 }}>{formatMoney(u.amount, currency)}</div>
                </div>
              ))
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <h2 className="card-title">Dernières opérations</h2>
              <button className="link-btn" onClick={() => navigate('operations')}>Toutes les opérations</button>
            </div>
            {recent.length === 0 ? (
              <p className="faint" style={{ fontSize: 14, padding: '6px 0 4px' }}>
                Aucune opération datée ce mois-ci.{' '}
                <button className="link-btn" onClick={() => openQuickAdd()}>Ajouter</button>
              </p>
            ) : (
              recent.map((t) => {
                const cat = catById.get(t.categoryId);
                const income = cat?.section === 'income';
                return (
                  <button
                    key={t.id}
                    className="op-row"
                    style={{ padding: '0 8px', margin: '0 -8px', width: 'calc(100% + 16px)', minHeight: 52 }}
                    onClick={() => navigate('operations', { transactionId: t.id })}
                  >
                    <span className={`avatar ${sectionTone(cat?.section ?? 'variable')}`} style={{ width: 36, height: 36 }}>
                      {initialOf(t.label || cat?.name || '?')}
                    </span>
                    <span className="grow">
                      <span className="label">{t.label || cat?.name}</span>
                      <span className="meta">
                        {cat?.name ?? 'Sans catégorie'}, {relativeDayLabel(t.date)}
                      </span>
                    </span>
                    <span className="amt" style={income ? { color: 'var(--pos)' } : undefined}>
                      {formatMoney(income ? t.amount : -t.amount, currency, { sign: 'always' })}
                    </span>
                  </button>
                );
              })
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

const legendBtn: CSSProperties = { border: 0, background: 'none', padding: 0, textAlign: 'left', color: 'inherit' };
