import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, FileText, Search, Upload } from 'lucide-react';
import { callHost } from '../api';
import {
  capitalize,
  evalSimpleAmount,
  formatDayHeading,
  formatFullDate,
  formatMoney,
  MONTHS_LONG,
  sectionLabel,
  sectionTone,
  sourceLabel,
  todayIso,
  toEditable,
} from '../format';
import { useApp } from '../store';
import type { CategoryRecord, TransactionRecord, YearSnapshot } from '../types';
import { ImportCsvModal } from './ImportCsvModal';
import { MonthRibbon } from './MonthRibbon';
import { initialOf, isTyping, Segmented } from './ui';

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
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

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

  const groups = useMemo(() => {
    const map = new Map<string, TransactionRecord[]>();
    for (const t of filtered) {
      const k = t.date.slice(0, 10);
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(t);
    }
    return [...map.entries()];
  }, [filtered]);

  const signed = useCallback((t: TransactionRecord) => (catById.get(t.categoryId)?.section === 'income' ? t.amount : -t.amount), [catById]);
  const spent = filtered.reduce((s, t) => s + (signed(t) < 0 ? -signed(t) : 0), 0);
  const received = filtered.reduce((s, t) => s + (signed(t) > 0 ? signed(t) : 0), 0);
  const selected = list.find((t) => t.id === selectedId) ?? null;

  /* Clavier : / ou Ctrl+F pour chercher, ↑↓ pour parcourir, Suppr pour supprimer */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('.overlay')) return;
      if ((e.ctrlKey && e.key.toLowerCase() === 'f') || (e.key === '/' && !isTyping())) {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (isTyping()) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!filtered.length) return;
        e.preventDefault();
        const idx = filtered.findIndex((t) => t.id === selectedId);
        const next = e.key === 'ArrowDown' ? Math.min(filtered.length - 1, idx + 1) : Math.max(0, idx - 1);
        setSelectedId(filtered[next].id);
        listRef.current?.querySelector(`[data-id="${filtered[next].id}"]`)?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Delete' && selected && !selected.isMonthlyBase) {
        e.preventDefault();
        remove(selected);
      } else if (e.key === 'Escape') {
        setSelectedId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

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
        <h1 className="page-title grow">Opérations</h1>
        <MonthRibbon />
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
        <select className="select" style={{ border: 0 }} aria-label="Catégorie" value={catFilter} onChange={(e) => setCatFilter(Number(e.target.value))}>
          <option value={0}>Toutes les catégories</option>
          <CategoryOptions cats={snapshot.categories} />
        </select>
        <button className="btn btn-surface" onClick={() => setImportOpen(true)}>
          <Upload size={16} /> Importer un relevé
        </button>
      </div>

      <div className="ops-layout">
        <section className="ops-list" aria-label="Liste des opérations">
          <div className="ops-stats num">
            <div>
              <div className="k">Dépensé</div>
              <div className="v">{formatMoney(spent, currency)}</div>
            </div>
            <div>
              <div className="k">Reçu</div>
              <div className="v pos">{formatMoney(received, currency)}</div>
            </div>
            <div>
              <div className="k">Opérations</div>
              <div className="v">{filtered.length}</div>
            </div>
            <div className="grow" />
            <label className="row faint" style={{ fontSize: 13, gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" checked={showBase} onChange={(e) => setShowBase(e.target.checked)} style={{ width: 16, height: 16, accentColor: 'var(--accent)' }} />
              Afficher les montants libres du tableau
            </label>
          </div>
          <div className="ops-scroll" ref={listRef}>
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
                        <span className={`avatar ${sectionTone(cat?.section ?? 'variable')}`}>{initialOf(t.label || cat?.name || '?')}</span>
                        <span className="grow">
                          <span className="label">{t.label || cat?.name || 'Sans libellé'}</span>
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

function CategoryOptions({ cats }: { cats: CategoryRecord[] }) {
  return (
    <>
      {(['income', 'fixed', 'variable'] as const).map((s) => (
        <optgroup key={s} label={sectionLabel(s)}>
          {cats
            .filter((c) => c.section === s && !c.isArchived)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </optgroup>
      ))}
    </>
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
          <span className={`avatar ${sectionTone(cat?.section ?? 'variable')}`} style={{ width: 48, height: 48, fontSize: 18 }}>{initialOf(cat?.name ?? '?')}</span>
          <div className="grow">
            <div className="num" style={{ fontSize: 30, fontWeight: 600, letterSpacing: '-0.03em' }}>{formatMoney(income ? tx.amount : -tx.amount, currency)}</div>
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
        <span className={`avatar ${sectionTone(newCat?.section ?? 'variable')}`} style={{ width: 48, height: 48, fontSize: 18 }}>{initialOf(label || newCat?.name || '?')}</span>
        <div className="grow">
          <div className="num" style={{ fontSize: 30, fontWeight: 600, letterSpacing: '-0.03em', color: income ? 'var(--pos)' : undefined }}>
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
      <label className="field">
        Catégorie
        <select className="select" value={categoryId} onChange={(e) => setCategoryId(Number(e.target.value))}>
          {!cat && <option value={0}>Choisir…</option>}
          <optgroup label="Dépenses">
            {expenseCats.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </optgroup>
          <optgroup label="Revenus">
            {incomeCats.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </optgroup>
        </select>
      </label>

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
    </aside>
  );
}
