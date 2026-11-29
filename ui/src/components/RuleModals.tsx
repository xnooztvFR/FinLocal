import { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { callHost } from '../api';
import { capitalize, evalSimpleAmount, formatMoney, MONTHS_LONG, MONTHS_SHORT, sectionLabel } from '../format';
import { useApp } from '../store';
import type { InstallmentPlanRecord, TransferRuleRecord, YearSnapshot } from '../types';
import { Modal } from './ui';

export function multiplierLead(mult: number): string {
  const r = Math.round(mult * 10000) / 10000;
  if (r === 1) return 'La somme de';
  if (r === 0.5) return 'La moitié de';
  if (r === 0.25) return 'Le quart de';
  if (r === 2) return 'Le double de';
  if (Math.abs(r - 1 / 3) < 0.001) return 'Le tiers de';
  return `${(r * 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} % de`;
}

/* ───────────── Règle de virement calculé ───────────── */

export function RuleModal({ initial, onClose }: { initial: TransferRuleRecord | null; onClose: () => void }) {
  const { snapshot, year, month, currency, run, setSnapshot, toast, confirm } = useApp();
  const isNew = !initial;
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [pct, setPct] = useState(initial ? String(Math.round(initial.multiplier * 10000) / 100).replace('.', ',') : '50');
  const [signs, setSigns] = useState<Map<number, number>>(() => new Map((initial?.items ?? []).map((i) => [i.categoryId, i.sign])));
  const [busy, setBusy] = useState(false);

  const pctValue = evalSimpleAmount(pct);
  const multiplier = pctValue !== null ? pctValue / 100 : null;
  const preview = useMemo(() => {
    if (multiplier === null) return null;
    let s = 0;
    for (const [catId, sign] of signs) {
      const row = snapshot.rows.find((r) => r.category.id === catId);
      if (row) s += sign * row.months[month - 1].total;
    }
    return s * multiplier;
  }, [signs, multiplier, snapshot, month]);
  const valid = name.trim() !== '' && multiplier !== null && multiplier > 0 && signs.size > 0;

  function cycle(catId: number) {
    setSigns((prev) => {
      const next = new Map(prev);
      const cur = next.get(catId);
      if (cur === undefined) next.set(catId, 1);
      else if (cur === 1) next.set(catId, -1);
      else next.delete(catId);
      return next;
    });
  }

  async function save() {
    if (!valid) return;
    setBusy(true);
    const rule: TransferRuleRecord = {
      id: initial?.id ?? 0,
      name: name.trim(),
      description: description.trim(),
      multiplier: multiplier!,
      sortOrder: initial?.sortOrder ?? 0,
      isActive: initial?.isActive ?? true,
      items: [...signs.entries()].map(([categoryId, sign]) => ({ categoryId, sign })),
    };
    const res = await run(() => callHost<{ snapshot: YearSnapshot }>('rules.upsert', { rule, year }), 'Enregistrement de la règle');
    setBusy(false);
    if (!res) return;
    setSnapshot(res.snapshot);
    toast(isNew ? `Virement « ${rule.name} » créé.` : 'Virement enregistré.');
    onClose();
  }

  async function remove() {
    if (!initial) return;
    const ok = await confirm({ title: 'Supprimer ce virement ?', message: `« ${initial.name} » ne sera plus calculé. Vos catégories et montants ne changent pas.`, confirmLabel: 'Supprimer', danger: true });
    if (!ok) return;
    const snap = await run(() => callHost<YearSnapshot>('rules.delete', { id: initial.id, year }), 'Suppression');
    if (!snap) return;
    setSnapshot(snap);
    toast('Virement supprimé.');
    onClose();
  }

  const cats = snapshot.categories.filter((c) => !c.isArchived);

  return (
    <Modal
      title={isNew ? 'Nouveau virement calculé' : 'Modifier le virement'}
      onClose={onClose}
      footer={
        <>
          {!isNew && (
            <button className="btn btn-danger" onClick={remove}>
              <Trash2 size={16} /> Supprimer
            </button>
          )}
          <div className="grow" />
          <button className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={save} disabled={!valid || busy}>
            {isNew ? 'Créer le virement' : 'Enregistrer'}
          </button>
        </>
      }
    >
      <label className="field">
        Nom
        <input className="input" value={name} autoFocus placeholder="Par exemple : Virement compte commun" onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        Pourcentage appliqué
        <div className="row">
          <input className={`input num ${multiplier === null ? 'invalid' : ''}`} style={{ width: 110 }} inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} />
          <span className="muted">%</span>
          <div className="row" style={{ gap: 6, marginLeft: 8 }}>
            {['100', '50', '33,33', '25'].map((p) => (
              <button key={p} type="button" className="btn btn-sm" aria-pressed={pct === p} onClick={() => setPct(p)}>
                {p} %
              </button>
            ))}
          </div>
        </div>
      </label>

      <div className="field">
        Catégories prises en compte
        <span className="field-hint">Un clic : ajoutée (+). Deux clics : soustraite (−). Trois clics : retirée.</span>
        <div className="stack" style={{ gap: 12, marginTop: 6 }}>
          {(['income', 'fixed', 'variable'] as const).map((s) => (
            <div key={s}>
              <div className="faint" style={{ fontSize: 12, marginBottom: 6 }}>{sectionLabel(s)}</div>
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {cats
                  .filter((c) => c.section === s)
                  .map((c) => {
                    const sign = signs.get(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={`chip ${sign === -1 ? 'minus' : sign === 1 ? '' : 'plain'}`}
                        aria-label={`${c.name} : ${sign === 1 ? 'ajoutée' : sign === -1 ? 'soustraite' : 'non prise en compte'}`}
                        onClick={() => cycle(c.id)}
                        style={sign === undefined ? { color: 'var(--ink-2)' } : undefined}
                      >
                        {sign === 1 && <strong>+</strong>}
                        {sign === -1 && <strong>−</strong>}
                        {c.name}
                      </button>
                    );
                  })}
              </div>
            </div>
          ))}
        </div>
      </div>

      <label className="field">
        Note (facultatif)
        <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="À quoi sert ce virement" />
      </label>

      <div className="well row num" style={{ fontSize: 15 }}>
        <span className="grow muted">Montant en {MONTHS_LONG[month - 1]}</span>
        <strong style={{ fontSize: 18 }}>{preview !== null ? formatMoney(preview, currency) : '—'}</strong>
      </div>
    </Modal>
  );
}

/* ───────────── Paiement en plusieurs fois ───────────── */

export function InstallmentModal({ onClose }: { onClose: () => void }) {
  const { snapshot, year, month, currency, run, setSnapshot, toast } = useApp();
  const expenseCats = snapshot.categories.filter((c) => c.section !== 'income' && !c.isArchived);
  const defaultCat = expenseCats.find((c) => /plusieurs|n fois|échéance|credit|crédit/i.test(c.name)) ?? expenseCats[0];
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'total' | 'monthly'>('total');
  const [amount, setAmount] = useState('');
  const [count, setCount] = useState('4');
  const [categoryId, setCategoryId] = useState(defaultCat?.id ?? 0);
  const [start, setStart] = useState(`${year}-${String(month).padStart(2, '0')}`);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const a = evalSimpleAmount(amount);
  const n = Math.round(Number(count));
  const monthly = a !== null && n >= 1 ? Math.round(((mode === 'total' ? a / n : a) + Number.EPSILON) * 100) / 100 : null;
  const [sy, sm] = start.split('-').map(Number);
  const endIdx = sy * 12 + sm - 1 + (n - 1);
  const endLabel = Number.isFinite(endIdx) ? `${MONTHS_SHORT[endIdx % 12]} ${Math.floor(endIdx / 12)}` : '';
  const valid = name.trim() !== '' && monthly !== null && monthly > 0 && n >= 1 && n <= 120 && categoryId > 0 && sy > 2000 && sm >= 1;

  async function save() {
    if (!valid) return;
    setBusy(true);
    const plan: InstallmentPlanRecord = {
      id: 0,
      name: name.trim(),
      categoryId,
      monthlyAmount: monthly!,
      startYear: sy,
      startMonth: sm,
      totalMonths: n,
      note: note.trim(),
    };
    const res = await run(() => callHost<{ snapshot: YearSnapshot }>('installments.create', { plan, year }), 'Création');
    setBusy(false);
    if (!res) return;
    setSnapshot(res.snapshot);
    toast(`« ${plan.name} » ajouté : ${n} × ${formatMoney(monthly!, currency)}.`);
    onClose();
  }

  return (
    <Modal
      title="Nouvel achat en plusieurs fois"
      onClose={onClose}
      footer={
        <>
          <div className="grow" />
          <button className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={save} disabled={!valid || busy}>Ajouter l’achat</button>
        </>
      }
    >
      <label className="field">
        Achat
        <input className="input" value={name} autoFocus placeholder="Par exemple : Ordinateur portable" onChange={(e) => setName(e.target.value)} />
      </label>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: 12 }}>
        <label className="field">
          <span className="row" style={{ gap: 6 }}>
            <button type="button" className="link-btn" style={{ fontSize: 13, color: mode === 'total' ? 'var(--ink)' : 'var(--ink-3)', fontWeight: mode === 'total' ? 600 : 500 }} onClick={() => setMode('total')}>Prix total</button>
            <span className="faint">ou</span>
            <button type="button" className="link-btn" style={{ fontSize: 13, color: mode === 'monthly' ? 'var(--ink)' : 'var(--ink-3)', fontWeight: mode === 'monthly' ? 600 : 500 }} onClick={() => setMode('monthly')}>Montant par mois</button>
          </span>
          <input className={`input num ${amount && a === null ? 'invalid' : ''}`} inputMode="decimal" value={amount} placeholder="600" onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label className="field">
          Nombre de fois
          <input className="input num" type="number" min={1} max={120} value={count} onChange={(e) => setCount(e.target.value)} />
        </label>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <label className="field">
          Premier paiement
          <input className="input num" type="month" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className="field">
          Catégorie
          <select className="select" value={categoryId} onChange={(e) => setCategoryId(Number(e.target.value))}>
            {expenseCats.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
      </div>
      <label className="field">
        Note (facultatif)
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="well num" style={{ fontSize: 15 }}>
        {valid ? (
          <>
            <strong>{n} × {formatMoney(monthly!, currency)}</strong>
            <span className="muted"> de {MONTHS_SHORT[sm - 1]} {sy} à {endLabel}. Les échéances s’ajoutent seules dans vos dépenses et s’arrêtent après la dernière.</span>
          </>
        ) : (
          <span className="muted">{capitalize('remplissez le nom, le montant et le nombre de paiements.')}</span>
        )}
      </div>
    </Modal>
  );
}
