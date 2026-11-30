import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  CheckSquare,
  Copy,
  FileText,
  GitBranch,
  Hash,
  Link2,
  Paperclip,
  Plus,
  Repeat2,
  ScanText,
  Search,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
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
import { isTyping, Segmented } from './ui';
import { Select } from './Select';
import { RecurringModal } from './GoalsPage';
import { catIcon, categoryOptions, sectionWash } from '../categories';

type Kind = 'all' | 'expense' | 'income';
type Scope = 'month' | 'year';
type SortMode = 'date_desc' | 'amount_desc' | 'amount_asc' | 'label_asc';
type DetailTab = 'general' | 'split' | 'receipts';

export function OperationsPage() {
  const { snapshot, allCategories, accounts, refreshAccounts, year, month, currency, navState, clearNavState, run, confirm, setSnapshot, toast, navigate, openQuickAdd } = useApp();
  const [list, setList] = useState<TransactionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [scope, setScope] = useState<Scope>('month');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<Kind>('all');
  const [catFilter, setCatFilter] = useState(0);
  const [accFilter, setAccFilter] = useState(0);
  const [tagFilter, setTagFilter] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('date_desc');
  const [tagsSummary, setTagsSummary] = useState<TagSummary[]>([]);
  const [showBase, setShowBase] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detailDirty, setDetailDirty] = useState(false);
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
  }, [year, month, scope, query, kind, catFilter, accFilter, tagFilter, showBase, sortMode]);

  useEffect(() => {
    if (navState.categoryId !== undefined) setCatFilter(navState.categoryId);
    if (navState.transactionId !== undefined) setSelectedId(navState.transactionId);
    if (navState.openImport) setImportOpen(true);
    if (navState.categoryId !== undefined || navState.transactionId !== undefined || navState.openImport) clearNavState();
  }, [navState, clearNavState]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const params = scope === 'year' ? { year } : { year, month };
    callHost<TransactionRecord[]>('transactions.list', params)
      .then((l) => alive && setList(l))
      .catch(() => alive && setList([]))
      .finally(() => alive && setLoading(false));
    callHost<TagSummary[]>('tags.summary', { year })
      .then((ts) => alive && setTagsSummary(ts ?? []))
      .catch(() => alive && setTagsSummary([]));
    return () => {
      alive = false;
    };
  }, [snapshot, year, month, scope]);

  const catById = useMemo(() => new Map(allCategories.map((c) => [c.id, c])), [allCategories]);
  const accById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const activeAccounts = useMemo(() => accounts.filter((a) => !a.isArchived), [accounts]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const qAmount = evalSimpleAmount(q);
    const out = list.filter((t) => {
      if (!showBase && t.isMonthlyBase) return false;
      const cat = catById.get(t.categoryId);
      const income = cat?.section === 'income';
      if (kind === 'income' && !income) return false;
      if (kind === 'expense' && income) return false;
      if (catFilter && t.categoryId !== catFilter && !(t.splits ?? []).some((s) => s.categoryId === catFilter)) return false;
      if (accFilter && t.accountId !== accFilter) return false;
      if (tagFilter && !(t.tags ?? []).some((tg) => tg.toLowerCase() === tagFilter.toLowerCase())) return false;
      if (q) {
        const hay = `${t.label} ${cat?.name ?? ''} ${(t.tags ?? []).map((x) => '#' + x).join(' ')}`.toLowerCase();
        const amountHit = qAmount !== null && /^[\d\s.,]+$/.test(q) && Math.abs(Math.abs(t.amount) - qAmount) < 0.01;
        if (!hay.includes(q) && !amountHit) return false;
      }
      return true;
    });

    return out.sort((a, b) => {
      if (sortMode === 'amount_desc') return b.amount - a.amount || b.date.localeCompare(a.date);
      if (sortMode === 'amount_asc') return a.amount - b.amount || b.date.localeCompare(a.date);
      if (sortMode === 'label_asc') return (a.label || '').localeCompare(b.label || '', 'fr') || b.date.localeCompare(a.date);
      return b.date.localeCompare(a.date) || b.id - a.id;
    });
  }, [list, query, kind, catFilter, accFilter, tagFilter, showBase, catById, sortMode]);

  const visibleFiltered = useMemo(() => filtered.slice(0, visibleLimit), [filtered, visibleLimit]);
  const groups = useMemo(() => {
    if (sortMode !== 'date_desc') {
      return visibleFiltered.length ? [['Résultats triés', visibleFiltered] as [string, TransactionRecord[]]] : [];
    }
    const map = new Map<string, TransactionRecord[]>();
    for (const t of visibleFiltered) {
      const k = t.date.slice(0, 10);
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(t);
    }
    return [...map.entries()];
  }, [visibleFiltered, sortMode]);

  const signed = useCallback((t: TransactionRecord) => (catById.get(t.categoryId)?.section === 'income' ? t.amount : -t.amount), [catById]);
  const budgetFiltered = useMemo(() => filtered.filter((t) => !t.isInternalTransfer), [filtered]);
  const spent = budgetFiltered.reduce((s, t) => s + (signed(t) < 0 ? -signed(t) : 0), 0);
  const received = budgetFiltered.reduce((s, t) => s + (signed(t) > 0 ? signed(t) : 0), 0);
  const selected = list.find((t) => t.id === selectedId) ?? null;

  const selectableFiltered = useMemo(() => filtered.filter((t) => !t.isMonthlyBase), [filtered]);
  const allChecked = selectableFiltered.length > 0 && selectableFiltered.every((t) => checkedIds.has(t.id));
  const checkedList = useMemo(() => filtered.filter((t) => checkedIds.has(t.id)), [filtered, checkedIds]);
  const checkedSum = useMemo(() => checkedList.reduce((s, t) => s + signed(t), 0), [checkedList, signed]);

  const selectTx = useCallback(
    async (nextId: number | null) => {
      if (nextId === selectedId) {
        if (detailDirty) {
          const ok = await confirm({
            title: 'Quitter sans enregistrer ?',
            message: 'Vous avez des modifications non enregistrées sur cette opération.',
            confirmLabel: 'Abandonner',
            danger: true,
          });
          if (!ok) return;
        }
        setDetailDirty(false);
        setSelectedId(null);
        return;
      }
      if (detailDirty) {
        const ok = await confirm({
          title: 'Modifications non enregistrées',
          message: 'Si vous changez d’opération maintenant, vos modifications en cours seront perdues.',
          confirmLabel: 'Changer sans enregistrer',
          danger: true,
        });
        if (!ok) return;
      }
      setDetailDirty(false);
      setSelectedId(nextId);
    },
    [selectedId, detailDirty, confirm]
  );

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
    selectTx(t.id === selectedId ? null : t.id);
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

  function toggleAllChecked() {
    if (allChecked) setCheckedIds(new Set());
    else setCheckedIds(new Set(selectableFiltered.map((t) => t.id)));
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
    if (selectedId && ids.includes(selectedId)) {
      setDetailDirty(false);
      setSelectedId(null);
    }
    await refreshAccounts();
    toast(`${res.deleted} opération(s) supprimée(s).`);
  }

  const keyStateRef = useRef({ filtered, selectedId, selected, remove: (_t: TransactionRecord) => {}, selectTx });
  keyStateRef.current = { filtered, selectedId, selected, remove, selectTx };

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
        void st.selectTx(st.filtered[next].id);
        listRef.current?.querySelector(`[data-id="${st.filtered[next].id}"]`)?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Delete' && st.selected && !st.selected.isMonthlyBase) {
        e.preventDefault();
        st.remove(st.selected);
      } else if (e.key === 'Escape') {
        void st.selectTx(null);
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
    setDetailDirty(false);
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
  const hasFilters = Boolean(query || catFilter || accFilter || tagFilter || kind !== 'all');

  return (
    <div className="page page-fixed">
      <header className="page-head">
        <div className="grow">
          {scope === 'year' ? (
            <div>
              <div className="page-kicker num">{list.filter((t) => !t.isMonthlyBase).length} opérations sur toute l’année</div>
              <h1 className="page-title">Opérations <span className="soft num">{year}</span></h1>
            </div>
          ) : (
            <MonthHeader kicker={`${list.filter((t) => !t.isMonthlyBase).length} opérations ce mois-ci`} />
          )}
        </div>
        <Segmented<Scope>
          label="Période affichée"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'month', label: 'Ce mois' },
            { value: 'year', label: `Année ${year}` },
          ]}
        />
        <button className="btn" data-tour="ops-import" onClick={() => setImportOpen(true)}>
          <Upload size={15} /> Importer
        </button>
        <button className="btn btn-primary" onClick={() => openQuickAdd(catFilter ? { categoryId: catFilter } : undefined)}>
          <Plus size={16} /> Ajouter
        </button>
      </header>

      {/* Barre de filtres compacte */}
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <label className="search grow" style={{ minWidth: 200 }}>
          <Search size={16} />
          <span className="sr-only">Rechercher</span>
          <input ref={searchRef} type="search" placeholder="Rechercher libellé, montant ou #tag  (/)" value={query} onChange={(e) => setQuery(e.target.value)} />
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
        <div style={{ width: 220 }}>
          <Select<number>
            ariaLabel="Catégorie"
            size="sm"
            value={catFilter}
            onChange={setCatFilter}
            searchable
            options={[{ value: 0, label: 'Toutes catégories', icon: '🗂️' }, ...categoryOptions(snapshot.categories)]}
          />
        </div>
        {activeAccounts.length > 0 && (
          <div style={{ width: 185 }}>
            <Select<number>
              ariaLabel="Compte bancaire"
              size="sm"
              value={accFilter}
              onChange={setAccFilter}
              options={[{ value: 0, label: 'Tous comptes', icon: '🏦' }, ...activeAccounts.map((a) => ({ value: a.id, label: a.name, icon: a.icon || '🏦' }))]}
            />
          </div>
        )}
        <div style={{ width: 165 }}>
          <Select<SortMode>
            ariaLabel="Trier par"
            size="sm"
            value={sortMode}
            onChange={setSortMode}
            options={[
              { value: 'date_desc', label: 'Date récente', icon: '📅' },
              { value: 'amount_desc', label: 'Montant ↓', icon: '⬇️' },
              { value: 'amount_asc', label: 'Montant ↑', icon: '⬆️' },
              { value: 'label_asc', label: 'Libellé A→Z', icon: '🔤' },
            ]}
          />
        </div>
      </div>

      {/* #07 Barre de filtres #Tags */}
      {tagsSummary.length > 0 && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: -6 }}>
          <span className="faint" style={{ fontSize: 12, marginRight: 2 }}><Hash size={12} style={{ verticalAlign: 'middle' }} /> Tags {year} :</span>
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
        <section className={`ops-list ${checkedIds.size > 0 ? 'has-checks' : ''}`} aria-label="Liste des opérations">
          <div className="ops-stats num">
            {selectableFiltered.length > 0 && (
              <button
                className="icon-btn"
                style={{ width: 32, height: 32 }}
                onClick={toggleAllChecked}
                title={allChecked ? 'Tout désélectionner' : 'Tout sélectionner'}
                aria-label={allChecked ? 'Tout désélectionner' : 'Tout sélectionner'}
              >
                {allChecked ? <CheckSquare size={16} color="var(--accent)" /> : <Square size={16} />}
              </button>
            )}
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
            <label className="row faint" style={{ fontSize: 12.5, gap: 6, cursor: 'pointer' }}>
              <input type="checkbox" checked={showBase} onChange={(e) => setShowBase(e.target.checked)} style={{ width: 15, height: 15, accentColor: 'var(--accent)' }} />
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
              <div className="empty" style={{ paddingTop: 50 }}>
                <strong>
                  {hasFilters
                    ? 'Aucune opération ne correspond'
                    : scope === 'year'
                      ? `Aucune opération en ${year}`
                      : `Aucune opération en ${MONTHS_LONG[month - 1]}`}
                </strong>
                {hasFilters ? (
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      setQuery('');
                      setCatFilter(0);
                      setAccFilter(0);
                      setTagFilter('');
                      setKind('all');
                    }}
                  >
                    Effacer les filtres
                  </button>
                ) : (
                  <span>Cliquez sur « + Ajouter », appuyez sur Ctrl+K, ou glissez un relevé bancaire sur la fenêtre.</span>
                )}
              </div>
            )}
            {groups.map(([date, items]) => {
              const sum = items.reduce((s, t) => s + (t.isInternalTransfer ? 0 : signed(t)), 0);
              return (
                <div key={date}>
                  <div className="day-head num">
                    <span className="d">
                      {sortMode === 'date_desc' ? formatDayHeading(date) : `${date} (${filtered.length})`}
                    </span>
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
                            selectTx(t.id === selectedId ? null : t.id);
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
                        <span className="ico sm" style={{ background: sectionWash(cat?.section) }}>{catIcon(cat)}</span>
                        <span className="grow" style={{ minWidth: 0 }}>
                          <span className="label">
                            <span className="ellipsis">{t.label || cat?.name || 'Sans libellé'}</span>
                            {t.source === 'Recurring' && <span className="pill pill-accent" style={{ fontSize: 10 }}>🔁</span>}
                            {t.isInternalTransfer && <span className="pill pill-neutral" style={{ fontSize: 10 }}>Virement</span>}
                            {(t.splits?.length ?? 0) > 0 && <span className="pill pill-accent" style={{ fontSize: 10 }}>Split {t.splits!.length}</span>}
                            {t.linkedTransactionId && <span className="pill pill-pos" style={{ fontSize: 10 }}>Remb.</span>}
                            {(t.attachmentCount ?? 0) > 0 && <span className="pill pill-neutral" style={{ fontSize: 10 }}>📎 {t.attachmentCount}</span>}
                          </span>
                          <span className="meta">
                            {sortMode !== 'date_desc' ? `${formatShortDate(t.date)} · ` : ''}
                            {cat?.name ?? 'Catégorie supprimée'}
                            {acc ? ` · ${acc.name}` : ''}
                            {t.isMonthlyBase ? ' · libre' : t.installmentPlanId ? ' · en N fois' : ''}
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
              <div style={{ padding: '12px 16px', textAlign: 'center' }}>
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
            onDirtyChange={setDetailDirty}
            onDelete={() => remove(selected)}
            onSaved={async (snap) => {
              setDetailDirty(false);
              setSnapshot(snap);
              await refreshAccounts();
            }}
            onAttachmentsCount={(txId, count) => {
              setList((prev) => prev.map((it) => (it.id === txId ? { ...it, attachmentCount: count } : it)));
            }}
            onDuplicated={(id) => {
              setDetailDirty(false);
              setSelectedId(id);
            }}
            onOpenYear={() => navigate('year')}
            onClose={() => selectTx(null)}
          />
        ) : (
          <MonthBreakdown list={list.filter((t) => !t.isMonthlyBase)} scope={scope} onPick={(id) => setCatFilter(id)} />
        )}
      </div>

      {checkedIds.size > 0 && (
        <div className="batch-bar num" role="region" aria-label="Actions par lot">
          <strong>{checkedIds.size} sélectionnée{checkedIds.size > 1 ? 's' : ''}</strong>
          <span className="pill pill-accent">{formatMoney(checkedSum, currency, { sign: 'always' })}</span>
          <div style={{ width: 200 }}>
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
              style={{ width: 120, height: 32, fontSize: 13 }}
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

function MonthBreakdown({ list, scope, onPick }: { list: TransactionRecord[]; scope: Scope; onPick: (catId: number) => void }) {
  const { snapshot, currency, month, year } = useApp();
  const rows = snapshot.rows
    .map((r) => ({ cat: r.category, total: scope === 'year' ? r.annualTotal : r.months[month - 1].total }))
    .filter((r) => r.cat.section !== 'income' && r.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, 8);
  const max = Math.max(1, ...rows.map((r) => r.total));

  return (
    <aside className="op-detail" aria-label="Répartition des dépenses">
      <div>
        <h2 className="card-title">Où part l’argent</h2>
        <p className="faint" style={{ fontSize: 13, marginTop: 3 }}>
          {list.length} opération{list.length > 1 ? 's' : ''} {scope === 'year' ? `en ${year}` : `en ${MONTHS_LONG[month - 1]}`}. Cliquez une ligne à gauche pour l’éditer.
        </p>
      </div>
      {rows.length === 0 && <p className="faint" style={{ fontSize: 13.5 }}>Aucune dépense sur cette période.</p>}
      <div className="stack" style={{ gap: 10 }}>
        {rows.map((r) => (
          <button key={r.cat.id} onClick={() => onPick(r.cat.id)} style={{ border: 0, background: 'none', padding: 0, textAlign: 'left' }} title="Filtrer sur cette catégorie">
            <div className="row num" style={{ fontSize: 13.5, marginBottom: 4 }}>
              <span style={{ fontFamily: 'var(--emoji)' }}>{catIcon(r.cat)}</span>
              <span className="grow ellipsis" style={{ fontWeight: 550 }}>{r.cat.name}</span>
              <strong style={{ fontWeight: 650 }}>{formatMoney(r.total, currency, { decimals: 'none' })}</strong>
            </div>
            <div className="progress" style={{ height: 5 }}>
              <span style={{ width: `${(r.total / max) * 100}%`, background: r.cat.section === 'fixed' ? 'var(--accent)' : 'var(--sec-variable)' }} />
            </div>
          </button>
        ))}
      </div>
      <div className="grow" />
      <p className="faint" style={{ fontSize: 12, lineHeight: 1.55 }}>
        <ArrowUpDown size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
        Raccourcis : <code>/</code> chercher · <code>↑↓</code> parcourir · <code>Ctrl/Maj+Clic</code> actions par lot · glissez un relevé CSV/OFX/QIF n’importe où.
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
  onDirtyChange,
  onDelete,
  onSaved,
  onAttachmentsCount,
  onDuplicated,
  onOpenYear,
  onClose,
}: {
  tx: TransactionRecord;
  allMonthTx: TransactionRecord[];
  cat: CategoryRecord | undefined;
  expenseCats: CategoryRecord[];
  incomeCats: CategoryRecord[];
  onDirtyChange: (dirty: boolean) => void;
  onDelete: () => void;
  onSaved: (s: YearSnapshot) => void | Promise<void>;
  onAttachmentsCount: (txId: number, count: number) => void;
  onDuplicated: (id: number) => void;
  onOpenYear: () => void;
  onClose: () => void;
}) {
  const { currency, year, run, toast, snapshot, allCategories, accounts } = useApp();
  const [tab, setTab] = useState<DetailTab>('general');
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

  // Ventilation inline (#04)
  const [splitLines, setSplitLines] = useState<{ categoryId: number; amount: string; label: string }[]>(() => {
    if (tx.splits && tx.splits.length > 0) {
      return tx.splits.map((s) => ({ categoryId: s.categoryId, amount: toEditable(s.amount), label: s.label }));
    }
    return [
      { categoryId: tx.categoryId, amount: toEditable(tx.amount), label: tx.label },
      { categoryId: expenseCats.find((c) => c.id !== tx.categoryId)?.id ?? tx.categoryId, amount: '0', label: '' },
    ];
  });

  // Pièces jointes (#08)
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
      [...new Set(
        tagsText
          .split(/[\s,;]+/)
          .map((s) => s.trim().replace(/^#/, '').toLowerCase())
          .filter((s) => s.length > 0)
      )],
    [tagsText]
  );

  const parsed = evalSimpleAmount(amount);
  const newCat = allCategories.find((c) => c.id === categoryId);
  const income = (newCat ?? cat)?.section === 'income';
  const origTags = (tx.tags ?? []).map((t) => t.toLowerCase()).join(',');
  const dirty =
    label.trim() !== tx.label.trim() ||
    categoryId !== tx.categoryId ||
    date !== tx.date.slice(0, 10) ||
    accountId !== (tx.accountId ?? 0) ||
    linkedTxId !== (tx.linkedTransactionId ?? 0) ||
    parsedTags.join(',') !== origTags ||
    (parsed !== null && Math.abs(parsed - tx.amount) > 0.004);
  const valid = parsed !== null && parsed > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date) && categoryId > 0;

  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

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

  const splitSum = splitLines.reduce((acc, l) => acc + (evalSimpleAmount(l.amount) ?? 0), 0);
  const splitRemaining = Math.round((tx.amount - splitSum) * 100) / 100;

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

  async function saveSplits(clearAll = false) {
    const payload: TransactionSplitRecord[] = clearAll
      ? []
      : splitLines
          .map((l) => ({
            id: 0,
            transactionId: tx.id,
            categoryId: l.categoryId,
            amount: evalSimpleAmount(l.amount) ?? 0,
            label: l.label.trim(),
          }))
          .filter((l) => l.amount > 0 && l.categoryId > 0);

    if (!clearAll && Math.abs(splitRemaining) > 0.01) {
      toast(`La somme doit égaler ${formatMoney(tx.amount, currency)}.`, { kind: 'error' });
      return;
    }
    const snap = await run(
      () => callHost<YearSnapshot>('transactions.setSplits', { transactionId: tx.id, splits: payload, year }),
      'Ventilation'
    );
    if (!snap) return;
    if (clearAll) {
      setSplitLines([
        { categoryId: tx.categoryId, amount: toEditable(tx.amount), label: tx.label },
        { categoryId: expenseCats.find((c) => c.id !== tx.categoryId)?.id ?? tx.categoryId, amount: '0', label: '' },
      ]);
    }
    await onSaved(snap);
    toast(clearAll ? 'Ventilation retirée.' : 'Ventilation enregistrée.');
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
    toast('Copie ajoutée à la date d’aujourd’hui.');
  }

  async function addAttachment() {
    const res = await run(
      () => callHost<{ cancelled: boolean; attachments?: AttachmentRecord[] }>('attachments.pickAndAdd', { transactionId: tx.id, warrantyUntil: warrantyDate || null }),
      'Pièce jointe'
    );
    if (res && !res.cancelled && res.attachments) {
      setAttachments(res.attachments);
      onAttachmentsCount(tx.id, res.attachments.length);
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
      onAttachmentsCount(tx.id, res.length);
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
    setTab('general');
    toast(`Ticket analysé (${res.model || 'Ollama Vision'}) — vérifiez puis enregistrez.`);
  }

  if (tx.isMonthlyBase) {
    return (
      <aside className="op-detail" aria-label="Détail">
        <div className="row" style={{ gap: 12 }}>
          <span className="ico" style={{ background: sectionWash(cat?.section) }}>{catIcon(cat)}</span>
          <div className="grow">
            <div className="detail-amount num">{formatMoney(income ? tx.amount : -tx.amount, currency)}</div>
            <div className="faint" style={{ fontSize: 13 }}>{cat?.name}, {MONTHS_LONG[tx.month - 1]}</div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Fermer"><X size={16} /></button>
        </div>
        <div className="well muted" style={{ fontSize: 13.5, lineHeight: 1.5 }}>
          Ce montant vient du tableau annuel : c’est la part du total non détaillée en opérations datées. Modifiez-le depuis la page Année.
        </div>
        <button className="btn" onClick={onOpenYear}>Ouvrir l’année</button>
      </aside>
    );
  }

  return (
    <aside
      className="op-detail op-detail-shell"
      aria-label="Détail de l’opération"
      onKeyDown={(e) => {
        if ((e.ctrlKey && e.key.toLowerCase() === 's') || (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && tab === 'general')) {
          e.preventDefault();
          save();
        }
      }}
    >
      {/* En-tête fixe */}
      <div className="row" style={{ gap: 12 }}>
        <span className="ico" style={{ background: sectionWash(newCat?.section) }}>{catIcon(newCat)}</span>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="detail-amount num" style={{ color: income ? 'var(--pos)' : undefined }}>
            {parsed !== null ? formatMoney(income ? parsed : -parsed, currency, { sign: 'always' }) : '—'}
          </div>
          <div className="faint ellipsis" style={{ fontSize: 12.5 }}>{/^\d{4}-\d{2}-\d{2}$/.test(date) ? formatFullDate(date) : ''}</div>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Fermer le détail" title="Fermer (Échap)">
          <X size={16} />
        </button>
      </div>

      {/* Onglets propres du panneau */}
      <div className="detail-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'general'} onClick={() => setTab('general')}>
          Général {dirty && <span className="dirty-dot" title="Modifications non enregistrées" />}
        </button>
        {!income && (
          <button role="tab" aria-selected={tab === 'split'} onClick={() => setTab('split')}>
            <GitBranch size={13} /> Split {(tx.splits?.length ?? 0) > 0 ? `(${tx.splits!.length})` : ''}
          </button>
        )}
        <button role="tab" aria-selected={tab === 'receipts'} onClick={() => setTab('receipts')}>
          <Paperclip size={13} /> Reçus {attachments.length > 0 ? `(${attachments.length})` : ''}
        </button>
      </div>

      {/* Corps scrollable */}
      <div className="op-detail-body">
        {tab === 'general' && (
          <div className="stack" style={{ gap: 11 }}>
            <label className="field">
              Libellé
              <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Sans libellé" />
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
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

            {income && linkableExpenses.length > 0 && (
              <div className="field">
                <span className="row" style={{ gap: 5 }}><Link2 size={13} /> Remboursement lié</span>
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

            {categoryId !== tx.categoryId && label.trim() && (
              <label className="row" style={{ gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
                <input type="checkbox" checked={learnRule} onChange={(e) => setLearnRule(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
                <span>Mémoriser en Smart Rule pour les futurs imports</span>
              </label>
            )}

            {tx.source !== 'Recurring' && (
              <button className="btn btn-soft btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setRepeat(true)}>
                <Repeat2 size={14} /> Répéter chaque mois
              </button>
            )}

            <div className="well row muted" style={{ fontSize: 12, lineHeight: 1.4, alignItems: 'flex-start' }}>
              <FileText size={14} style={{ flex: 'none', marginTop: 1 }} />
              <span>
                {capitalize(sourceLabel(tx.source, tx.isMonthlyBase))}.
                {tx.installmentPlanId ? ' Modifier ici ne change pas les autres échéances.' : ''}
              </span>
            </div>
          </div>
        )}

        {tab === 'split' && !income && (
          <div className="stack" style={{ gap: 10 }}>
            <div className="well row num" style={{ fontSize: 13 }}>
              <span className="grow">Total : <strong>{formatMoney(tx.amount, currency)}</strong></span>
              <span className={`pill ${Math.abs(splitRemaining) <= 0.01 ? 'pill-pos' : 'pill-neg'}`}>
                Reste : {formatMoney(splitRemaining, currency)}
              </span>
            </div>
            {splitLines.map((line, i) => (
              <div key={i} className="well stack" style={{ gap: 6, padding: 10 }}>
                <div className="row" style={{ gap: 6 }}>
                  <div className="grow">
                    <Select<number>
                      ariaLabel={`Catégorie ligne ${i + 1}`}
                      size="sm"
                      value={line.categoryId}
                      onChange={(id) => setSplitLines((prev) => prev.map((x, idx) => (idx === i ? { ...x, categoryId: id } : x)))}
                      searchable
                      options={categoryOptions(expenseCats)}
                    />
                  </div>
                  {splitLines.length > 2 && (
                    <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => setSplitLines((prev) => prev.filter((_, idx) => idx !== i))} aria-label="Supprimer ligne">
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <input
                    className="input num"
                    style={{ width: 96, height: 34 }}
                    value={line.amount}
                    onChange={(e) => setSplitLines((prev) => prev.map((x, idx) => (idx === i ? { ...x, amount: e.target.value } : x)))}
                    placeholder="0,00"
                  />
                  <input
                    className="input grow"
                    style={{ height: 34 }}
                    value={line.label}
                    onChange={(e) => setSplitLines((prev) => prev.map((x, idx) => (idx === i ? { ...x, label: e.target.value } : x)))}
                    placeholder="Note"
                  />
                </div>
              </div>
            ))}
            <div className="row" style={{ gap: 6 }}>
              <button
                className="btn btn-sm"
                onClick={() => setSplitLines((prev) => [...prev, { categoryId: expenseCats[0]?.id ?? tx.categoryId, amount: splitRemaining > 0 ? toEditable(splitRemaining) : '0', label: '' }])}
              >
                <Plus size={13} /> Ligne
              </button>
              <div className="grow" />
              {(tx.splits?.length ?? 0) > 0 && (
                <button className="btn btn-sm btn-danger" onClick={() => saveSplits(true)}>Retirer</button>
              )}
              <button className="btn btn-sm btn-primary" onClick={() => saveSplits(false)} disabled={Math.abs(splitRemaining) > 0.01}>
                Appliquer
              </button>
            </div>
          </div>
        )}

        {tab === 'receipts' && (
          <div className="stack" style={{ gap: 10 }}>
            <div className="row" style={{ gap: 6 }}>
              <input
                className="input num"
                type="date"
                value={warrantyDate}
                onChange={(e) => setWarrantyDate(e.target.value)}
                title="Fin de garantie (optionnelle)"
                style={{ height: 34, fontSize: 12.5, flex: 1 }}
              />
              <button className="btn btn-sm btn-primary" onClick={addAttachment}>
                <Plus size={13} /> Joindre
              </button>
            </div>
            <button className="btn btn-sm btn-soft" onClick={() => runOcr()} disabled={ocrBusy} style={{ justifyContent: 'flex-start' }}>
              <ScanText size={14} /> {ocrBusy ? 'Analyse OCR en cours…' : 'Lire un ticket via Ollama Vision (OCR)'}
            </button>
            {attachments.length === 0 ? (
              <p className="faint" style={{ fontSize: 13 }}>Aucun ticket ou facture joint (PDF, PNG, JPG stockés en local).</p>
            ) : (
              attachments.map((att) => (
                <div key={att.id} className="well row" style={{ gap: 6, padding: '8px 10px', fontSize: 12.5 }}>
                  <button className="link-btn ellipsis grow" style={{ textAlign: 'left', fontSize: 12.5 }} onClick={() => openAttachment(att.id)}>
                    📎 {att.fileName}
                  </button>
                  {att.warrantyUntil && <span className="pill pill-accent" style={{ fontSize: 10 }}>Gar. {formatShortDate(att.warrantyUntil)}</span>}
                  {att.mimeType.startsWith('image/') && (
                    <button className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => runOcr(att.id)} title="Extraire montant via OCR">
                      <ScanText size={13} />
                    </button>
                  )}
                  <button className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => removeAttachment(att.id)} title="Supprimer">
                    <Trash2 size={13} />
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Pied d'action toujours visible (sticky) */}
      <div className="op-detail-foot">
        <button className="icon-btn" style={{ color: 'var(--neg)' }} onClick={onDelete} title="Supprimer (Suppr)" aria-label="Supprimer">
          <Trash2 size={17} />
        </button>
        <button className="icon-btn" onClick={duplicate} title="Dupliquer à la date d’aujourd’hui" aria-label="Dupliquer">
          <Copy size={17} />
        </button>
        <div className="grow" />
        <button className="btn btn-primary btn-sm" onClick={save} disabled={!dirty || !valid || busy} title="Enregistrer (Ctrl+S)">
          {busy ? 'Enregistrement…' : dirty ? 'Enregistrer' : 'À jour'}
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

function nextDay(iso: string): string {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
