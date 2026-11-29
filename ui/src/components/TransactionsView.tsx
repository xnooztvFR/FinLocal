import { useEffect, useState } from 'react';
import { Check, FileUp, Plus, Search, Trash2, X } from 'lucide-react';
import { callHost } from '../api';
import { formatDateFr, formatMoney, MONTHS_LONG } from '../format';
import type { CsvPreviewRow, TransactionRecord, YearSnapshot } from '../types';

interface Props {
  snapshot: YearSnapshot;
  currency: string;
  activeMonth: number;
  onSnapshotUpdated: (snap: YearSnapshot) => void;
  onToast: (msg: string) => void;
}

export function TransactionsView({ snapshot, currency, activeMonth, onSnapshotUpdated, onToast }: Props) {
  const [txs, setTxs] = useState<TransactionRecord[]>([]);
  const [monthFilter, setMonthFilter] = useState<number>(activeMonth);
  const [catFilter, setCatFilter] = useState<number>(0);
  const [search, setSearch] = useState('');

  // Quick add form
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [catId, setCatId] = useState<number>(() => snapshot.categories[0]?.id ?? 0);

  // CSV preview modal
  const [csvModal, setCsvModal] = useState<{
    fileName: string;
    rows: (CsvPreviewRow & { selected: boolean; categoryId: number })[];
  } | null>(null);

  const catMap = new Map(snapshot.categories.map((c) => [c.id, c]));

  async function reload() {
    const list = await callHost<TransactionRecord[]>('transactions.list', {
      year: snapshot.year,
      month: monthFilter > 0 ? monthFilter : undefined,
      categoryId: catFilter > 0 ? catFilter : undefined,
    });
    setTxs(list);
  }

  useEffect(() => {
    reload();
  }, [snapshot, monthFilter, catFilter]);

  useEffect(() => {
    if (!catId && snapshot.categories.length > 0) setCatId(snapshot.categories[0].id);
  }, [snapshot.categories, catId]);

  const filtered = txs.filter((t) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    const cname = catMap.get(t.categoryId)?.name.toLowerCase() ?? '';
    return t.label.toLowerCase().includes(q) || cname.includes(q);
  });

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const num = Number(amount.replace(',', '.'));
    if (!num || num <= 0 || !catId) return;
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
    onToast('Opération enregistrée');
  }

  async function handleDelete(id: number) {
    const snap = await callHost<YearSnapshot>('transactions.delete', { id, year: snapshot.year });
    onSnapshotUpdated(snap);
    onToast('Opération supprimée');
  }

  async function handlePickCsv() {
    try {
      const res = await callHost<{ cancelled: boolean; fileName?: string; rows?: CsvPreviewRow[] }>(
        'csv.pickAndPreview'
      );
      if (res.cancelled || !res.rows) return;
      if (res.rows.length === 0) {
        onToast('Aucune opération reconnue dans ce CSV.');
        return;
      }
      const fallbackCat = snapshot.categories[0]?.id ?? 0;
      setCsvModal({
        fileName: res.fileName ?? 'releve.csv',
        rows: res.rows.map((r) => ({
          ...r,
          selected: !r.isDuplicate,
          categoryId: r.suggestedCategoryId ?? fallbackCat,
        })),
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur lecture CSV');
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
    const res = await callHost<{ added: number; snapshot: YearSnapshot }>('csv.commit', {
      year: snapshot.year,
      rows: chosen,
    });
    onSnapshotUpdated(res.snapshot);
    setCsvModal(null);
    onToast(`${res.added} opérations importées depuis le relevé CSV`);
  }

  return (
    <div>
      {/* Add form */}
      <form className="card" onSubmit={handleAdd} style={{ marginBottom: 16, padding: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <input type="date" className="input num" value={date} onChange={(e) => setDate(e.target.value)} />
          <select className="select" value={catId} onChange={(e) => setCatId(Number(e.target.value))}>
            {snapshot.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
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
            style={{ width: 112 }}
            placeholder="Montant €"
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

      {/* Filters + table */}
      <div className="card">
        <div className="card-header" style={{ flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <select className="select" value={monthFilter} onChange={(e) => setMonthFilter(Number(e.target.value))}>
              <option value={0}>Toute l’année {snapshot.year}</option>
              {MONTHS_LONG.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m} {snapshot.year}
                </option>
              ))}
            </select>
            <select className="select" value={catFilter} onChange={(e) => setCatFilter(Number(e.target.value))}>
              <option value={0}>Toutes les catégories</option>
              {snapshot.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 11, top: 11, color: 'var(--text-3)' }} />
            <input
              className="input"
              style={{ paddingLeft: 32, width: 220 }}
              placeholder="Rechercher…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <p style={{ color: 'var(--text-3)', textAlign: 'center', padding: '32px 0' }}>
            Aucune opération trouvée sur cette période.
          </p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Catégorie</th>
                <th>Libellé</th>
                <th>Origine</th>
                <th style={{ textAlign: 'right' }}>Montant</th>
                <th style={{ width: 42 }} />
              </tr>
            </thead>
            <tbody>
              {filtered.map((t) => {
                const cat = catMap.get(t.categoryId);
                const isInc = cat?.section === 'income';
                return (
                  <tr key={t.id}>
                    <td className="num">{formatDateFr(t.date)}</td>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 500 }}>
                        <span style={{ width: 8, height: 8, borderRadius: 99, background: cat?.color ?? '#64748B' }} />
                        {cat?.name ?? '—'}
                      </span>
                    </td>
                    <td>{t.label}</td>
                    <td>
                      <span className="pill pill-neutral">{t.isMonthlyBase ? 'Mensuel' : t.source}</span>
                    </td>
                    <td
                      className="num"
                      style={{
                        textAlign: 'right',
                        fontWeight: 600,
                        color: isInc ? 'var(--green)' : 'var(--text)',
                      }}
                    >
                      {isInc ? '+' : '−'}
                      {formatMoney(t.amount, currency)}
                    </td>
                    <td>
                      <button className="btn btn-ghost icon-btn" onClick={() => handleDelete(t.id)} title="Supprimer">
                        <Trash2 size={14} color="var(--red)" />
                      </button>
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
          <div className="modal-card" style={{ maxWidth: 820 }} onClick={(e) => e.stopPropagation()}>
            <div className="card-header">
              <div>
                <h3 className="card-title">Import CSV · {csvModal.fileName}</h3>
                <p className="card-subtitle">
                  {csvModal.rows.filter((r) => r.selected).length} opérations sélectionnées (les doublons sont décochés automatiquement)
                </p>
              </div>
              <button className="btn btn-ghost icon-btn" onClick={() => setCsvModal(null)}>
                <X size={16} />
              </button>
            </div>

            <div style={{ maxHeight: '52vh', overflowY: 'auto', marginBottom: 16 }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: 32 }} />
                    <th>Date</th>
                    <th>Libellé</th>
                    <th>Catégorie</th>
                    <th style={{ textAlign: 'right' }}>Montant</th>
                  </tr>
                </thead>
                <tbody>
                  {csvModal.rows.map((r, idx) => (
                    <tr key={r.externalHash} style={{ opacity: r.isDuplicate ? 0.55 : 1 }}>
                      <td>
                        <input
                          type="checkbox"
                          checked={r.selected}
                          onChange={(e) => {
                            const next = [...csvModal.rows];
                            next[idx] = { ...r, selected: e.target.checked };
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
                            next[idx] = { ...r, categoryId: Number(e.target.value) };
                            setCsvModal({ ...csvModal, rows: next });
                          }}
                        >
                          {snapshot.categories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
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
              <button className="btn btn-primary" onClick={handleCommitCsv}>
                <Check size={15} /> Importer la sélection
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
