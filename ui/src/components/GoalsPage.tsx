import { useMemo, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { callHost } from '../api';
import { catIcon, categoryOptions, COLOR_CHOICES, EMOJI_CHOICES, sectionWash } from '../categories';
import { currencySymbol, evalSimpleAmount, formatMoney, formatShortDate, MONTHS_LONG, safeHexColor, toEditable, todayIso } from '../format';
import { useApp } from '../store';
import type { RecurringFrequency, RecurringItem, SavingsGoal, YearSnapshot } from '../types';
import { Select } from './Select';
import { Modal, Segmented, Switch } from './ui';

const WEEKDAY = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

export function GoalsPage() {
  const { goals, setGoals, recurring, refreshRecurring, allCategories, currency, run, toast, confirm, setSnapshot, year } = useApp();
  const [goalModal, setGoalModal] = useState<SavingsGoal | 'new' | null>(null);
  const [adjust, setAdjust] = useState<{ goal: SavingsGoal; sign: 1 | -1 } | null>(null);
  const [recModal, setRecModal] = useState<RecurringItem | 'new' | null>(null);
  const catById = useMemo(() => new Map(allCategories.map((c) => [c.id, c])), [allCategories]);

  const totalSaved = goals.reduce((s, g) => s + g.saved, 0);
  const monthlyIn = recurring.filter((r) => r.isActive && r.frequency === 'monthly' && catById.get(r.categoryId)?.section === 'income').reduce((s, r) => s + r.amount, 0);
  const monthlyOut = recurring.filter((r) => r.isActive && r.frequency === 'monthly' && catById.get(r.categoryId)?.section !== 'income').reduce((s, r) => s + r.amount, 0);

  async function toggleRec(r: RecurringItem, isActive: boolean) {
    const res = await run(() => callHost<{ items: RecurringItem[]; snapshot: YearSnapshot }>('recurring.upsert', { item: { ...r, isActive }, year }), 'Récurrence');
    if (!res) return;
    await refreshRecurring();
    setSnapshot(res.snapshot);
  }

  async function removeGoal(g: SavingsGoal) {
    const ok = await confirm({ title: `Supprimer « ${g.name} » ?`, message: 'L’objectif et son montant mis de côté seront retirés de FinLocal. Vos opérations ne changent pas.', confirmLabel: 'Supprimer', danger: true });
    if (!ok) return;
    const list = await run(() => callHost<SavingsGoal[]>('goals.delete', { id: g.id }), 'Suppression');
    if (list) {
      setGoals(list);
      toast('Objectif supprimé.');
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div className="grow">
          <div className="page-kicker num">{goals.length ? `${formatMoney(totalSaved, currency, { decimals: 'none' })} mis de côté pour vos projets` : 'Vos projets et vos automatismes'}</div>
          <h1 className="page-title">Objectifs</h1>
        </div>
        <button className="btn btn-primary" onClick={() => setGoalModal('new')}>
          <Plus size={17} /> Nouvel objectif
        </button>
      </header>

      <div className="goals">
        {goals.map((g) => {
          const pct = Math.min(1, g.saved / g.target);
          const R = 42;
          const C = 2 * Math.PI * R;
          const left = Math.max(0, g.target - g.saved);
          const monthsLeft = g.targetDate ? monthsUntil(g.targetDate) : null;
          const perMonth = monthsLeft && monthsLeft > 0 ? left / monthsLeft : null;
          const goalColor = safeHexColor(g.color, '#4F46E5');
          return (
            <article key={g.id} className="goal num" style={{ background: `linear-gradient(150deg, ${goalColor} 0%, color-mix(in srgb, ${goalColor} 70%, #000) 100%)` }}>
              <div className="row" style={{ gap: 12 }}>
                <span className="ico lg" style={{ background: 'rgba(255,255,255,0.18)' }}>{g.icon || '🎯'}</span>
                <div className="grow">
                  <div style={{ fontSize: 17, fontWeight: 750 }} className="ellipsis">{g.name}</div>
                  <div style={{ fontSize: 13, opacity: 0.85 }}>{g.targetDate ? `Pour le ${formatShortDate(g.targetDate)} ${g.targetDate.slice(0, 4)}` : 'Sans date limite'}</div>
                </div>
                <button className="icon-btn" style={{ color: '#fff' }} onClick={() => setGoalModal(g)} aria-label={`Modifier ${g.name}`} title="Modifier">
                  <Pencil size={17} />
                </button>
              </div>
              <div className="row" style={{ gap: 18 }}>
                <div style={{ position: 'relative', width: 104, height: 104, flex: 'none' }}>
                  <svg width="104" height="104" viewBox="0 0 104 104" aria-hidden="true">
                    <circle cx="52" cy="52" r={R} fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="10" />
                    <circle cx="52" cy="52" r={R} fill="none" stroke="#fff" strokeWidth="10" strokeLinecap="round" strokeDasharray={`${pct * C} ${C}`} transform="rotate(-90 52 52)" style={{ transition: 'stroke-dasharray 0.8s cubic-bezier(0.2,0.8,0.2,1)' }} />
                  </svg>
                  <span style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontFamily: 'var(--display)', fontSize: 22, fontWeight: 800 }}>{Math.round(pct * 100)} %</span>
                </div>
                <div className="grow">
                  <div className="saved">{formatMoney(g.saved, currency, { decimals: 'auto' })}</div>
                  <div style={{ fontSize: 14, opacity: 0.85 }}>sur {formatMoney(g.target, currency, { decimals: 'auto' })}</div>
                  {left > 0 && (
                    <div style={{ marginTop: 8, display: 'inline-block', padding: '4px 10px', borderRadius: 999, background: 'rgba(255,255,255,0.18)', fontSize: 13, fontWeight: 600 }}>
                      {perMonth ? `${formatMoney(perMonth, currency, { decimals: 'none' })} par mois pour y arriver` : `Reste ${formatMoney(left, currency, { decimals: 'none' })}`}
                    </div>
                  )}
                  {left <= 0 && <div style={{ marginTop: 8, fontSize: 14, fontWeight: 700 }}>🎉 Objectif atteint</div>}
                </div>
              </div>
              <div className="grow" />
              <div className="row" style={{ gap: 8 }}>
                <button className="gbtn main" onClick={() => setAdjust({ goal: g, sign: 1 })}>+ Ajouter</button>
                <button className="gbtn" onClick={() => setAdjust({ goal: g, sign: -1 })} disabled={g.saved <= 0}>Retirer</button>
                <button className="gbtn" onClick={() => removeGoal(g)} aria-label={`Supprimer ${g.name}`} title="Supprimer"><Trash2 size={16} /></button>
              </div>
            </article>
          );
        })}
        <button className="goal-new" onClick={() => setGoalModal('new')}>
          <Plus size={28} />
          {goals.length ? 'Nouvel objectif' : 'Créer votre premier objectif'}
          <span className="faint" style={{ fontSize: 13, fontWeight: 500 }}>Vacances, voiture, coussin de sécurité…</span>
        </button>
      </div>

      <section className="card" data-tour="goals-recurring">
        <div className="row" style={{ gap: 14, marginBottom: 10, flexWrap: 'wrap' }}>
          <span className="ico" style={{ background: 'var(--accent-soft)' }}>🔁</span>
          <div className="grow">
            <h2 className="section-title">Récurrences automatiques</h2>
            <p className="section-sub">Ajoutées toutes seules dans vos opérations à chaque échéance.</p>
          </div>
          {recurring.length > 0 && (
            <span className="muted num" style={{ fontSize: 14 }}>
              Par mois <strong style={{ color: 'var(--ink)' }}>{formatMoney(-monthlyOut, currency, { decimals: 'none' })}</strong>
              {monthlyIn > 0 && <> et <strong style={{ color: 'var(--pos)' }}>{formatMoney(monthlyIn, currency, { sign: 'always', decimals: 'none' })}</strong></>}
            </span>
          )}
          <button className="btn" onClick={() => setRecModal('new')}><Plus size={16} /> Ajouter</button>
        </div>

        {recurring.length === 0 ? (
          <div className="empty">
            <strong>Aucune récurrence</strong>
            Salaire, loyer, abonnements… Déclarez-les une fois : FinLocal les ajoute chaque mois à la bonne date.
            <button className="btn btn-primary" onClick={() => setRecModal('new')}><Plus size={16} /> Ajouter une récurrence</button>
          </div>
        ) : (
          <>
            <div className="rec-grid rec-head">
              <span>Récurrence</span>
              <span className="hide-mid">Catégorie</span>
              <span>Fréquence</span>
              <span className="hide-mid">Prochaine fois</span>
              <span style={{ textAlign: 'right' }} className="hide-mid">Montant</span>
              <span />
            </div>
            {recurring.map((r) => {
              const cat = catById.get(r.categoryId);
              const income = cat?.section === 'income';
              return (
                <div key={r.id} className={`rec-grid rec-row num ${r.isActive ? '' : 'off'}`}>
                  <span className="row" style={{ gap: 12, minWidth: 0 }}>
                    <span className="ico sm" style={{ background: sectionWash(cat?.section) }}>{catIcon(cat)}</span>
                    <span className="ellipsis" style={{ fontSize: 15, fontWeight: 600 }}>{r.name}</span>
                  </span>
                  <span className="muted ellipsis hide-mid" style={{ fontSize: 14 }}>{cat?.name ?? '—'}</span>
                  <span><span className="pill pill-accent">{r.frequency === 'yearly' ? `Chaque ${MONTHS_LONG[r.monthOfYear - 1]}` : `Le ${r.dayOfMonth} du mois`}</span></span>
                  <span className="muted hide-mid" style={{ fontSize: 14 }}>{r.isActive ? (r.nextDate ? cap(WEEKDAY.format(new Date(r.nextDate + 'T00:00:00'))) : '—') : 'En pause'}</span>
                  <span className="hide-mid" style={{ textAlign: 'right', fontSize: 15, fontWeight: 700, color: income ? 'var(--pos)' : undefined }}>
                    {formatMoney(income ? r.amount : -r.amount, currency, { sign: 'always' })}
                  </span>
                  <span className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                    <button className="icon-btn" onClick={() => setRecModal(r)} aria-label={`Modifier ${r.name}`} title="Modifier"><Pencil size={16} /></button>
                    <Switch checked={r.isActive} onChange={(v) => toggleRec(r, v)} label={`${r.isActive ? 'Mettre en pause' : 'Réactiver'} ${r.name}`} />
                  </span>
                </div>
              );
            })}
          </>
        )}
      </section>

      {goalModal && <GoalModal initial={goalModal === 'new' ? null : goalModal} onClose={() => setGoalModal(null)} />}
      {adjust && <AdjustModal goal={adjust.goal} sign={adjust.sign} onClose={() => setAdjust(null)} />}
      {recModal && <RecurringModal initial={recModal === 'new' ? null : recModal} onClose={() => setRecModal(null)} />}
    </div>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function monthsUntil(iso: string): number {
  const now = new Date();
  const [y, m] = iso.split('-').map(Number);
  return (y - now.getFullYear()) * 12 + (m - (now.getMonth() + 1));
}

/* ───────────── Objectif ───────────── */

function GoalModal({ initial, onClose }: { initial: SavingsGoal | null; onClose: () => void }) {
  const { currency, run, setGoals, toast } = useApp();
  const [name, setName] = useState(initial?.name ?? '');
  const [icon, setIcon] = useState(initial?.icon || '🏖️');
  const [color, setColor] = useState(initial?.color || '#4F46E5');
  const [target, setTarget] = useState(toEditable(initial?.target ?? 0));
  const [saved, setSaved] = useState(toEditable(initial?.saved ?? 0));
  const [date, setDate] = useState(initial?.targetDate ?? '');
  const [busy, setBusy] = useState(false);
  const t = evalSimpleAmount(target);
  const s = saved.trim() === '' ? 0 : evalSimpleAmount(saved);
  const valid = name.trim() !== '' && t !== null && t > 0 && s !== null && s >= 0;

  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    const goal: SavingsGoal = { id: initial?.id ?? 0, name: name.trim(), icon, color, target: t!, saved: s!, targetDate: date || null, sortOrder: initial?.sortOrder ?? 0 };
    const list = await run(() => callHost<SavingsGoal[]>('goals.upsert', { goal }), 'Objectif');
    setBusy(false);
    if (!list) return;
    setGoals(list);
    toast(initial ? 'Objectif enregistré.' : `Objectif « ${goal.name} » créé.`);
    onClose();
  }

  return (
    <Modal
      title={initial ? 'Modifier l’objectif' : 'Nouvel objectif'}
      onClose={onClose}
      footer={
        <>
          <div className="grow" />
          <button className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={save} disabled={!valid || busy}>{busy ? 'Enregistrement…' : initial ? 'Enregistrer' : 'Créer l’objectif'}</button>
        </>
      }
    >
      <div className="row" style={{ gap: 14 }}>
        <span className="ico lg" style={{ background: `color-mix(in srgb, ${color} 22%, transparent)` }}>{icon}</span>
        <label className="field grow">
          Nom
          <input className="input" autoFocus value={name} placeholder="Par exemple : Vacances d’été" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
        </label>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
        <label className="field">
          Montant visé ({currencySymbol(currency)})
          <input className={`input num ${target && t === null ? 'invalid' : ''}`} inputMode="decimal" value={target} placeholder="1 500" onChange={(e) => setTarget(e.target.value)} />
        </label>
        <label className="field">
          Déjà mis de côté
          <input className={`input num ${s === null ? 'invalid' : ''}`} inputMode="decimal" value={saved} placeholder="0" onChange={(e) => setSaved(e.target.value)} />
        </label>
        <label className="field">
          Pour quand (facultatif)
          <input className="input num" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
      <div className="field">
        Icône
        <div className="emoji-grid">
          {EMOJI_CHOICES.map((e) => (
            <button key={e} type="button" aria-pressed={icon === e} onClick={() => setIcon(e)} aria-label={`Icône ${e}`}>{e}</button>
          ))}
        </div>
      </div>
      <div className="field">
        Couleur
        <div className="row" style={{ gap: 8 }}>
          {COLOR_CHOICES.map((c) => (
            <button key={c} type="button" aria-label={`Couleur ${c}`} aria-pressed={color === c} onClick={() => setColor(c)}
              style={{ width: 32, height: 32, borderRadius: 10, border: 0, background: c, boxShadow: color === c ? '0 0 0 2px var(--panel), 0 0 0 4px var(--ink)' : 'none' }} />
          ))}
        </div>
      </div>
    </Modal>
  );
}

function AdjustModal({ goal, sign, onClose }: { goal: SavingsGoal; sign: 1 | -1; onClose: () => void }) {
  const { currency, run, setGoals, toast } = useApp();
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const v = evalSimpleAmount(amount);
  const valid = v !== null && v > 0 && (sign > 0 || v <= goal.saved);

  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    const list = await run(() => callHost<SavingsGoal[]>('goals.adjust', { id: goal.id, delta: sign * v! }), 'Objectif');
    setBusy(false);
    if (!list) return;
    setGoals(list);
    toast(`${sign > 0 ? '+' : '−'}${formatMoney(v!, currency)} pour « ${goal.name} ».`);
    onClose();
  }

  return (
    <Modal
      title={sign > 0 ? `Ajouter à « ${goal.name} »` : `Retirer de « ${goal.name} »`}
      onClose={onClose}
      footer={
        <>
          <div className="grow" />
          <button className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={save} disabled={!valid || busy}>{busy ? 'Enregistrement…' : sign > 0 ? 'Ajouter' : 'Retirer'}</button>
        </>
      }
    >
      <label className="field">
        Montant ({currencySymbol(currency)})
        <input className="input num" autoFocus inputMode="decimal" value={amount} placeholder="50" onChange={(e) => setAmount(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()}
          style={{ height: 56, fontSize: 24, fontFamily: 'var(--display)', fontWeight: 700 }} />
      </label>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {[20, 50, 100, 200].map((q) => (
          <button key={q} className="btn btn-sm btn-soft num" onClick={() => setAmount(String(q))}>{formatMoney(q, currency, { decimals: 'none' })}</button>
        ))}
      </div>
      <p className="muted num" style={{ fontSize: 14 }}>
        Actuellement {formatMoney(goal.saved, currency)} sur {formatMoney(goal.target, currency)}.
        {sign < 0 && v !== null && v > goal.saved && <span className="neg"> Vous ne pouvez pas retirer plus que le montant mis de côté.</span>}
      </p>
    </Modal>
  );
}

/* ───────────── Récurrence ───────────── */

export function RecurringModal({ initial, prefill, onClose }: { initial: RecurringItem | null; prefill?: Partial<RecurringItem>; onClose: () => void }) {
  const { snapshot, year, month, currency, run, setSnapshot, refreshRecurring, toast, confirm } = useApp();
  const base = initial ?? prefill ?? {};
  const [name, setName] = useState(base.name ?? '');
  const [categoryId, setCategoryId] = useState(base.categoryId ?? 0);
  const [amount, setAmount] = useState(toEditable(base.amount ?? 0));
  const [frequency, setFrequency] = useState<RecurringFrequency>(base.frequency ?? 'monthly');
  const [day, setDay] = useState(String(base.dayOfMonth ?? new Date().getDate()));
  const [monthOfYear, setMonthOfYear] = useState(base.monthOfYear ?? month);
  const [start, setStart] = useState(base.startDate ?? todayIso());
  const [busy, setBusy] = useState(false);
  const a = evalSimpleAmount(amount);
  const d = Math.round(Number(day));
  const valid = name.trim() !== '' && categoryId > 0 && a !== null && a > 0 && d >= 1 && d <= 31 && /^\d{4}-\d{2}-\d{2}$/.test(start);

  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    const item: RecurringItem = {
      id: initial?.id ?? 0,
      name: name.trim(),
      categoryId,
      amount: a!,
      frequency,
      dayOfMonth: d,
      monthOfYear,
      startDate: start,
      isActive: initial?.isActive ?? true,
      lastGenerated: initial?.lastGenerated ?? null,
    };
    const res = await run(() => callHost<{ items: RecurringItem[]; generated: number; snapshot: YearSnapshot }>('recurring.upsert', { item, year }), 'Récurrence');
    setBusy(false);
    if (!res) return;
    setSnapshot(res.snapshot);
    await refreshRecurring();
    toast(res.generated > 0 ? `Récurrence enregistrée, ${res.generated} échéance(s) passée(s) ajoutée(s).` : 'Récurrence enregistrée.');
    onClose();
  }

  async function remove() {
    if (!initial) return;
    const ok = await confirm({ title: `Supprimer « ${initial.name} » ?`, message: 'Les prochaines échéances ne seront plus ajoutées. Les opérations déjà créées restent dans votre historique.', confirmLabel: 'Supprimer', danger: true });
    if (!ok) return;
    const res = await run(() => callHost<RecurringItem[]>('recurring.delete', { id: initial.id }), 'Suppression');
    if (!res) return;
    await refreshRecurring();
    toast('Récurrence supprimée.');
    onClose();
  }

  const preview = valid
    ? frequency === 'monthly'
      ? `Le ${d} de chaque mois${d > 28 ? ' (ou le dernier jour du mois s’il est plus court)' : ''}, à partir du ${formatShortDate(start)} ${start.slice(0, 4)}.`
      : `Chaque année le ${d} ${MONTHS_LONG[monthOfYear - 1]}, à partir du ${formatShortDate(start)} ${start.slice(0, 4)}.`
    : 'Remplissez le nom, la catégorie et le montant.';

  return (
    <Modal
      title={initial ? 'Modifier la récurrence' : 'Nouvelle récurrence'}
      onClose={onClose}
      footer={
        <>
          {initial && <button className="btn btn-danger" onClick={remove}><Trash2 size={16} /> Supprimer</button>}
          <div className="grow" />
          <button className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={save} disabled={!valid || busy}>{initial ? 'Enregistrer' : 'Créer'}</button>
        </>
      }
    >
      <label className="field">
        Nom
        <input className="input" autoFocus value={name} placeholder="Par exemple : Loyer" onChange={(e) => setName(e.target.value)} />
      </label>
      <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: 12 }}>
        <div className="field">
          Catégorie
          <Select<number> ariaLabel="Catégorie" value={categoryId} placeholder="Choisir" options={categoryOptions(snapshot.categories)} onChange={setCategoryId} />
        </div>
        <label className="field">
          Montant ({currencySymbol(currency)})
          <input className={`input num ${amount && a === null ? 'invalid' : ''}`} inputMode="decimal" value={amount} placeholder="950" onChange={(e) => setAmount(e.target.value)} />
        </label>
      </div>
      <div className="field">
        Fréquence
        <Segmented<RecurringFrequency> label="Fréquence" value={frequency} onChange={setFrequency} options={[{ value: 'monthly', label: 'Chaque mois' }, { value: 'yearly', label: 'Chaque année' }]} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: frequency === 'yearly' ? '110px 1fr 1fr' : '110px 1fr', gap: 12 }}>
        <label className="field">
          Jour
          <input className="input num" type="number" min={1} max={31} value={day} onChange={(e) => setDay(e.target.value)} />
        </label>
        {frequency === 'yearly' && (
          <div className="field">
            Mois
            <Select<number> ariaLabel="Mois" value={monthOfYear} onChange={setMonthOfYear} options={MONTHS_LONG.map((mo, i) => ({ value: i + 1, label: cap(mo) }))} />
          </div>
        )}
        <label className="field">
          À partir du
          <input className="input num" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
      </div>
      <div className="well muted" style={{ fontSize: 14 }}>{preview}</div>
    </Modal>
  );
}

