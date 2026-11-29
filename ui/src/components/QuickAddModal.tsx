import { useEffect, useMemo, useState } from 'react';
import { Check, Plus, Sparkles, X } from 'lucide-react';
import { callHost } from '../api';
import { formatMoney, getLocalTodayIso } from '../format';
import type { CategorySection, OllamaStatus, ParsedQuickEntry, YearSnapshot } from '../types';

interface Props {
  snapshot: YearSnapshot;
  activeMonth: number;
  currency: string;
  ollamaStatus: OllamaStatus | null;
  onClose: () => void;
  onSnapshotUpdated: (snap: YearSnapshot) => void;
  onToast: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

const EXAMPLES = [
  '42,50 courses Leclerc hier',
  '18€ déjeuner resto',
  '+2400 salaire',
  '65 essence',
];

export function QuickAddModal({
  snapshot,
  activeMonth,
  currency,
  ollamaStatus,
  onClose,
  onSnapshotUpdated,
  onToast,
}: Props) {
  const [mode, setMode] = useState<'form' | 'smart'>('form');
  const [section, setSection] = useState<CategorySection>('variable');
  const [categoryId, setCategoryId] = useState<number>(0);
  const [amount, setAmount] = useState('');
  const [label, setLabel] = useState('');
  const [date, setDate] = useState(() => getLocalTodayIso(snapshot.year, activeMonth));
  const [saving, setSaving] = useState(false);

  // Smart mode state
  const [quickText, setQuickText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [preview, setPreview] = useState<ParsedQuickEntry | null>(null);

  const sectionCategories = useMemo(
    () => snapshot.categories.filter((c) => c.section === section),
    [snapshot.categories, section]
  );

  useEffect(() => {
    if (sectionCategories.length > 0 && !sectionCategories.some((c) => c.id === categoryId)) {
      setCategoryId(sectionCategories[0].id);
    }
  }, [sectionCategories, categoryId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function submitForm(e: React.FormEvent) {
    e.preventDefault();
    const num = Number(amount.replace(',', '.').replace(/\s+/g, ''));
    if (!Number.isFinite(num) || num <= 0 || !categoryId) {
      onToast('Saisis un montant positif et choisis une catégorie.', 'error');
      return;
    }
    setSaving(true);
    try {
      const cat = snapshot.categories.find((c) => c.id === categoryId);
      const res = await callHost<{ snapshot: YearSnapshot }>('transactions.add', {
        activeYear: snapshot.year,
        transaction: {
          id: 0,
          date,
          year: Number(date.slice(0, 4)),
          month: Number(date.slice(5, 7)),
          categoryId,
          amount: num,
          label: label.trim() || cat?.name || 'Opération',
          isMonthlyBase: false,
          source: 'Manual',
          installmentPlanId: null,
          externalHash: null,
        },
      });
      onSnapshotUpdated(res.snapshot);
      onToast(`Ajouté : ${label.trim() || cat?.name} (${formatMoney(num, currency)})`, 'success');
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur lors de l’ajout', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function parseSmart(textToParse: string) {
    if (!textToParse.trim()) return;
    setParsing(true);
    try {
      const parsed = await callHost<ParsedQuickEntry>('ai.parseQuick', {
        text: textToParse.trim(),
        useAi: true,
      });
      setPreview(parsed);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Impossible d’analyser la saisie', 'error');
    } finally {
      setParsing(false);
    }
  }

  async function confirmSmart() {
    if (!preview || !preview.categoryId || preview.amount <= 0) {
      onToast('Vérifie le montant et la catégorie avant d’enregistrer.', 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await callHost<{ snapshot: YearSnapshot }>('transactions.add', {
        activeYear: snapshot.year,
        transaction: {
          id: 0,
          date: preview.date,
          year: Number(preview.date.slice(0, 4)),
          month: Number(preview.date.slice(5, 7)),
          categoryId: preview.categoryId,
          amount: preview.amount,
          label: preview.label,
          isMonthlyBase: false,
          source: preview.usedAi ? 'AiQuickEntry' : 'QuickEntry',
          installmentPlanId: null,
          externalHash: null,
        },
      });
      onSnapshotUpdated(res.snapshot);
      onToast(`Ajouté : ${preview.label} (${formatMoney(preview.amount, currency)})`, 'success');
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur lors de l’ajout', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: 540 }} onClick={(e) => e.stopPropagation()}>
        <div className="card-header" style={{ marginBottom: 14 }}>
          <div>
            <h3 className="card-title" style={{ fontSize: 17 }}>
              Nouvelle opération
            </h3>
            <p className="card-subtitle">
              Enregistre une dépense ou un revenu dans ton budget {snapshot.year}
            </p>
          </div>
          <button className="btn btn-ghost icon-btn" onClick={onClose} aria-label="Fermer">
            <X size={16} />
          </button>
        </div>

        <div className="segmented" style={{ marginBottom: 18, width: '100%' }}>
          <button
            type="button"
            className={`segmented-btn ${mode === 'form' ? 'active' : ''}`}
            onClick={() => setMode('form')}
          >
            <Plus size={14} /> Formulaire rapide
          </button>
          <button
            type="button"
            className={`segmented-btn ${mode === 'smart' ? 'active' : ''}`}
            onClick={() => setMode('smart')}
          >
            <Sparkles size={14} /> Saisie en français
          </button>
        </div>

        {mode === 'form' ? (
          <form onSubmit={submitForm} style={{ display: 'flex', flexDirection: 'column', gap: 13 }}>
            <div className="type-switcher">
              <button
                type="button"
                className={`type-pill ${section === 'variable' ? 'active-red' : ''}`}
                onClick={() => setSection('variable')}
              >
                Dépense variable
              </button>
              <button
                type="button"
                className={`type-pill ${section === 'fixed' ? 'active-blue' : ''}`}
                onClick={() => setSection('fixed')}
              >
                Dépense fixe
              </button>
              <button
                type="button"
                className={`type-pill ${section === 'income' ? 'active-green' : ''}`}
                onClick={() => setSection('income')}
              >
                Revenu
              </button>
            </div>

            <div className="form-row-2">
              <label className="field">
                <span className="field-label">Montant ({currency})</span>
                <input
                  autoFocus
                  type="number"
                  step="0.01"
                  min="0.01"
                  className="input input-lg num"
                  placeholder="0,00"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  required
                />
              </label>

              <label className="field">
                <span className="field-label">Date</span>
                <input
                  type="date"
                  className="input input-lg num"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  required
                />
              </label>
            </div>

            <label className="field">
              <span className="field-label">Catégorie</span>
              <select
                className="select"
                value={categoryId}
                onChange={(e) => setCategoryId(Number(e.target.value))}
              >
                {sectionCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span className="field-label">Libellé (optionnel)</span>
              <input
                className="input"
                placeholder="Ex. Courses supermarché, Pharmacie, Prime…"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
              <button type="button" className="btn" onClick={onClose}>
                Annuler
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                <Check size={15} /> {saving ? 'Enregistrement…' : 'Enregistrer'}
              </button>
            </div>
          </form>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                parseSmart(quickText);
              }}
              style={{ display: 'flex', gap: 8 }}
            >
              <input
                autoFocus
                className="input"
                style={{ flex: 1 }}
                placeholder='Tape naturellement : "42,50 courses Leclerc hier"…'
                value={quickText}
                onChange={(e) => setQuickText(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={parsing || !quickText.trim()}>
                {parsing ? 'Analyse…' : 'Analyser'}
              </button>
            </form>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: 'var(--text-3)' }}>Exemples :</span>
              {EXAMPLES.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  className="chip-btn"
                  onClick={() => {
                    setQuickText(ex);
                    parseSmart(ex);
                  }}
                >
                  {ex}
                </button>
              ))}
            </div>

            {preview && (
              <div className="card" style={{ padding: 14, background: 'var(--surface-2)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className={`pill ${preview.usedAi ? 'pill-green' : 'pill-blue'}`}>
                    {preview.usedAi ? `Analysé par Ollama (${ollamaStatus?.selectedModel})` : 'Analysé en local (hors-ligne)'}
                  </span>
                  <span style={{ fontSize: 12, color: 'var(--text-3)' }}>Modifiable avant validation</span>
                </div>
                <div className="form-row-2">
                  <label className="field">
                    <span className="field-label">Libellé</span>
                    <input
                      className="input"
                      value={preview.label}
                      onChange={(e) => setPreview({ ...preview, label: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Montant ({currency})</span>
                    <input
                      type="number"
                      step="0.01"
                      className="input num"
                      value={preview.amount}
                      onChange={(e) => setPreview({ ...preview, amount: Number(e.target.value) })}
                    />
                  </label>
                </div>
                <div className="form-row-2">
                  <label className="field">
                    <span className="field-label">Catégorie</span>
                    <select
                      className="select"
                      value={preview.categoryId ?? ''}
                      onChange={(e) => {
                        const id = Number(e.target.value);
                        const cat = snapshot.categories.find((c) => c.id === id);
                        setPreview({ ...preview, categoryId: id, categoryName: cat?.name ?? '' });
                      }}
                    >
                      {snapshot.categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span className="field-label">Date</span>
                    <input
                      type="date"
                      className="input num"
                      value={preview.date}
                      onChange={(e) => setPreview({ ...preview, date: e.target.value })}
                    />
                  </label>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                  <button type="button" className="btn btn-sm" onClick={() => setPreview(null)}>
                    Effacer
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={confirmSmart}>
                    <Check size={14} /> Confirmer & ajouter
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
