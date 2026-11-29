import { useState } from 'react';
import { callHost } from '../api';
import { currencySymbol, evalSimpleAmount, sectionLabel, toEditable } from '../format';
import { useApp } from '../store';
import type { CategoryRecord, CategorySection, YearSnapshot } from '../types';
import { Modal, Segmented } from './ui';

const PALETTE = ['#2F54EB', '#8B6CF0', '#14A06E', '#0E7490', '#B4233C', '#4A505B', '#C026D3', '#65A30D'];

export function emptyCategory(section: CategorySection): CategoryRecord {
  return {
    id: 0,
    name: '',
    section,
    groupName: '',
    sortOrder: 0,
    monthlyBudget: 0,
    defaultMonthlyAmount: 0,
    color: section === 'income' ? '#14A06E' : section === 'fixed' ? '#2F54EB' : '#8B6CF0',
    isArchived: false,
  };
}

export function CategoryModal({ initial, onClose }: { initial: CategoryRecord; onClose: () => void }) {
  const { year, currency, setSnapshot, toast, run, snapshot } = useApp();
  const [cat, setCat] = useState(initial);
  const [budget, setBudget] = useState(toEditable(initial.monthlyBudget));
  const [busy, setBusy] = useState(false);
  const isNew = initial.id <= 0;
  const duplicate = snapshot.categories.some(
    (c) => c.id !== cat.id && c.section === cat.section && c.name.trim().toLowerCase() === cat.name.trim().toLowerCase()
  );
  const budgetValue = budget.trim() === '' ? 0 : evalSimpleAmount(budget);
  const valid = cat.name.trim() !== '' && !duplicate && budgetValue !== null && budgetValue >= 0;

  async function save() {
    if (!valid) return;
    setBusy(true);
    const res = await run(
      () =>
        callHost<{ snapshot: YearSnapshot }>('categories.upsert', {
          category: { ...cat, name: cat.name.trim(), monthlyBudget: budgetValue ?? 0 },
          year,
        }),
      'Enregistrement de la catégorie'
    );
    setBusy(false);
    if (!res) return;
    setSnapshot(res.snapshot);
    toast(isNew ? `Catégorie « ${cat.name.trim()} » créée.` : 'Catégorie enregistrée.');
    onClose();
  }

  return (
    <Modal
      title={isNew ? 'Nouvelle catégorie' : 'Modifier la catégorie'}
      onClose={onClose}
      footer={
        <>
          <div className="grow" />
          <button className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={save} disabled={!valid || busy}>
            {isNew ? 'Créer la catégorie' : 'Enregistrer'}
          </button>
        </>
      }
    >
      <form
        className="stack"
        style={{ gap: 16 }}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <label className="field">
          Nom
          <input
            className={`input ${duplicate ? 'invalid' : ''}`}
            value={cat.name}
            autoFocus
            placeholder="Par exemple : Courses"
            onChange={(e) => setCat({ ...cat, name: e.target.value })}
          />
          {duplicate && <span className="field-error">Une catégorie porte déjà ce nom dans cette section.</span>}
        </label>

        <div className="field">
          Type
          <Segmented<CategorySection>
            label="Type de catégorie"
            value={cat.section}
            onChange={(v) => setCat({ ...cat, section: v })}
            options={(['income', 'fixed', 'variable'] as CategorySection[]).map((s) => ({ value: s, label: sectionLabel(s) }))}
          />
          <span className="field-hint">
            {cat.section === 'income'
              ? 'L’argent qui entre : salaire, primes, aides…'
              : cat.section === 'fixed'
                ? 'Les montants qui reviennent chaque mois : loyer, abonnements…'
                : 'Les dépenses qui changent d’un mois à l’autre : courses, sorties…'}
          </span>
        </div>

        {cat.section !== 'income' && (
          <label className="field">
            Plafond mensuel ({currencySymbol(currency)})
            <input
              className={`input num ${budgetValue === null ? 'invalid' : ''}`}
              inputMode="decimal"
              value={budget}
              placeholder="Aucun plafond"
              onChange={(e) => setBudget(e.target.value)}
            />
            <span className="field-hint">Laissez vide pour ne pas suivre de plafond.</span>
          </label>
        )}

        <div className="field">
          Couleur
          <div className="row" style={{ gap: 8 }}>
            {PALETTE.map((c) => (
              <button
                type="button"
                key={c}
                aria-label={`Couleur ${c}`}
                aria-pressed={cat.color.toLowerCase() === c.toLowerCase()}
                onClick={() => setCat({ ...cat, color: c })}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 10,
                  border: 0,
                  background: c,
                  boxShadow: cat.color.toLowerCase() === c.toLowerCase() ? '0 0 0 2px var(--surface), 0 0 0 4px var(--ink)' : 'none',
                }}
              />
            ))}
          </div>
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
