import { useState } from 'react';
import { CalendarClock, Plus, Send, Tags, Trash2 } from 'lucide-react';
import { callHost } from '../api';
import { formatMoney, MONTHS_LONG } from '../format';
import type { CategoryRecord, CategorySection, TransferRuleItem, YearSnapshot } from '../types';

interface Props {
  snapshot: YearSnapshot;
  currency: string;
  activeMonth: number;
  onSnapshotUpdated: (snap: YearSnapshot) => void;
  onToast: (msg: string) => void;
}

const COLORS = ['#10B981', '#059669', '#3B82F6', '#2563EB', '#6366F1', '#7C3AED', '#0D9488', '#E11D48', '#475569'];

export function RulesAndPlansView({ snapshot, currency, activeMonth, onSnapshotUpdated, onToast }: Props) {
  const [tab, setTab] = useState<'rules' | 'installments' | 'categories'>('rules');

  // Transfer rule form
  const [ruleName, setRuleName] = useState('');
  const [ruleDesc, setRuleDesc] = useState('');
  const [ruleMult, setRuleMult] = useState('1');
  const [ruleSigns, setRuleSigns] = useState<Record<number, number>>({});

  // Installment form
  const [instName, setInstName] = useState('');
  const [instCat, setInstCat] = useState<number>(() =>
    snapshot.categories.find((c) => c.section === 'variable')?.id ?? snapshot.categories[0]?.id ?? 0
  );
  const [instAmount, setInstAmount] = useState('');
  const [instStartMonth, setInstStartMonth] = useState(activeMonth);
  const [instMonths, setInstMonths] = useState('4');

  // Category form
  const [catName, setCatName] = useState('');
  const [catSection, setCatSection] = useState<CategorySection>('variable');
  const [catGroup, setCatGroup] = useState('Quotidien');
  const [catBudget, setCatBudget] = useState('');
  const [catColor, setCatColor] = useState('#0D9488');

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
      onToast('Donne un nom et choisis au moins une catégorie (+ ou −).');
      return;
    }
    const res = await callHost<{ snapshot: YearSnapshot }>('rules.upsert', {
      year: snapshot.year,
      rule: {
        id: 0,
        name: ruleName.trim(),
        description: ruleDesc.trim(),
        multiplier: Number(ruleMult.replace(',', '.')) || 1,
        sortOrder: (snapshot.transferRules.length + 1) * 10,
        isActive: true,
        items,
      },
    });
    onSnapshotUpdated(res.snapshot);
    setRuleName('');
    setRuleDesc('');
    setRuleMult('1');
    setRuleSigns({});
    onToast('Règle de virement créée');
  }

  async function deleteRule(id: number) {
    const snap = await callHost<YearSnapshot>('rules.delete', { id, year: snapshot.year });
    onSnapshotUpdated(snap);
    onToast('Règle supprimée');
  }

  async function createInstallment(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number(instAmount.replace(',', '.'));
    const months = Number(instMonths);
    if (!instName.trim() || !amt || amt <= 0 || !months || !instCat) return;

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
    onToast(`Échéancier créé (${months} mensualités ajoutées automatiquement)`);
  }

  async function deleteInstallment(id: number) {
    const snap = await callHost<YearSnapshot>('installments.delete', { id, year: snapshot.year });
    onSnapshotUpdated(snap);
    onToast('Échéancier et mensualités supprimés');
  }

  async function addCategory(e: React.FormEvent) {
    e.preventDefault();
    if (!catName.trim()) return;
    const res = await callHost<{ snapshot: YearSnapshot }>('categories.upsert', {
      year: snapshot.year,
      category: {
        id: 0,
        name: catName.trim(),
        section: catSection,
        groupName: catGroup.trim() || 'Général',
        sortOrder: 0,
        monthlyBudget: Number(catBudget.replace(',', '.')) || 0,
        defaultMonthlyAmount: 0,
        color: catColor,
        isArchived: false,
      },
    });
    onSnapshotUpdated(res.snapshot);
    setCatName('');
    setCatBudget('');
    onToast('Catégorie ajoutée');
  }

  async function updateCategoryBudget(cat: CategoryRecord, budget: number) {
    const res = await callHost<{ snapshot: YearSnapshot }>('categories.upsert', {
      year: snapshot.year,
      category: { ...cat, monthlyBudget: budget },
    });
    onSnapshotUpdated(res.snapshot);
  }

  async function deleteCategory(id: number) {
    const snap = await callHost<YearSnapshot>('categories.delete', { id, year: snapshot.year });
    onSnapshotUpdated(snap);
    onToast('Catégorie supprimée');
  }

  const catMap = new Map(snapshot.categories.map((c) => [c.id, c]));

  return (
    <div>
      <div className="month-tabs" style={{ marginBottom: 18 }}>
        <button className={`month-tab ${tab === 'rules' ? 'active' : ''}`} onClick={() => setTab('rules')}>
          <Send size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
          Règles de partage / virement ({snapshot.transferRules.length})
        </button>
        <button className={`month-tab ${tab === 'installments' ? 'active' : ''}`} onClick={() => setTab('installments')}>
          <CalendarClock size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
          Paiements en N fois ({snapshot.installments.length})
        </button>
        <button className={`month-tab ${tab === 'categories' ? 'active' : ''}`} onClick={() => setTab('categories')}>
          <Tags size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
          Catégories & budgets ({snapshot.categories.length})
        </button>
      </div>

      {tab === 'rules' && (
        <div className="grid-2">
          <div className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">Règles actives</h3>
                <p className="card-subtitle">Calculées automatiquement chaque mois dans la synthèse et le tableau</p>
              </div>
            </div>

            {snapshot.transferRules.length === 0 ? (
              <p style={{ color: 'var(--text-3)' }}>
                Aucune règle pour le moment. Crée par exemple un virement partagé (charges communes − aides, ou partage 50/50 avec multiplicateur 0,5).
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {snapshot.transferRules.map((tr) => (
                  <div
                    key={tr.rule.id}
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 12,
                      padding: 14,
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14.5 }}>{tr.rule.name}</div>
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
                      <div className="num" style={{ fontSize: 18, fontWeight: 700, color: 'var(--indigo)' }}>
                        {formatMoney(tr.months[activeMonth - 1], currency)}
                      </div>
                      <div className="num" style={{ fontSize: 12, color: 'var(--text-3)' }}>
                        {MONTHS_LONG[activeMonth - 1]}
                      </div>
                      <button className="btn btn-ghost btn-sm" onClick={() => deleteRule(tr.rule.id)}>
                        <Trash2 size={13} color="var(--red)" /> Supprimer
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <form className="card" onSubmit={saveRule}>
            <h3 className="card-title" style={{ marginBottom: 12 }}>Nouvelle règle de virement</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input
                className="input"
                placeholder="Nom (ex. Virement charges communes)"
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
              />
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="input"
                  style={{ flex: 1 }}
                  placeholder="Note (optionnel)"
                  value={ruleDesc}
                  onChange={(e) => setRuleDesc(e.target.value)}
                />
                <input
                  type="number"
                  step="0.05"
                  className="input num"
                  style={{ width: 110 }}
                  title="Multiplicateur (1 = total, 0.5 = moitié)"
                  placeholder="× 1"
                  value={ruleMult}
                  onChange={(e) => setRuleMult(e.target.value)}
                />
              </div>

              <div style={{ fontSize: 12.5, color: 'var(--text-2)', marginTop: 4 }}>
                Sélectionne les catégories à additionner (<strong>+</strong>) ou déduire (<strong>−</strong>) :
              </div>
              <div style={{ maxHeight: 260, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                {snapshot.categories.map((c) => {
                  const s = ruleSigns[c.id] ?? 0;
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
                      <span style={{ fontSize: 13 }}>{c.name}</span>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          className={`btn btn-sm ${s === 1 ? 'btn-primary' : ''}`}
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

              <button type="submit" className="btn btn-primary" style={{ marginTop: 6 }}>
                <Plus size={15} /> Enregistrer la règle
              </button>
            </div>
          </form>
        </div>
      )}

      {tab === 'installments' && (
        <div className="grid-2">
          <div className="card">
            <h3 className="card-title" style={{ marginBottom: 14 }}>Échéanciers en cours</h3>
            {snapshot.installments.length === 0 ? (
              <p style={{ color: 'var(--text-3)' }}>
                Aucun paiement en plusieurs fois. Idéal pour suivre une console, un téléphone ou un crédit sur N mois : les mensualités s’arrêtent toutes seules.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {snapshot.installments.map((p) => {
                  const total = p.monthlyAmount * p.totalMonths;
                  const nowIdx = (snapshot.year - p.startYear) * 12 + (activeMonth - p.startMonth) + 1;
                  const done = Math.max(0, Math.min(p.totalMonths, nowIdx));
                  const pct = Math.round((done / p.totalMonths) * 100);
                  return (
                    <div key={p.id} style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 14 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <div style={{ fontWeight: 600 }}>{p.name}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-2)' }}>
                            {catMap.get(p.categoryId)?.name} · Début {MONTHS_LONG[p.startMonth - 1]} {p.startYear} · {p.totalMonths} mois
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <div style={{ textAlign: 'right' }}>
                            <div className="num" style={{ fontWeight: 700 }}>{formatMoney(p.monthlyAmount, currency)} / mois</div>
                            <div className="num" style={{ fontSize: 12, color: 'var(--text-3)' }}>Total {formatMoney(total, currency)}</div>
                          </div>
                          <button className="btn btn-ghost icon-btn" onClick={() => deleteInstallment(p.id)}>
                            <Trash2 size={14} color="var(--red)" />
                          </button>
                        </div>
                      </div>
                      <div style={{ marginTop: 10 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-2)', marginBottom: 4 }}>
                          <span>Avancement</span>
                          <span className="num">{done} / {p.totalMonths} mensualités</span>
                        </div>
                        <div className="progress-track">
                          <div className="progress-fill" style={{ width: `${pct}%`, background: 'var(--blue)' }} />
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
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input
                className="input"
                placeholder="Nom (ex. Console, Téléphone 4x, Canapé…)"
                value={instName}
                onChange={(e) => setInstName(e.target.value)}
              />
              <select className="select" value={instCat} onChange={(e) => setInstCat(Number(e.target.value))}>
                {snapshot.categories.filter((c) => c.section !== 'income').map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  type="number"
                  step="0.01"
                  className="input num"
                  style={{ flex: 1 }}
                  placeholder="Mensualité €"
                  value={instAmount}
                  onChange={(e) => setInstAmount(e.target.value)}
                />
                <input
                  type="number"
                  min={2}
                  max={60}
                  className="input num"
                  style={{ width: 110 }}
                  placeholder="Nb mois"
                  value={instMonths}
                  onChange={(e) => setInstMonths(e.target.value)}
                />
              </div>
              <select className="select" value={instStartMonth} onChange={(e) => setInstStartMonth(Number(e.target.value))}>
                {MONTHS_LONG.map((m, idx) => (
                  <option key={m} value={idx + 1}>
                    Début : {m} {snapshot.year}
                  </option>
                ))}
              </select>
              <button type="submit" className="btn btn-primary">
                <Plus size={15} /> Créer l’échéancier
              </button>
            </div>
          </form>
        </div>
      )}

      {tab === 'categories' && (
        <div className="grid-2">
          <div className="card">
            <h3 className="card-title" style={{ marginBottom: 12 }}>Catégories existantes</h3>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Catégorie</th>
                  <th>Section</th>
                  <th>Plafond mensuel</th>
                  <th style={{ width: 40 }} />
                </tr>
              </thead>
              <tbody>
                {snapshot.categories.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 500 }}>
                        <span style={{ width: 9, height: 9, borderRadius: 99, background: c.color }} />
                        {c.name}
                      </span>
                    </td>
                    <td>
                      <span className="pill pill-neutral">
                        {c.section === 'income' ? 'Revenu' : c.section === 'fixed' ? `Fixe · ${c.groupName}` : 'Variable'}
                      </span>
                    </td>
                    <td>
                      {c.section !== 'income' ? (
                        <input
                          type="number"
                          className="input num"
                          style={{ width: 96, height: 30, fontSize: 12.5 }}
                          defaultValue={c.monthlyBudget || ''}
                          placeholder="Aucun"
                          onBlur={(e) => updateCategoryBudget(c, Number(e.target.value) || 0)}
                        />
                      ) : (
                        <span style={{ color: 'var(--text-3)' }}>—</span>
                      )}
                    </td>
                    <td>
                      <button className="btn btn-ghost icon-btn" onClick={() => deleteCategory(c.id)}>
                        <Trash2 size={14} color="var(--red)" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form className="card" onSubmit={addCategory}>
            <h3 className="card-title" style={{ marginBottom: 12 }}>Nouvelle catégorie</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input
                className="input"
                placeholder="Nom de la catégorie"
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
              />
              <select
                className="select"
                value={catSection}
                onChange={(e) => setCatSection(e.target.value as CategorySection)}
              >
                <option value="income">Revenu</option>
                <option value="fixed">Dépense fixe</option>
                <option value="variable">Dépense variable</option>
              </select>
              {catSection === 'fixed' && (
                <input
                  className="input"
                  placeholder="Groupe (ex. Logement, Transport, Abonnements)"
                  value={catGroup}
                  onChange={(e) => setCatGroup(e.target.value)}
                />
              )}
              {catSection !== 'income' && (
                <input
                  type="number"
                  className="input num"
                  placeholder="Plafond mensuel souhaité (optionnel)"
                  value={catBudget}
                  onChange={(e) => setCatBudget(e.target.value)}
                />
              )}
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', paddingTop: 4 }}>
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
                  />
                ))}
              </div>
              <button type="submit" className="btn btn-primary" style={{ marginTop: 6 }}>
                <Plus size={15} /> Ajouter la catégorie
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
