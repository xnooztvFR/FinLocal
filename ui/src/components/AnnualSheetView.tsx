import { Fragment, useState } from 'react';
import { Copy, Download, Plus, Trash2, X } from 'lucide-react';
import { callHost } from '../api';
import { formatDateFr, formatMoney, MONTHS_LONG, MONTHS_SHORT } from '../format';
import type { CategoryRecord, CategorySection, TransactionRecord, YearSnapshot } from '../types';

interface Props {
  snapshot: YearSnapshot;
  currency: string;
  activeMonth: number;
  onSnapshotUpdated: (snap: YearSnapshot) => void;
  onToast: (msg: string) => void;
}

export function AnnualSheetView({ snapshot, currency, activeMonth, onSnapshotUpdated, onToast }: Props) {
  const [editing, setEditing] = useState<{ catId: number; month: number; value: string } | null>(null);
  const [drawer, setDrawer] = useState<{ cat: CategoryRecord; month: number; txs: TransactionRecord[] } | null>(null);
  const [newTxLabel, setNewTxLabel] = useState('');
  const [newTxAmount, setNewTxAmount] = useState('');
  const [newTxDate, setNewTxDate] = useState('');

  async function commitEdit() {
    if (!editing) return;
    const raw = editing.value.replace(',', '.').replace(/\s+/g, '').trim();
    const num = raw === '' ? 0 : Number(raw);
    const { catId, month } = editing;
    setEditing(null);
    if (Number.isNaN(num)) return;

    try {
      const updated = await callHost<YearSnapshot>('budget.setCell', {
        categoryId: catId,
        year: snapshot.year,
        month,
        amount: num,
      });
      onSnapshotUpdated(updated);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur de mise à jour');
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
      const mm = String(month).padStart(2, '0');
      const day = String(Math.min(new Date().getDate(), 28)).padStart(2, '0');
      setNewTxDate(`${snapshot.year}-${mm}-${day}`);
      setNewTxLabel('');
      setNewTxAmount('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur chargement opérations');
    }
  }

  async function addDetailTx(e: React.FormEvent) {
    e.preventDefault();
    if (!drawer) return;
    const amt = Number(newTxAmount.replace(',', '.'));
    if (!amt || amt <= 0) return;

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
    onToast('Opération ajoutée');
  }

  async function deleteDetailTx(id: number) {
    if (!drawer) return;
    const snap = await callHost<YearSnapshot>('transactions.delete', { id, year: snapshot.year });
    onSnapshotUpdated(snap);
    await openCellDetails(drawer.cat, drawer.month);
  }

  async function handleCopyPrev() {
    try {
      const res = await callHost<{ copied: number; snapshot: YearSnapshot }>('budget.copyPrevMonth', {
        year: snapshot.year,
        month: activeMonth,
        overwrite: false,
      });
      onSnapshotUpdated(res.snapshot);
      onToast(
        res.copied > 0
          ? `${res.copied} postes reconduits vers ${MONTHS_LONG[activeMonth - 1]}`
          : `Aucun poste vide à reconduire sur ${MONTHS_LONG[activeMonth - 1]}`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur reconduction');
    }
  }

  async function handleExportExcel() {
    try {
      const res = await callHost<{ cancelled: boolean; path?: string }>('excel.export', { year: snapshot.year });
      if (!res.cancelled) onToast(`Export Excel enregistré : ${res.path}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur export Excel');
    }
  }

  function renderSection(title: string, section: CategorySection) {
    const rows = snapshot.rows.filter((r) => r.category.section === section);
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
                    <span style={{ width: 7, height: 7, borderRadius: 99, background: r.category.color }} />
                    <span style={{ fontWeight: 500 }}>{r.category.name}</span>
                  </span>
                </td>
                {r.months.map((cell, idx) => {
                  const m = idx + 1;
                  const isEdit = editing?.catId === r.category.id && editing?.month === m;
                  return (
                    <td
                      key={m}
                      className={`sheet-cell num ${cell.total === 0 ? 'zero' : ''}`}
                      onClick={() => {
                        if (!isEdit) {
                          setEditing({
                            catId: r.category.id,
                            month: m,
                            value: cell.total === 0 ? '' : String(cell.total),
                          });
                        }
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        openCellDetails(r.category, m);
                      }}
                      title="Clic : modifier le total · Clic droit : voir / ajouter des opérations détaillées"
                    >
                      {cell.hasDetailedTransactions && <span className="sheet-cell-dot" />}
                      {isEdit ? (
                        <input
                          autoFocus
                          className="sheet-cell-input"
                          value={editing.value}
                          onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                          onBlur={commitEdit}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitEdit();
                            if (e.key === 'Escape') setEditing(null);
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
                <td className="num" style={{ textAlign: 'right', fontWeight: 600 }}>
                  {formatMoney(r.annualTotal, currency)}
                </td>
              </tr>
            </Fragment>
          );
        })}
      </>
    );
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
        <div style={{ fontSize: 13, color: 'var(--text-2)' }}>
          <strong>Clic</strong> sur une cellule pour éditer le montant · <strong>Clic droit</strong> pour gérer le détail des opérations (point bleu).
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-sm" onClick={handleCopyPrev}>
            <Copy size={14} /> Reconduire fixes vers {MONTHS_LONG[activeMonth - 1]}
          </button>
          <button className="btn btn-primary btn-sm" onClick={handleExportExcel}>
            <Download size={14} /> Exporter Excel (.xlsx)
          </button>
        </div>
      </div>

      <div className="sheet-wrap">
        <table className="sheet-table">
          <thead>
            <tr>
              <th>Poste / Catégorie</th>
              {MONTHS_SHORT.map((m) => (
                <th key={m}>{m}</th>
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
              <td className="num" style={{ textAlign: 'right' }}>
                {formatMoney(snapshot.annual.netSavings, currency, true)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Cell detail modal */}
      {drawer && (
        <div className="modal-backdrop" onClick={() => setDrawer(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="card-header">
              <div>
                <h3 className="card-title">
                  {drawer.cat.name} · {MONTHS_LONG[drawer.month - 1]} {snapshot.year}
                </h3>
                <p className="card-subtitle">Opérations incluses dans cette cellule</p>
              </div>
              <button className="btn btn-ghost icon-btn" onClick={() => setDrawer(null)}>
                <X size={16} />
              </button>
            </div>

            <form onSubmit={addDetailTx} style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
              <input
                type="date"
                className="input num"
                style={{ width: 138 }}
                value={newTxDate}
                onChange={(e) => setNewTxDate(e.target.value)}
              />
              <input
                className="input"
                style={{ flex: 1 }}
                placeholder="Libellé (ex. Leclerc)"
                value={newTxLabel}
                onChange={(e) => setNewTxLabel(e.target.value)}
              />
              <input
                type="number"
                step="0.01"
                className="input num"
                style={{ width: 96 }}
                placeholder="Montant"
                value={newTxAmount}
                onChange={(e) => setNewTxAmount(e.target.value)}
              />
              <button type="submit" className="btn btn-primary btn-sm">
                <Plus size={14} />
              </button>
            </form>

            {drawer.txs.length === 0 ? (
              <p style={{ color: 'var(--text-3)', textAlign: 'center', padding: '18px 0' }}>
                Aucune opération dans cette cellule.
              </p>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Libellé</th>
                    <th style={{ textAlign: 'right' }}>Montant</th>
                    <th style={{ width: 40 }} />
                  </tr>
                </thead>
                <tbody>
                  {drawer.txs.map((t) => (
                    <tr key={t.id}>
                      <td className="num">{formatDateFr(t.date)}</td>
                      <td>
                        {t.label}{' '}
                        {t.isMonthlyBase && <span className="pill pill-neutral">Mensuel</span>}
                      </td>
                      <td className="num" style={{ textAlign: 'right', fontWeight: 600 }}>
                        {formatMoney(t.amount, currency)}
                      </td>
                      <td>
                        <button className="btn btn-ghost icon-btn" onClick={() => deleteDetailTx(t.id)}>
                          <Trash2 size={14} color="var(--red)" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
