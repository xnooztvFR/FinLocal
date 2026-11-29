import { useMemo, useState } from 'react';
import { CalendarClock, Check, Info, Pencil, Plus, Send, Tags, Trash2, X } from 'lucide-react';
import { callHost } from '../api';
import type { ToastKind } from '../App';
import { formatMoney, MONTHS_LONG, MONTHS_SHORT } from '../format';
import type { CategoryRecord, CategorySection, TransferRuleItem, TransferRuleRecord, YearSnapshot } from '../types';
import { ConfirmModal } from './ConfirmModal';

interface Props {
  snapshot: YearSnapshot;
  currency: string;
  activeMonth: number;
  onSnapshotUpdated: (snap: YearSnapshot) => void;
  onToast: (msg: string, kind?: ToastKind) => void;
}

// Palette without any orange (strictly emerald, teal, blue, indigo, violet, rose, slate)
const COLORS = ['#10B981', '#059669', '#0D9488', '#0284C7', '#3B82F6', '#4F46E5', '#7C3AED', '#E11D48', '#475569'];

export function RulesAndPlansView({ snapshot, currency, activeMonth, onSnapshotUpdated, onToast }: Props) {
  const [tab, setTab] = useState<'rules' | 'installments' | 'categories'>('rules');

  // Confirmation modal state
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  // Transfer rule form (supports both create & edit)
  const [editingRuleId, setEditingRuleId] = useState<number>(0);
  const [ruleName, setRuleName] = useState('');
  const [ruleDesc, setRuleDesc] = useState('');
  const [ruleMult, setRuleMult] = useState('1');
  const [ruleSigns, setRuleSigns] = useState<Record<number, number>>({});

  // Installment form (supports total or monthly calculation)
  const [instName, setInstName] = useState('');
  const [instCat, setInstCat] = useState<number>(() =>
    snapshot.categories.find((c) => c.section === 'variable')?.id ?? snapshot.categories[0]?.id ?? 0
  );
  const [instAmount, setInstAmount] = useState('');
  const [instTotalAmount, setInstTotalAmount] = useState('');
  const [instStartMonth, setInstStartMonth] = useState(activeMonth);
  const [instMonths, setInstMonths] = useState('4');

  // Category form (supports both create & edit)
  const [editingCatId, setEditingCatId] = useState<number>(0);
  const [catName, setCatName] = useState('');
  const [catSection, setCatSection] = useState<CategorySection>('variable');
  const [catGroup, setCatGroup] = useState('Quotidien');
  const [catBudget, setCatBudget] = useState('');
  const [catColor, setCatColor] = useState('#0D9488');

  const catMap = useMemo(() => new Map(snapshot.categories.map((c) => [c.id, c])), [snapshot.categories]);
  const rowMap = useMemo(() => new Map(snapshot.rows.map((r) => [r.category.id, r])), [snapshot.rows]);

  // Live preview calculation for the transfer rule form
  const rulePreviewAmount = useMemo(() => {
    const mult = Number(ruleMult.replace(',', '.')) || 1;
    let sum = 0;
    for (const [cidStr, sign] of Object.entries(ruleSigns)) {
      const row = rowMap.get(Number(cidStr));
      if (row) sum += row.months[activeMonth - 1].total * sign;
    }
    return Math.round(sum * mult * 100) / 100;
  }, [ruleSigns, ruleMult, rowMap, activeMonth]);

  // Live preview for installment end date
  const instPreview = useMemo(() => {
    const mCount = Math.max(1, Math.min(120, Number(instMonths) || 1));
    const monthly = Number(instAmount.replace(',', '.')) || 0;
    const endDate = new Date(snapshot.year, instStartMonth - 1 + mCount - 1, 1);
    return {
      months: mCount,
      monthly,
      total: Math.round(monthly * mCount * 100) / 100,
      endLabel: `${MONTHS_SHORT[endDate.getMonth()]} ${endDate.getFullYear()}`,
    };
  }, [instMonths, instAmount, snapshot.year, instStartMonth]);

  function resetRuleForm() {
    setEditingRuleId(0);
    setRuleName('');
    setRuleDesc('');
    setRuleMult('1');
    setRuleSigns({});
  }

  function startEditRule(rule: TransferRuleRecord) {
    setEditingRuleId(rule.id);
    setRuleName(rule.name);
    setRuleDesc(rule.description);
    setRuleMult(String(rule.multiplier));
    const signs: Record<number, number> = {};
    for (const it of rule.items) signs[it.categoryId] = it.sign;
    setRuleSigns(signs);
  }

  function toggleCategorySign(catId: number, sign: 1 | -1) {
    setRuleSigns((prev) => {
      const next = { ...prev };
      if (next[catId] === sign) delete next[catId];
      else next[catId] = sign;
      return next;
    });
  }

  async function saveRule(e: React.FormEvent) {
    e.preventDefault();
    const items: TransferRuleItem[] = Object.entries(ruleSigns).map(([k, v]) => ({
      categoryId: Number(k),
      sign: v,
    }));
    if (!ruleName.trim() || items.length === 0) {
      onToast('Donne un nom et choisis au moins une catégorie (+ ou −).', 'error');
      return;
    }
    try {
      const existing = snapshot.transferRules.find((r) => r.rule.id === editingRuleId)?.rule;
      const res = await callHost<{ snapshot: YearSnapshot }>('rules.upsert', {
        year: snapshot.year,
        rule: {
          id: editingRuleId,
          name: ruleName.trim(),
          description: ruleDesc.trim(),
          multiplier: Number(ruleMult.replace(',', '.')) || 1,
          sortOrder: existing?.sortOrder ?? (snapshot.transferRules.length + 1) * 10,
          isActive: true,
          items,
        },
      });
      onSnapshotUpdated(res.snapshot);
      onToast(editingRuleId > 0 ? 'Règle mise à jour' : 'Règle de partage créée', 'success');
      resetRuleForm();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur enregistrement règle', 'error');
    }
  }

  function askDeleteRule(rule: TransferRuleRecord) {
    setConfirmState({
      title: 'Supprimer cette règle ?',
      message: `La règle « ${rule.name} » sera supprimée de la synthèse et du tableau annuel. Vos opérations ne sont pas affectées.`,
      confirmLabel: 'Supprimer',
      onConfirm: async () => {
        try {
          const snap = await callHost<YearSnapshot>('rules.delete', { id: rule.id, year: snapshot.year });
          onSnapshotUpdated(snap);
          if (editingRuleId === rule.id) resetRuleForm();
          onToast('Règle supprimée', 'success');
        } catch (err) {
          onToast(err instanceof Error ? err.message : 'Erreur suppression règle', 'error');
        }
      },
    });
  }

  function onMonthlyChange(val: string) {
    setInstAmount(val);
    const m = Number(val.replace(',', '.'));
    const count = Number(instMonths) || 1;
    if (Number.isFinite(m) && m > 0) {
      setInstTotalAmount(String(Math.round(m * count * 100) / 100));
    } else {
      setInstTotalAmount('');
    }
  }

  function onTotalChange(val: string) {
    setInstTotalAmount(val);
    const tot = Number(val.replace(',', '.'));
    const count = Number(instMonths) || 1;
    if (Number.isFinite(tot) && tot > 0) {
      setInstAmount(String(Math.round((tot / count) * 100) / 100));
    } else {
      setInstAmount('');
    }
  }

  function onMonthsChange(val: string) {
    setInstMonths(val);
    const count = Number(val);
    const tot = Number(instTotalAmount.replace(',', '.'));
    if (Number.isFinite(count) && count > 0 && Number.isFinite(tot) && tot > 0) {
      setInstAmount(String(Math.round((tot / count) * 100) / 100));
    }
  }

  async function createInstallment(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number(instAmount.replace(',', '.'));
    const months = Number(instMonths);
    if (!instName.trim() || !amt || amt <= 0 || !months || !instCat) {
      onToast('Remplis le nom, le montant et le nombre de mensualités.', 'error');
      return;
    }

    try {
      const res = await callHost<{ snapshot: YearSnapshot }>('installments.create', {
        year: snapshot.year,
        plan: {
          id: 0,
          name: instName.trim(),
          categoryId: instCat,
          monthlyAmount: amt,
          startYear: snapshot.year,
          startMonth: instStartMonth,
          totalMonths: months,
          note: '',
        },
      });
      onSnapshotUpdated(res.snapshot);
      setInstName('');
      setInstAmount('');
      setInstTotalAmount('');
      onToast(`Échéancier créé (${months} mensualités projetées automatiquement)`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur création échéancier', 'error');
    }
  }

  function askDeleteInstallment(id: number, name: string) {
    setConfirmState({
      title: 'Supprimer cet échéancier ?',
      message: `L’échéancier « ${name} » et toutes ses mensualités liées seront supprimés.`,
      confirmLabel: 'Supprimer',
      onConfirm: async () => {
        try {
          const snap = await callHost<YearSnapshot>('installments.delete', { id, year: snapshot.year });
          onSnapshotUpdated(snap);
          onToast('Échéancier et mensualités supprimés', 'success');
        } catch (err) {
          onToast(err instanceof Error ? err.message : 'Erreur suppression échéancier', 'error');
        }
      },
    });
  }

  function resetCatForm() {
    setEditingCatId(0);
    setCatName('');
    setCatSection('variable');
    setCatGroup('Quotidien');
    setCatBudget('');
    setCatColor('#0D9488');
  }

  function startEditCat(c: CategoryRecord) {
    setEditingCatId(c.id);
    setCatName(c.name);
    setCatSection(c.section);
    setCatGroup(c.groupName);
    setCatBudget(c.monthlyBudget > 0 ? String(c.monthlyBudget) : '');
    setCatColor(c.color);
  }

  async function saveCategory(e: React.FormEvent) {
    e.preventDefault();
    if (!catName.trim()) {
      onToast('Indique un nom pour la catégorie.', 'error');
      return;
    }
    try {
      const existing = catMap.get(editingCatId);
      const res = await callHost<{ snapshot: YearSnapshot }>('categories.upsert', {
        year: snapshot.year,
        category: {
          id: editingCatId,
          name: catName.trim(),
          section: catSection,
          groupName: catSection === 'fixed' ? catGroup.trim() || 'Général' : catSection === 'income' ? 'Revenus' : 'Variables',
          sortOrder: existing?.sortOrder ?? 0,
          monthlyBudget: catSection === 'income' ? 0 : Number(catBudget.replace(',', '.')) || 0,
          defaultMonthlyAmount: existing?.defaultMonthlyAmount ?? 0,
          color: catColor,
          isArchived: false,
        },
      });
      onSnapshotUpdated(res.snapshot);
      onToast(editingCatId > 0 ? 'Catégorie modifiée' : 'Catégorie ajoutée', 'success');
      resetCatForm();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur enregistrement catégorie', 'error');
    }
  }

  async function updateCategoryBudget(cat: CategoryRecord, budget: number) {
    if (cat.monthlyBudget === budget) return;
    try {
      const res = await callHost<{ snapshot: YearSnapshot }>('categories.upsert', {
        year: snapshot.year,
        category: { ...cat, monthlyBudget: Math.max(0, budget) },
      });
      onSnapshotUpdated(res.snapshot);
      onToast(`Plafond mis à jour pour ${cat.name}`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur mise à jour plafond', 'error');
    }
  }

  function askDeleteCategory(cat: CategoryRecord) {
    const annual = rowMap.get(cat.id)?.annualTotal ?? 0;
    setConfirmState({
      title: `Supprimer « ${cat.name} » ?`,
      message:
        annual > 0
          ? `Attention : cette catégorie contient ${formatMoney(annual, currency)} en ${snapshot.year}. Sa suppression effacera définitivement toutes les opérations rattachées.`
          : `Cette catégorie et toutes ses éventuelles opérations seront définitivement supprimées.`,
      confirmLabel: 'Supprimer définitivement',
      onConfirm: async () => {
        try {
          const snap = await callHost<YearSnapshot>('categories.delete', { id: cat.id, year: snapshot.year });
          onSnapshotUpdated(snap);
          if (editingCatId === cat.id) resetCatForm();
          onToast('Catégorie supprimée', 'success');
        } catch (err) {
          onToast(err instanceof Error ? err.message : 'Erreur suppression catégorie', 'error');
        }
      },
    });
  }

  return (
    <div>
      <div className="month-tabs" style={{ marginBottom: 16 }}>
        <button className={`month-tab ${tab === 'rules' ? 'active' : ''}`} onClick={() => setTab('rules')}>
          <Send size={13} style={{ verticalAlign: -2, marginRight: 6 }} />
          Règles de partage ({snapshot.transferRules.length})
        </button>
        <button className={`month-tab ${tab === 'installments' ? 'active' : ''}`} onClick={() => setTab('installments')}>
          <CalendarClock size={13} style={{ verticalAlign: -2, marginRight: 6 }} />
          Paiements en N fois ({snapshot.installments.length})
        </button>
        <button className={`month-tab ${tab === 'categories' ? 'active' : ''}`} onClick={() => setTab('categories')}>
          <Tags size={13} style={{ verticalAlign: -2, marginRight: 6 }} />
          Catégories & budgets ({snapshot.categories.length})
        </button>
      </div>

      {/* TAB 1: TRANSFER RULES */}
      {tab === 'rules' && (
        <>
          <div className="info-banner">
            <div className="info-banner-left">
              <Info size={16} color="var(--blue)" />
              <span>
                <strong>Règles de partage / virement :</strong> calculez automatiquement un montant mensuel à partir de plusieurs postes (ex. <em>Loyer + Électricité − Aides</em>, ou partage 50/50 avec <strong>× 0,5</strong>).
              </span>
            </div>
          </div>

          <div className="grid-2">
            <div className="card">
              <div className="card-header">
                <div>
                  <h3 className="card-title">Règles actives</h3>
                  <p className="card-subtitle">Affichées automatiquement sur la synthèse et le tableau annuel</p>
                </div>
              </div>

              {snapshot.transferRules.length === 0 ? (
                <div className="empty-state">
                  <h4>Aucune règle configurée</h4>
                  <p>
                    Créez votre première règle à droite pour connaître chaque mois le virement exact vers un compte commun ou un proche.
                  </p>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {snapshot.transferRules.map((tr) => (
                    <div
                      key={tr.rule.id}
                      style={{
                        border: editingRuleId === tr.rule.id ? '1.5px solid var(--blue)' : '1px solid var(--border)',
                        borderRadius: 12,
                        padding: 14,
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 12,
                        background: editingRuleId === tr.rule.id ? 'var(--blue-soft)' : 'transparent',
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 650, fontSize: 14.5 }}>{tr.rule.name}</div>
                        {tr.rule.description && (
                          <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 2 }}>{tr.rule.description}</div>
                        )}
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                          {tr.rule.items.map((it) => (
                            <span
                              key={it.categoryId}
                              className={`pill ${it.sign > 0 ? 'pill-blue' : 'pill-red'}`}
                            >
                              {it.sign > 0 ? '+' : '−'} {catMap.get(it.categoryId)?.name ?? `#${it.categoryId}`}
                            </span>
                          ))}
                          {tr.rule.multiplier !== 1 && (
                            <span className="pill pill-indigo">× {tr.rule.multiplier}</span>
                          )}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                        <div className="num" style={{ fontSize: 19, fontWeight: 750, color: 'var(--indigo)' }}>
                          {formatMoney(tr.months[activeMonth - 1], currency)}
                        </div>
                        <div className="num" style={{ fontSize: 12, color: 'var(--text-3)' }}>
                          {MONTHS_LONG[activeMonth - 1]}
                        </div>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button className="btn btn-ghost btn-sm" onClick={() => startEditRule(tr.rule)} title="Modifier">
                            <Pencil size={13} /> Modifier
                          </button>
                          <button className="btn btn-ghost btn-sm" onClick={() => askDeleteRule(tr.rule)} title="Supprimer">
                            <Trash2 size={13} color="var(--red)" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <form className="card" onSubmit={saveRule}>
              <div className="card-header" style={{ marginBottom: 12 }}>
                <div>
                  <h3 className="card-title">
                    {editingRuleId > 0 ? 'Modifier la règle' : 'Nouvelle règle de partage'}
                  </h3>
                  <p className="card-subtitle">Aperçu instantané sur {MONTHS_LONG[activeMonth - 1]} {snapshot.year}</p>
                </div>
                {editingRuleId > 0 && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={resetRuleForm}>
                    <X size={14} /> Annuler
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                <label className="field">
                  <span className="field-label">Nom de la règle</span>
                  <input
                    className="input"
                    placeholder="Ex. Virement compte commun, Partage logement…"
                    value={ruleName}
                    onChange={(e) => setRuleName(e.target.value)}
                  />
                </label>

                <div className="form-row-2">
                  <label className="field">
                    <span className="field-label">Note (optionnel)</span>
                    <input
                      className="input"
                      placeholder="Ex. Partage 50/50"
                      value={ruleDesc}
                      onChange={(e) => setRuleDesc(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Multiplicateur</span>
                    <input
                      type="number"
                      step="0.05"
                      className="input num"
                      value={ruleMult}
                      onChange={(e) => setRuleMult(e.target.value)}
                    />
                  </label>
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {[
                    { label: '× 1 (total)', val: '1' },
                    { label: '× 0,5 (moitié)', val: '0.5' },
                    { label: '× 0,33 (tiers)', val: '0.333' },
                  ].map((p) => (
                    <button
                      key={p.val}
                      type="button"
                      className="chip-btn"
                      onClick={() => setRuleMult(p.val)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                <div style={{ fontSize: 12.5, color: 'var(--text-2)', marginTop: 2 }}>
                  Sélectionne les postes à additionner (<strong>+</strong>) ou déduire (<strong>−</strong>) :
                </div>
                <div style={{ maxHeight: 230, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {snapshot.categories.map((c) => {
                    const s = ruleSigns[c.id] ?? 0;
                    const monthVal = rowMap.get(c.id)?.months[activeMonth - 1].total ?? 0;
                    return (
                      <div
                        key={c.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '6px 10px',
                          borderRadius: 8,
                          background: s !== 0 ? 'var(--surface-2)' : 'transparent',
                          border: '1px solid var(--border)',
                        }}
                      >
                        <span style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span>{c.name}</span>
                          {monthVal > 0 && (
                            <span className="num" style={{ fontSize: 11.5, color: 'var(--text-3)' }}>
                              ({formatMoney(monthVal, currency)})
                            </span>
                          )}
                        </span>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            type="button"
                            className={`btn btn-sm ${s === 1 ? 'btn-blue' : ''}`}
                            onClick={() => toggleCategorySign(c.id, 1)}
                          >
                            +
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${s === -1 ? 'btn-danger' : ''}`}
                            onClick={() => toggleCategorySign(c.id, -1)}
                          >
                            −
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Live Result Preview */}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'var(--indigo-soft)',
                    color: 'var(--indigo)',
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  <span>Résultat estimé ({MONTHS_LONG[activeMonth - 1]})</span>
                  <span className="num" style={{ fontSize: 17, fontWeight: 750 }}>
                    {formatMoney(rulePreviewAmount, currency)}
                  </span>
                </div>

                <button type="submit" className="btn btn-primary">
                  {editingRuleId > 0 ? <Check size={15} /> : <Plus size={15} />}
                  {editingRuleId > 0 ? 'Enregistrer les modifications' : 'Créer la règle'}
                </button>
              </div>
            </form>
          </div>
        </>
      )}

      {/* TAB 2: INSTALLMENT PLANS */}
      {tab === 'installments' && (
        <>
          <div className="info-banner">
            <div className="info-banner-left">
              <Info size={16} color="var(--blue)" />
              <span>
                <strong>Paiements en N fois :</strong> étalez un achat (3×, 4×, 12×…) sur les mois correspondants. Les mensualités s’inscrivent automatiquement dans votre budget et s’arrêtent à la dernière échéance.
              </span>
            </div>
          </div>

          <div className="grid-2">
            <div className="card">
              <h3 className="card-title" style={{ marginBottom: 14 }}>Échéanciers enregistrés</h3>
              {snapshot.installments.length === 0 ? (
                <div className="empty-state">
                  <h4>Aucun paiement en plusieurs fois</h4>
                  <p>
                    Ajoutez un achat en 3×, 4× ou 12× à droite pour suivre l’avancement et le reste à payer sans y penser.
                  </p>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {snapshot.installments.map((p) => {
                    const total = Math.round(p.monthlyAmount * p.totalMonths * 100) / 100;
                    const nowIdx = (snapshot.year - p.startYear) * 12 + (activeMonth - p.startMonth) + 1;
                    const done = Math.max(0, Math.min(p.totalMonths, nowIdx));
                    const remainingAmount = Math.round((p.totalMonths - done) * p.monthlyAmount * 100) / 100;
                    const pct = Math.round((done / p.totalMonths) * 100);
                    const status = done >= p.totalMonths ? 'Terminé' : nowIdx < 1 ? 'À venir' : 'En cours';
                    const endDate = new Date(p.startYear, p.startMonth - 1 + p.totalMonths - 1, 1);

                    return (
                      <div key={p.id} style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 14 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 650 }}>
                              <span>{p.name}</span>
                              <span
                                className={`pill ${
                                  status === 'Terminé' ? 'pill-green' : status === 'En cours' ? 'pill-blue' : 'pill-neutral'
                                }`}
                                style={{ fontSize: 11 }}
                              >
                                {status}
                              </span>
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 3 }}>
                              {catMap.get(p.categoryId)?.name} · {MONTHS_SHORT[p.startMonth - 1]} {p.startYear} →{' '}
                              {MONTHS_SHORT[endDate.getMonth()]} {endDate.getFullYear()} ({p.totalMonths} mois)
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <div style={{ textAlign: 'right' }}>
                              <div className="num" style={{ fontWeight: 700 }}>{formatMoney(p.monthlyAmount, currency)} / mois</div>
                              <div className="num" style={{ fontSize: 12, color: 'var(--text-3)' }}>
                                Total {formatMoney(total, currency)}
                              </div>
                            </div>
                            <button
                              className="btn btn-ghost icon-btn"
                              onClick={() => askDeleteInstallment(p.id, p.name)}
                              title="Supprimer l’échéancier"
                            >
                              <Trash2 size={14} color="var(--red)" />
                            </button>
                          </div>
                        </div>
                        <div style={{ marginTop: 10 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-2)', marginBottom: 4 }}>
                            <span className="num">
                              Avancement : {done} / {p.totalMonths} mensualités
                            </span>
                            <span className="num">
                              Reste à payer : <strong>{formatMoney(remainingAmount, currency)}</strong>
                            </span>
                          </div>
                          <div className="progress-track">
                            <div
                              className="progress-fill"
                              style={{ width: `${pct}%`, background: status === 'Terminé' ? 'var(--green)' : 'var(--blue)' }}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <form className="card" onSubmit={createInstallment}>
              <h3 className="card-title" style={{ marginBottom: 12 }}>Ajouter un paiement en N fois</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                <label className="field">
                  <span className="field-label">Nom de l’achat</span>
                  <input
                    className="input"
                    placeholder="Ex. Téléphone 4x, Canapé, Équipement…"
                    value={instName}
                    onChange={(e) => setInstName(e.target.value)}
                  />
                </label>

                <label className="field">
                  <span className="field-label">Catégorie de dépense</span>
                  <select className="select" value={instCat} onChange={(e) => setInstCat(Number(e.target.value))}>
                    {snapshot.categories
                      .filter((c) => c.section !== 'income')
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </label>

                <div className="form-row-2">
                  <label className="field">
                    <span className="field-label">Montant total ({currency})</span>
                    <input
                      type="number"
                      step="0.01"
                      className="input num"
                      placeholder="Ex. 400"
                      value={instTotalAmount}
                      onChange={(e) => onTotalChange(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Ou mensualité ({currency})</span>
                    <input
                      type="number"
                      step="0.01"
                      className="input num"
                      placeholder="Ex. 100"
                      value={instAmount}
                      onChange={(e) => onMonthlyChange(e.target.value)}
                    />
                  </label>
                </div>

                <div className="form-row-2">
                  <label className="field">
                    <span className="field-label">Nombre de mois</span>
                    <input
                      type="number"
                      min={2}
                      max={60}
                      className="input num"
                      value={instMonths}
                      onChange={(e) => onMonthsChange(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Mois de début</span>
                    <select className="select" value={instStartMonth} onChange={(e) => setInstStartMonth(Number(e.target.value))}>
                      {MONTHS_LONG.map((m, idx) => (
                        <option key={m} value={idx + 1}>
                          {m} {snapshot.year}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {instPreview.monthly > 0 && (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      background: 'var(--blue-soft)',
                      color: 'var(--blue)',
                      fontSize: 12.5,
                      fontWeight: 550,
                    }}
                  >
                    <span className="num">
                      {instPreview.months} mensualités de <strong>{formatMoney(instPreview.monthly, currency)}</strong> (total{' '}
                      <strong>{formatMoney(instPreview.total, currency)}</strong>)
                    </span>
                    <br />
                    Période : {MONTHS_SHORT[instStartMonth - 1]} {snapshot.year} → {instPreview.endLabel}
                  </div>
                )}

                <button type="submit" className="btn btn-primary">
                  <Plus size={15} /> Créer l’échéancier
                </button>
              </div>
            </form>
          </div>
        </>
      )}

      {/* TAB 3: CATEGORIES & BUDGETS */}
      {tab === 'categories' && (
        <>
          <div className="info-banner">
            <div className="info-banner-left">
              <Info size={16} color="var(--blue)" />
              <span>
                <strong>Catégories & plafonds :</strong> organisez vos postes en Revenus, Fixes ou Variables. Ajoutez un plafond mensuel pour suivre vos limites sur la synthèse.
              </span>
            </div>
          </div>

          <div className="grid-2">
            <div className="card">
              <h3 className="card-title" style={{ marginBottom: 12 }}>Catégories existantes</h3>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Catégorie</th>
                    <th>Section</th>
                    <th>Plafond mensuel</th>
                    <th style={{ width: 80 }} />
                  </tr>
                </thead>
                <tbody>
                  {snapshot.categories.map((c) => (
                    <tr
                      key={c.id}
                      style={{ background: editingCatId === c.id ? 'var(--blue-soft)' : undefined }}
                    >
                      <td>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 550 }}>
                          <span className="dot" style={{ width: 9, height: 9, background: c.color }} />
                          {c.name}
                        </span>
                      </td>
                      <td>
                        <span
                          className={`pill ${
                            c.section === 'income' ? 'pill-green' : c.section === 'fixed' ? 'pill-blue' : 'pill-neutral'
                          }`}
                        >
                          {c.section === 'income' ? 'Revenu' : c.section === 'fixed' ? `Fixe · ${c.groupName}` : 'Variable'}
                        </span>
                      </td>
                      <td>
                        {c.section !== 'income' ? (
                          <input
                            key={`${c.id}-${c.monthlyBudget}`}
                            type="number"
                            className="input num"
                            style={{ width: 98, height: 30, fontSize: 12.5 }}
                            defaultValue={c.monthlyBudget || ''}
                            placeholder="Aucun"
                            onBlur={(e) => updateCategoryBudget(c, Number(e.target.value) || 0)}
                          />
                        ) : (
                          <span style={{ color: 'var(--text-3)' }}>—</span>
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                          <button
                            className="btn btn-ghost icon-btn"
                            style={{ width: 28, height: 28 }}
                            onClick={() => startEditCat(c)}
                            title="Modifier la catégorie"
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            className="btn btn-ghost icon-btn"
                            style={{ width: 28, height: 28 }}
                            onClick={() => askDeleteCategory(c)}
                            title="Supprimer la catégorie"
                          >
                            <Trash2 size={13} color="var(--red)" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <form className="card" onSubmit={saveCategory}>
              <div className="card-header" style={{ marginBottom: 12 }}>
                <h3 className="card-title">
                  {editingCatId > 0 ? 'Modifier la catégorie' : 'Nouvelle catégorie'}
                </h3>
                {editingCatId > 0 && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={resetCatForm}>
                    <X size={14} /> Annuler
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                <label className="field">
                  <span className="field-label">Nom</span>
                  <input
                    className="input"
                    placeholder="Ex. Sport, Épargne projet, Animaux…"
                    value={catName}
                    onChange={(e) => setCatName(e.target.value)}
                  />
                </label>

                <label className="field">
                  <span className="field-label">Section</span>
                  <select
                    className="select"
                    value={catSection}
                    onChange={(e) => setCatSection(e.target.value as CategorySection)}
                  >
                    <option value="income">Revenu</option>
                    <option value="fixed">Dépense fixe</option>
                    <option value="variable">Dépense variable</option>
                  </select>
                </label>

                {catSection === 'fixed' && (
                  <label className="field">
                    <span className="field-label">Groupe</span>
                    <input
                      className="input"
                      placeholder="Ex. Logement, Transport, Abonnements"
                      value={catGroup}
                      onChange={(e) => setCatGroup(e.target.value)}
                    />
                  </label>
                )}

                {catSection !== 'income' && (
                  <label className="field">
                    <span className="field-label">Plafond mensuel souhaité ({currency}, optionnel)</span>
                    <input
                      type="number"
                      className="input num"
                      placeholder="Ex. 350"
                      value={catBudget}
                      onChange={(e) => setCatBudget(e.target.value)}
                    />
                  </label>
                )}

                <div className="field">
                  <span className="field-label">Couleur</span>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', paddingTop: 2 }}>
                    {COLORS.map((col) => (
                      <button
                        key={col}
                        type="button"
                        onClick={() => setCatColor(col)}
                        style={{
                          width: 24,
                          height: 24,
                          borderRadius: 99,
                          background: col,
                          border: catColor === col ? '2.5px solid var(--text)' : '2px solid transparent',
                          cursor: 'pointer',
                        }}
                        aria-label={`Couleur ${col}`}
                      />
                    ))}
                  </div>
                </div>

                <button type="submit" className="btn btn-primary" style={{ marginTop: 4 }}>
                  {editingCatId > 0 ? <Check size={15} /> : <Plus size={15} />}
                  {editingCatId > 0 ? 'Enregistrer' : 'Ajouter la catégorie'}
                </button>
              </div>
            </form>
          </div>
        </>
      )}

      {confirmState && (
        <ConfirmModal
          title={confirmState.title}
          message={confirmState.message}
          confirmLabel={confirmState.confirmLabel}
          onConfirm={async () => {
            const fn = confirmState.onConfirm;
            setConfirmState(null);
            await fn();
          }}
          onCancel={() => setConfirmState(null)}
        />
      )}
    </div>
  );
}
