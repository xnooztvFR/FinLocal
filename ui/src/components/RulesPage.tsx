import { useEffect, useMemo, useState } from 'react';
import { Pencil, Plus, Radar, Repeat2, Sparkles, Trash2, TrendingUp } from 'lucide-react';
import { callHost } from '../api';
import { capitalize, currencySymbol, evalSimpleAmount, formatMoney, formatShortDate, MONTHS_LONG, MONTHS_SHORT, toEditable, todayIso } from '../format';
import { useApp } from '../store';
import type { CategorizationRule, CategoryRecord, InstallmentPlanRecord, SubscriptionCandidate, TransferRuleRecord, YearSnapshot } from '../types';
import { installmentIndex } from './DashboardPage';
import { InstallmentModal, multiplierLead, RuleModal } from './RuleModals';
import { RecurringModal } from './GoalsPage';
import { Select } from './Select';
import { catIcon, categoryOptions } from '../categories';
import { Modal, Switch } from './ui';

type RulesTab = 'caps' | 'radar' | 'installments' | 'transfers';

function nextDayIso(iso: string): string {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function RulesPage() {
  const { snapshot, allCategories, year, month, currency, run, setSnapshot, toast, confirm } = useApp();
  const [tab, setTab] = useState<RulesTab>('caps');
  const [ruleModal, setRuleModal] = useState<TransferRuleRecord | 'new' | null>(null);
  const [planModal, setPlanModal] = useState(false);
  const [showEnded, setShowEnded] = useState(false);
  const [showFixedCaps, setShowFixedCaps] = useState(false);
  const [subs, setSubs] = useState<SubscriptionCandidate[]>([]);
  const [smartRules, setSmartRules] = useState<CategorizationRule[]>([]);
  const [smartModal, setSmartModal] = useState<CategorizationRule | null>(null);
  const [recPrefill, setRecPrefill] = useState<{ name: string; categoryId: number; amount: number; frequency: 'monthly'; dayOfMonth: number; startDate: string } | null>(null);
  const catById = useMemo(() => new Map(allCategories.map((c) => [c.id, c])), [allCategories]);
  const cellByCat = useMemo(() => new Map(snapshot.rows.map((r) => [r.category.id, r.months[month - 1]])), [snapshot.rows, month]);

  useEffect(() => {
    let alive = true;
    callHost<SubscriptionCandidate[]>('subscriptions.radar')
      .then((s) => alive && setSubs(s ?? []))
      .catch(() => alive && setSubs([]));
    callHost<CategorizationRule[]>('smartRules.list')
      .then((r) => alive && setSmartRules(r ?? []))
      .catch(() => alive && setSmartRules([]));
    return () => {
      alive = false;
    };
  }, [snapshot]);

  const subsAnnualTotal = useMemo(() => subs.reduce((s, x) => s + x.annualCost, 0), [subs]);
  const subsPriceAlerts = useMemo(() => subs.filter((x) => x.hasPriceIncrease).length, [subs]);

  async function toggleSmartRule(rule: CategorizationRule, isActive: boolean) {
    const res = await run(() => callHost<CategorizationRule[]>('smartRules.upsert', { rule: { ...rule, isActive } }), 'Smart Rule');
    if (res) setSmartRules(res);
  }

  async function removeSmartRule(rule: CategorizationRule) {
    const res = await run(() => callHost<CategorizationRule[]>('smartRules.delete', { id: rule.id }), 'Suppression');
    if (res) {
      setSmartRules(res);
      toast('Règle d’auto-catégorisation supprimée.');
    }
  }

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
  const activePlansCount = plans.filter((p) => !p.ended).length;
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
  const activeCapsCount = snapshot.categories.filter((c) => c.section !== 'income' && !c.isArchived && c.monthlyBudget > 0).length;

  return (
    <div className="page">
      <header className="page-head">
        <div className="grow">
          <div className="page-kicker">Plafonds, abonnements, échéances et automatismes</div>
          <h1 className="page-title">Règles & automatismes</h1>
        </div>
        {tab === 'transfers' && (
          <button className="btn btn-primary" onClick={() => setRuleModal('new')}>
            <Plus size={16} /> Créer un virement
          </button>
        )}
        {tab === 'installments' && (
          <button className="btn btn-primary" onClick={() => setPlanModal(true)}>
            <Plus size={16} /> Ajouter un achat N×
          </button>
        )}
        {tab === 'radar' && (
          <button
            className="btn btn-primary"
            onClick={() =>
              setSmartModal({
                id: 0,
                pattern: '',
                categoryId: snapshot.categories.find((c) => c.section !== 'income' && !c.isArchived)?.id ?? 0,
                cleanLabel: '',
                tag: '',
                isIncome: false,
                hitCount: 0,
                isActive: true,
              })
            }
          >
            <Plus size={16} /> Nouvelle Smart Rule
          </button>
        )}
      </header>

      {/* Barre d'onglets structurée */}
      <div className="page-tabs" role="tablist" aria-label="Sections Règles" data-tour="rules-section">
        <button role="tab" aria-selected={tab === 'caps'} onClick={() => setTab('caps')}>
          Plafonds & Enveloppes
          <span className="tab-count num">{activeCapsCount}</span>
        </button>
        <button role="tab" aria-selected={tab === 'radar'} onClick={() => setTab('radar')}>
          Radar & Smart Rules
          {subsPriceAlerts > 0 ? (
            <span className="tab-count alert num">{subsPriceAlerts} hausse{subsPriceAlerts > 1 ? 's' : ''}</span>
          ) : (
            <span className="tab-count num">{subs.length + smartRules.length}</span>
          )}
        </button>
        <button role="tab" aria-selected={tab === 'installments'} onClick={() => setTab('installments')}>
          Paiements N fois
          <span className="tab-count num">{activePlansCount}</span>
        </button>
        <button role="tab" aria-selected={tab === 'transfers'} onClick={() => setTab('transfers')}>
          Virements calculés
          <span className="tab-count num">{snapshot.transferRules.length}</span>
        </button>
      </div>

      {/* Onglet 1 : Plafonds & Rollover */}
      {tab === 'caps' && (
        <section className="card">
          <div className="row" style={{ alignItems: 'center', gap: 14, marginBottom: 14, flexWrap: 'wrap' }}>
            <div className="grow">
              <h2 className="card-title">Plafonds mensuels</h2>
              <p className="section-sub">Activez « Report » pour reporter le reliquat non dépensé sur le mois suivant (Rollover).</p>
            </div>
            {fixedCount > 0 && (
              <button className="btn btn-sm" onClick={() => setShowFixedCaps((v) => !v)}>
                {showFixedCaps ? 'Courantes seulement' : 'Inclure les charges fixes'}
              </button>
            )}
          </div>
          {capCats.length === 0 ? (
            <p className="faint">Aucune catégorie de dépense.</p>
          ) : (
            <div className="caps-grid">
              {capCats.map((c) => {
                const cell = cellByCat.get(c.id);
                return <CapInput key={c.id} cat={c} spent={cell?.total ?? 0} carry={c.rolloverEnabled ? cell?.rolloverCarry ?? 0 : 0} />;
              })}
            </div>
          )}
        </section>
      )}

      {/* Onglet 2 : Radar d'abonnements + Smart Rules */}
      {tab === 'radar' && (
        <div className="stack" style={{ gap: 16 }}>
          <section className="card">
            <div className="row" style={{ alignItems: 'flex-end', gap: 16, marginBottom: 14, flexWrap: 'wrap' }}>
              <div className="grow">
                <div className="row" style={{ gap: 8 }}>
                  <Radar size={18} style={{ color: 'var(--accent)' }} />
                  <h2 className="card-title" style={{ flex: 'none' }}>Radar d’abonnements</h2>
                  {subsPriceAlerts > 0 && (
                    <span className="pill pill-neg">
                      <TrendingUp size={12} style={{ marginRight: 4 }} />
                      {subsPriceAlerts} hausse{subsPriceAlerts > 1 ? 's' : ''} détectée{subsPriceAlerts > 1 ? 's' : ''}
                    </span>
                  )}
                </div>
                <p className="section-sub">Prélèvements mensuels détectés automatiquement dans votre historique local.</p>
              </div>
              {subs.length > 0 && (
                <div className="num" style={{ textAlign: 'right' }}>
                  <div className="faint" style={{ fontSize: 12 }}>Coût annuel estimé</div>
                  <div style={{ fontSize: 19, fontWeight: 750 }}>{formatMoney(subsAnnualTotal, currency, { decimals: 'none' })}/an</div>
                </div>
              )}
            </div>
            {subs.length === 0 ? (
              <p className="faint" style={{ fontSize: 13.5 }}>
                Aucun abonnement récurrent détecté (au moins 2 mois d’historique sur un même libellé sont nécessaires).
              </p>
            ) : (
              <div className="stack" style={{ gap: 8 }}>
                {subs.map((sub) => {
                  const cat = sub.categoryId ? catById.get(sub.categoryId) : undefined;
                  const day = Number(sub.lastDate.slice(8, 10)) || 1;
                  return (
                    <div key={sub.merchantKey} className="well row num" style={{ gap: 12, flexWrap: 'wrap' }}>
                      <div className="grow" style={{ minWidth: 180 }}>
                        <div className="row" style={{ gap: 8 }}>
                          <strong style={{ fontSize: 14.5 }}>{sub.displayName}</strong>
                          {sub.hasPriceIncrease && (
                            <span className="pill pill-neg" style={{ fontSize: 11 }}>
                              +{formatMoney(sub.latestAmount - sub.previousAmount, currency)}/mois
                            </span>
                          )}
                          {sub.alreadyRecurring && <span className="pill pill-pos" style={{ fontSize: 11 }}>Automatisé</span>}
                        </div>
                        <div className="faint" style={{ fontSize: 12 }}>
                          {cat?.name ?? 'Non classé'} · {sub.occurrences} prélèvements · dernier le {formatShortDate(sub.lastDate)}
                          {sub.hasPriceIncrease && ` (avant : ${formatMoney(sub.previousAmount, currency)})`}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontWeight: 700, fontSize: 14.5 }}>{formatMoney(sub.latestAmount, currency)}/mois</div>
                        <div className="faint" style={{ fontSize: 12 }}>{formatMoney(sub.annualCost, currency, { decimals: 'none' })}/an</div>
                      </div>
                      {!sub.alreadyRecurring && (
                        <button
                          className="btn btn-sm btn-soft"
                          onClick={() =>
                            setRecPrefill({
                              name: sub.displayName,
                              categoryId: sub.categoryId ?? snapshot.categories.find((c) => c.section !== 'income' && !c.isArchived)?.id ?? 0,
                              amount: sub.latestAmount,
                              frequency: 'monthly',
                              dayOfMonth: day,
                              startDate: nextDayIso(todayIso()),
                            })
                          }
                        >
                          <Repeat2 size={14} /> Automatiser
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="card">
            <div className="row" style={{ alignItems: 'center', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
              <Sparkles size={17} style={{ color: 'var(--accent)' }} />
              <div className="grow">
                <h2 className="card-title">Smart Rules (Auto-catégorisation apprise)</h2>
                <p className="section-sub">Mémorisées lors de vos imports bancaires et éditions — appliquées automatiquement aux futurs libellés.</p>
              </div>
            </div>
            {smartRules.length === 0 ? (
              <p className="faint" style={{ fontSize: 13.5 }}>
                Aucune règle apprise. Importez un relevé ou cliquez sur « + Nouvelle Smart Rule » en haut à droite.
              </p>
            ) : (
              <div className="stack" style={{ gap: 8 }}>
                {smartRules.map((r) => {
                  const cat = catById.get(r.categoryId);
                  return (
                    <div key={r.id} className="well row" style={{ gap: 10, opacity: r.isActive ? 1 : 0.55 }}>
                      <Switch checked={r.isActive} onChange={(v) => toggleSmartRule(r, v)} label={`Activer règle ${r.pattern}`} />
                      <div className="grow" style={{ minWidth: 160 }}>
                        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                          <code style={{ fontWeight: 700, fontSize: 13 }}>{r.pattern}</code>
                          <span className="faint">→</span>
                          <span className="pill pill-accent">{cat?.name ?? 'Catégorie'}</span>
                          {r.cleanLabel && <span className="faint" style={{ fontSize: 12 }}>« {r.cleanLabel} »</span>}
                          {r.tag && <span className="tag-inline">#{r.tag}</span>}
                        </div>
                      </div>
                      <span className="faint num" style={{ fontSize: 12 }}>{r.hitCount}×</span>
                      <button className="icon-btn" onClick={() => setSmartModal(r)} aria-label="Modifier la règle">
                        <Pencil size={15} />
                      </button>
                      <button className="icon-btn" onClick={() => removeSmartRule(r)} aria-label="Supprimer la règle">
                        <Trash2 size={15} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Onglet 3 : Paiements en N fois */}
      {tab === 'installments' && (
        <section className="card">
          <div className="row" style={{ alignItems: 'center', gap: 14, marginBottom: 14, flexWrap: 'wrap' }}>
            <div className="grow">
              <h2 className="card-title">Paiements en plusieurs fois</h2>
              <p className="section-sub">Chaque achat s’arrête tout seul après la dernière échéance.</p>
            </div>
            {endedCount > 0 && (
              <button className="btn btn-ghost btn-sm" onClick={() => setShowEnded((v) => !v)}>
                {showEnded ? 'Masquer les terminés' : `Afficher les terminés (${endedCount})`}
              </button>
            )}
          </div>

          {shown.length === 0 ? (
            <div className="empty">
              <strong>Aucun paiement en cours</strong>
              Ajoutez un achat payé en 3, 4 ou 10 fois : chaque échéance sera comptée dans le bon mois.
              <button className="btn btn-primary btn-sm" onClick={() => setPlanModal(true)}><Plus size={15} /> Ajouter un achat</button>
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <div style={{ minWidth: 860 }}>
                <div className="timeline num">
                  <div style={{ height: 30 }} />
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
                      <div className="grow" style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 14.5, fontWeight: 600 }} className="ellipsis" title={plan.note || plan.name}>{plan.name}</div>
                        <div className="muted" style={{ fontSize: 12.5 }}>
                          {formatMoney(plan.monthlyAmount, currency, { decimals: 'auto' })}/mois · {paid}/{plan.totalMonths}
                        </div>
                      </div>
                      <button className="icon-btn" style={{ width: 30, height: 30 }} aria-label={`Supprimer ${plan.name}`} title="Supprimer" onClick={() => removePlan(plan)}>
                        <Trash2 size={14} />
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
                    <div style={{ textAlign: 'right', fontSize: 14.5, fontWeight: 600 }}>{formatMoney(left, currency)}</div>
                  </div>
                ))}

                <div className="timeline tl-row num" style={{ minHeight: 46 }}>
                  <div className="muted" style={{ fontSize: 13.5, fontWeight: 600 }}>Total par mois</div>
                  {load.map((v, i) => (
                    <div key={i} style={{ textAlign: 'center', fontSize: 12.5, fontWeight: 600, color: i === 0 ? 'var(--ink)' : 'var(--ink-2)' }}>
                      {v ? formatMoney(v, currency, { decimals: 'none' }) : '—'}
                    </div>
                  ))}
                  <div style={{ textAlign: 'right', fontSize: 14.5, fontWeight: 700 }}>{formatMoney(totalLeft, currency)}</div>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Onglet 4 : Virements calculés */}
      {tab === 'transfers' && (
        <section className="stack" style={{ gap: 10 }}>
          {snapshot.transferRules.length === 0 ? (
            <div className="card empty">
              <strong>Aucun virement calculé</strong>
              Exemple : « 50 % du loyer et des factures » pour savoir combien virer chaque mois sur un compte commun.
              <button className="btn btn-primary btn-sm" onClick={() => setRuleModal('new')}><Plus size={15} /> Créer un virement</button>
            </div>
          ) : (
            snapshot.transferRules.map(({ rule, months }) => (
              <article key={rule.id} className={`rule-card ${rule.isActive ? '' : 'off'}`}>
                <Switch checked={rule.isActive} onChange={(v) => toggleRule(rule, v)} label={`${rule.isActive ? 'Mettre en pause' : 'Activer'} ${rule.name}`} />
                <div className="grow rule-body">
                  <div style={{ fontSize: 15.5, fontWeight: 650 }}>{rule.name}</div>
                  <div className="rule-formula">
                    <span>{multiplierLead(rule.multiplier)}</span>
                    {rule.items.map((it, i) => (
                      <span key={it.categoryId} className="row" style={{ gap: 6 }}>
                        {(i > 0 || it.sign < 0) && <span className="op">{it.sign < 0 ? '−' : '+'}</span>}
                        <span className={`chip ${it.sign < 0 ? 'minus' : ''}`}>{catById.get(it.categoryId)?.name ?? 'Catégorie supprimée'}</span>
                      </span>
                    ))}
                  </div>
                  {rule.description && <div className="faint" style={{ fontSize: 12.5, marginTop: 6 }}>{rule.description}</div>}
                </div>
                <div className="rule-value num" style={{ textAlign: 'right' }}>
                  <div className="faint" style={{ fontSize: 12.5 }}>{rule.isActive ? `En ${MONTHS_LONG[month - 1]}` : 'En pause'}</div>
                  <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em' }}>{formatMoney(months[month - 1], currency)}</div>
                </div>
                <button className="icon-btn" aria-label={`Modifier ${rule.name}`} title="Modifier" onClick={() => setRuleModal(rule)}>
                  <Pencil size={17} />
                </button>
              </article>
            ))
          )}
        </section>
      )}

      {ruleModal && <RuleModal initial={ruleModal === 'new' ? null : ruleModal} onClose={() => setRuleModal(null)} />}
      {planModal && <InstallmentModal onClose={() => setPlanModal(false)} />}
      {recPrefill && <RecurringModal initial={null} prefill={recPrefill} onClose={() => setRecPrefill(null)} />}
      {smartModal && (
        <SmartRuleModal
          initial={smartModal}
          onClose={() => setSmartModal(null)}
          onSaved={(next) => {
            setSmartRules(next);
            setSmartModal(null);
          }}
        />
      )}
    </div>
  );
}

function CapInput({ cat, spent, carry }: { cat: CategoryRecord; spent: number; carry: number }) {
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

  async function toggleRollover() {
    const next = !cat.rolloverEnabled;
    const res = await run(() => callHost<{ snapshot: YearSnapshot }>('categories.upsert', { category: { ...cat, rolloverEnabled: next }, year }), 'Rollover');
    if (!res) return;
    setSnapshot(res.snapshot);
    toast(next ? `Report d’enveloppe activé sur ${cat.name}.` : `Report désactivé sur ${cat.name}.`);
  }

  const effectiveCap = Math.max(1, cat.monthlyBudget + carry);
  const pct = cat.monthlyBudget > 0 ? Math.min(100, Math.round((spent / effectiveCap) * 100)) : 0;
  const over = cat.monthlyBudget > 0 && spent > effectiveCap;

  return (
    <div className="cap">
      <div className="row" style={{ gap: 8 }}>
        <span style={{ fontFamily: 'var(--emoji)' }}>{catIcon(cat)}</span>
        <span className="grow ellipsis" style={{ fontWeight: 600, fontSize: 14 }}>{cat.name}</span>
        {cat.monthlyBudget > 0 && (
          <button
            type="button"
            className={`tag-chip ${cat.rolloverEnabled ? 'active' : ''}`}
            style={{ fontSize: 11, padding: '2px 7px' }}
            onClick={toggleRollover}
            title="Reporter automatiquement le reliquat non dépensé au mois suivant"
          >
            Report
          </button>
        )}
      </div>
      <div className="row" style={{ gap: 4, alignItems: 'baseline' }}>
        <input
          inputMode="decimal"
          value={value}
          placeholder="—"
          aria-label={`Plafond ${cat.name}`}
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
        <span className="faint" style={{ fontSize: 14 }}>{currencySymbol(currency)}</span>
      </div>
      {cat.monthlyBudget > 0 && (
        <div className="stack" style={{ gap: 4 }}>
          <div className="progress" style={{ height: 4 }}>
            <span style={{ width: `${pct}%`, background: over ? 'var(--neg)' : 'var(--accent)' }} />
          </div>
          <span className="faint num" style={{ fontSize: 11.5 }}>
            {formatMoney(spent, currency, { decimals: 'none' })} dépensés ce mois ({pct} %)
          </span>
        </div>
      )}
    </div>
  );
}

function SmartRuleModal({
  initial,
  onClose,
  onSaved,
}: {
  initial: CategorizationRule;
  onClose: () => void;
  onSaved: (rules: CategorizationRule[]) => void;
}) {
  const { snapshot, run, toast } = useApp();
  const [pattern, setPattern] = useState(initial.pattern);
  const [categoryId, setCategoryId] = useState(initial.categoryId);
  const [cleanLabel, setCleanLabel] = useState(initial.cleanLabel);
  const [tag, setTag] = useState(initial.tag);
  const [busy, setBusy] = useState(false);
  const cats = snapshot.categories.filter((c) => !c.isArchived);

  async function save() {
    if (busy) return;
    if (!pattern.trim()) return toast('Indiquez un motif texte (ex. CARREFOUR, NETFLIX…).', { kind: 'error' });
    if (!categoryId) return toast('Choisissez une catégorie.', { kind: 'error' });
    const cat = cats.find((c) => c.id === categoryId);
    setBusy(true);
    const res = await run(
      () =>
        callHost<CategorizationRule[]>('smartRules.upsert', {
          rule: {
            ...initial,
            pattern: pattern.trim(),
            categoryId,
            cleanLabel: cleanLabel.trim(),
            tag: tag.trim().replace(/^#/, ''),
            isIncome: cat?.section === 'income',
          },
        }),
      'Enregistrement'
    );
    setBusy(false);
    if (!res) return;
    toast('Smart Rule enregistrée.');
    onSaved(res);
  }

  return (
    <Modal
      title={initial.id ? 'Modifier la Smart Rule' : 'Nouvelle Smart Rule'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button>
        </>
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        <label className="field">
          Motif texte contenu dans le libellé bancaire
          <input className="input" autoFocus placeholder="Ex. CARREFOUR, EDF, SPOTIFY…" value={pattern} onChange={(e) => setPattern(e.target.value)} />
        </label>
        <div className="field">
          Catégorie attribuée
          <Select<number> ariaLabel="Catégorie" value={categoryId} onChange={setCategoryId} searchable options={categoryOptions(cats)} />
        </div>
        <label className="field">
          Libellé propre (optionnel)
          <input className="input" placeholder="Ex. Courses Carrefour" value={cleanLabel} onChange={(e) => setCleanLabel(e.target.value)} />
        </label>
        <label className="field">
          Tag automatique (optionnel)
          <input className="input" placeholder="Ex. maison, pro…" value={tag} onChange={(e) => setTag(e.target.value)} />
        </label>
      </div>
    </Modal>
  );
}
