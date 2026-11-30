import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy, Download, FileSpreadsheet, GripVertical, Plus } from 'lucide-react';
import { callHost } from '../api';
import { capitalize, evalSimpleAmount, formatMoney, MONTHS_LONG, MONTHS_SHORT, sectionColorVar, sectionLabel, toEditable } from '../format';
import { activeMonthCount, lastElapsedMonth, useApp } from '../store';
import type { CategoryRecord, CategorySection, CategoryYearRow, ExcelImportResult, TransactionRecord, YearSnapshot } from '../types';
import { CategoryModal, emptyCategory } from './CategoryModal';
import { catIcon, sectionWash } from '../categories';
import { Select } from './Select';
import { Segmented } from './ui';

type View = 'category' | 'grid';
interface Editing {
  catId: number;
  month: number;
}

const SECTIONS: CategorySection[] = ['income', 'fixed', 'variable'];

export function YearPage() {
  const app = useApp();
  const { snapshot, year, month, setMonth, currency, changeYear, setSnapshot, toast, run, confirm, navigate, replaceAll } = app;
  const [view, setView] = useState<View>(() => (localStorage.getItem('fl.yearView') as View) || 'category');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [catModal, setCatModal] = useState<CategoryRecord | null>(null);
  const [dragCat, setDragCat] = useState<{ id: number; section: CategorySection } | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);
  const [showBudgetDiff, setShowBudgetDiff] = useState(false);

  async function reorderWithinSection(section: CategorySection, draggedId: number, targetId: number) {
    if (draggedId === targetId) return;
    const sec = sections.find((s) => s.section === section);
    if (!sec) return;
    const ids = sec.rows.map((r) => r.category.id);
    const fromIdx = ids.indexOf(draggedId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, draggedId);
    const snap = await run(() => callHost<YearSnapshot>('categories.reorder', { orderedIds: ids, year }), 'Réorganisation');
    if (snap) {
      setSnapshot(snap);
      toast('Ordre des catégories enregistré.');
    }
  }

  async function pasteCellValue(catId: number, mo: number, value: number) {
    const row = snapshot.rows.find((r) => r.category.id === catId);
    if (!row) return;
    const old = row.months[mo - 1].total;
    if (Math.abs(value - old) < 0.005) return;
    const snap = await run(() => callHost<YearSnapshot>('budget.setCell', { categoryId: catId, year, month: mo, amount: value }), 'Collage');
    if (!snap) return;
    setSnapshot(snap);
    toast(`${row.category.name}, ${MONTHS_LONG[mo - 1]} : ${formatMoney(value, currency)}`, {
      action: {
        label: 'Annuler',
        run: async () => {
          const back = await run(() => callHost<YearSnapshot>('budget.setCell', { categoryId: catId, year, month: mo, amount: old }));
          if (back) setSnapshot(back);
        },
      },
    });
  }

  useEffect(() => {
    try {
      localStorage.setItem('fl.yearView', view);
    } catch {
      /* stockage indisponible */
    }
  }, [view]);

  const last = lastElapsedMonth(year);
  const [prevSnap, setPrevSnap] = useState<YearSnapshot | null>(null);
  useEffect(() => {
    let alive = true;
    setPrevSnap(null);
    callHost<YearSnapshot>('budget.getYear', { year: year - 1 })
      .then((s) => alive && setPrevSnap(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [year]);
  const span = Math.max(1, last || 12);
  const sumTo = (vals: number[]) => vals.slice(0, span).reduce((a, b) => a + b, 0);
  const prevHas = prevSnap ? prevSnap.months.some((m) => m.totalIncome || m.totalFixed || m.totalVariable) : false;
  const pctDelta = (cur: number, prev: number) => (prev > 0 ? Math.round(((cur - prev) / prev) * 100) : null);
  const prevRowTotals = useMemo(
    () => new Map(prevSnap?.rows.map((r) => [r.category.id, r.months.slice(0, span).reduce((a, c) => a + c.total, 0)]) ?? []),
    [prevSnap, span]
  );
  const activeCount = activeMonthCount(snapshot.months, last);

  const sections = useMemo(
    () =>
      SECTIONS.map((section) => {
        const rows = snapshot.rows.filter((r) => r.category.section === section && (!r.category.isArchived || r.annualTotal !== 0));
        const monthTotals = Array.from({ length: 12 }, (_, i) => rows.reduce((s, r) => s + r.months[i].total, 0));
        const total = monthTotals.reduce((a, b) => a + b, 0);
        return { section, rows, monthTotals, total };
      }),
    [snapshot]
  );

  const editableOrder = useMemo(() => sections.flatMap((s) => s.rows.map((r) => r.category.id)), [sections]);

  function startEdit(row: CategoryYearRow, mo: number) {
    setEditing({ catId: row.category.id, month: mo });
  }

  async function commit(rawDraft: string, next?: 'down' | 'right' | 'up') {
    if (!editing) return;
    const row = snapshot.rows.find((r) => r.category.id === editing.catId);
    if (!row) return setEditing(null);
    const value = rawDraft.trim() === '' ? 0 : evalSimpleAmount(rawDraft);
    if (value === null) {
      toast('Montant illisible. Exemples acceptés : 42,50 ou 30+12,5', { kind: 'error' });
      return;
    }
    const old = row.months[editing.month - 1].total;
    const target = editing;
    moveEditor(target, next);
    if (Math.abs(value - old) < 0.005) return;
    const snap = await run(
      () => callHost<YearSnapshot>('budget.setCell', { categoryId: target.catId, year, month: target.month, amount: value }),
      'Enregistrement'
    );
    if (!snap) return;
    setSnapshot(snap);
    toast(`${row.category.name}, ${MONTHS_LONG[target.month - 1]} : ${formatMoney(value, currency)}`, {
      action: {
        label: 'Annuler',
        run: async () => {
          const back = await run(() => callHost<YearSnapshot>('budget.setCell', { categoryId: target.catId, year, month: target.month, amount: old }));
          if (back) setSnapshot(back);
        },
      },
    });
  }

  function moveEditor(from: Editing, dir?: 'down' | 'right' | 'up') {
    if (!dir) return setEditing(null);
    if (dir === 'right' && view === 'grid' && from.month < 12) {
      setEditing({ catId: from.catId, month: from.month + 1 });
      return;
    }
    const idx = editableOrder.indexOf(from.catId);
    const nextIdx = dir === 'up' ? idx - 1 : idx + 1;
    const nextId = editableOrder[nextIdx];
    if (nextId === undefined) return setEditing(null);
    setEditing({ catId: nextId, month: from.month });
  }

  async function copyPrevMonth() {
    const fromY = month === 1 ? year - 1 : year;
    const fromM = month === 1 ? 12 : month - 1;
    const ok = await confirm({
      title: `Reprendre ${MONTHS_LONG[fromM - 1]} ?`,
      message: `Les revenus et charges fixes de ${MONTHS_LONG[fromM - 1]} seront recopiés en ${MONTHS_LONG[month - 1]}. Les montants déjà saisis en ${MONTHS_LONG[month - 1]} sont conservés.`,
      confirmLabel: 'Recopier',
    });
    if (!ok) return;
    const res = await run(
      () => callHost<{ copied: number; snapshot: YearSnapshot }>('budget.copyMonth', { fromYear: fromY, fromMonth: fromM, toYear: year, toMonth: month, overwrite: false }),
      'Copie du mois'
    );
    if (!res) return;
    if (res.snapshot.year === year) setSnapshot(res.snapshot);
    toast(res.copied > 0 ? `${res.copied} montant(s) repris de ${MONTHS_LONG[fromM - 1]}.` : 'Rien à recopier : tout était déjà rempli.', { kind: res.copied > 0 ? 'success' : 'info' });
  }

  async function importExcel() {
    const res = await run(() => callHost<ExcelImportResult>('excel.pickAndImport', { useDesktopBudget: false, year, replace: false }), 'Import Excel');
    if (!res || res.cancelled || !res.settings || !res.snapshot) return;
    replaceAll(res.settings, res.snapshot);
    const s = res.summary;
    toast(`Excel importé : ${s?.categoriesCreated ?? 0} catégorie(s), ${s?.entriesImported ?? 0} montant(s).`);
  }

  async function exportExcel() {
    const res = await run(() => callHost<{ cancelled: boolean; path?: string }>('excel.export', { year }), 'Export Excel');
    if (res && !res.cancelled) toast(`Exporté : ${res.path}`);
  }

  const savedSoFar = snapshot.months.slice(0, span).reduce((s, m) => s + m.netSavings, 0);
  const netMax = Math.max(1, ...snapshot.months.map((m) => Math.abs(m.netSavings)));

  return (
    <div className="page">
      <header className="page-head">
        <div className="row" style={{ gap: 4 }}>
          <button className="icon-btn" onClick={() => changeYear(year - 1, 12)} aria-label="Année précédente">
            <ChevronLeft size={18} />
          </button>
          <h1 className="page-title num">Année {year}</h1>
          <button className="icon-btn" onClick={() => changeYear(year + 1, 1)} aria-label="Année suivante">
            <ChevronRight size={18} />
          </button>
        </div>
        <div className="grow" />
        <div style={{ width: 170 }}>
          <Select<number>
            ariaLabel="Mois affiché"
            value={month}
            onChange={setMonth}
            minPopWidth={200}
            options={MONTHS_LONG.map((mo, i) => ({ value: i + 1, label: capitalize(mo), icon: '📅' }))}
          />
        </div>
        <Segmented<View>
          label="Affichage"
          value={view}
          onChange={(v) => {
            setEditing(null);
            setView(v);
          }}
          options={[
            { value: 'category', label: 'Par catégorie' },
            { value: 'grid', label: 'Grille de 12 mois' },
          ]}
        />
        <button className="btn" onClick={copyPrevMonth} title="Recopier les revenus et charges fixes du mois précédent">
          <Copy size={16} /> Reprendre le mois précédent
        </button>
        <button className="icon-btn boxed" onClick={importExcel} title="Importer un classeur Excel" aria-label="Importer un classeur Excel">
          <FileSpreadsheet size={18} />
        </button>
        <button className="icon-btn boxed" onClick={exportExcel} title="Exporter vers Excel" aria-label="Exporter vers Excel">
          <Download size={18} />
        </button>
      </header>

      <div className="kpis num">
        {(() => {
          const inc = sumTo(snapshot.months.map((m) => m.totalIncome));
          const exp = sumTo(snapshot.months.map((m) => m.totalFixed + m.totalVariable));
          const pInc = prevSnap ? sumTo(prevSnap.months.map((m) => m.totalIncome)) : 0;
          const pExp = prevSnap ? sumTo(prevSnap.months.map((m) => m.totalFixed + m.totalVariable)) : 0;
          const dInc = prevHas ? pctDelta(inc, pInc) : null;
          const dExp = prevHas ? pctDelta(exp, pExp) : null;
          const rate = inc > 0 ? Math.round((savedSoFar / inc) * 100) : null;
          const sparkPath = (vals: number[]) => {
            const v = vals.slice(0, span);
            if (v.length < 2) return '';
            const max = Math.max(...v), min = Math.min(...v);
            return v.map((x, i) => `${i ? 'L' : 'M'}${Math.round((i / (v.length - 1)) * 146 + 2)} ${Math.round(50 - ((x - min) / (max - min || 1)) * 44)}`).join(' ');
          };
          let acc = 0;
          const cumNet = snapshot.months.map((m) => (acc += m.netSavings));
          const periodTxt = year === new Date().getFullYear() ? 'depuis janvier' : `en ${year}`;
          return (
            <>
              <div className="kpi">
                <div className="k">💰 Revenus {periodTxt}</div>
                <div className="v">{formatMoney(inc, currency, { decimals: 'none' })}</div>
                <div className="d" style={{ color: dInc === null ? undefined : dInc >= 0 ? 'var(--pos)' : 'var(--neg)' }}>
                  {dInc === null ? 'Pas de comparaison possible' : `${dInc >= 0 ? '▲' : '▼'} ${Math.abs(dInc)} % par rapport à ${year - 1}`}
                </div>
                <svg width="150" height="56" viewBox="0 0 150 56" aria-hidden="true"><path d={sparkPath(snapshot.months.map((m) => m.totalIncome))} fill="none" stroke="var(--sec-income)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </div>
              <div className="kpi">
                <div className="k">💸 Dépenses {periodTxt}</div>
                <div className="v">{formatMoney(exp, currency, { decimals: 'none' })}</div>
                <div className="d" style={{ color: dExp === null ? undefined : dExp <= 0 ? 'var(--pos)' : 'var(--neg)' }}>
                  {dExp === null ? 'Pas de comparaison possible' : `${dExp >= 0 ? '▲' : '▼'} ${Math.abs(dExp)} % par rapport à ${year - 1}`}
                </div>
                <svg width="150" height="56" viewBox="0 0 150 56" aria-hidden="true"><path d={sparkPath(snapshot.months.map((m) => m.totalFixed + m.totalVariable))} fill="none" stroke="var(--sec-variable)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </div>
              <div className="kpi feature">
                <div className="k">🐷 Épargné {periodTxt}</div>
                <div className="v">{formatMoney(savedSoFar, currency, { decimals: 'none' })}</div>
                <div className="d">{rate === null ? '—' : `${rate} % de vos revenus`}</div>
                <svg width="150" height="56" viewBox="0 0 150 56" aria-hidden="true"><path d={sparkPath(cumNet)} fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </div>
            </>
          );
        })()}
      </div>

      <div data-tour="year-board" className="stack" style={{ gap: 20 }}>
      {view === 'category' ? (
        <>
          {sections.map((sec) => (
            <section className="card" style={{ padding: '6px 26px 10px' }} key={sec.section}>
              <div className="year-grid year-head num">
                <h2 className="row" style={{ gap: 8 }}>
                  <span className="sec-pill" style={{ background: `color-mix(in srgb, ${sectionColorVar(sec.section)} 16%, transparent)`, color: sectionColorVar(sec.section) }}>
                    {sectionLabel(sec.section)}
                  </span>
                  <button className="icon-btn" style={{ width: 32, height: 32 }} aria-label={`Ajouter une catégorie dans ${sectionLabel(sec.section)}`} title="Ajouter une catégorie" onClick={() => setCatModal(emptyCategory(sec.section))}>
                    <Plus size={16} />
                  </button>
                </h2>
                <div className="faint hide-mid" style={{ fontSize: 13 }}>Sur 12 mois</div>
                <HeadStat label={capitalize(MONTHS_LONG[month - 1])} value={formatMoney(sec.monthTotals[month - 1], currency)} strong />
                <HeadStat label="Moyenne par mois" value={formatMoney(sec.total / activeCount, currency)} />
                <HeadStat label={`Total ${year}`} value={formatMoney(sec.total, currency)} className="hide-mid" />
                <div className="faint hide-narrow hide-mid" style={{ fontSize: 12, textAlign: 'right' }}>vs {year - 1}</div>
              </div>

              {sec.rows.length === 0 && (
                <p className="faint" style={{ fontSize: 14, padding: '16px 0' }}>
                  Aucune catégorie.{' '}
                  <button className="link-btn" onClick={() => setCatModal(emptyCategory(sec.section))}>Ajouter une catégorie</button>
                </p>
              )}

              {sec.rows.map((row) => (
                <CategoryRow
                  key={row.category.id}
                  row={row}
                  month={month}
                  last={last}
                  activeCount={activeCount}
                  editing={editing?.catId === row.category.id && editing.month === month}
                  onEdit={() => startEdit(row, month)}
                  onCommit={commit}
                  onCancel={() => setEditing(null)}
                  onPickMonth={setMonth}
                  onOpenCategory={() => setCatModal(row.category)}
                  onSeeOps={() => navigate('operations', { categoryId: row.category.id, month })}
                  delta={prevHas && prevRowTotals.has(row.category.id) ? pctDelta(sumTo(row.months.map((c) => c.total)), prevRowTotals.get(row.category.id)!) : null}
                  dragOver={dragOverId === row.category.id}
                  onDragStart={() => setDragCat({ id: row.category.id, section: sec.section })}
                  onDragOver={(e) => {
                    if (dragCat && dragCat.section === sec.section && dragCat.id !== row.category.id) {
                      e.preventDefault();
                      setDragOverId(row.category.id);
                    }
                  }}
                  onDragLeave={() => setDragOverId((id) => (id === row.category.id ? null : id))}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverId(null);
                    if (dragCat && dragCat.section === sec.section) {
                      reorderWithinSection(sec.section, dragCat.id, row.category.id);
                    }
                    setDragCat(null);
                  }}
                  onDragEnd={() => {
                    setDragCat(null);
                    setDragOverId(null);
                  }}
                />
              ))}
            </section>
          ))}

          {snapshot.transferRules.length > 0 && (
            <section className="card" style={{ padding: '6px 26px 10px' }}>
              <div className="year-grid year-head num">
                <h2 className="row" style={{ gap: 8 }}>
                  <span className="sec-pill" style={{ background: 'var(--panel-2)', color: 'var(--ink-2)' }}>Virements calculés</span>
                </h2>
                <div className="hide-mid" />
                <div />
                <div />
                <div className="hide-mid" />
                <div className="hide-narrow hide-mid" />
              </div>
              {snapshot.transferRules.map((r) => {
                const max = Math.max(1, ...r.months.map(Math.abs));
                return (
                  <div className="year-grid year-row num" key={r.rule.id} style={{ opacity: r.rule.isActive ? 1 : 0.55 }}>
                    <div className="name">
                      <button className="link-btn" style={{ color: 'var(--ink)', fontSize: 15 }} onClick={() => navigate('rules')}>{r.rule.name}</button>
                    </div>
                    <Spark values={r.months} max={max} month={month} last={last} color="var(--ink-3)" onPick={setMonth} />
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: 15, fontWeight: 600 }}>{formatMoney(r.months[month - 1], currency)}</div>
                      <div className="faint" style={{ fontSize: 12 }}>{r.rule.isActive ? 'Calculé par une règle' : 'Règle en pause'}</div>
                    </div>
                    <div className="muted" style={{ textAlign: 'right' }}>{formatMoney(r.annualTotal / activeCount, currency)}</div>
                    <div className="muted hide-mid" style={{ textAlign: 'right' }}>{formatMoney(r.annualTotal, currency)}</div>
                    <div className="hide-narrow hide-mid" />
                  </div>
                );
              })}
            </section>
          )}

          <section className="net-card">
            <div className="year-grid num" style={{ minHeight: 76 }}>
              <h2 style={{ fontFamily: 'var(--display)', fontSize: 20, fontWeight: 700 }}>Épargne du mois</h2>
              <div className="spark hide-mid" aria-hidden="true" style={{ height: 30 }}>
                {snapshot.months.map((m, i) => (
                  <span
                    key={i}
                    style={{
                      height: Math.max(3, Math.round((Math.abs(m.netSavings) / netMax) * 30)),
                      background: i + 1 === month ? '#fff' : undefined,
                    }}
                  />
                ))}
              </div>
              <div style={{ textAlign: 'right', fontSize: 22, fontWeight: 600, letterSpacing: '-0.02em' }}>
                {formatMoney(snapshot.months[month - 1].netSavings, currency)}
              </div>
              <div style={{ textAlign: 'right', opacity: 0.75 }}>{formatMoney(snapshot.annual.netSavings / activeCount, currency)}</div>
              <div className="hide-mid" style={{ textAlign: 'right', opacity: 0.75 }}>{formatMoney(snapshot.annual.netSavings, currency)}</div>
              <div className="hide-narrow hide-mid" />
            </div>
          </section>
        </>
      ) : (
        <FullGrid
          sections={sections}
          month={month}
          editing={editing}
          showBudgetDiff={showBudgetDiff}
          onToggleBudgetDiff={() => setShowBudgetDiff((v) => !v)}
          onEdit={startEdit}
          onCommit={commit}
          onCancel={() => setEditing(null)}
          onPickMonth={setMonth}
          onOpenCategory={(c) => setCatModal(c)}
          onPasteCell={pasteCellValue}
          onReorder={reorderWithinSection}
        />
      )}
      </div>

      {catModal && <CategoryModal initial={catModal} onClose={() => setCatModal(null)} />}
    </div>
  );
}

function HeadStat({ label, value, strong, className }: { label: string; value: string; strong?: boolean; className?: string }) {
  return (
    <div className={className} style={{ textAlign: 'right' }}>
      <div className="faint" style={{ fontSize: 12 }}>{label}</div>
      <div style={strong ? { fontSize: 17, fontWeight: 600 } : { fontSize: 15, fontWeight: 500, color: 'var(--ink-2)' }}>{value}</div>
    </div>
  );
}

function Spark({ values, max, month, last, color, onPick }: { values: number[]; max: number; month: number; last: number; color: string; onPick: (m: number) => void }) {
  return (
    <div className="spark hide-mid">
      {values.map((v, i) => {
        const future = i + 1 > last && v === 0;
        return (
          <button
            key={i}
            className={future ? 'future' : ''}
            tabIndex={-1}
            title={`${capitalize(MONTHS_SHORT[i])} : ${v.toLocaleString('fr-FR', { maximumFractionDigits: 2 })}`}
            aria-label={`Voir ${MONTHS_LONG[i]}`}
            onClick={() => onPick(i + 1)}
            style={{
              height: future ? 3 : Math.max(3, Math.round((Math.abs(v) / max) * 26)),
              background: !future && i + 1 === month ? color : undefined,
            }}
          />
        );
      })}
    </div>
  );
}

interface RowProps {
  row: CategoryYearRow;
  month: number;
  last: number;
  activeCount: number;
  editing: boolean;
  onEdit: () => void;
  onCommit: (draft: string, next?: 'down' | 'right' | 'up') => void;
  onCancel: () => void;
  onPickMonth: (m: number) => void;
  onOpenCategory: () => void;
  onSeeOps: () => void;
  delta: number | null;
  dragOver: boolean;
  onDragStart: () => void;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent) => void;
  onDragEnd: () => void;
}

function CategoryRow({
  row,
  month,
  last,
  activeCount,
  editing,
  onEdit,
  onCommit,
  onCancel,
  onPickMonth,
  onOpenCategory,
  onSeeOps,
  delta,
  dragOver,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
}: RowProps) {
  const { currency } = useApp();
  const cell = row.months[month - 1];
  const max = Math.max(1, ...row.months.map((c) => Math.abs(c.total)));
  const cat = row.category;
  const effectiveBudget = cat.monthlyBudget + (cat.rolloverEnabled ? cell.rolloverCarry ?? 0 : 0);
  const over = cat.section !== 'income' && cat.monthlyBudget > 0 && cell.total > effectiveBudget;

  return (
    <div
      className={`year-grid year-row num ${dragOver ? 'drag-over' : ''}`}
      draggable={!editing}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
    >
      <div className="name">
        <span className="drag-handle" title="Glisser pour réordonner">
          <GripVertical size={14} />
        </span>
        <span className="ico sm" style={{ background: sectionWash(cat.section) }}>{catIcon(cat)}</span>
        <button onClick={onOpenCategory} title="Modifier la catégorie">{cat.name}</button>
      </div>
      <Spark values={row.months.map((c) => c.total)} max={max} month={month} last={last} color={sectionColorVar(cat.section)} onPick={onPickMonth} />
      <div style={{ position: 'relative', display: 'flex', justifyContent: 'flex-end' }}>
        {editing ? (
          <CellEditor
            key={`${row.category.id}-${month}`}
            row={row}
            month={month}
            onCommit={onCommit}
            onCancel={onCancel}
            onSeeOps={onSeeOps}
          />
        ) : (
          <button className="cell-btn" onClick={onEdit} title="Cliquer pour saisir le montant">
            <div style={{ fontSize: 15, fontWeight: 600, color: over ? 'var(--neg)' : cell.total === 0 ? 'var(--ink-3)' : undefined }}>
              {cell.total === 0 ? '—' : formatMoney(cell.total, currency)}
            </div>
            <div className="faint" style={{ fontSize: 12 }}>
              {cell.hasDetailedTransactions
                ? `${cell.transactionCount} opération${cell.transactionCount > 1 ? 's' : ''}`
                : cell.total !== 0
                  ? 'Montant libre'
                  : 'Saisir'}
            </div>
          </button>
        )}
      </div>
      <div className="muted" style={{ textAlign: 'right' }}>{formatMoney(row.annualTotal / activeCount, currency)}</div>
      <div className="muted hide-mid" style={{ textAlign: 'right' }}>{formatMoney(row.annualTotal, currency)}</div>
      <div className="hide-narrow hide-mid" style={{ textAlign: 'right' }}>
        {delta === null || !Number.isFinite(delta) ? (
          <span className="faint">—</span>
        ) : (
          <span className={`pill ${delta === 0 ? 'pill-neutral' : (cat.section === 'income' ? delta > 0 : delta < 0) ? 'pill-pos' : 'pill-neg'}`}>
            {delta > 0 ? '+' : delta < 0 ? '−' : ''}{Math.abs(delta)} %
          </span>
        )}
      </div>
    </div>
  );
}

/** PERF-04 : draft est désormais local dans CellEditor, évitant de re-render toute la grille à chaque touche. */
function CellEditor({
  row,
  month,
  onCommit,
  onCancel,
  onSeeOps,
  compact,
}: {
  row: CategoryYearRow;
  month: number;
  onCommit: (draft: string, next?: 'down' | 'right' | 'up') => void;
  onCancel: () => void;
  onSeeOps?: () => void;
  compact?: boolean;
}) {
  const { year, currency } = useApp();
  const cell = row.months[month - 1];
  const [draft, setDraft] = useState(() => toEditable(cell.total));
  const ref = useRef<HTMLInputElement>(null);
  const [dated, setDated] = useState<{ count: number; sum: number } | null>(null);
  const committed = useRef(false);

  useEffect(() => {
    setDraft(toEditable(cell.total));
    committed.current = false;
    ref.current?.focus();
    ref.current?.select();
  }, [row.category.id, month, cell.total]);

  useEffect(() => {
    setDated(null);
    if (!cell.hasDetailedTransactions) return;
    let alive = true;
    callHost<TransactionRecord[]>('transactions.list', { year, month, categoryId: row.category.id })
      .then((list) => {
        if (!alive) return;
        const d = list.filter((t) => !t.isMonthlyBase && !t.isInternalTransfer && !t.linkedTransactionId);
        setDated({ count: d.length, sum: d.reduce((s, t) => s + t.amount, 0) });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [cell.hasDetailedTransactions, row.category.id, year, month]);

  const preview = evalSimpleAmount(draft);
  const showCalc = /[+\-*×]/.test(draft.replace(/^-/, '')) && preview !== null;

  return (
    <>
      <input
        ref={ref}
        className={compact ? 'gcell' : 'cell-input'}
        inputMode="decimal"
        aria-label={`${row.category.name}, ${MONTHS_LONG[month - 1]}`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            committed.current = true;
            onCommit(draft, e.shiftKey ? 'up' : 'down');
          } else if (e.key === 'Tab') {
            e.preventDefault();
            committed.current = true;
            onCommit(draft, compact ? 'right' : e.shiftKey ? 'up' : 'down');
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            committed.current = true;
            onCancel();
          }
        }}
        onBlur={(e) => {
          if (committed.current) return;
          if ((e.relatedTarget as HTMLElement | null)?.closest('.popover')) return;
          onCommit(draft);
        }}
      />
      {(dated || showCalc) && (
        <div className="popover" role="note">
          {showCalc && (
            <div className="row num" style={{ fontWeight: 600, fontSize: 14 }}>
              <span className="grow">Résultat</span>
              {formatMoney(preview!, currency)}
            </div>
          )}
          {dated && (
            <div style={showCalc ? { marginTop: 10 } : undefined}>
              <div style={{ fontWeight: 600, fontSize: 14 }}>
                {row.category.name} en {MONTHS_LONG[month - 1]}
              </div>
              <div className="row num" style={{ marginTop: 8 }}>
                <span className="grow" style={{ opacity: 0.8 }}>{dated.count} opération{dated.count > 1 ? 's' : ''} datée{dated.count > 1 ? 's' : ''}</span>
                {formatMoney(dated.sum, currency)}
              </div>
              <div className="row num">
                <span className="grow" style={{ opacity: 0.8 }}>Montant libre</span>
                {formatMoney(cell.total - dated.sum, currency)}
              </div>
              <div className="sep">Changer ce total modifie seulement le montant libre. Vos opérations restent intactes.</div>
              <div className="row" style={{ marginTop: 12, gap: 8 }}>
                {onSeeOps && (
                  <button className="pbtn grow" onMouseDown={(e) => e.preventDefault()} onClick={() => { committed.current = true; onCancel(); onSeeOps(); }}>
                    Voir les opérations
                  </button>
                )}
                <button className="pbtn solid" onMouseDown={(e) => e.preventDefault()} onClick={() => { committed.current = true; onCommit(draft); }}>
                  Valider
                </button>
              </div>
            </div>
          )}
          {!dated && <div className="sep" style={{ fontSize: 12 }}>Entrée pour valider, Échap pour annuler.</div>}
        </div>
      )}
    </>
  );
}

function FullGrid({
  sections,
  month,
  editing,
  showBudgetDiff,
  onToggleBudgetDiff,
  onEdit,
  onCommit,
  onCancel,
  onPickMonth,
  onOpenCategory,
  onPasteCell,
  onReorder,
}: {
  sections: { section: CategorySection; rows: CategoryYearRow[]; monthTotals: number[]; total: number }[];
  month: number;
  editing: Editing | null;
  showBudgetDiff: boolean;
  onToggleBudgetDiff: () => void;
  onEdit: (row: CategoryYearRow, mo: number) => void;
  onCommit: (draft: string, next?: 'down' | 'right' | 'up') => void;
  onCancel: () => void;
  onPickMonth: (m: number) => void;
  onOpenCategory: (c: CategoryRecord) => void;
  onPasteCell: (catId: number, mo: number, value: number) => Promise<void>;
  onReorder: (section: CategorySection, draggedId: number, targetId: number) => Promise<void>;
}) {
  const { snapshot, currency, toast } = useApp();
  const [copiedVal, setCopiedVal] = useState<number | null>(null);
  const [dragRow, setDragRow] = useState<{ id: number; section: CategorySection } | null>(null);
  const [dragTarget, setDragTarget] = useState<number | null>(null);
  const gridRef = useRef<HTMLTableElement>(null);
  const flatCatIds = useMemo(() => sections.flatMap((s) => s.rows.map((r) => r.category.id)), [sections]);
  const fmt = (v: number) => (v === 0 ? '—' : formatMoney(v, currency, { decimals: 'auto' }));

  function focusCell(catId: number, mo: number) {
    const btn = gridRef.current?.querySelector<HTMLButtonElement>(`button[data-cell="${catId}-${mo}"]`);
    btn?.focus();
    btn?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function handleCellKeyDown(e: React.KeyboardEvent, row: CategoryYearRow, mo: number) {
    const val = row.months[mo - 1].total;
    if (e.key === 'ArrowRight' && mo < 12) {
      e.preventDefault();
      focusCell(row.category.id, mo + 1);
      return;
    }
    if (e.key === 'ArrowLeft' && mo > 1) {
      e.preventDefault();
      focusCell(row.category.id, mo - 1);
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const idx = flatCatIds.indexOf(row.category.id);
      const nextId = flatCatIds[e.key === 'ArrowDown' ? idx + 1 : idx - 1];
      if (nextId !== undefined) focusCell(nextId, mo);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      setCopiedVal(val);
      navigator.clipboard?.writeText(String(val)).catch(() => undefined);
      toast(`Copié : ${formatMoney(val, currency)}`, { duration: 1800 });
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      if (copiedVal !== null) {
        onPasteCell(row.category.id, mo, copiedVal);
      } else {
        navigator.clipboard?.readText().then((txt) => {
          const parsed = evalSimpleAmount(txt);
          if (parsed !== null) onPasteCell(row.category.id, mo, parsed);
        }).catch(() => undefined);
      }
    }
  }

  return (
    <section className="card" style={{ padding: '12px 18px 16px', overflowX: 'auto' }}>
      <div className="row" style={{ marginBottom: 10, gap: 10, flexWrap: 'wrap' }}>
        <span className="faint" style={{ fontSize: 12 }}>
          Flèches ←↑↓→ pour naviguer · Entrée pour éditer · Ctrl+C / Ctrl+V · Glisser-déposer pour réordonner.
        </span>
        <div className="grow" />
        <label className="row" style={{ gap: 8, fontSize: 13, cursor: 'pointer', fontWeight: 550 }}>
          <input type="checkbox" checked={showBudgetDiff} onChange={onToggleBudgetDiff} style={{ accentColor: 'var(--accent)' }} />
          <span>Afficher les écarts vs plafonds</span>
        </label>
      </div>
      <table className="full-grid" ref={gridRef}>
        <thead>
          <tr>
            <th className="sticky-col" style={{ minWidth: 190 }}>Catégorie</th>
            {MONTHS_SHORT.map((m, i) => (
              <th key={m} className={i + 1 === month ? 'cur' : ''}>
                <button className="link-btn" style={{ color: 'inherit', fontSize: 12, fontWeight: 600 }} onClick={() => onPickMonth(i + 1)}>
                  {capitalize(m)}
                </button>
              </th>
            ))}
            <th className="sticky-end">Total</th>
          </tr>
        </thead>
        <tbody>
          {sections.map((sec) => (
            <Fragment key={sec.section}>
              <tr>
                <td colSpan={14} style={{ paddingTop: 12, height: 38, fontWeight: 600, fontSize: 13.5 }}>
                  <span className="row" style={{ gap: 8 }}>
                    <span className="dot" style={{ background: sectionColorVar(sec.section) }} />
                    {sectionLabel(sec.section)}
                  </span>
                </td>
              </tr>
              {sec.rows.map((row) => (
                <tr
                  key={row.category.id}
                  className={dragTarget === row.category.id ? 'drag-over' : undefined}
                  draggable
                  onDragStart={() => setDragRow({ id: row.category.id, section: sec.section })}
                  onDragOver={(e) => {
                    if (dragRow && dragRow.section === sec.section && dragRow.id !== row.category.id) {
                      e.preventDefault();
                      setDragTarget(row.category.id);
                    }
                  }}
                  onDragLeave={() => setDragTarget((t) => (t === row.category.id ? null : t))}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragTarget(null);
                    if (dragRow && dragRow.section === sec.section) {
                      onReorder(sec.section, dragRow.id, row.category.id);
                    }
                    setDragRow(null);
                  }}
                  onDragEnd={() => {
                    setDragRow(null);
                    setDragTarget(null);
                  }}
                >
                  <td className="sticky-col" style={{ fontWeight: 500 }}>
                    <span className="row" style={{ gap: 6 }}>
                      <GripVertical size={13} className="faint" style={{ cursor: 'grab', flexShrink: 0 }} />
                      <button
                        className="link-btn ellipsis"
                        style={{ color: 'var(--ink)', fontWeight: 550, fontSize: 13.5, textAlign: 'left' }}
                        onClick={() => onOpenCategory(row.category)}
                        title="Modifier la catégorie"
                      >
                        {row.category.name}
                      </button>
                    </span>
                  </td>
                  {row.months.map((c, i) => {
                    const isEd = editing?.catId === row.category.id && editing.month === i + 1;
                    const budget = row.category.monthlyBudget + (row.category.rolloverEnabled ? c.rolloverCarry ?? 0 : 0);
                    const hasBudget = row.category.section !== 'income' && row.category.monthlyBudget > 0;
                    const diff = budget - c.total;
                    return (
                      <td key={i} className={i + 1 === month ? 'cur' : ''} style={{ position: 'relative' }}>
                        {isEd ? (
                          <CellEditor key={`${row.category.id}-${i + 1}`} row={row} month={i + 1} onCommit={onCommit} onCancel={onCancel} compact />
                        ) : (
                          <button
                            className="gcell"
                            data-cell={`${row.category.id}-${i + 1}`}
                            onClick={() => onEdit(row, i + 1)}
                            onKeyDown={(e) => handleCellKeyDown(e, row, i + 1)}
                            style={c.total === 0 ? { color: 'var(--ink-3)' } : undefined}
                            title={hasBudget ? `Plafond : ${formatMoney(budget, currency)}` : undefined}
                          >
                            <div>
                              {fmt(c.total)}
                              {c.hasDetailedTransactions && <span aria-hidden="true" style={{ display: 'inline-block', width: 5, height: 5, borderRadius: '50%', background: 'var(--accent)', marginLeft: 4, verticalAlign: 'middle' }} />}
                            </div>
                            {showBudgetDiff && hasBudget && c.total > 0 && (
                              <div style={{ fontSize: 10, fontWeight: 650, color: diff >= 0 ? 'var(--pos)' : 'var(--neg)' }}>
                                {diff >= 0 ? `+${formatMoney(diff, currency, { decimals: 'none' })}` : `−${formatMoney(Math.abs(diff), currency, { decimals: 'none' })}`}
                              </div>
                            )}
                          </button>
                        )}
                      </td>
                    );
                  })}
                  <td className="sticky-end" style={{ fontWeight: 650 }}>{fmt(row.annualTotal)}</td>
                </tr>
              ))}
              <tr className="total">
                <td className="sticky-col">Total</td>
                {sec.monthTotals.map((v, i) => (
                  <td key={i} className={i + 1 === month ? 'cur' : ''} style={{ paddingRight: 14 }}>{fmt(v)}</td>
                ))}
                <td className="sticky-end">{fmt(sec.total)}</td>
              </tr>
            </Fragment>
          ))}
          <tr className="total" style={{ borderTop: '2px solid var(--line-strong)' }}>
            <td className="sticky-col">Épargne</td>
            {snapshot.months.map((m, i) => (
              <td key={i} className={i + 1 === month ? 'cur' : ''} style={{ paddingRight: 14, color: m.netSavings < 0 ? 'var(--neg)' : 'var(--pos)' }}>
                {fmt(m.netSavings)}
              </td>
            ))}
            <td className="sticky-end" style={{ color: snapshot.annual.netSavings < 0 ? 'var(--neg)' : 'var(--pos)' }}>{fmt(snapshot.annual.netSavings)}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}
