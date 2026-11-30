import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, FileText, Sliders, Upload } from 'lucide-react';
import { callHost } from '../api';
import { formatMoney, formatShortDate } from '../format';
import { useApp } from '../store';
import type { CsvColumnMapping, CsvPreviewRow, RawCsvPreview, YearSnapshot } from '../types';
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

interface PreviewResponse {
  cancelled: boolean;
  fileName?: string;
  format?: string;
  rows?: CsvPreviewRow[];
  rawPreview?: RawCsvPreview | null;
}

export function ImportCsvModal({ onClose, initialFile }: { onClose: () => void; initialFile?: File | null }) {
  const { snapshot, accounts, refreshAccounts, currency, year, setSnapshot, toast, run } = useApp();
  const initialConsumed = useRef(false);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [fileName, setFileName] = useState('');
  const [format, setFormat] = useState('CSV');
  const [rows, setRows] = useState<Row[]>([]);
  const [rawPreview, setRawPreview] = useState<RawCsvPreview | null>(null);
  const [showMapping, setShowMapping] = useState(false);
  const [mapping, setMapping] = useState<CsvColumnMapping>({
    separator: ';',
    headerRowIndex: 0,
    dateCol: 0,
    labelCol: 1,
    amountCol: 2,
    debitCol: -1,
    creditCol: -1,
  });
  const [tab, setTab] = useState<Tab>('new');
  const [visibleLimit, setVisibleLimit] = useState(60);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [accountId, setAccountId] = useState<number>(0);
  const [learnRules, setLearnRules] = useState(true);

  const cats = useMemo(() => snapshot.categories.filter((c) => !c.isArchived), [snapshot.categories]);
  const incomeCats = useMemo(() => cats.filter((c) => c.section === 'income'), [cats]);
  const expenseCats = useMemo(() => cats.filter((c) => c.section !== 'income'), [cats]);
  const incomeOptions = useMemo(() => categoryOptions(incomeCats), [incomeCats]);
  const expenseOptions = useMemo(() => categoryOptions(expenseCats), [expenseCats]);
  const activeAccounts = useMemo(() => accounts.filter((a) => !a.isArchived), [accounts]);

  function applyPreviewResponse(res: PreviewResponse) {
    setFileName(res.fileName ?? 'relevé');
    setFormat(res.format ?? 'CSV');
    setRawPreview(res.rawPreview ?? null);
    if (res.rawPreview) {
      setMapping({
        separator: res.rawPreview.detectedSeparator || ';',
        headerRowIndex: 0,
        dateCol: 0,
        labelCol: Math.min(1, Math.max(0, res.rawPreview.headers.length - 1)),
        amountCol: Math.min(2, Math.max(0, res.rawPreview.headers.length - 1)),
        debitCol: -1,
        creditCol: -1,
      });
    }
    const list = res.rows ?? [];
    setRows(
      list.map((r, i) => ({
        ...r,
        key: `${r.externalHash}-${i}`,
        categoryId: r.suggestedCategoryId ?? 0,
        include: !r.isDuplicate,
      }))
    );
    setTab('new');
    setVisibleLimit(60);
    setShowMapping(list.length === 0 && Boolean(res.rawPreview));
    setStep(2);
    if (list.length === 0 && res.rawPreview) {
      toast('Format CSV non reconnu automatiquement — configurez les colonnes manuellement ci-dessous.', { kind: 'info' });
    }
  }

  async function pick() {
    setBusy(true);
    const res = await run(() => callHost<PreviewResponse>('csv.pickAndPreview'), 'Lecture du relevé');
    setBusy(false);
    if (!res || res.cancelled) return;
    if ((!res.rows || res.rows.length === 0) && !res.rawPreview) {
      toast('Aucune opération trouvée dans ce fichier. Formats acceptés : CSV, OFX, QFX, QIF.', { kind: 'error' });
      return;
    }
    applyPreviewResponse(res);
  }

  async function handleDroppedFile(file: File) {
    if (file.size > 25 * 1024 * 1024) {
      toast('Le fichier dépasse la taille maximale autorisée (25 Mo).', { kind: 'error' });
      return;
    }
    setBusy(true);
    try {
      // Décodage UTF-8 strict puis fallback Windows-1252 (CSV bancaires français)
      const buf = await file.arrayBuffer();
      let content: string;
      try {
        content = new TextDecoder('utf-8', { fatal: true }).decode(buf);
      } catch {
        content = new TextDecoder('windows-1252').decode(buf);
      }
      const res = await run(
        () => callHost<PreviewResponse>('csv.previewDrop', { fileName: file.name, content }),
        'Lecture du fichier'
      );
      if (!res || res.cancelled) return;
      if ((!res.rows || res.rows.length === 0) && !res.rawPreview) {
        toast('Aucune opération trouvée dans ce fichier.', { kind: 'error' });
        return;
      }
      applyPreviewResponse(res);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (initialFile && !initialConsumed.current) {
      initialConsumed.current = true;
      handleDroppedFile(initialFile);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile]);

  async function applyManualMapping() {
    setBusy(true);
    const res = await run(
      () => callHost<{ fileName: string; rows: CsvPreviewRow[] }>('csv.reparseWithMapping', { mapping }),
      'Mapping CSV'
    );
    setBusy(false);
    if (!res) return;
    setRows(
      res.rows.map((r, i) => ({
        ...r,
        key: `${r.externalHash}-${i}`,
        categoryId: r.suggestedCategoryId ?? 0,
        include: !r.isDuplicate,
      }))
    );
    setShowMapping(false);
    toast(`${res.rows.length} opération(s) extraites avec votre mapping.`);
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
          accountId: accountId > 0 ? accountId : null,
          learnRules,
          rows: ready.map((r) => ({
            date: r.date,
            label: r.label,
            amount: Math.abs(r.amount),
            categoryId: r.categoryId,
            externalHash: r.externalHash,
            tag: r.suggestedTag ?? null,
          })),
        }),
      'Import'
    );
    setBusy(false);
    if (!res) return;
    setSnapshot(res.snapshot);
    await refreshAccounts();
    setAdded(res.added);
    setStep(3);
  }

  const stepClass = (n: number) => (step > n ? 'done' : step === n ? 'current' : '');

  return (
    <Modal
      title="Importer un relevé bancaire"
      wide
      onClose={onClose}
      bodyClassName="import-body"
      footer={
        step === 2 ? (
          <>
            <label className="row grow muted" style={{ fontSize: 13, gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" checked={learnRules} onChange={(e) => setLearnRules(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
              <span>Mémoriser mes catégories (Smart Rules)</span>
            </label>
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
        <div
          className={`empty drop-zone ${dragActive ? 'drag-over' : ''}`}
          style={{ padding: '40px 20px' }}
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragActive(true);
          }}
          onDragLeave={(e) => {
            e.stopPropagation();
            setDragActive(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragActive(false);
            const file = e.dataTransfer.files?.[0];
            if (file) handleDroppedFile(file);
          }}
        >
          <div className="avatar tone-fixed" style={{ width: 56, height: 56 }}>
            <Upload size={24} />
          </div>
          <strong>Glissez un relevé bancaire ici (CSV, OFX, QFX, QIF)</strong>
          <span style={{ maxWidth: 480 }}>
            FinLocal reconnaît les exports CSV des banques françaises, les formats standards OFX/QFX (identifiant FITID anti-doublon) et QIF, ainsi que vos Smart Rules apprises.
          </span>
          <button className="btn btn-primary" onClick={pick} disabled={busy} autoFocus style={{ marginTop: 8 }}>
            <FileText size={16} /> {busy ? 'Lecture…' : 'Choisir un fichier (.csv, .ofx, .qif)'}
          </button>
        </div>
      )}

      {step === 2 && (
        <>
          <div className="well row" style={{ padding: '12px 16px', gap: 12, flexWrap: 'wrap' }}>
            <div className="grow" style={{ fontSize: 14, lineHeight: 1.45 }}>
              <strong style={{ fontWeight: 600 }}>{fileName}</strong>{' '}
              <span className="pill pill-accent" style={{ fontSize: 10 }}>{format}</span> · {rows.length} opération{rows.length > 1 ? 's' : ''}{' '}
              <span className="muted">
                ({fresh.length} nouvelle{fresh.length > 1 ? 's' : ''}{dups.length > 0 ? `, ${dups.length} doublon${dups.length > 1 ? 's' : ''}` : ''})
              </span>
            </div>
            {activeAccounts.length > 0 && (
              <div style={{ width: 200 }}>
                <Select<number>
                  ariaLabel="Compte cible"
                  size="sm"
                  value={accountId}
                  onChange={setAccountId}
                  options={[{ value: 0, label: 'Compte (aucun)', icon: '🏦' }, ...activeAccounts.map((a) => ({ value: a.id, label: a.name, icon: a.icon || '🏦' }))]}
                />
              </div>
            )}
            {rawPreview && (
              <button className="btn btn-sm" onClick={() => setShowMapping((v) => !v)}>
                <Sliders size={14} /> {showMapping ? 'Masquer mapping' : 'Mapper colonnes'}
              </button>
            )}
            <button className="btn btn-sm btn-surface" onClick={pick} disabled={busy}>Autre fichier</button>
          </div>

          {/* #15 Assistant de mapping CSV manuel */}
          {showMapping && rawPreview && (
            <div className="well stack" style={{ gap: 10, border: '1px solid var(--accent)' }}>
              <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                <label className="field" style={{ width: 100 }}>
                  Séparateur
                  <select className="input" style={{ height: 34 }} value={mapping.separator} onChange={(e) => setMapping({ ...mapping, separator: e.target.value })}>
                    <option value=";">Point-virgule (;)</option>
                    <option value=",">Virgule (,)</option>
                    <option value={'\t'}>Tabulation</option>
                  </select>
                </label>
                <label className="field" style={{ flex: 1, minWidth: 120 }}>
                  Colonne Date
                  <select className="input" style={{ height: 34 }} value={mapping.dateCol} onChange={(e) => setMapping({ ...mapping, dateCol: Number(e.target.value) })}>
                    {rawPreview.headers.map((h, i) => <option key={i} value={i}>{i + 1}. {h || `Col ${i + 1}`}</option>)}
                  </select>
                </label>
                <label className="field" style={{ flex: 1, minWidth: 120 }}>
                  Colonne Libellé
                  <select className="input" style={{ height: 34 }} value={mapping.labelCol} onChange={(e) => setMapping({ ...mapping, labelCol: Number(e.target.value) })}>
                    {rawPreview.headers.map((h, i) => <option key={i} value={i}>{i + 1}. {h || `Col ${i + 1}`}</option>)}
                  </select>
                </label>
                <label className="field" style={{ flex: 1, minWidth: 120 }}>
                  Montant unique
                  <select className="input" style={{ height: 34 }} value={mapping.amountCol} onChange={(e) => setMapping({ ...mapping, amountCol: Number(e.target.value) })}>
                    <option value={-1}>(Débit/Crédit séparés)</option>
                    {rawPreview.headers.map((h, i) => <option key={i} value={i}>{i + 1}. {h || `Col ${i + 1}`}</option>)}
                  </select>
                </label>
                {mapping.amountCol === -1 && (
                  <>
                    <label className="field" style={{ width: 120 }}>
                      Débit
                      <select className="input" style={{ height: 34 }} value={mapping.debitCol} onChange={(e) => setMapping({ ...mapping, debitCol: Number(e.target.value) })}>
                        <option value={-1}>—</option>
                        {rawPreview.headers.map((h, i) => <option key={i} value={i}>{i + 1}. {h || `Col ${i + 1}`}</option>)}
                      </select>
                    </label>
                    <label className="field" style={{ width: 120 }}>
                      Crédit
                      <select className="input" style={{ height: 34 }} value={mapping.creditCol} onChange={(e) => setMapping({ ...mapping, creditCol: Number(e.target.value) })}>
                        <option value={-1}>—</option>
                        {rawPreview.headers.map((h, i) => <option key={i} value={i}>{i + 1}. {h || `Col ${i + 1}`}</option>)}
                      </select>
                    </label>
                  </>
                )}
              </div>
              <div className="row">
                <span className="faint" style={{ fontSize: 12 }}>{rawPreview.totalLines} lignes détectées</span>
                <div className="grow" />
                <button className="btn btn-primary btn-sm" onClick={applyManualMapping} disabled={busy}>Appliquer le mapping</button>
              </div>
            </div>
          )}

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
            style={{ maxHeight: '42vh', overflow: 'auto', margin: '0 -4px', padding: '0 4px' }}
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
          <span>Les totaux, vos comptes et vos Smart Rules sont à jour.</span>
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
        {r.suggestedTag && <span className="tag-inline"> #{r.suggestedTag}</span>}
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
