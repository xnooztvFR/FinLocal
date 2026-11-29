import { useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  PiggyBank,
  Repeat,
  Send,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { callHost } from '../api';
import { formatMoney, MONTHS_LONG, MONTHS_SHORT } from '../format';
import type { OllamaStatus, ParsedQuickEntry, YearSnapshot } from '../types';

interface Props {
  snapshot: YearSnapshot;
  month: number;
  currency: string;
  ollamaStatus: OllamaStatus | null;
  onSelectMonth: (m: number) => void;
  onSnapshotUpdated: (snap: YearSnapshot) => void;
  onToast: (msg: string) => void;
}

export function DashboardView({
  snapshot,
  month,
  currency,
  ollamaStatus,
  onSelectMonth,
  onSnapshotUpdated,
  onToast,
}: Props) {
  const [quickText, setQuickText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [preview, setPreview] = useState<ParsedQuickEntry | null>(null);
  const [saving, setSaving] = useState(false);

  const mSummary = snapshot.months[month - 1];

  const chartData = snapshot.months.map((m, idx) => ({
    name: MONTHS_SHORT[idx],
    Revenus: m.totalIncome,
    Fixes: m.totalFixed,
    Variables: m.totalVariable,
    Épargne: m.netSavings,
  }));

  const fixedItems = snapshot.rows
    .filter((r) => r.category.section === 'fixed' && r.months[month - 1].total > 0)
    .sort((a, b) => b.months[month - 1].total - a.months[month - 1].total);

  const variableItems = snapshot.rows
    .filter((r) => r.category.section === 'variable' && (r.months[month - 1].total > 0 || r.category.monthlyBudget > 0))
    .sort((a, b) => b.months[month - 1].total - a.months[month - 1].total);

  async function handleParseQuick(e: React.FormEvent) {
    e.preventDefault();
    if (!quickText.trim()) return;
    setParsing(true);
    try {
      const parsed = await callHost<ParsedQuickEntry>('ai.parseQuick', { text: quickText.trim(), useAi: true });
      setPreview(parsed);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Impossible d’analyser la saisie');
    } finally {
      setParsing(false);
    }
  }

  async function handleConfirmQuick() {
    if (!preview || !preview.categoryId || preview.amount <= 0) return;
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
      setPreview(null);
      setQuickText('');
      onToast(`Ajouté : ${preview.label} (${formatMoney(preview.amount, currency)})`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur lors de l’ajout');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      {/* Month selector */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
        <div className="month-tabs">
          {MONTHS_SHORT.map((lbl, idx) => (
            <button
              key={lbl}
              className={`month-tab ${month === idx + 1 ? 'active' : ''}`}
              onClick={() => onSelectMonth(idx + 1)}
            >
              {lbl}
            </button>
          ))}
        </div>
        <span className="pill pill-neutral num">
          Année {snapshot.year} · Épargne cumulée : {formatMoney(snapshot.annual.netSavings, currency, true)}
        </span>
      </div>

      {/* Smart Quick Entry */}
      <form className="quick-bar" onSubmit={handleParseQuick}>
        <Sparkles size={17} color={ollamaStatus?.available ? 'var(--green)' : 'var(--blue)'} />
        <input
          value={quickText}
          onChange={(e) => setQuickText(e.target.value)}
          placeholder='Saisie rapide : ex. "42,50 courses Leclerc hier" ou "+1850 salaire"…'
        />
        <span className={`pill ${ollamaStatus?.available ? 'pill-green' : 'pill-neutral'}`}>
          {ollamaStatus?.available ? `IA locale · ${ollamaStatus.selectedModel}` : 'Parseur local'}
        </span>
        <button type="submit" className="btn btn-primary btn-sm" disabled={parsing || !quickText.trim()}>
          {parsing ? 'Analyse…' : 'Analyser'}
        </button>
      </form>

      {preview && (
        <div className="quick-preview">
          <span className={`pill ${preview.usedAi ? 'pill-green' : 'pill-blue'}`}>
            {preview.usedAi ? 'Proposé par Ollama' : 'Proposé hors-ligne'}
          </span>
          <input
            className="input"
            style={{ flex: '1 1 180px' }}
            value={preview.label}
            onChange={(e) => setPreview({ ...preview, label: e.target.value })}
          />
          <input
            type="number"
            step="0.01"
            className="input num"
            style={{ width: 108 }}
            value={preview.amount}
            onChange={(e) => setPreview({ ...preview, amount: Number(e.target.value) })}
          />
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
          <input
            type="date"
            className="input num"
            value={preview.date}
            onChange={(e) => setPreview({ ...preview, date: e.target.value })}
          />
          <button className="btn btn-primary btn-sm" disabled={saving} onClick={handleConfirmQuick}>
            <Check size={14} /> Enregistrer
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => setPreview(null)}>
            <X size={14} />
          </button>
        </div>
      )}

      {/* 4 KPI cards */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Revenus · {MONTHS_LONG[month - 1]}</span>
            <ArrowDownLeft size={16} color="var(--green)" />
          </div>
          <div className="kpi-value num" style={{ color: 'var(--green)' }}>
            {formatMoney(mSummary.totalIncome, currency)}
          </div>
          <div className="kpi-meta num">Annuel : {formatMoney(snapshot.annual.totalIncome, currency)}</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Dépenses fixes</span>
            <Repeat size={16} color="var(--blue)" />
          </div>
          <div className="kpi-value num">{formatMoney(mSummary.totalFixed, currency)}</div>
          <div className="kpi-meta num">
            Reste pour variables : {formatMoney(mSummary.remainingForVariable, currency)}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Dépenses variables</span>
            <ArrowUpRight size={16} color="var(--red)" />
          </div>
          <div className="kpi-value num">{formatMoney(mSummary.totalVariable, currency)}</div>
          <div className="kpi-meta num">Annuel : {formatMoney(snapshot.annual.totalVariable, currency)}</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Reste à épargner</span>
            <PiggyBank size={16} color={mSummary.netSavings >= 0 ? 'var(--green)' : 'var(--red)'} />
          </div>
          <div
            className="kpi-value num"
            style={{ color: mSummary.netSavings >= 0 ? 'var(--green)' : 'var(--red)' }}
          >
            {formatMoney(mSummary.netSavings, currency, true)}
          </div>
          <div className="kpi-meta num">
            Taux d’épargne : {mSummary.savingsRatePct.toFixed(1)} %
          </div>
        </div>
      </div>

      {/* Transfer rules highlight (e.g. shared bills) */}
      {snapshot.transferRules.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14, marginBottom: 20 }}>
          {snapshot.transferRules.map((tr) => (
            <div
              key={tr.rule.id}
              className="card"
              style={{
                padding: '15px 18px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                borderLeft: '3px solid var(--indigo)',
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13.5 }}>
                  <Send size={14} color="var(--indigo)" />
                  {tr.rule.name}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 2 }}>
                  {MONTHS_LONG[month - 1]} · Annuel : <span className="num">{formatMoney(tr.annualTotal, currency)}</span>
                </div>
              </div>
              <div className="num" style={{ fontSize: 21, fontWeight: 700, color: 'var(--indigo)' }}>
                {formatMoney(tr.months[month - 1], currency)}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Main charts + breakdowns */}
      <div className="grid-2" style={{ marginBottom: 18 }}>
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Évolution mensuelle ({snapshot.year})</h3>
              <p className="card-subtitle">Revenus, charges fixes et dépenses variables par mois</p>
            </div>
          </div>
          <div style={{ width: '100%', height: 270 }}>
            <ResponsiveContainer>
              <BarChart data={chartData} barGap={3}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: 'var(--text-2)', fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: 'var(--text-2)', fontSize: 12 }} axisLine={false} tickLine={false} width={54} />
                <Tooltip
                  contentStyle={{
                    background: 'var(--surface)',
                    border: '1px solid var(--border-strong)',
                    borderRadius: 10,
                    fontSize: 12.5,
                  }}
                  formatter={(v) => formatMoney(Number(v ?? 0), currency)}
                />
                <Bar dataKey="Revenus" fill="#10B981" radius={[5, 5, 0, 0]} maxBarSize={20} />
                <Bar dataKey="Fixes" fill="#3B82F6" radius={[5, 5, 0, 0]} maxBarSize={20} />
                <Bar dataKey="Variables" fill="#E11D48" radius={[5, 5, 0, 0]} maxBarSize={20} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Postes du mois ({MONTHS_LONG[month - 1]})</h3>
              <p className="card-subtitle">Principales dépenses fixes et variables</p>
            </div>
            <Wallet size={16} color="var(--text-3)" />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 11, maxHeight: 270, overflowY: 'auto' }}>
            {[...fixedItems, ...variableItems].slice(0, 10).map((r) => {
              const val = r.months[month - 1].total;
              const budget = r.category.monthlyBudget;
              const base = budget > 0 ? budget : Math.max(mSummary.totalFixed + mSummary.totalVariable, 1);
              const pct = Math.min(100, Math.round((val / base) * 100));
              const over = budget > 0 && val > budget;

              return (
                <div key={r.category.id}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 500 }}>
                      <span style={{ width: 8, height: 8, borderRadius: 99, background: r.category.color }} />
                      {r.category.name}
                    </span>
                    <span className="num" style={{ fontWeight: 600, color: over ? 'var(--red)' : 'var(--text)' }}>
                      {formatMoney(val, currency)}
                      {budget > 0 && (
                        <span style={{ color: 'var(--text-3)', fontWeight: 400 }}> / {formatMoney(budget, currency)}</span>
                      )}
                    </span>
                  </div>
                  <div className="progress-track">
                    <div
                      className="progress-fill"
                      style={{
                        width: `${pct}%`,
                        background: over ? 'var(--red)' : r.category.color,
                      }}
                    />
                  </div>
                </div>
              );
            })}
            {fixedItems.length === 0 && variableItems.length === 0 && (
              <p style={{ color: 'var(--text-3)', textAlign: 'center', padding: '32px 0' }}>
                Aucune dépense saisie pour {MONTHS_LONG[month - 1]} {snapshot.year}.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
