import { Fragment, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  List,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { callHost } from '../api';
import type { PageId, ToastKind } from '../App';
import {
  evalSimpleAmount,
  formatDateFr,
  formatMoney,
  formatSourceFr,
  getLocalTodayIso,
  MONTHS_LONG,
  MONTHS_SHORT,
} from '../format';
import type { CategoryRecord, CategorySection, TransactionRecord, YearSnapshot } from '../types';

interface Props {
  snapshot: YearSnapshot;
  currency: string;
  activeMonth: number;
  onSelectMonth: (m: number) => void;
  onSnapshotUpdated: (snap: YearSnapshot) => void;
  onToast: (msg: string, kind?: ToastKind) => void;
  onNavigate: (page: PageId) => void;
}

export function AnnualSheetView({
  snapshot,
  currency,
  activeMonth,
  onSelectMonth,
  onSnapshotUpdated,
  onToast,
  onNavigate,
}: Props) {
  const [editing, setEditing] = useState<{ catId: number; month: number; value: string } | null>(null);
  const committingRef = useRef(false);

  const [search, setSearch] = useState('');
  const [hideEmpty, setHideEmpty] = useState(false);

  // Explicit copy source -> target
  const [copyFromMonth, setCopyFromMonth] = useState<number>(() => (activeMonth > 1 ? activeMonth - 1 : 1));
  const [copyToMonth, setCopyToMonth] = useState<number>(activeMonth);

  // Cell detail drawer
  const [drawer, setDrawer] = useState<{ cat: CategoryRecord; month: number; txs: TransactionRecord[] } | null>(null);
  const [newTxLabel, setNewTxLabel] = useState('');
  const [newTxAmount, setNewTxAmount] = useState('');
  const [newTxDate, setNewTxDate] = useState('');
  const [editingTx, setEditingTx] = useState<{ id: number; date: string; label: string; amount: string } | null>(null);

  const orderedCategoryIds = useMemo(() => {
    const sections: CategorySection[] = ['income', 'fixed', 'variable'];
    const ids: number[] = [];
    for (const s of sections) {
      for (const r of snapshot.rows) {
        if (r.category.section !== s) continue;
        if (hideEmpty && r.annualTotal === 0) continue;
        if (search.trim() && !r.category.name.toLowerCase().includes(search.toLowerCase())) continue;
        ids.push(r.category.id);
      }
    }
    return ids;
  }, [snapshot.rows, hideEmpty, search]);

  const rowMap = useMemo(() => new Map(snapshot.rows.map((r) => [r.category.id, r])), [snapshot.rows]);

  function startEditCell(catId: number, m: number) {
    const row = rowMap.get(catId);
    const total = row?.months[m - 1].total ?? 0;
    committingRef.current = false;
    setEditing({ catId, month: m, value: total === 0 ? '' : String(total) });
  }

  async function commitEdit(move?: 'nextCol' | 'prevCol' | 'nextRow') {
    if (!editing || committingRef.current) return;
    committingRef.current = true;

    const { catId, month, value } = editing;
    const evaluated = evalSimpleAmount(value);
    setEditing(null);

    if (evaluated === null) {
      onToast('Montant invalide. Utilise un nombre (ex. 45,50 ou 30+15).', 'error');
      committingRef.current = false;
      return;
    }

    const prevTotal = rowMap.get(catId)?.months[month - 1].total ?? 0;
    if (Math.abs(evaluated - prevTotal) >= 0.005) {
      try {
        const updated = await callHost<YearSnapshot>('budget.setCell', {
          categoryId: catId,
          year: snapshot.year,
          month,
          amount: evaluated,
        });
        onSnapshotUpdated(updated);
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Erreur de mise à jour', 'error');
      }
    }

    committingRef.current = false;

    if (move === 'nextCol' && month < 12) {
      startEditCell(catId, month + 1);
    } else if (move === 'prevCol' && month > 1) {
      startEditCell(catId, month - 1);
    } else if (move === 'nextRow') {
      const idx = orderedCategoryIds.indexOf(catId);
      if (idx >= 0 && idx + 1 < orderedCategoryIds.length) {
        startEditCell(orderedCategoryIds[idx + 1], month);
      }
    }
  }

  async function openCellDetails(cat: CategoryRecord, month: number) {
    try {
      const txs = await callHost<TransactionRecord[]>('transactions.list', {
        year: snapshot.year,
        month,
        categoryId: cat.id,
      });
      setDrawer({ cat, month, txs });
      setEditingTx(null);
      setNewTxDate(getLocalTodayIso(snapshot.year, month));
      setNewTxLabel('');
      setNewTxAmount('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur chargement opérations', 'error');
    }
  }

  async function addDetailTx(e: React.FormEvent) {
    e.preventDefault();
    if (!drawer) return;
    const amt = Number(newTxAmount.replace(',', '.'));
    if (!amt || amt <= 0) {
      onToast('Saisis un montant positif.', 'error');
      return;
    }

    try {
      const res = await callHost<{ snapshot: YearSnapshot }>('transactions.add', {
        activeYear: snapshot.year,
        transaction: {
          id: 0,
          date: newTxDate,
          year: snapshot.year,
          month: drawer.month,
          categoryId: drawer.cat.id,
          amount: amt,
          label: newTxLabel.trim() || drawer.cat.name,
          isMonthlyBase: false,
          source: 'Manual',
          installmentPlanId: null,
          externalHash: null,
        },
      });
      onSnapshotUpdated(res.snapshot);
      await openCellDetails(drawer.cat, drawer.month);
      onToast('Opération ajoutée', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur ajout opération', 'error');
    }
  }

  async function saveEditedDetailTx(tx: TransactionRecord) {
    if (!drawer || !editingTx) return;
    const amt = Number(editingTx.amount.replace(',', '.'));
    if (!Number.isFinite(amt) || amt === 0) {
      onToast('Montant invalide.', 'error');
      return;
    }
    try {
      const snap = await callHost<YearSnapshot>('transactions.update', {
        activeYear: snapshot.year,
        transaction: {
          ...tx,
          date: editingTx.date,
          label: editingTx.label.trim() || drawer.cat.name,
          amount: amt,
        },
      });
      onSnapshotUpdated(snap);
      await openCellDetails(drawer.cat, drawer.month);
      onToast('Opération modifiée', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur modification', 'error');
    }
  }

  async function deleteDetailTx(id: number) {
    if (!drawer) return;
    try {
      const snap = await callHost<YearSnapshot>('transactions.delete', { id, year: snapshot.year });
      onSnapshotUpdated(snap);
      await openCellDetails(drawer.cat, drawer.month);
      onToast('Opération supprimée', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur suppression', 'error');
    }
  }

  async function handleCopyMonth() {
    if (copyFromMonth === copyToMonth) {
      onToast('Choisis deux mois différents pour la reconduction.', 'info');
      return;
    }
    try {
      const res = await callHost<{ copied: number; snapshot: YearSnapshot }>('budget.copyMonth', {
        fromYear: snapshot.year,
        fromMonth: copyFromMonth,
        toYear: snapshot.year,
        toMonth: copyToMonth,
        overwrite: false,
      });
      onSnapshotUpdated(res.snapshot);
      onSelectMonth(copyToMonth);
      onToast(
        res.copied > 0
          ? `${res.copied} postes reconduits de ${MONTHS_LONG[copyFromMonth - 1]} vers ${MONTHS_LONG[copyToMonth - 1]}`
          : `Aucun poste vide à reconduire sur ${MONTHS_LONG[copyToMonth - 1]}`,
        res.copied > 0 ? 'success' : 'info'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur reconduction', 'error');
    }
  }

  async function handleExportExcel() {
    try {
      const res = await callHost<{ cancelled: boolean; path?: string }>('excel.export', { year: snapshot.year });
      if (!res.cancelled) onToast(`Export Excel enregistré : ${res.path}`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur export Excel', 'error');
    }
  }

  function renderSection(title: string, section: CategorySection) {
    const q = search.trim().toLowerCase();
    const rows = snapshot.rows.filter((r) => {
      if (r.category.section !== section) return false;
      if (hideEmpty && r.annualTotal === 0) return false;
      if (q && !r.category.name.toLowerCase().includes(q) && !r.category.groupName.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    let lastGroup = '';

    return (
      <>
        <tr className="sheet-section-row">
          <td colSpan={14}>{title}</td>
        </tr>
        {rows.map((r) => {
          const showGroup =
            section === 'fixed' && r.category.groupName && r.category.groupName !== lastGroup;
          if (showGroup) lastGroup = r.category.groupName;

          return (
            <Fragment key={r.category.id}>
              {showGroup && (
                <tr className="sheet-group-row">
                  <td colSpan={14}>{r.category.groupName}</td>
                </tr>
              )}
              <tr>
                <td>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <span className="dot" style={{ background: r.category.color }} />
                    <span style={{ fontWeight: 500 }}>{r.category.name}</span>
                  </span>
                </td>
                {r.months.map((cell, idx) => {
                  const m = idx + 1;
                  const isEdit = editing?.catId === r.category.id && editing?.month === m;
                  const isActiveCol = m === activeMonth;
                  return (
                    <td
                      key={m}
                      className={`sheet-cell num ${cell.total === 0 ? 'zero' : ''} ${isActiveCol ? 'active-col' : ''}`}
                      onClick={() => {
                        if (!isEdit) startEditCell(r.category.id, m);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        openCellDetails(r.category, m);
                      }}
                      title="Clic : modifier (accepte 30+15) · Tab : cellule suivante · Icône ou clic droit : opérations détaillées"
                    >
                      {cell.hasDetailedTransactions && <span className="sheet-cell-dot" title="Contient des opérations détaillées" />}
                      {!isEdit && (
                        <button
                          type="button"
                          className="sheet-cell-detail-btn"
                          title="Voir ou ajouter des opérations détaillées"
                          onClick={(e) => {
                            e.stopPropagation();
                            openCellDetails(r.category, m);
                          }}
                        >
                          <List size={12} />
                        </button>
                      )}
                      {isEdit ? (
                        <input
                          autoFocus
                          className="sheet-cell-input"
                          value={editing.value}
                          onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                          onBlur={() => commitEdit()}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitEdit('nextRow');
                            } else if (e.key === 'Tab') {
                              e.preventDefault();
                              commitEdit(e.shiftKey ? 'prevCol' : 'nextCol');
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              committingRef.current = true;
                              setEditing(null);
                              window.setTimeout(() => {
                                committingRef.current = false;
                              }, 0);
                            }
                          }}
                        />
                      ) : cell.total === 0 ? (
                        '—'
                      ) : (
                        formatMoney(cell.total, currency)
                      )}
                    </td>
                  );
                })}
                <td className="num" style={{ textAlign: 'right', fontWeight: 650 }}>
                  {formatMoney(r.annualTotal, currency)}
                </td>
              </tr>
            </Fragment>
          );
        })}
      </>
    );
  }

  const drawerTotal = drawer ? drawer.txs.reduce((s, t) => s + t.amount, 0) : 0;

  return (
    <div>
      {/* Toolbar */}
      <div
        className="card"
        style={{
          padding: '12px 16px',
          marginBottom: 14,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--text-3)' }} />
            <input
              className="input"
              style={{ paddingLeft: 30, width: 190, height: 34 }}
              placeholder="Filtrer une catégorie…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <button
            className={`btn btn-sm ${hideEmpty ? 'btn-primary' : ''}`}
            onClick={() => setHideEmpty((v) => !v)}
            title="Masquer les catégories à 0 € sur l’année"
          >
            {hideEmpty ? <Eye size={14} /> : <EyeOff size={14} />}
            {hideEmpty ? 'Afficher tout' : 'Masquer vides'}
          </button>

          <button className="btn btn-sm" onClick={() => onNavigate('rules')}>
            <Plus size={14} /> Catégories
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'var(--surface-2)', padding: '3px 6px', borderRadius: 9, border: '1px solid var(--border)' }}>
            <span style={{ fontSize: 12, color: 'var(--text-2)', fontWeight: 500 }}>Reconduire fixes :</span>
            <select
              className="select"
              style={{ height: 28, fontSize: 12, padding: '0 8px' }}
              value={copyFromMonth}
              onChange={(e) => setCopyFromMonth(Number(e.target.value))}
              aria-label="Mois source"
            >
              {MONTHS_SHORT.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
            <span style={{ fontSize: 12, color: 'var(--text-3)' }}>→</span>
            <select
              className="select"
              style={{ height: 28, fontSize: 12, padding: '0 8px' }}
              value={copyToMonth}
              onChange={(e) => setCopyToMonth(Number(e.target.value))}
              aria-label="Mois cible"
            >
              {MONTHS_SHORT.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
            <button className="btn btn-sm" style={{ height: 28 }} onClick={handleCopyMonth}>
              <Copy size={13} /> Copier
            </button>
          </div>

          <button className="btn btn-primary btn-sm" onClick={handleExportExcel}>
            <Download size={14} /> Exporter Excel
          </button>
        </div>
      </div>

      <div style={{ fontSize: 12.5, color: 'var(--text-2)', marginBottom: 10, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <span>
          <strong>Astuce :</strong> cliquez une cellule pour saisir un montant (ou une somme ex. <code>45+12</code>), utilisez <strong>Tab</strong> / <strong>Entrée</strong> pour naviguer, ou l’icône <List size={12} style={{ verticalAlign: -2 }} /> pour gérer le détail.
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span className="dot" style={{ background: 'var(--blue)' }} /> Point bleu = opérations détaillées incluses
        </span>
      </div>

      <div className="sheet-wrap">
        <table className="sheet-table">
          <thead>
            <tr>
              <th>Poste / Catégorie</th>
              {MONTHS_SHORT.map((m, i) => (
                <th
                  key={m}
                  className={i + 1 === activeMonth ? 'active-col' : ''}
                  style={{ cursor: 'pointer' }}
                  onClick={() => onSelectMonth(i + 1)}
                  title={`Sélectionner ${MONTHS_LONG[i]}`}
                >
                  {m}
                </th>
              ))}
              <th>Total {snapshot.year}</th>
            </tr>
          </thead>
          <tbody>
            {renderSection('Revenus', 'income')}
            <tr className="sheet-total-row">
              <td>Total Revenus</td>
              {snapshot.months.map((m) => (
                <td key={m.month} className="num" style={{ textAlign: 'right', color: 'var(--green)' }}>
                  {formatMoney(m.totalIncome, currency)}
                </td>
              ))}
              <td className="num" style={{ textAlign: 'right', color: 'var(--green)' }}>
                {formatMoney(snapshot.annual.totalIncome, currency)}
              </td>
            </tr>

            {renderSection('Dépenses fixes', 'fixed')}
            <tr className="sheet-total-row">
              <td>Total Dépenses fixes</td>
              {snapshot.months.map((m) => (
                <td key={m.month} className="num" style={{ textAlign: 'right', color: 'var(--blue)' }}>
                  {formatMoney(m.totalFixed, currency)}
                </td>
              ))}
              <td className="num" style={{ textAlign: 'right', color: 'var(--blue)' }}>
                {formatMoney(snapshot.annual.totalFixed, currency)}
              </td>
            </tr>

            <tr className="sheet-total-row">
              <td>Reste pour dépenses variables</td>
              {snapshot.months.map((m) => (
                <td key={m.month} className="num" style={{ textAlign: 'right' }}>
                  {formatMoney(m.remainingForVariable, currency)}
                </td>
              ))}
              <td className="num" style={{ textAlign: 'right' }}>
                {formatMoney(snapshot.annual.remainingForVariable, currency)}
              </td>
            </tr>

            {snapshot.transferRules.map((tr) => (
              <tr key={tr.rule.id} className="sheet-rule-row">
                <td>{tr.rule.name}</td>
                {tr.months.map((val, idx) => (
                  <td key={idx} className="num" style={{ textAlign: 'right' }}>
                    {formatMoney(val, currency)}
                  </td>
                ))}
                <td className="num" style={{ textAlign: 'right' }}>
                  {formatMoney(tr.annualTotal, currency)}
                </td>
              </tr>
            ))}

            {renderSection('Dépenses variables', 'variable')}
            <tr className="sheet-total-row">
              <td>Total Dépenses variables</td>
              {snapshot.months.map((m) => (
                <td key={m.month} className="num" style={{ textAlign: 'right', color: 'var(--red)' }}>
                  {formatMoney(m.totalVariable, currency)}
                </td>
              ))}
              <td className="num" style={{ textAlign: 'right', color: 'var(--red)' }}>
                {formatMoney(snapshot.annual.totalVariable, currency)}
              </td>
            </tr>

            <tr className="sheet-savings-row">
              <td>Reste au total (Épargne / Exceptionnel)</td>
              {snapshot.months.map((m) => (
                <td
                  key={m.month}
                  className="num"
                  style={{ textAlign: 'right', color: m.netSavings < 0 ? 'var(--red)' : undefined }}
                >
                  {formatMoney(m.netSavings, currency, true)}
                </td>
              ))}
              <td className="num" style={{ textAlign: 'right', color: snapshot.annual.netSavings < 0 ? 'var(--red)' : undefined }}>
                {formatMoney(snapshot.annual.netSavings, currency, true)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Cell detail modal */}
      {drawer && (
        <div className="modal-backdrop" onClick={() => setDrawer(null)}>
          <div className="modal-card" style={{ maxWidth: 660 }} onClick={(e) => e.stopPropagation()}>
            <div className="card-header">
              <div>
                <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="dot" style={{ background: drawer.cat.color, width: 10, height: 10 }} />
                  {drawer.cat.name} · {MONTHS_LONG[drawer.month - 1]} {snapshot.year}
                </h3>
                <p className="card-subtitle">
                  Total de la cellule : <strong className="num" style={{ color: 'var(--text)' }}>{formatMoney(drawerTotal, currency)}</strong> · {drawer.txs.length} ligne{drawer.txs.length > 1 ? 's' : ''}
                </p>
              </div>
              <button className="btn btn-ghost icon-btn" onClick={() => setDrawer(null)} aria-label="Fermer">
                <X size={16} />
              </button>
            </div>

            <form onSubmit={addDetailTx} style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
              <input
                type="date"
                className="input num"
                style={{ width: 142 }}
                value={newTxDate}
                onChange={(e) => setNewTxDate(e.target.value)}
              />
              <input
                className="input"
                style={{ flex: '1 1 180px' }}
                placeholder="Libellé (ex. Supermarché, Facture…)"
                value={newTxLabel}
                onChange={(e) => setNewTxLabel(e.target.value)}
              />
              <input
                type="number"
                step="0.01"
                className="input num"
                style={{ width: 104 }}
                placeholder={`Montant ${currency}`}
                value={newTxAmount}
                onChange={(e) => setNewTxAmount(e.target.value)}
              />
              <button type="submit" className="btn btn-primary btn-sm">
                <Plus size={14} /> Ajouter
              </button>
            </form>

            {drawer.txs.length === 0 ? (
              <div className="empty-state" style={{ padding: '24px 0' }}>
                <p>Aucune opération dans cette cellule pour le moment.</p>
              </div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Libellé</th>
                    <th style={{ textAlign: 'right' }}>Montant</th>
                    <th style={{ width: 80 }} />
                  </tr>
                </thead>
                <tbody>
                  {drawer.txs.map((t) => {
                    const isRowEdit = editingTx?.id === t.id;
                    return (
                      <tr key={t.id}>
                        <td className="num">
                          {isRowEdit ? (
                            <input
                              type="date"
                              className="input num"
                              style={{ height: 30, fontSize: 12.5, width: 130 }}
                              value={editingTx.date}
                              onChange={(e) => setEditingTx({ ...editingTx, date: e.target.value })}
                            />
                          ) : (
                            formatDateFr(t.date)
                          )}
                        </td>
                        <td>
                          {isRowEdit ? (
                            <input
                              className="input"
                              style={{ height: 30, fontSize: 12.5, width: '100%' }}
                              value={editingTx.label}
                              onChange={(e) => setEditingTx({ ...editingTx, label: e.target.value })}
                            />
                          ) : (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              {t.label}
                              <span className={`pill ${t.isMonthlyBase ? 'pill-neutral' : 'pill-blue'}`} style={{ fontSize: 11 }}>
                                {formatSourceFr(t.source, t.isMonthlyBase)}
                              </span>
                            </span>
                          )}
                        </td>
                        <td className="num" style={{ textAlign: 'right', fontWeight: 600 }}>
                          {isRowEdit ? (
                            <input
                              type="number"
                              step="0.01"
                              className="input num"
                              style={{ height: 30, fontSize: 12.5, width: 88, textAlign: 'right' }}
                              value={editingTx.amount}
                              onChange={(e) => setEditingTx({ ...editingTx, amount: e.target.value })}
                            />
                          ) : (
                            formatMoney(t.amount, currency)
                          )}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                            {isRowEdit ? (
                              <>
                                <button className="btn btn-primary icon-btn" style={{ width: 28, height: 28 }} onClick={() => saveEditedDetailTx(t)} title="Enregistrer">
                                  <Check size={13} />
                                </button>
                                <button className="btn btn-ghost icon-btn" style={{ width: 28, height: 28 }} onClick={() => setEditingTx(null)} title="Annuler">
                                  <X size={13} />
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  className="btn btn-ghost icon-btn"
                                  style={{ width: 28, height: 28 }}
                                  onClick={() =>
                                    setEditingTx({ id: t.id, date: t.date, label: t.label, amount: String(t.amount) })
                                  }
                                  title="Modifier"
                                >
                                  <Pencil size={13} />
                                </button>
                                <button
                                  className="btn btn-ghost icon-btn"
                                  style={{ width: 28, height: 28 }}
                                  onClick={() => deleteDetailTx(t.id)}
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

            <p style={{ margin: '14px 0 0', fontSize: 12, color: 'var(--text-3)' }}>
              Les opérations détaillées s’additionnent automatiquement sans doublon avec la saisie directe dans le tableau annuel.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
