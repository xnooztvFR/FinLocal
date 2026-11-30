import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, FileText, GitBranch, Hash, Link2, Paperclip, Plus, Repeat2, ScanText, Search, Trash2, Upload, X } from 'lucide-react';
import { callHost } from '../api';
import {
  capitalize,
  evalSimpleAmount,
  formatDayHeading,
  formatFullDate,
  formatMoney,
  formatShortDate,
  MONTHS_LONG,
  sourceLabel,
  todayIso,
  toEditable,
} from '../format';
import { useApp } from '../store';
import type { AttachmentRecord, CategoryRecord, ReceiptOcrResult, TagSummary, TransactionRecord, TransactionSplitRecord, YearSnapshot } from '../types';
import { ImportCsvModal } from './ImportCsvModal';
import { MonthHeader } from './MonthHeader';
import { isTyping, Modal, Segmented } from './ui';
import { Select } from './Select';
import { RecurringModal } from './GoalsPage';
import { catIcon, categoryOptions, sectionWash } from '../categories';

type Kind = 'all' | 'expense' | 'income';

export function OperationsPage() {
  const { snapshot, accounts, refreshAccounts, year, month, currency, navState, clearNavState, run, confirm, setSnapshot, toast, navigate } = useApp();
  const [list, setList] = useState<TransactionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<Kind>('all');
  const [catFilter, setCatFilter] = useState(0);
  const [tagFilter, setTagFilter] = useState('');
  const [tagsSummary, setTagsSummary] = useState<TagSummary[]>([]);
  const [showBase, setShowBase] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<number>>(new Set());
  const [lastClickedId, setLastClickedId] = useState<number | null>(null);
  const [batchCatId, setBatchCatId] = useState(0);
  const [batchTag, setBatchTag] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(120);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setVisibleLimit(120);
    setCheckedIds(new Set());
  }, [year, month, query, kind, catFilter, tagFilter, showBase]);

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
    callHost<TagSummary[]>('tags.summary', { year })
      .then((ts) => alive && setTagsSummary(ts ?? []))
      .catch(() => alive && setTagsSummary([]));
    return () => {
      alive = false;
    };
  }, [snapshot, year, month]);

  const catById = useMemo(() => new Map(snapshot.categories.map((c) => [c.id, c])), [snapshot.categories]);
  const accById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);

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
        if (tagFilter && !(t.tags ?? []).some((tg) => tg.toLowerCase() === tagFilter.toLowerCase())) return false;
        if (q) {
          const hay = `${t.label} ${cat?.name ?? ''} ${(t.tags ?? []).map((x) => '#' + x).join(' ')}`.toLowerCase();
          const amountHit = qAmount !== null && /^[\d\s.,]+$/.test(q) && Math.abs(Math.abs(t.amount) - qAmount) < 0.01;
          if (!hay.includes(q) && !amountHit) return false;
        }
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  }, [list, query, kind, catFilter, tagFilter, showBase, catById]);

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

  const checkedList = useMemo(() => filtered.filter((t) => checkedIds.has(t.id)), [filtered, checkedIds]);
  const checkedSum = useMemo(() => checkedList.reduce((s, t) => s + signed(t), 0), [checkedList, signed]);

  function handleRowClick(e: React.MouseEvent, t: TransactionRecord) {
    if (e.shiftKey && lastClickedId !== null) {
      const a = filtered.findIndex((x) => x.id === lastClickedId);
      const b = filtered.findIndex((x) => x.id === t.id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        const next = new Set(checkedIds);
        for (let i = lo; i <= hi; i++) {
          if (!filtered[i].isMonthlyBase) next.add(filtered[i].id);
        }
        setCheckedIds(next);
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) {
      if (!t.isMonthlyBase) toggleCheck(t.id);
      return;
    }
    setLastClickedId(t.id);
    setSelectedId(t.id === selectedId ? null : t.id);
  }

  function toggleCheck(id: number) {
    setLastClickedId(id);
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function applyBatchRecategorize(catId: number) {
    if (!catId || checkedIds.size === 0) return;
    const ids = [...checkedIds];
    const res = await run(
      () => callHost<{ updated: number; snapshot: YearSnapshot }>('transactions.batchUpdate', { ids, categoryId: catId, year }),
      'Mise à jour par lot'
    );
    if (!res) return;
    setSnapshot(res.snapshot);
    setCheckedIds(new Set());
    setBatchCatId(0);
    toast(`${res.updated} opération(s) recatégorisée(s).`);
  }

  async function applyBatchTag() {
    const clean = batchTag.trim().replace(/^#/, '');
    if (!clean || checkedIds.size === 0) return;
    const ids = [...checkedIds];
    const res = await run(
      () => callHost<{ updated: number; snapshot: YearSnapshot }>('transactions.batchUpdate', { ids, addTag: clean, year }),
      'Tag par lot'
    );
    if (!res) return;
    setSnapshot(res.snapshot);
    setBatchTag('');
    setCheckedIds(new Set());
    toast(`#${clean} ajouté à ${res.updated} opération(s).`);
  }

  async function applyBatchDelete() {
    if (checkedIds.size === 0) return;
    const ids = [...checkedIds];
    const ok = await confirm({
      title: `Supprimer ${ids.length} opération${ids.length > 1 ? 's' : ''} ?`,
      message: 'Cette action supprimera définitivement les opérations sélectionnées.',
      confirmLabel: `Supprimer (${ids.length})`,
      danger: true,
    });
    if (!ok) return;
    const res = await run(() => callHost<{ deleted: number; snapshot: YearSnapshot }>('transactions.batchDelete', { ids, year }), 'Suppression par lot');
    if (!res) return;
    setSnapshot(res.snapshot);
    setCheckedIds(new Set());
    if (selectedId && ids.includes(selectedId)) setSelectedId(null);
    await refreshAccounts();
    toast(`${res.deleted} opération(s) supprimée(s).`);
  }

  /* PERF-04 : refs pour n'attacher le listener keydown qu'une seule fois */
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
        setCheckedIds(new Set());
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
    await refreshAccounts();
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
            await refreshAccounts();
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
          <input ref={searchRef} type="search" placeholder="Rechercher libellé, montant ou #tag" value={query} onChange={(e) => setQuery(e.target.value)} />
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
        <div style={{ width: 260 }}>
          <Select<number>
            ariaLabel="Catégorie"
            value={catFilter}
            onChange={setCatFilter}
            searchable
            options={[{ value: 0, label: 'Toutes les catégories', icon: '🗂️' }, ...categoryOptions(snapshot.categories)]}
          />
        </div>
      </div>

      {/* #07 Barre de filtres #Tags & totaux projet */}
      {tagsSummary.length > 0 && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: -4 }}>
          <span className="faint" style={{ fontSize: 12, marginRight: 4 }}><Hash size={13} style={{ verticalAlign: 'middle' }} /> Projets {year} :</span>
          {tagFilter && (
            <button className="tag-chip active" onClick={() => setTagFilter('')}>
              Tous <X size={11} />
            </button>
          )}
          {tagsSummary.slice(0, 10).map((tg) => (
            <button
              key={tg.id}
              className={`tag-chip num ${tagFilter.toLowerCase() === tg.name.toLowerCase() ? 'active' : ''}`}
              onClick={() => setTagFilter((cur) => (cur.toLowerCase() === tg.name.toLowerCase() ? '' : tg.name))}
              title={`${tg.transactionCount} opération(s) en ${year}`}
            >
              #{tg.name}
              {tg.totalExpense > 0 && <span className="faint" style={{ marginLeft: 4 }}>{formatMoney(tg.totalExpense, currency, { decimals: 'none' })}</span>}
            </button>
          ))}
        </div>
      )}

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
              Montants libres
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
                <strong>{query || catFilter || tagFilter || kind !== 'all' ? 'Aucune opération ne correspond' : `Aucune opération en ${MONTHS_LONG[month - 1]}`}</strong>
                {query || catFilter || tagFilter || kind !== 'all' ? (
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      setQuery('');
                      setCatFilter(0);
                      setTagFilter('');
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
                    const acc = t.accountId ? accById.get(t.accountId) : null;
                    const v = signed(t);
                    const isChecked = checkedIds.has(t.id);
                    return (
                      <div
                        key={t.id}
                        data-id={t.id}
                        className={`op-row ${t.id === selectedId ? 'selected' : ''} ${isChecked ? 'checked' : ''}`}
                        role="button"
                        tabIndex={0}
                        aria-pressed={t.id === selectedId}
                        onClick={(e) => handleRowClick(e, t)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedId(t.id === selectedId ? null : t.id);
                          }
                        }}
                      >
                        {!t.isMonthlyBase && (
                          <input
                            type="checkbox"
                            className="op-check"
                            checked={isChecked}
                            aria-label={`Sélectionner ${t.label || cat?.name}`}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => toggleCheck(t.id)}
                          />
                        )}
                        <span className="ico" style={{ background: sectionWash(cat?.section) }}>{catIcon(cat)}</span>
                        <span className="grow" style={{ minWidth: 0 }}>
                          <span className="label">
                            <span className="ellipsis">{t.label || cat?.name || 'Sans libellé'}</span>
                            {t.source === 'Recurring' && <span className="pill pill-accent" style={{ fontSize: 10 }}>🔁</span>}
                            {t.isInternalTransfer && <span className="pill pill-neutral" style={{ fontSize: 10 }}>Virement interne</span>}
                            {(t.splits?.length ?? 0) > 0 && <span className="pill pill-accent" style={{ fontSize: 10 }}>Ventilée ({t.splits!.length})</span>}
                            {t.linkedTransactionId && <span className="pill pill-pos" style={{ fontSize: 10 }}>Remboursement</span>}
                            {(t.attachmentCount ?? 0) > 0 && <span className="pill pill-neutral" style={{ fontSize: 10 }}>📎 {t.attachmentCount}</span>}
                          </span>
                          <span className="meta">
                            {cat?.name ?? 'Catégorie supprimée'}
                            {acc ? ` · ${acc.name}` : ''}
                            {t.isMonthlyBase ? ', montant libre' : t.installmentPlanId ? ', en plusieurs fois' : ''}
                            {(t.tags ?? []).map((tg) => (
                              <span key={tg} className="tag-inline"> #{tg}</span>
                            ))}
                          </span>
                        </span>
                        <span className="amt" style={v > 0 ? { color: 'var(--pos)' } : undefined}>
                          {formatMoney(v, currency, { sign: 'always' })}
                        </span>
                      </div>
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
            allMonthTx={list}
            cat={catById.get(selected.categoryId)}
            expenseCats={expenseCats}
            incomeCats={incomeCats}
            onDelete={() => remove(selected)}
            onSaved={async (snap) => {
              setSnapshot(snap);
              await refreshAccounts();
            }}
            onDuplicated={(id) => setSelectedId(id)}
            onOpenYear={() => navigate('year')}
          />
        ) : (
          <MonthBreakdown list={list.filter((t) => !t.isMonthlyBase)} onPick={(id) => setCatFilter(id)} />
        )}
      </div>

      {/* #11 Barre flottante d'actions par lot */}
      {checkedIds.size > 0 && (
        <div className="batch-bar num" role="region" aria-label="Actions par lot">
          <strong>{checkedIds.size} sélectionnée{checkedIds.size > 1 ? 's' : ''}</strong>
          <span className="pill pill-accent">Somme : {formatMoney(checkedSum, currency, { sign: 'always' })}</span>
          <div style={{ width: 210 }}>
            <Select<number>
              ariaLabel="Recatégoriser en bloc"
              size="sm"
              placeholder="Recatégoriser…"
              value={batchCatId}
              onChange={(id) => {
                setBatchCatId(id);
                applyBatchRecategorize(id);
              }}
              searchable
              options={categoryOptions([...expenseCats, ...incomeCats])}
            />
          </div>
          <form
            className="row"
            style={{ gap: 6 }}
            onSubmit={(e) => {
              e.preventDefault();
              applyBatchTag();
            }}
          >
            <input
              className="input"
              style={{ width: 130, height: 34, fontSize: 13 }}
              placeholder="#tag…"
              value={batchTag}
              onChange={(e) => setBatchTag(e.target.value)}
            />
            <button type="submit" className="btn btn-sm" disabled={!batchTag.trim()}>Tagger</button>
          </form>
          <div className="grow" />
          <button className="btn btn-danger btn-sm" onClick={applyBatchDelete}>
            <Trash2 size={14} /> Supprimer
          </button>
          <button className="icon-btn" onClick={() => setCheckedIds(new Set())} title="Tout désélectionner" aria-label="Annuler la sélection">
            <X size={16} />
          </button>
        </div>
      )}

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
        Raccourcis : / pour chercher, Ctrl/Maj+Clic pour sélectionner en bloc, ↑ ↓ pour parcourir, Suppr pour supprimer.
      </p>
    </aside>
  );
}

function DetailPanel({
  tx,
  allMonthTx,
  cat,
  expenseCats,
  incomeCats,
  onDelete,
  onSaved,
  onDuplicated,
  onOpenYear,
}: {
  tx: TransactionRecord;
  allMonthTx: TransactionRecord[];
  cat: CategoryRecord | undefined;
  expenseCats: CategoryRecord[];
  incomeCats: CategoryRecord[];
  onDelete: () => void;
  onSaved: (s: YearSnapshot) => void | Promise<void>;
  onDuplicated: (id: number) => void;
  onOpenYear: () => void;
}) {
  const { currency, year, run, toast, snapshot, accounts } = useApp();
  const [label, setLabel] = useState(tx.label);
  const [amount, setAmount] = useState(toEditable(tx.amount));
  const [categoryId, setCategoryId] = useState(tx.categoryId);
  const [date, setDate] = useState(tx.date.slice(0, 10));
  const [accountId, setAccountId] = useState<number>(tx.accountId ?? 0);
  const [tagsText, setTagsText] = useState((tx.tags ?? []).map((t) => `#${t}`).join(' '));
  const [linkedTxId, setLinkedTxId] = useState<number>(tx.linkedTransactionId ?? 0);
  const [learnRule, setLearnRule] = useState(false);
  const [busy, setBusy] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);

  // #08 Pièces jointes
  const [attachments, setAttachments] = useState<AttachmentRecord[]>([]);
  const [warrantyDate, setWarrantyDate] = useState('');
  const [ocrBusy, setOcrBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    callHost<AttachmentRecord[]>('attachments.list', { transactionId: tx.id })
      .then((a) => alive && setAttachments(a ?? []))
      .catch(() => alive && setAttachments([]));
    return () => {
      alive = false;
    };
  }, [tx.id]);

  const parsedTags = useMemo(
    () =>
      tagsText
        .split(/[\s,;]+/)
        .map((s) => s.trim().replace(/^#/, ''))
        .filter((s) => s.length > 0),
    [tagsText]
  );

  const parsed = evalSimpleAmount(amount);
  const newCat = snapshot.categories.find((c) => c.id === categoryId);
  const income = (newCat ?? cat)?.section === 'income';
  const origTags = (tx.tags ?? []).join(',');
  const dirty =
    label !== tx.label ||
    categoryId !== tx.categoryId ||
    date !== tx.date.slice(0, 10) ||
    accountId !== (tx.accountId ?? 0) ||
    linkedTxId !== (tx.linkedTransactionId ?? 0) ||
    parsedTags.join(',') !== origTags ||
    (parsed !== null && Math.abs(parsed - tx.amount) > 0.004);
  const valid = parsed !== null && parsed > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date) && categoryId > 0;

  const activeAccounts = useMemo(() => accounts.filter((a) => !a.isArchived), [accounts]);
  const linkableExpenses = useMemo(
    () =>
      allMonthTx.filter(
        (other) =>
          other.id !== tx.id &&
          !other.isMonthlyBase &&
          snapshot.categories.find((c) => c.id === other.categoryId)?.section !== 'income'
      ),
    [allMonthTx, tx.id, snapshot.categories]
  );

  async function save() {
    if (!dirty || !valid || busy) return;
    setBusy(true);
    const [y, m] = date.split('-').map(Number);
    const snap = await run(
      () =>
        callHost<YearSnapshot>('transactions.update', {
          transaction: {
            ...tx,
            label: label.trim(),
            amount: parsed,
            categoryId,
            date,
            year: y,
            month: m,
            accountId: accountId > 0 ? accountId : null,
            linkedTransactionId: income && linkedTxId > 0 ? linkedTxId : null,
            tags: parsedTags,
          },
          activeYear: year,
          learnRule,
        }),
      'Enregistrement'
    );
    setBusy(false);
    if (!snap) return;
    await onSaved(snap);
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
    await onSaved(res.snapshot);
    if (y === year) onDuplicated(res.transaction.id);
    toast(`Copie ajoutée à la date d’aujourd’hui.`);
  }

  async function addAttachment() {
    const res = await run(
      () => callHost<{ cancelled: boolean; attachments?: AttachmentRecord[] }>('attachments.pickAndAdd', { transactionId: tx.id, warrantyUntil: warrantyDate || null }),
      'Pièce jointe'
    );
    if (res && !res.cancelled && res.attachments) {
      setAttachments(res.attachments);
      setWarrantyDate('');
      toast('Pièce jointe ajoutée en local.');
    }
  }

  async function openAttachment(id: number) {
    await run(() => callHost('attachments.open', { id }), 'Ouverture');
  }

  async function removeAttachment(id: number) {
    const res = await run(() => callHost<AttachmentRecord[]>('attachments.delete', { id, transactionId: tx.id }), 'Suppression');
    if (res) {
      setAttachments(res);
      toast('Pièce jointe supprimée.');
    }
  }

  async function runOcr(attachmentId?: number) {
    setOcrBusy(true);
    const res = await run(
      () => callHost<{ cancelled: boolean; result?: ReceiptOcrResult; model?: string }>('attachments.ocrReceipt', { attachmentId: attachmentId ?? 0 }),
      'Lecture OCR'
    );
    setOcrBusy(false);
    if (!res || res.cancelled || !res.result) return;
    const r = res.result;
    if (r.amount && r.amount > 0) setAmount(toEditable(r.amount));
    if (r.date && /^\d{4}-\d{2}-\d{2}$/.test(r.date)) setDate(r.date);
    if (r.label) setLabel(r.label);
    if (r.suggestedCategoryId) setCategoryId(r.suggestedCategoryId);
    toast(`Ticket analysé avec ${res.model || 'Ollama Vision'} — vérifiez puis enregistrez.`);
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
      style={{ overflowY: 'auto' }}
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
        <Select<number> ariaLabel="Catégorie" value={categoryId} onChange={setCategoryId} searchable options={categoryOptions([...expenseCats, ...incomeCats])} />
      </div>

      {activeAccounts.length > 0 && (
        <div className="field">
          Compte bancaire
          <Select<number>
            ariaLabel="Compte bancaire"
            value={accountId}
            onChange={setAccountId}
            options={[{ value: 0, label: 'Aucun compte rattaché', icon: '—' }, ...activeAccounts.map((a) => ({ value: a.id, label: a.name, icon: a.icon || '🏦' }))]}
          />
        </div>
      )}

      <label className="field">
        Tags (#vacances #pro…)
        <input className="input" value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="#vacances #maison" />
      </label>

      {/* #04 Rattacher un remboursement à une dépense */}
      {income && linkableExpenses.length > 0 && (
        <div className="field">
          <span className="row" style={{ gap: 6 }}><Link2 size={13} /> Remboursement lié à une dépense</span>
          <Select<number>
            ariaLabel="Dépense remboursée"
            value={linkedTxId}
            onChange={setLinkedTxId}
            searchable
            options={[
              { value: 0, label: 'Aucun lien (revenu normal)', icon: '—' },
              ...linkableExpenses.map((e) => ({
                value: e.id,
                label: `${e.label || snapshot.categories.find((c) => c.id === e.categoryId)?.name} (${formatMoney(e.amount, currency)})`,
                icon: '🔗',
              })),
            ]}
          />
        </div>
      )}

      {/* #02 Apprendre en Smart Rule */}
      {categoryId !== tx.categoryId && label.trim() && (
        <label className="row" style={{ gap: 8, fontSize: 13, cursor: 'pointer' }}>
          <input type="checkbox" checked={learnRule} onChange={(e) => setLearnRule(e.target.checked)} />
          <span>Mémoriser cette règle pour les prochains imports</span>
        </label>
      )}

      {/* Actions avancées : Ventiler (#04) + Répéter */}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {!income && (
          <button className="btn btn-soft btn-sm" onClick={() => setSplitOpen(true)}>
            <GitBranch size={14} /> {(tx.splits?.length ?? 0) > 0 ? `Ventilation (${tx.splits!.length})` : 'Ventiler (Split)'}
          </button>
        )}
        {tx.source !== 'Recurring' && (
          <button className="btn btn-soft btn-sm" onClick={() => setRepeat(true)}>
            <Repeat2 size={14} /> Répéter chaque mois
          </button>
        )}
      </div>

      {/* #08 Pièces jointes & Garanties + OCR Ollama Vision */}
      <div className="well stack" style={{ gap: 8 }}>
        <div className="row" style={{ gap: 6 }}>
          <Paperclip size={14} />
          <strong style={{ fontSize: 13 }} className="grow">Pièces jointes & garanties ({attachments.length})</strong>
          <button className="btn btn-sm" onClick={() => runOcr()} disabled={ocrBusy} title="Lire une photo de ticket avec Ollama Vision">
            <ScanText size={13} /> {ocrBusy ? 'OCR…' : 'OCR'}
          </button>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <input
            className="input num"
            type="date"
            value={warrantyDate}
            onChange={(e) => setWarrantyDate(e.target.value)}
            title="Date de fin de garantie (optionnelle)"
            style={{ height: 32, fontSize: 12, flex: 1 }}
          />
          <button className="btn btn-sm" onClick={addAttachment}>
            <Plus size={13} /> Joindre PDF/Image
          </button>
        </div>
        {attachments.map((att) => (
          <div key={att.id} className="row" style={{ gap: 6, fontSize: 12 }}>
            <button className="link-btn ellipsis grow" style={{ textAlign: 'left', fontSize: 12 }} onClick={() => openAttachment(att.id)}>
              📎 {att.fileName}
            </button>
            {att.warrantyUntil && <span className="pill pill-accent" style={{ fontSize: 10 }}>Garantie {formatShortDate(att.warrantyUntil)}</span>}
            {att.mimeType.startsWith('image/') && (
              <button className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => runOcr(att.id)} title="Extraire montant via OCR">
                <ScanText size={13} />
              </button>
            )}
            <button className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => removeAttachment(att.id)} title="Supprimer">
              <Trash2 size={13} />
            </button>
          </div>
        ))}
      </div>

      <div className="well row muted" style={{ fontSize: 12, lineHeight: 1.45, alignItems: 'flex-start' }}>
        <FileText size={14} style={{ flex: 'none', marginTop: 1 }} />
        <span>
          {capitalize(sourceLabel(tx.source, tx.isMonthlyBase))}.
          {tx.installmentPlanId ? ' La modifier ici ne change pas les autres échéances.' : ''}
        </span>
      </div>

      <div className="row" style={{ marginTop: 4 }}>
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
      {splitOpen && (
        <SplitModal
          tx={tx}
          expenseCats={expenseCats}
          onClose={() => setSplitOpen(false)}
          onSaved={async (snap) => {
            await onSaved(snap);
            setSplitOpen(false);
          }}
        />
      )}
    </aside>
  );
}

function SplitModal({
  tx,
  expenseCats,
  onClose,
  onSaved,
}: {
  tx: TransactionRecord;
  expenseCats: CategoryRecord[];
  onClose: () => void;
  onSaved: (snap: YearSnapshot) => Promise<void>;
}) {
  const { currency, year, run, toast } = useApp();
  const [lines, setLines] = useState<{ categoryId: number; amount: string; label: string }[]>(() => {
    if (tx.splits && tx.splits.length > 0) {
      return tx.splits.map((s) => ({ categoryId: s.categoryId, amount: toEditable(s.amount), label: s.label }));
    }
    return [
      { categoryId: tx.categoryId, amount: toEditable(tx.amount), label: tx.label },
      { categoryId: expenseCats.find((c) => c.id !== tx.categoryId)?.id ?? tx.categoryId, amount: '0', label: '' },
    ];
  });

  const sum = lines.reduce((acc, l) => acc + (evalSimpleAmount(l.amount) ?? 0), 0);
  const remaining = Math.round((tx.amount - sum) * 100) / 100;

  async function save(clearAll = false) {
    const payload: TransactionSplitRecord[] = clearAll
      ? []
      : lines
          .map((l) => ({
            id: 0,
            transactionId: tx.id,
            categoryId: l.categoryId,
            amount: evalSimpleAmount(l.amount) ?? 0,
            label: l.label.trim(),
          }))
          .filter((l) => l.amount > 0 && l.categoryId > 0);

    if (!clearAll && Math.abs(remaining) > 0.01) {
      toast(`La somme des ventilations doit égaler ${formatMoney(tx.amount, currency)} (écart : ${formatMoney(remaining, currency)}).`, { kind: 'error' });
      return;
    }

    const snap = await run(
      () => callHost<YearSnapshot>('transactions.setSplits', { transactionId: tx.id, splits: payload, year }),
      'Ventilation'
    );
    if (!snap) return;
    toast(clearAll ? 'Ventilation retirée.' : 'Opération ventilée enregistrée.');
    await onSaved(snap);
  }

  return (
    <Modal
      title="Ventiler l’opération (Split)"
      onClose={onClose}
      footer={
        <>
          {(tx.splits?.length ?? 0) > 0 && (
            <button className="btn btn-danger" onClick={() => save(true)}>Retirer la ventilation</button>
          )}
          <div className="grow" />
          <button className="btn" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={() => save(false)} disabled={Math.abs(remaining) > 0.01}>
            Enregistrer la ventilation
          </button>
        </>
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        <div className="well row num" style={{ fontSize: 14 }}>
          <span className="grow">Total à répartir : <strong>{formatMoney(tx.amount, currency)}</strong></span>
          <span className={`pill ${Math.abs(remaining) <= 0.01 ? 'pill-pos' : 'pill-neg'}`}>
            Reste : {formatMoney(remaining, currency)}
          </span>
        </div>
        {lines.map((line, i) => (
          <div key={i} className="row" style={{ gap: 8 }}>
            <div style={{ flex: 2 }}>
              <Select<number>
                ariaLabel={`Catégorie ligne ${i + 1}`}
                value={line.categoryId}
                onChange={(id) => setLines((prev) => prev.map((x, idx) => (idx === i ? { ...x, categoryId: id } : x)))}
                searchable
                options={categoryOptions(expenseCats)}
              />
            </div>
            <input
              className="input num"
              style={{ width: 100 }}
              value={line.amount}
              onChange={(e) => setLines((prev) => prev.map((x, idx) => (idx === i ? { ...x, amount: e.target.value } : x)))}
              placeholder="0,00"
            />
            <input
              className="input"
              style={{ flex: 1.3 }}
              value={line.label}
              onChange={(e) => setLines((prev) => prev.map((x, idx) => (idx === i ? { ...x, label: e.target.value } : x)))}
              placeholder="Note"
            />
            {lines.length > 2 && (
              <button className="icon-btn" onClick={() => setLines((prev) => prev.filter((_, idx) => idx !== i))} aria-label="Supprimer ligne">
                <Trash2 size={14} />
              </button>
            )}
          </div>
        ))}
        <button
          className="btn btn-sm"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => setLines((prev) => [...prev, { categoryId: expenseCats[0]?.id ?? tx.categoryId, amount: remaining > 0 ? toEditable(remaining) : '0', label: '' }])}
        >
          <Plus size={14} /> Ajouter une ligne
        </button>
      </div>
    </Modal>
  );
}

/** Lendemain d’une date ISO : la récurrence démarre après l’opération d’origine pour ne pas la dupliquer. */
function nextDay(iso: string): string {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
