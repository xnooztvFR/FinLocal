import { memo, useCallback, useMemo, useState } from 'react';
import { Check, FileText, Upload } from 'lucide-react';
import { callHost } from '../api';
import { formatMoney, formatShortDate } from '../format';
import { useApp } from '../store';
import type { CsvPreviewRow, YearSnapshot } from '../types';
import { Modal } from './ui';
import { Select } from './Select';
import { categoryOptions } from '../categories';

type Tab = 'new' | 'todo' | 'dup';
interface Row extends CsvPreviewRow {
  key: string;
  categoryId: number;
  include: boolean;
}

/** Clé de rapprochement des libellés bancaires : on retire dates, numéros et préfixes de carte. */
function labelKey(label: string): string {
  return label
    .toUpperCase()
    .replace(/\b(CB|CARTE|PRLV|PRELEVEMENT|VIR|VIREMENT|SEPA|PAIEMENT|PAR|RECU|EMIS)\b/g, ' ')
    .replace(/[0-9/.:*-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 2)
    .join(' ');
}

export function ImportCsvModal({ onClose }: { onClose: () => void }) {
  const { snapshot, currency, year, setSnapshot, toast, run } = useApp();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [tab, setTab] = useState<Tab>('new');
  const [visibleLimit, setVisibleLimit] = useState(60);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(0);

  const cats = useMemo(() => snapshot.categories.filter((c) => !c.isArchived), [snapshot.categories]);
  const incomeCats = useMemo(() => cats.filter((c) => c.section === 'income'), [cats]);
  const expenseCats = useMemo(() => cats.filter((c) => c.section !== 'income'), [cats]);
  const incomeOptions = useMemo(() => categoryOptions(incomeCats), [incomeCats]);
  const expenseOptions = useMemo(() => categoryOptions(expenseCats), [expenseCats]);

  async function pick() {
    setBusy(true);
    const res = await run(
      () => callHost<{ cancelled: boolean; fileName?: string; rows?: CsvPreviewRow[] }>('csv.pickAndPreview'),
      'Lecture du relevé'
    );
    setBusy(false);
    if (!res || res.cancelled || !res.rows) return;
    if (res.rows.length === 0) {
      toast('Aucune opération trouvée dans ce fichier. Vérifiez qu’il s’agit bien d’un export CSV de votre banque.', { kind: 'error' });
      return;
    }
    setFileName(res.fileName ?? 'relevé.csv');
    setRows(
      res.rows.map((r, i) => ({
        ...r,
        key: `${r.externalHash}-${i}`,
        categoryId: r.suggestedCategoryId ?? 0,
        include: !r.isDuplicate,
      }))
    );
    setTab('new');
    setVisibleLimit(60);
    setStep(2);
  }

  const fresh = useMemo(() => rows.filter((r) => !r.isDuplicate), [rows]);
  const dups = useMemo(() => rows.filter((r) => r.isDuplicate), [rows]);
  const todo = useMemo(() => fresh.filter((r) => r.include && !r.categoryId), [fresh]);
  const ready = useMemo(() => fresh.filter((r) => r.include && r.categoryId > 0), [fresh]);
  const visible = useMemo(() => (tab === 'new' ? fresh : tab === 'todo' ? fresh.filter((r) => !r.categoryId) : dups), [tab, fresh, dups]);
  const renderedRows = useMemo(() => visible.slice(0, visibleLimit), [visible, visibleLimit]);

  const setCategory = useCallback(
    (key: string, categoryId: number) => {
      setRows((prev) => {
        const target = prev.find((r) => r.key === key);
        if (!target) return prev;
        const k = labelKey(target.label);
        let alsoApplied = 0;
        const next = prev.map((r) => {
          if (r.key === key) return { ...r, categoryId };
          if (!r.isDuplicate && !r.categoryId && r.isIncome === target.isIncome && k && labelKey(r.label) === k) {
            alsoApplied++;
            return { ...r, categoryId };
          }
          return r;
        });
        if (alsoApplied > 0) toast(`Catégorie appliquée aussi à ${alsoApplied} opération(s) au libellé proche.`, { kind: 'info' });
        return next;
      });
    },
    [toast]
  );

  const toggleInclude = useCallback((key: string, checked: boolean) => {
    setRows((p) => p.map((x) => (x.key === key ? { ...x, include: checked } : x)));
  }, []);

  async function commit() {
    setBusy(true);
    const res = await run(
      () =>
        callHost<{ added: number; snapshot: YearSnapshot }>('csv.commit', {
          year,
          rows: ready.map((r) => ({ date: r.date, label: r.label, amount: Math.abs(r.amount), categoryId: r.categoryId, externalHash: r.externalHash })),
        }),
      'Import'
    );
    setBusy(false);
    if (!res) return;
    setSnapshot(res.snapshot);
    setAdded(res.added);
    setStep(3);
  }

  const stepClass = (n: number) => (step > n ? 'done' : step === n ? 'current' : '');

  return (
    <Modal
      title="Importer un relevé"
      wide
      onClose={onClose}
      bodyClassName="import-body"
      footer={
        step === 2 ? (
          <>
            <div className="grow muted" style={{ fontSize: 14 }}>
              {todo.length > 0
                ? `${todo.length} opération(s) sans catégorie ne seront pas importées.`
                : 'Les catégories proposées viennent de vos libellés et imports précédents.'}
            </div>
            <button className="btn btn-ghost" onClick={onClose}>Annuler</button>
            <button className="btn btn-primary" onClick={commit} disabled={busy || ready.length === 0}>
              Importer {ready.length} opération{ready.length > 1 ? 's' : ''}
            </button>
          </>
        ) : step === 3 ? (
          <>
            <div className="grow" />
            <button className="btn btn-primary" onClick={onClose} autoFocus>Voir les opérations</button>
          </>
        ) : undefined
      }
    >
      <ol className="steps" style={{ padding: 0 }}>
        <li className={stepClass(1)}><span className="n">{step > 1 ? <Check size={14} strokeWidth={2.6} /> : 1}</span>Choisir le fichier</li>
        <li aria-hidden="true" className="sep" />
        <li className={stepClass(2)}><span className="n">{step > 2 ? <Check size={14} strokeWidth={2.6} /> : 2}</span>Vérifier les catégories</li>
        <li aria-hidden="true" className="sep" />
        <li className={stepClass(3)}><span className="n">{step > 3 ? <Check size={14} strokeWidth={2.6} /> : 3}</span>Importer</li>
      </ol>

      {step === 1 && (
        <div className="empty" style={{ padding: '40px 20px' }}>
          <div className="avatar tone-fixed" style={{ width: 56, height: 56 }}>
            <Upload size={24} />
          </div>
          <strong>Choisissez l’export CSV de votre banque</strong>
          <span style={{ maxWidth: 460 }}>
            Téléchargez le relevé au format CSV depuis votre espace bancaire. FinLocal reconnaît les formats des banques françaises et ignore
            les opérations déjà importées.
          </span>
          <button className="btn btn-primary" onClick={pick} disabled={busy} autoFocus style={{ marginTop: 8 }}>
            <FileText size={16} /> {busy ? 'Lecture…' : 'Choisir un fichier CSV'}
          </button>
        </div>
      )}

      {step === 2 && (
        <>
          <div className="well row" style={{ padding: '14px 18px', gap: 16 }}>
            <div className="grow" style={{ fontSize: 15, lineHeight: 1.5 }}>
              <strong style={{ fontWeight: 600 }}>{fileName}</strong> contient {rows.length} opération{rows.length > 1 ? 's' : ''}.
              <br />
              <span className="muted">
                {fresh.length} nouvelle{fresh.length > 1 ? 's' : ''}
                {dups.length > 0 ? `, ${dups.length} déjà dans FinLocal (ignorée${dups.length > 1 ? 's' : ''})` : ''}.
              </span>
            </div>
            <button className="btn btn-sm btn-surface" onClick={pick} disabled={busy}>Choisir un autre fichier</button>
          </div>

          <div className="tabs" role="tablist" aria-label="Filtrer">
            <button role="tab" aria-selected={tab === 'new'} onClick={() => { setTab('new'); setVisibleLimit(60); }}>Nouvelles {fresh.length}</button>
            {todo.length > 0 && (
              <button role="tab" className="warn" aria-selected={tab === 'todo'} onClick={() => { setTab('todo'); setVisibleLimit(60); }}>
                Sans catégorie {todo.length}
              </button>
            )}
            {dups.length > 0 && (
              <button role="tab" aria-selected={tab === 'dup'} onClick={() => { setTab('dup'); setVisibleLimit(60); }}>Déjà importées {dups.length}</button>
            )}
          </div>

          <div
            style={{ maxHeight: '44vh', overflow: 'auto', margin: '0 -4px', padding: '0 4px' }}
            onScroll={(e) => {
              const el = e.currentTarget;
              if (visibleLimit < visible.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 180) {
                setVisibleLimit((lim) => Math.min(visible.length, lim + 60));
              }
            }}
          >
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 36 }}><span className="sr-only">Inclure</span></th>
                  <th style={{ width: 84 }}>Date</th>
                  <th>Libellé de la banque</th>
                  <th style={{ width: 230 }}>Catégorie</th>
                  <th className="r" style={{ width: 130 }}>Montant</th>
                </tr>
              </thead>
              <tbody>
                {renderedRows.map((r) => (
                  <CsvTableRow
                    key={r.key}
                    row={r}
                    currency={currency}
                    options={r.isIncome ? incomeOptions : expenseOptions}
                    onToggle={toggleInclude}
                    onCategory={setCategory}
                  />
                ))}
              </tbody>
            </table>
            {visibleLimit < visible.length && (
              <div style={{ padding: '12px 0', textAlign: 'center' }}>
                <button className="btn btn-sm" onClick={() => setVisibleLimit((lim) => Math.min(visible.length, lim + 80))}>
                  Afficher plus ({visible.length - visibleLimit} restante{visible.length - visibleLimit > 1 ? 's' : ''})
                </button>
              </div>
            )}
            {visible.length === 0 && <div className="empty">Rien à afficher ici.</div>}
          </div>
        </>
      )}

      {step === 3 && (
        <div className="empty" style={{ padding: '48px 20px' }}>
          <div className="avatar tone-income" style={{ width: 56, height: 56 }}>
            <Check size={26} strokeWidth={2.4} />
          </div>
          <strong>
            {added} opération{added > 1 ? 's' : ''} importée{added > 1 ? 's' : ''}
          </strong>
          <span>Les totaux de l’année et vos budgets sont déjà à jour.</span>
        </div>
      )}
    </Modal>
  );
}

const CsvTableRow = memo(function CsvTableRow({
  row: r,
  currency,
  options,
  onToggle,
  onCategory,
}: {
  row: Row;
  currency: string;
  options: ReturnType<typeof categoryOptions>;
  onToggle: (key: string, checked: boolean) => void;
  onCategory: (key: string, id: number) => void;
}) {
  return (
    <tr className={r.isDuplicate || !r.include ? 'dup' : ''}>
      <td>
        {!r.isDuplicate && (
          <input
            type="checkbox"
            checked={r.include}
            aria-label={`Inclure ${r.label}`}
            onChange={(e) => onToggle(r.key, e.target.checked)}
            style={{ width: 18, height: 18, accentColor: 'var(--accent)' }}
          />
        )}
      </td>
      <td className="muted">{formatShortDate(r.date)}</td>
      <td style={{ fontWeight: 500, maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.label}>
        {r.label}
      </td>
      <td>
        {r.isDuplicate ? (
          <span className="faint" style={{ fontSize: 14 }}>Déjà importée</span>
        ) : (
          <Select<number>
            ariaLabel={`Catégorie pour ${r.label}`}
            value={r.categoryId}
            onChange={(id) => onCategory(r.key, id)}
            size="sm"
            variant="ghost"
            attention={!r.categoryId}
            placeholder="À choisir"
            searchable
            options={options}
          />
        )}
      </td>
      <td className="r" style={{ fontWeight: 600, color: r.isIncome ? 'var(--pos)' : undefined }}>
        {formatMoney(r.isIncome ? Math.abs(r.amount) : -Math.abs(r.amount), currency, { sign: 'always' })}
      </td>
    </tr>
  );
});
