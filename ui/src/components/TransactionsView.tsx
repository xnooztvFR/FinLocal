import { useEffect, useMemo, useState } from 'react';
import { Check, FileUp, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { callHost } from '../api';
import type { ToastKind } from '../App';
import {
  formatDateFr,
  formatMoney,
  formatSectionFr,
  formatSourceFr,
  getLocalTodayIso,
  MONTHS_LONG,
} from '../format';
import type { CategorySection, CsvPreviewRow, TransactionRecord, YearSnapshot } from '../types';

interface Props {
  snapshot: YearSnapshot;
  currency: string;
  activeMonth: number;
  initialCategoryId?: number;
  onSnapshotUpdated: (snap: YearSnapshot) => void;
  onToast: (msg: string, kind?: ToastKind) => void;
}

export function TransactionsView({
  snapshot,
  currency,
  activeMonth,
  initialCategoryId = 0,
  onSnapshotUpdated,
  onToast,
}: Props) {
  const [txs, setTxs] = useState<TransactionRecord[]>([]);
  const [monthFilter, setMonthFilter] = useState<number>(activeMonth);
  const [sectionFilter, setSectionFilter] = useState<CategorySection | 'all'>('all');
  const [catFilter, setCatFilter] = useState<number>(initialCategoryId);
  const [showMonthlyBase, setShowMonthlyBase] = useState<boolean>(true);
  const [search, setSearch] = useState('');

  // Quick add form
  const [date, setDate] = useState(() => getLocalTodayIso(snapshot.year, activeMonth));
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [catId, setCatId] = useState<number>(
    () => snapshot.categories.find((c) => c.section === 'variable')?.id ?? snapshot.categories[0]?.id ?? 0
  );

  // Inline editing state
  const [editingTx, setEditingTx] = useState<{
    id: number;
    date: string;
    categoryId: number;
    label: string;
    amount: string;
  } | null>(null);

  // CSV preview modal
  const [csvModal, setCsvModal] = useState<{
    fileName: string;
    rows: (CsvPreviewRow & { selected: boolean; categoryId: number })[];
  } | null>(null);
  const [csvSearch, setCsvSearch] = useState('');

  const catMap = useMemo(
    () => new Map(snapshot.categories.map((c) => [c.id, c])),
    [snapshot.categories]
  );

  const groupedCategories = useMemo(() => {
    const sections: CategorySection[] = ['variable', 'fixed', 'income'];
    return sections.map((sec) => ({
      section: sec,
      label: formatSectionFr(sec),
      items: snapshot.categories.filter((c) => c.section === sec),
    }));
  }, [snapshot.categories]);

  // Sync month filter when topbar month changes
  useEffect(() => {
    setMonthFilter(activeMonth);
    setDate(getLocalTodayIso(snapshot.year, activeMonth));
  }, [activeMonth, snapshot.year]);

  useEffect(() => {
    if (initialCategoryId > 0) setCatFilter(initialCategoryId);
  }, [initialCategoryId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await callHost<TransactionRecord[]>('transactions.list', {
          year: snapshot.year,
          month: monthFilter > 0 ? monthFilter : undefined,
          categoryId: catFilter > 0 ? catFilter : undefined,
        });
        if (!cancelled) setTxs(list);
      } catch (err) {
        if (!cancelled) onToast(err instanceof Error ? err.message : 'Erreur chargement opérations', 'error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [snapshot, monthFilter, catFilter, onToast]);

  useEffect(() => {
    if (!catId && snapshot.categories.length > 0) setCatId(snapshot.categories[0].id);
  }, [snapshot.categories, catId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return txs.filter((t) => {
      if (!showMonthlyBase && t.isMonthlyBase) return false;
      const cat = catMap.get(t.categoryId);
      if (sectionFilter !== 'all' && cat?.section !== sectionFilter) return false;
      if (!q) return true;
      const cname = cat?.name.toLowerCase() ?? '';
      return t.label.toLowerCase().includes(q) || cname.includes(q);
    });
  }, [txs, showMonthlyBase, sectionFilter, search, catMap]);

  const totals = useMemo(() => {
    let income = 0;
    let expense = 0;
    for (const t of filtered) {
      const cat = catMap.get(t.categoryId);
      if (cat?.section === 'income') income += t.amount;
      else expense += t.amount;
    }
    return {
      income: Math.round(income * 100) / 100,
      expense: Math.round(expense * 100) / 100,
      net: Math.round((income - expense) * 100) / 100,
    };
  }, [filtered, catMap]);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const num = Number(amount.replace(',', '.').replace(/\s+/g, ''));
    if (!Number.isFinite(num) || num <= 0 || !catId) {
      onToast('Saisis un montant positif et choisis une catégorie.', 'error');
      return;
    }
    try {
      const res = await callHost<{ snapshot: YearSnapshot }>('transactions.add', {
        activeYear: snapshot.year,
        transaction: {
          id: 0,
          date,
          year: Number(date.slice(0, 4)),
          month: Number(date.slice(5, 7)),
          categoryId: catId,
          amount: num,
          label: label.trim() || catMap.get(catId)?.name || 'Opération',
          isMonthlyBase: false,
          source: 'Manual',
          installmentPlanId: null,
          externalHash: null,
        },
      });
      onSnapshotUpdated(res.snapshot);
      setLabel('');
      setAmount('');
      onToast('Opération enregistrée', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur lors de l’ajout', 'error');
    }
  }

  async function handleSaveEdit(tx: TransactionRecord) {
    if (!editingTx) return;
    const num = Number(editingTx.amount.replace(',', '.').replace(/\s+/g, ''));
    if (!Number.isFinite(num) || num === 0) {
      onToast('Montant invalide.', 'error');
      return;
    }
    try {
      const snap = await callHost<YearSnapshot>('transactions.update', {
        activeYear: snapshot.year,
        transaction: {
          ...tx,
          date: editingTx.date,
          categoryId: editingTx.categoryId,
          label: editingTx.label.trim() || catMap.get(editingTx.categoryId)?.name || 'Opération',
          amount: num,
        },
      });
      onSnapshotUpdated(snap);
      setEditingTx(null);
      onToast('Opération mise à jour', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur lors de la modification', 'error');
    }
  }

  async function handleDelete(id: number) {
    try {
      const snap = await callHost<YearSnapshot>('transactions.delete', { id, year: snapshot.year });
      onSnapshotUpdated(snap);
      onToast('Opération supprimée', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur lors de la suppression', 'error');
    }
  }

  async function handlePickCsv() {
    try {
      const res = await callHost<{ cancelled: boolean; fileName?: string; rows?: CsvPreviewRow[] }>(
        'csv.pickAndPreview'
      );
      if (res.cancelled || !res.rows) return;
      if (res.rows.length === 0) {
        onToast('Aucune opération reconnue dans ce CSV. Vérifie que le fichier contient Date, Libellé et Montant/Débit/Crédit.', 'error');
        return;
      }
      const fallbackCat =
        snapshot.categories.find((c) => c.section === 'variable')?.id ?? snapshot.categories[0]?.id ?? 0;
      setCsvSearch('');
      setCsvModal({
        fileName: res.fileName ?? 'releve.csv',
        rows: res.rows.map((r) => ({
          ...r,
          selected: !r.isDuplicate,
          categoryId: r.suggestedCategoryId ?? fallbackCat,
        })),
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur lecture CSV', 'error');
    }
  }

  async function handleCommitCsv() {
    if (!csvModal) return;
    const chosen = csvModal.rows
      .filter((r) => r.selected && r.categoryId > 0)
      .map((r) => ({
        date: r.date,
        label: r.label,
        amount: r.amount,
        categoryId: r.categoryId,
        externalHash: r.externalHash,
      }));
    if (chosen.length === 0) {
      setCsvModal(null);
      return;
    }
    try {
      const res = await callHost<{ added: number; snapshot: YearSnapshot }>('csv.commit', {
        year: snapshot.year,
        rows: chosen,
      });
      onSnapshotUpdated(res.snapshot);
      setCsvModal(null);
      onToast(`${res.added} opération${res.added > 1 ? 's' : ''} importée${res.added > 1 ? 's' : ''} depuis le relevé CSV`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur import CSV', 'error');
    }
  }

  function renderCategoryOptions() {
    return groupedCategories.map((g) => (
      <optgroup key={g.section} label={g.label}>
        {g.items.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </optgroup>
    ));
  }

  const csvNewCount = csvModal ? csvModal.rows.filter((r) => !r.isDuplicate).length : 0;
  const csvDupCount = csvModal ? csvModal.rows.filter((r) => r.isDuplicate).length : 0;
  const csvSelectedCount = csvModal ? csvModal.rows.filter((r) => r.selected).length : 0;

  return (
    <div>
      {/* Add form */}
      <form className="card" onSubmit={handleAdd} style={{ marginBottom: 16, padding: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <input type="date" className="input num" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
          <select className="select" value={catId} onChange={(e) => setCatId(Number(e.target.value))} aria-label="Catégorie">
            {renderCategoryOptions()}
          </select>
          <input
            className="input"
            style={{ flex: '1 1 200px' }}
            placeholder="Libellé (ex. Courses Carrefour, Pharmacie…)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          <input
            type="number"
            step="0.01"
            className="input num"
            style={{ width: 118 }}
            placeholder={`Montant ${currency}`}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <button type="submit" className="btn btn-primary">
            <Plus size={15} /> Ajouter
          </button>
          <button type="button" className="btn" onClick={handlePickCsv}>
            <FileUp size={15} /> Importer CSV bancaire
          </button>
        </div>
      </form>

      {/* Summary strip for current filter */}
      <div className="kpi-grid" style={{ marginBottom: 16 }}>
        <div className="kpi-card" style={{ padding: '12px 16px' }}>
          <div className="kpi-label">Opérations affichées</div>
          <div className="kpi-value num" style={{ fontSize: 21 }}>{filtered.length}</div>
        </div>
        <div className="kpi-card" style={{ padding: '12px 16px' }}>
          <div className="kpi-label">Total entrées</div>
          <div className="kpi-value num" style={{ fontSize: 21, color: 'var(--green)' }}>
            {formatMoney(totals.income, currency, true)}
          </div>
        </div>
        <div className="kpi-card" style={{ padding: '12px 16px' }}>
          <div className="kpi-label">Total sorties</div>
          <div className="kpi-value num" style={{ fontSize: 21, color: 'var(--red)' }}>
            {formatMoney(totals.expense > 0 ? -totals.expense : 0, currency)}
          </div>
        </div>
        <div className="kpi-card" style={{ padding: '12px 16px' }}>
          <div className="kpi-label">Solde filtré</div>
          <div
            className="kpi-value num"
            style={{ fontSize: 21, color: totals.net >= 0 ? 'var(--green)' : 'var(--red)' }}
          >
            {formatMoney(totals.net, currency, true)}
          </div>
        </div>
      </div>

      {/* Filters + table */}
      <div className="card">
        <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select className="select" value={monthFilter} onChange={(e) => setMonthFilter(Number(e.target.value))}>
              <option value={0}>Toute l’année {snapshot.year}</option>
              {MONTHS_LONG.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m} {snapshot.year}
                </option>
              ))}
            </select>

            <div className="segmented">
              {(['all', 'income', 'fixed', 'variable'] as const).map((sec) => (
                <button
                  key={sec}
                  type="button"
                  className={`segmented-btn ${sectionFilter === sec ? 'active' : ''}`}
                  style={{ padding: '4px 10px', fontSize: 12.5 }}
                  onClick={() => setSectionFilter(sec)}
                >
                  {sec === 'all' ? 'Tout' : sec === 'income' ? 'Revenus' : sec === 'fixed' ? 'Fixes' : 'Variables'}
                </button>
              ))}
            </div>

            <select className="select" value={catFilter} onChange={(e) => setCatFilter(Number(e.target.value))}>
              <option value={0}>Toutes les catégories</option>
              {renderCategoryOptions()}
            </select>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: 'var(--text-2)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showMonthlyBase}
                onChange={(e) => setShowMonthlyBase(e.target.checked)}
              />
              Inclure montants tableau
            </label>
          </div>

          <div style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 11, top: 11, color: 'var(--text-3)' }} />
            <input
              className="input"
              style={{ paddingLeft: 32, width: 220 }}
              placeholder="Rechercher un libellé…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="empty-state">
            <h4>Aucune opération sur cette sélection</h4>
            <p>Ajoutez une dépense ci-dessus, importez un relevé CSV bancaire ou élargissez vos filtres.</p>
          </div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Catégorie</th>
                <th>Libellé</th>
                <th>Origine</th>
                <th style={{ textAlign: 'right' }}>Montant</th>
                <th style={{ width: 82 }} />
              </tr>
            </thead>
            <tbody>
              {filtered.map((t) => {
                const cat = catMap.get(t.categoryId);
                const isInc = cat?.section === 'income';
                const isEdit = editingTx?.id === t.id;

                return (
                  <tr key={t.id}>
                    <td className="num">
                      {isEdit ? (
                        <input
                          type="date"
                          className="input num"
                          style={{ height: 30, fontSize: 12.5, width: 132 }}
                          value={editingTx.date}
                          onChange={(e) => setEditingTx({ ...editingTx, date: e.target.value })}
                        />
                      ) : (
                        formatDateFr(t.date)
                      )}
                    </td>
                    <td>
                      {isEdit ? (
                        <select
                          className="select"
                          style={{ height: 30, fontSize: 12.5 }}
                          value={editingTx.categoryId}
                          onChange={(e) => setEditingTx({ ...editingTx, categoryId: Number(e.target.value) })}
                        >
                          {renderCategoryOptions()}
                        </select>
                      ) : (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 500 }}>
                          <span className="dot" style={{ background: cat?.color ?? '#64748B' }} />
                          {cat?.name ?? '—'}
                        </span>
                      )}
                    </td>
                    <td>
                      {isEdit ? (
                        <input
                          className="input"
                          style={{ height: 30, fontSize: 12.5, width: '100%' }}
                          value={editingTx.label}
                          onChange={(e) => setEditingTx({ ...editingTx, label: e.target.value })}
                        />
                      ) : (
                        t.label
                      )}
                    </td>
                    <td>
                      <span className={`pill ${t.isMonthlyBase ? 'pill-neutral' : 'pill-blue'}`} style={{ fontSize: 11.5 }}>
                        {formatSourceFr(t.source, t.isMonthlyBase)}
                      </span>
                    </td>
                    <td
                      className="num"
                      style={{
                        textAlign: 'right',
                        fontWeight: 650,
                        color: isInc ? 'var(--green)' : 'var(--text)',
                      }}
                    >
                      {isEdit ? (
                        <input
                          type="number"
                          step="0.01"
                          className="input num"
                          style={{ height: 30, fontSize: 12.5, width: 92, textAlign: 'right' }}
                          value={editingTx.amount}
                          onChange={(e) => setEditingTx({ ...editingTx, amount: e.target.value })}
                        />
                      ) : (
                        <>
                          {isInc ? '+' : '−'}
                          {formatMoney(Math.abs(t.amount), currency)}
                        </>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                        {isEdit ? (
                          <>
                            <button
                              className="btn btn-primary icon-btn"
                              style={{ width: 28, height: 28 }}
                              onClick={() => handleSaveEdit(t)}
                              title="Enregistrer"
                            >
                              <Check size={13} />
                            </button>
                            <button
                              className="btn btn-ghost icon-btn"
                              style={{ width: 28, height: 28 }}
                              onClick={() => setEditingTx(null)}
                              title="Annuler"
                            >
                              <X size={13} />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              className="btn btn-ghost icon-btn"
                              style={{ width: 28, height: 28 }}
                              onClick={() =>
                                setEditingTx({
                                  id: t.id,
                                  date: t.date,
                                  categoryId: t.categoryId,
                                  label: t.label,
                                  amount: String(t.amount),
                                })
                              }
                              title="Modifier"
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              className="btn btn-ghost icon-btn"
                              style={{ width: 28, height: 28 }}
                              onClick={() => handleDelete(t.id)}
                              title="Supprimer"
                            >
                              <Trash2 size={13} color="var(--red)" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* CSV preview modal */}
      {csvModal && (
        <div className="modal-backdrop" onClick={() => setCsvModal(null)}>
          <div className="modal-card" style={{ maxWidth: 880 }} onClick={(e) => e.stopPropagation()}>
            <div className="card-header">
              <div>
                <h3 className="card-title">Import relevé bancaire · {csvModal.fileName}</h3>
                <p className="card-subtitle">
                  <strong className="num">{csvSelectedCount}</strong> sélectionnée{csvSelectedCount > 1 ? 's' : ''} ·{' '}
                  <span className="num">{csvNewCount} nouvelle{csvNewCount > 1 ? 's' : ''}</span> ·{' '}
                  <span className="num">{csvDupCount} doublon{csvDupCount > 1 ? 's' : ''} ignoré{csvDupCount > 1 ? 's' : ''}</span>
                </p>
              </div>
              <button className="btn btn-ghost icon-btn" onClick={() => setCsvModal(null)} aria-label="Fermer">
                <X size={16} />
              </button>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    setCsvModal({
                      ...csvModal,
                      rows: csvModal.rows.map((r) => ({ ...r, selected: !r.isDuplicate })),
                    })
                  }
                >
                  Sélectionner les nouvelles ({csvNewCount})
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    setCsvModal({
                      ...csvModal,
                      rows: csvModal.rows.map((r) => ({ ...r, selected: false })),
                    })
                  }
                >
                  Tout décocher
                </button>
              </div>
              <input
                className="input"
                style={{ width: 210, height: 32 }}
                placeholder="Filtrer dans l’aperçu…"
                value={csvSearch}
                onChange={(e) => setCsvSearch(e.target.value)}
              />
            </div>

            <div style={{ maxHeight: '50vh', overflowY: 'auto', marginBottom: 16 }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: 32 }} />
                    <th>Date</th>
                    <th>Libellé</th>
                    <th>Catégorie suggérée</th>
                    <th style={{ textAlign: 'right' }}>Montant</th>
                  </tr>
                </thead>
                <tbody>
                  {csvModal.rows
                    .map((r, origIdx) => ({ r, origIdx }))
                    .filter(({ r }) => !csvSearch.trim() || r.label.toLowerCase().includes(csvSearch.toLowerCase()))
                    .map(({ r, origIdx }) => (
                      <tr key={r.externalHash} style={{ opacity: r.isDuplicate ? 0.55 : 1 }}>
                        <td>
                          <input
                            type="checkbox"
                            checked={r.selected}
                            onChange={(e) => {
                              const next = [...csvModal.rows];
                              next[origIdx] = { ...r, selected: e.target.checked };
                              setCsvModal({ ...csvModal, rows: next });
                            }}
                          />
                        </td>
                        <td className="num">{formatDateFr(r.date)}</td>
                        <td>
                          {r.label}{' '}
                          {r.isDuplicate && <span className="pill pill-neutral">Déjà importé</span>}
                        </td>
                        <td>
                          <select
                            className="select"
                            style={{ height: 30, fontSize: 12.5 }}
                            value={r.categoryId}
                            onChange={(e) => {
                              const next = [...csvModal.rows];
                              next[origIdx] = { ...r, categoryId: Number(e.target.value) };
                              setCsvModal({ ...csvModal, rows: next });
                            }}
                          >
                            {renderCategoryOptions()}
                          </select>
                        </td>
                        <td
                          className="num"
                          style={{
                            textAlign: 'right',
                            fontWeight: 600,
                            color: r.isIncome ? 'var(--green)' : 'var(--text)',
                          }}
                        >
                          {r.isIncome ? '+' : '−'}
                          {formatMoney(r.amount, currency)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button className="btn" onClick={() => setCsvModal(null)}>
                Annuler
              </button>
              <button className="btn btn-primary" disabled={csvSelectedCount === 0} onClick={handleCommitCsv}>
                <Check size={15} /> Importer {csvSelectedCount} opération{csvSelectedCount > 1 ? 's' : ''}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
