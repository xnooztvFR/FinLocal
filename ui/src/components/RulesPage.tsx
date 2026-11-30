import { useEffect, useMemo, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { callHost } from '../api';
import { capitalize, currencySymbol, evalSimpleAmount, formatMoney, MONTHS_LONG, MONTHS_SHORT, toEditable } from '../format';
import { useApp } from '../store';
import type { CategoryRecord, InstallmentPlanRecord, TransferRuleRecord, YearSnapshot } from '../types';
import { installmentIndex } from './DashboardPage';
import { InstallmentModal, multiplierLead, RuleModal } from './RuleModals';
import { Switch } from './ui';

export function RulesPage() {
  const { snapshot, year, month, currency, run, setSnapshot, toast, confirm } = useApp();
  const [ruleModal, setRuleModal] = useState<TransferRuleRecord | 'new' | null>(null);
  const [planModal, setPlanModal] = useState(false);
  const [showEnded, setShowEnded] = useState(false);
  const [showFixedCaps, setShowFixedCaps] = useState(false);
  const catById = useMemo(() => new Map(snapshot.categories.map((c) => [c.id, c])), [snapshot.categories]);

  async function toggleRule(rule: TransferRuleRecord, isActive: boolean) {
    const res = await run(() => callHost<{ snapshot: YearSnapshot }>('rules.upsert', { rule: { ...rule, isActive }, year }), 'Mise à jour');
    if (res) setSnapshot(res.snapshot);
  }

  /* ───── Frise des paiements : 12 mois à partir du mois affiché ───── */
  const now = new Date();
  const todayIdx = now.getFullYear() * 12 + now.getMonth();
  const startIdx = year * 12 + (month - 1);
  const cols = Array.from({ length: 12 }, (_, i) => startIdx + i);

  const plans = useMemo(() => {
    return snapshot.installments.map((p) => {
      const firstIdx = p.startYear * 12 + p.startMonth - 1;
      const lastIdx = firstIdx + p.totalMonths - 1;
      const paid = Math.max(0, Math.min(p.totalMonths, todayIdx - firstIdx + 1));
      return { plan: p, firstIdx, lastIdx, paid, left: (p.totalMonths - paid) * p.monthlyAmount, ended: lastIdx < todayIdx };
    });
  }, [snapshot.installments, todayIdx]);
  const shown = plans.filter((p) => showEnded || !p.ended);
  const endedCount = plans.filter((p) => p.ended).length;
  const load = cols.map((c) => plans.reduce((s, p) => s + (c >= p.firstIdx && c <= p.lastIdx ? p.plan.monthlyAmount : 0), 0));
  const totalLeft = plans.reduce((s, p) => s + p.left, 0);

  async function removePlan(p: InstallmentPlanRecord) {
    const ok = await confirm({
      title: `Supprimer « ${p.name} » ?`,
      message: 'Toutes ses échéances, passées et futures, seront retirées de vos dépenses.',
      confirmLabel: 'Supprimer',
      danger: true,
    });
    if (!ok) return;
    const snap = await run(() => callHost<YearSnapshot>('installments.delete', { id: p.id, year }), 'Suppression');
    if (!snap) return;
    setSnapshot(snap);
    toast('Paiement supprimé.');
  }

  const fixedCount = snapshot.categories.filter((c) => c.section === 'fixed' && !c.isArchived).length;
  const capCats = snapshot.categories.filter((c) => (showFixedCaps ? c.section !== 'income' : c.section === 'variable') && !c.isArchived);

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title grow">Règles & échéances</h1>
      </header>

      {/* Virements calculés */}
      <section className="stack" data-tour="rules-section" style={{ gap: 12 }}>
        <div className="row" style={{ alignItems: 'flex-end', gap: 16 }}>
          <div className="grow">
            <h2 className="section-title">Virements calculés</h2>
            <p className="section-sub">Un montant recalculé chaque mois à partir de vos catégories, par exemple votre part d’un compte commun.</p>
          </div>
          <button className="btn" onClick={() => setRuleModal('new')}>
            <Plus size={16} /> Créer un virement
          </button>
        </div>

        {snapshot.transferRules.length === 0 && (
          <div className="card empty">
            <strong>Aucun virement calculé</strong>
            Exemple : « La moitié du loyer et des factures » pour savoir combien virer chaque mois sur un compte commun.
          </div>
        )}

        {snapshot.transferRules.map(({ rule, months }) => (
          <article key={rule.id} className={`rule-card ${rule.isActive ? '' : 'off'}`}>
            <Switch checked={rule.isActive} onChange={(v) => toggleRule(rule, v)} label={`${rule.isActive ? 'Mettre en pause' : 'Activer'} ${rule.name}`} />
            <div className="grow rule-body">
              <div style={{ fontSize: 16, fontWeight: 600 }}>{rule.name}</div>
              <div className="rule-formula">
                <span>{multiplierLead(rule.multiplier)}</span>
                {rule.items.map((it, i) => (
                  <span key={it.categoryId} className="row" style={{ gap: 6 }}>
                    {(i > 0 || it.sign < 0) && <span className="op">{it.sign < 0 ? '−' : '+'}</span>}
                    <span className={`chip ${it.sign < 0 ? 'minus' : ''}`}>{catById.get(it.categoryId)?.name ?? 'Catégorie supprimée'}</span>
                  </span>
                ))}
              </div>
              {rule.description && <div className="faint" style={{ fontSize: 13, marginTop: 8 }}>{rule.description}</div>}
            </div>
            <div className="rule-value num" style={{ textAlign: 'right' }}>
              <div className="faint" style={{ fontSize: 13 }}>{rule.isActive ? `En ${MONTHS_LONG[month - 1]}` : 'En pause'}</div>
              <div style={{ fontSize: 26, fontWeight: 600, letterSpacing: '-0.02em' }}>{formatMoney(months[month - 1], currency)}</div>
            </div>
            <button className="icon-btn" aria-label={`Modifier ${rule.name}`} title="Modifier" onClick={() => setRuleModal(rule)}>
              <Pencil size={18} />
            </button>
          </article>
        ))}
      </section>

      {/* Paiements en plusieurs fois */}
      <section className="card">
        <div className="row" style={{ alignItems: 'flex-end', gap: 16, marginBottom: 18 }}>
          <div className="grow">
            <h2 className="section-title">Paiements en plusieurs fois</h2>
            <p className="section-sub">Chaque achat s’arrête tout seul après la dernière échéance.</p>
          </div>
          {endedCount > 0 && (
            <button className="btn btn-ghost btn-sm" onClick={() => setShowEnded((v) => !v)}>
              {showEnded ? 'Masquer les terminés' : `Afficher les terminés (${endedCount})`}
            </button>
          )}
          <button className="btn" onClick={() => setPlanModal(true)}>
            <Plus size={16} /> Ajouter un achat
          </button>
        </div>

        {shown.length === 0 ? (
          <div className="empty">
            <strong>Aucun paiement en cours</strong>
            Ajoutez un achat payé en 3, 4 ou 10 fois : chaque échéance sera comptée dans le bon mois.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: 900 }}>
              <div className="timeline num">
                <div style={{ height: 32 }} />
                {cols.map((c) => (
                  <div key={c} className={`mh ${c === todayIdx ? 'cur' : ''}`} title={`${capitalize(MONTHS_LONG[c % 12])} ${Math.floor(c / 12)}`}>
                    {MONTHS_SHORT[c % 12]}
                  </div>
                ))}
                <div className="mh" style={{ justifyContent: 'flex-end' }}>Reste à payer</div>
              </div>

              {shown.map(({ plan, paid, left }) => (
                <div key={plan.id} className="timeline tl-row num">
                  <div className="row" style={{ gap: 6, paddingRight: 8 }}>
                    <div className="grow">
                      <div style={{ fontSize: 15, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={plan.note || plan.name}>{plan.name}</div>
                      <div className="muted" style={{ fontSize: 13 }}>
                        {formatMoney(plan.monthlyAmount, currency, { decimals: 'auto' })} par mois, {paid} payé{paid > 1 ? 's' : ''} sur {plan.totalMonths}
                      </div>
                    </div>
                    <button className="icon-btn" style={{ width: 32, height: 32 }} aria-label={`Supprimer ${plan.name}`} title="Supprimer" onClick={() => removePlan(plan)}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                  {cols.map((c) => {
                    const k = installmentIndex(plan, Math.floor(c / 12), (c % 12) + 1);
                    return (
                      <div key={c} className="tl-bar" title={k ? `Paiement ${k} sur ${plan.totalMonths}` : undefined}>
                        {k && <span className={c <= todayIdx ? 'paid' : ''} />}
                      </div>
                    );
                  })}
                  <div style={{ textAlign: 'right', fontSize: 15, fontWeight: 600 }}>{formatMoney(left, currency)}</div>
                </div>
              ))}

              <div className="timeline tl-row num" style={{ minHeight: 52 }}>
                <div className="muted" style={{ fontSize: 14, fontWeight: 600 }}>Total par mois</div>
                {load.map((v, i) => (
                  <div key={i} style={{ textAlign: 'center', fontSize: 13, fontWeight: 600, color: i === 0 ? 'var(--ink)' : 'var(--ink-2)' }}>
                    {v ? formatMoney(v, currency, { decimals: 'none' }) : '—'}
                  </div>
                ))}
                <div style={{ textAlign: 'right', fontSize: 15, fontWeight: 700 }}>{formatMoney(totalLeft, currency)}</div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Plafonds */}
      <section className="card">
        <div className="row" style={{ alignItems: 'flex-end', gap: 16, marginBottom: 16 }}>
          <div className="grow">
            <h2 className="section-title">Plafonds mensuels</h2>
            <p className="section-sub">La synthèse vous prévient dès que 85 % du plafond est atteint. Laissez vide pour ne rien suivre.</p>
          </div>
          {fixedCount > 0 && (
            <button className="btn btn-ghost btn-sm" onClick={() => setShowFixedCaps((v) => !v)}>
              {showFixedCaps ? 'Dépenses courantes seulement' : 'Inclure les charges fixes'}
            </button>
          )}
        </div>
        {capCats.length === 0 ? (
          <p className="faint">Aucune catégorie de dépense.</p>
        ) : (
          <div className="caps-grid">
            {capCats.map((c) => (
              <CapInput key={c.id} cat={c} />
            ))}
          </div>
        )}
      </section>

      {ruleModal && <RuleModal initial={ruleModal === 'new' ? null : ruleModal} onClose={() => setRuleModal(null)} />}
      {planModal && <InstallmentModal onClose={() => setPlanModal(false)} />}
    </div>
  );
}

function CapInput({ cat }: { cat: CategoryRecord }) {
  const { year, currency, run, setSnapshot, toast } = useApp();
  const [value, setValue] = useState(toEditable(cat.monthlyBudget));
  useEffect(() => {
    setValue(toEditable(cat.monthlyBudget));
  }, [cat.monthlyBudget]);

  async function save() {
    const v = value.trim() === '' ? 0 : evalSimpleAmount(value);
    if (v === null || v < 0) {
      toast('Plafond illisible.', { kind: 'error' });
      setValue(toEditable(cat.monthlyBudget));
      return;
    }
    if (Math.abs(v - cat.monthlyBudget) < 0.005) return;
    const res = await run(() => callHost<{ snapshot: YearSnapshot }>('categories.upsert', { category: { ...cat, monthlyBudget: v }, year }), 'Plafond');
    if (!res) return;
    setSnapshot(res.snapshot);
    toast(v ? `Plafond ${cat.name} : ${formatMoney(v, currency, { decimals: 'auto' })}` : `Plafond ${cat.name} retiré.`);
  }

  return (
    <label className="cap">
      {cat.name}
      <span className="row" style={{ gap: 4, alignItems: 'baseline' }}>
        <input
          inputMode="decimal"
          value={value}
          placeholder="—"
          onChange={(e) => setValue(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') {
              setValue(toEditable(cat.monthlyBudget));
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
        <span className="faint" style={{ fontSize: 15 }}>{currencySymbol(currency)}</span>
      </span>
    </label>
  );
}
