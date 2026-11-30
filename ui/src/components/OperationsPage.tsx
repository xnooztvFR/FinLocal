import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, FileText, Repeat2, Search, Upload } from 'lucide-react';
import { callHost } from '../api';
import {
  capitalize,
  evalSimpleAmount,
  formatDayHeading,
  formatFullDate,
  formatMoney,
  MONTHS_LONG,
  sourceLabel,
  todayIso,
  toEditable,
} from '../format';
import { useApp } from '../store';
import type { CategoryRecord, TransactionRecord, YearSnapshot } from '../types';
import { ImportCsvModal } from './ImportCsvModal';
import { MonthHeader } from './MonthHeader';
import { isTyping, Segmented } from './ui';
import { Select } from './Select';
import { RecurringModal } from './GoalsPage';
import { catIcon, categoryOptions, sectionWash } from '../categories';

type Kind = 'all' | 'expense' | 'income';

export function OperationsPage() {
  const { snapshot, year, month, currency, navState, clearNavState, run, setSnapshot, toast, navigate } = useApp();
  const [list, setList] = useState<TransactionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<Kind>('all');
  const [catFilter, setCatFilter] = useState(0);
  const [showBase, setShowBase] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(120);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setVisibleLimit(120);
  }, [year, month, query, kind, catFilter, showBase]);

  // Navigation entrante (depuis la synthèse, l’année…)
  useEffect(() => {
    if (navState.categoryId !== undefined) setCatFilter(navState.categoryId);
    if (navState.transactionId !== undefined) setSelectedId(navState.transactionId);
    if (navState.openImport) setImportOpen(true);
    if (navState.categoryId !== undefined || navState.transactionId !== undefined || navState.openImport) clearNavState();
  }, [navState, clearNavState]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    callHost<TransactionRecord[]>('transactions.list', { year, month })
      .then((l) => alive && setList(l))
      .catch(() => alive && setList([]))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [snapshot, year, month]);

  const catById = useMemo(() => new Map(snapshot.categories.map((c) => [c.id, c])), [snapshot.categories]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const qAmount = evalSimpleAmount(q);
    return list
      .filter((t) => {
        if (!showBase && t.isMonthlyBase) return false;
        const cat = catById.get(t.categoryId);
        const income = cat?.section === 'income';
        if (kind === 'income' && !income) return false;
        if (kind === 'expense' && income) return false;
        if (catFilter && t.categoryId !== catFilter) return false;
        if (q) {
          const hay = `${t.label} ${cat?.name ?? ''}`.toLowerCase();
          const amountHit = qAmount !== null && /^[\d\s.,]+$/.test(q) && Math.abs(Math.abs(t.amount) - qAmount) < 0.01;
          if (!hay.includes(q) && !amountHit) return false;
        }
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  }, [list, query, kind, catFilter, showBase, catById]);

  const visibleFiltered = useMemo(() => filtered.slice(0, visibleLimit), [filtered, visibleLimit]);
  const groups = useMemo(() => {
    const map = new Map<string, TransactionRecord[]>();
    for (const t of visibleFiltered) {
      const k = t.date.slice(0, 10);
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(t);
    }
    return [...map.entries()];
  }, [visibleFiltered]);

  const signed = useCallback((t: TransactionRecord) => (catById.get(t.categoryId)?.section === 'income' ? t.amount : -t.amount), [catById]);
  const spent = filtered.reduce((s, t) => s + (signed(t) < 0 ? -signed(t) : 0), 0);
  const received = filtered.reduce((s, t) => s + (signed(t) > 0 ? signed(t) : 0), 0);
  const selected = list.find((t) => t.id === selectedId) ?? null;

  /* PERF-04 : refs pour n'attacher le listener keydown qu'une seule fois (évite le détachement à chaque frappe) */
  const keyStateRef = useRef({ filtered, selectedId, selected, remove: (_t: TransactionRecord) => {} });
  keyStateRef.current = { filtered, selectedId, selected, remove };

  /* Clavier : / ou Ctrl+F pour chercher, ↑↓ pour parcourir, Suppr pour supprimer */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('.overlay, .tour-layer')) return;
      if ((e.ctrlKey && e.key.toLowerCase() === 'f') || (e.key === '/' && !isTyping())) {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (isTyping()) return;
      const st = keyStateRef.current;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!st.filtered.length) return;
        e.preventDefault();
        const idx = st.filtered.findIndex((t) => t.id === st.selectedId);
        const next = e.key === 'ArrowDown' ? Math.min(st.filtered.length - 1, idx + 1) : Math.max(0, idx - 1);
        setVisibleLimit((lim) => (next + 20 > lim ? next + 80 : lim));
        setSelectedId(st.filtered[next].id);
        listRef.current?.querySelector(`[data-id="${st.filtered[next].id}"]`)?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Delete' && st.selected && !st.selected.isMonthlyBase) {
        e.preventDefault();
        st.remove(st.selected);
      } else if (e.key === 'Escape') {
        setSelectedId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function remove(t: TransactionRecord) {
    const snap = await run(() => callHost<YearSnapshot>('transactions.delete', { id: t.id, year }), 'Suppression');
    if (!snap) return;
    setSnapshot(snap);
    setSelectedId(null);
    toast(`« ${t.label || 'Opération'} » supprimée.`, {
      action: {
        label: 'Annuler',
        run: async () => {
          const res = await run(() =>
            callHost<{ transaction: TransactionRecord; snapshot: YearSnapshot }>('transactions.add', {
              transaction: { ...t, id: 0 },
              activeYear: year,
            })
          );
          if (res) {
            setSnapshot(res.snapshot);
            setSelectedId(res.transaction.id);
          }
        },
      },
    });
  }

  const expenseCats = snapshot.categories.filter((c) => c.section !== 'income' && !c.isArchived);
  const incomeCats = snapshot.categories.filter((c) => c.section === 'income' && !c.isArchived);

  return (
    <div className="page page-fixed">
      <header className="page-head">
        <div className="grow">
          <MonthHeader kicker={`${list.filter((t) => !t.isMonthlyBase).length} opérations ce mois-ci`} />
        </div>
        <button className="btn btn-primary" data-tour="ops-import" onClick={() => setImportOpen(true)}>
          <Upload size={16} /> Importer un relevé
        </button>
      </header>

      <div className="row" style={{ flexWrap: 'wrap' }}>
        <label className="search grow" style={{ minWidth: 220 }}>
          <Search size={17} />
          <span className="sr-only">Rechercher</span>
          <input ref={searchRef} type="search" placeholder="Rechercher" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <Segmented<Kind>
          label="Type d’opération"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'all', label: 'Toutes' },
            { value: 'expense', label: 'Dépenses' },
            { value: 'income', label: 'Revenus' },
          ]}
        />
        <div style={{ width: 290 }}>
          <Select<number>
            ariaLabel="Catégorie"
            value={catFilter}
            onChange={setCatFilter}
            searchable
            options={[{ value: 0, label: 'Toutes les catégories', icon: '🗂️' }, ...categoryOptions(snapshot.categories)]}
          />
        </div>
      </div>

      <div className="ops-layout">
        <section className="ops-list" aria-label="Liste des opérations">
          <div className="ops-stats num">
            <div style={{ background: 'var(--neg-soft)' }}>
              <div className="k" style={{ color: 'var(--neg)' }}>Dépensé</div>
              <div className="v">{formatMoney(spent, currency)}</div>
            </div>
            <div style={{ background: 'var(--pos-soft)' }}>
              <div className="k" style={{ color: 'var(--pos)' }}>Reçu</div>
              <div className="v">{formatMoney(received, currency)}</div>
            </div>
            <div style={{ background: 'var(--accent-soft)' }}>
              <div className="k" style={{ color: 'var(--accent-ink)' }}>Solde</div>
              <div className="v">{formatMoney(received - spent, currency, { sign: 'always' })}</div>
            </div>
            <div className="grow" />
            <label className="row faint" style={{ fontSize: 13, gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" checked={showBase} onChange={(e) => setShowBase(e.target.checked)} style={{ width: 16, height: 16, accentColor: 'var(--accent)' }} />
              Afficher les montants libres du tableau
            </label>
          </div>
          <div
            className="ops-scroll"
            ref={listRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              if (visibleLimit < filtered.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 240) {
                setVisibleLimit((lim) => Math.min(filtered.length, lim + 100));
              }
            }}
          >
            {!loading && groups.length === 0 && (
              <div className="empty" style={{ paddingTop: 60 }}>
                <strong>{query || catFilter || kind !== 'all' ? 'Aucune opération ne correspond' : `Aucune opération en ${MONTHS_LONG[month - 1]}`}</strong>
                {query || catFilter || kind !== 'all' ? (
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      setQuery('');
                      setCatFilter(0);
                      setKind('all');
                    }}
                  >
                    Effacer les filtres
                  </button>
                ) : (
                  <span>Ajoutez une opération avec Ctrl K ou importez un relevé bancaire.</span>
                )}
              </div>
            )}
            {groups.map(([date, items]) => {
              const sum = items.reduce((s, t) => s + signed(t), 0);
              return (
                <div key={date}>
                  <div className="day-head num">
                    <span className="d">{formatDayHeading(date)}</span>
                    <span className="faint">{formatMoney(sum, currency, { sign: 'always' })}</span>
                  </div>
                  {items.map((t) => {
                    const cat = catById.get(t.categoryId);
                    const v = signed(t);
                    return (
                      <button
                        key={t.id}
                        data-id={t.id}
                        className={`op-row ${t.id === selectedId ? 'selected' : ''}`}
                        aria-pressed={t.id === selectedId}
                        onClick={() => setSelectedId(t.id === selectedId ? null : t.id)}
                      >
                        <span className="ico" style={{ background: sectionWash(cat?.section) }}>{catIcon(cat)}</span>
                        <span className="grow">
                          <span className="label">
                            <span className="ellipsis">{t.label || cat?.name || 'Sans libellé'}</span>
                            {t.source === 'Recurring' && <span className="pill pill-accent" style={{ fontSize: 11 }}>🔁 Récurrente</span>}
                          </span>
                          <span className="meta">
                            {cat?.name ?? 'Catégorie supprimée'}
                            {t.isMonthlyBase ? ', montant libre' : t.installmentPlanId ? ', paiement en plusieurs fois' : ''}
                          </span>
                        </span>
                        <span className="amt" style={v > 0 ? { color: 'var(--pos)' } : undefined}>
                          {formatMoney(v, currency, { sign: 'always' })}
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
            {visibleLimit < filtered.length && (
              <div style={{ padding: '14px 16px', textAlign: 'center' }}>
                <button className="btn btn-sm" onClick={() => setVisibleLimit((lim) => Math.min(filtered.length, lim + 150))}>
                  Afficher plus ({filtered.length - visibleLimit} restante{filtered.length - visibleLimit > 1 ? 's' : ''})
                </button>
              </div>
            )}
          </div>
        </section>

        {selected ? (
          <DetailPanel
            key={selected.id}
            tx={selected}
            cat={catById.get(selected.categoryId)}
            expenseCats={expenseCats}
            incomeCats={incomeCats}
            onDelete={() => remove(selected)}
            onSaved={(snap) => setSnapshot(snap)}
            onDuplicated={(id) => setSelectedId(id)}
            onOpenYear={() => navigate('year')}
          />
        ) : (
          <MonthBreakdown list={list.filter((t) => !t.isMonthlyBase)} onPick={(id) => setCatFilter(id)} />
        )}
      </div>

      {importOpen && <ImportCsvModal onClose={() => setImportOpen(false)} />}
    </div>
  );
}

function MonthBreakdown({ list, onPick }: { list: TransactionRecord[]; onPick: (catId: number) => void }) {
  const { snapshot, currency, month } = useApp();
  const rows = snapshot.rows
    .filter((r) => r.category.section !== 'income' && r.months[month - 1].total > 0)
    .sort((a, b) => b.months[month - 1].total - a.months[month - 1].total)
    .slice(0, 7);
  const max = Math.max(1, ...rows.map((r) => r.months[month - 1].total));

  return (
    <aside className="op-detail" aria-label="Répartition du mois">
      <div>
        <h2 className="card-title">Où part l’argent</h2>
        <p className="faint" style={{ fontSize: 13, marginTop: 4 }}>
          {list.length} opération{list.length > 1 ? 's' : ''} datée{list.length > 1 ? 's' : ''} en {MONTHS_LONG[month - 1]}. Sélectionnez une opération pour la modifier.
        </p>
      </div>
      {rows.length === 0 && <p className="faint" style={{ fontSize: 14 }}>Aucune dépense ce mois-ci.</p>}
      {rows.map((r) => (
        <button key={r.category.id} onClick={() => onPick(r.category.id)} style={{ border: 0, background: 'none', padding: 0, textAlign: 'left' }} title="Filtrer sur cette catégorie">
          <div className="row num" style={{ fontSize: 14, marginBottom: 6 }}>
            <span style={{ fontFamily: 'var(--emoji)' }}>{catIcon(r.category)}</span>
            <span className="grow" style={{ fontWeight: 500 }}>{r.category.name}</span>
            <strong style={{ fontWeight: 600 }}>{formatMoney(r.months[month - 1].total, currency)}</strong>
          </div>
          <div className="progress" style={{ height: 6 }}>
            <span style={{ width: `${(r.months[month - 1].total / max) * 100}%`, background: r.category.section === 'fixed' ? 'var(--accent)' : 'var(--lilac-bar)' }} />
          </div>
        </button>
      ))}
      <div className="grow" />
      <p className="faint" style={{ fontSize: 12, lineHeight: 1.6 }}>
        Raccourcis : / pour chercher, ↑ ↓ pour parcourir, Suppr pour supprimer, Page préc. / suiv. pour changer de mois.
      </p>
    </aside>
  );
}

function DetailPanel({
  tx,
  cat,
  expenseCats,
  incomeCats,
  onDelete,
  onSaved,
  onDuplicated,
  onOpenYear,
}: {
  tx: TransactionRecord;
  cat: CategoryRecord | undefined;
  expenseCats: CategoryRecord[];
  incomeCats: CategoryRecord[];
  onDelete: () => void;
  onSaved: (s: YearSnapshot) => void;
  onDuplicated: (id: number) => void;
  onOpenYear: () => void;
}) {
  const { currency, year, run, toast, snapshot } = useApp();
  const [label, setLabel] = useState(tx.label);
  const [amount, setAmount] = useState(toEditable(tx.amount));
  const [categoryId, setCategoryId] = useState(tx.categoryId);
  const [date, setDate] = useState(tx.date.slice(0, 10));
  const [busy, setBusy] = useState(false);
  const [repeat, setRepeat] = useState(false);

  const parsed = evalSimpleAmount(amount);
  const newCat = snapshot.categories.find((c) => c.id === categoryId);
  const income = (newCat ?? cat)?.section === 'income';
  const dirty = label !== tx.label || categoryId !== tx.categoryId || date !== tx.date.slice(0, 10) || (parsed !== null && Math.abs(parsed - tx.amount) > 0.004);
  const valid = parsed !== null && parsed > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date) && categoryId > 0;

  async function save() {
    if (!dirty || !valid || busy) return;
    setBusy(true);
    const [y, m] = date.split('-').map(Number);
    const snap = await run(
      () =>
        callHost<YearSnapshot>('transactions.update', {
          transaction: { ...tx, label: label.trim(), amount: parsed, categoryId, date, year: y, month: m },
          activeYear: year,
        }),
      'Enregistrement'
    );
    setBusy(false);
    if (!snap) return;
    onSaved(snap);
    toast(y !== year || m !== tx.month ? `Opération déplacée en ${MONTHS_LONG[m - 1]} ${y}.` : 'Opération enregistrée.');
  }

  async function duplicate() {
    const d = todayIso();
    const [y, m] = d.split('-').map(Number);
    const res = await run(
      () =>
        callHost<{ transaction: TransactionRecord; snapshot: YearSnapshot }>('transactions.add', {
          transaction: { ...tx, id: 0, date: d, year: y, month: m, source: 'Manual', externalHash: null, installmentPlanId: null },
          activeYear: year,
        }),
      'Duplication'
    );
    if (!res) return;
    onSaved(res.snapshot);
    if (y === year) onDuplicated(res.transaction.id);
    toast(`Copie ajoutée à la date d’aujourd’hui.`);
  }

  if (tx.isMonthlyBase) {
    return (
      <aside className="op-detail" aria-label="Détail">
        <div className="row" style={{ gap: 14 }}>
          <span className="ico lg" style={{ background: sectionWash(cat?.section) }}>{catIcon(cat)}</span>
          <div className="grow">
            <div className="detail-amount num">{formatMoney(income ? tx.amount : -tx.amount, currency)}</div>
            <div className="faint" style={{ fontSize: 14 }}>{cat?.name}, {MONTHS_LONG[tx.month - 1]}</div>
          </div>
        </div>
        <div className="well muted" style={{ fontSize: 14, lineHeight: 1.55 }}>
          Ce montant vient du tableau annuel : c’est la part du total qui n’est pas détaillée en opérations datées. Modifiez-le depuis la page Année.
        </div>
        <button className="btn" onClick={onOpenYear}>Ouvrir l’année</button>
      </aside>
    );
  }

  return (
    <aside
      className="op-detail"
      aria-label="Détail de l’opération"
      onKeyDown={(e) => {
        if ((e.ctrlKey && e.key.toLowerCase() === 's') || (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT')) {
          e.preventDefault();
          save();
        }
      }}
    >
      <div className="row" style={{ gap: 14 }}>
        <span className="ico lg" style={{ background: sectionWash(newCat?.section) }}>{catIcon(newCat)}</span>
        <div className="grow">
          <div className="detail-amount num" style={{ color: income ? 'var(--pos)' : undefined }}>
            {parsed !== null ? formatMoney(income ? parsed : -parsed, currency, { sign: 'always' }) : '—'}
          </div>
          <div className="faint" style={{ fontSize: 14 }}>{/^\d{4}-\d{2}-\d{2}$/.test(date) ? formatFullDate(date) : ''}</div>
        </div>
      </div>

      <label className="field">
        Libellé
        <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Sans libellé" />
      </label>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <label className="field">
          Montant
          <input className={`input num ${parsed === null || parsed <= 0 ? 'invalid' : ''}`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label className="field">
          Date
          <input className="input num" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
      <div className="field">
        Catégorie
        <Select<number> ariaLabel="Catégorie" value={categoryId} onChange={setCategoryId} options={categoryOptions([...expenseCats, ...incomeCats])} />
      </div>

      {tx.source !== 'Recurring' && (
        <button className="btn btn-soft" style={{ justifyContent: 'flex-start' }} onClick={() => setRepeat(true)}>
          <Repeat2 size={16} /> Répéter chaque mois
          <span className="faint" style={{ marginLeft: 'auto', fontWeight: 500, fontSize: 13 }}>le {Number(date.slice(8, 10)) || ''}</span>
        </button>
      )}

      <div className="well row muted" style={{ fontSize: 13, lineHeight: 1.45, alignItems: 'flex-start' }}>
        <FileText size={16} style={{ flex: 'none', marginTop: 1 }} />
        <span>
          {capitalize(sourceLabel(tx.source, tx.isMonthlyBase))}.
          {tx.installmentPlanId ? ' La modifier ici ne change pas les autres échéances.' : ''}
        </span>
      </div>

      <div className="grow" />
      <div className="row">
        <button className="btn btn-danger" onClick={onDelete} title="Supprimer (Suppr)">Supprimer</button>
        <button className="icon-btn" onClick={duplicate} title="Dupliquer à la date d’aujourd’hui" aria-label="Dupliquer">
          <Copy size={18} />
        </button>
        <div className="grow" />
        <button className="btn btn-primary" onClick={save} disabled={!dirty || !valid || busy} title="Enregistrer (Ctrl+S)">
          Enregistrer
        </button>
      </div>
      {repeat && (
        <RecurringModal
          initial={null}
          prefill={{ name: label || cat?.name || '', categoryId, amount: parsed ?? tx.amount, frequency: 'monthly', dayOfMonth: Number(date.slice(8, 10)) || 1, startDate: nextDay(date) }}
          onClose={() => setRepeat(false)}
        />
      )}
    </aside>
  );
}

/** Lendemain d’une date ISO : la récurrence démarre après l’opération d’origine pour ne pas la dupliquer. */
function nextDay(iso: string): string {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
