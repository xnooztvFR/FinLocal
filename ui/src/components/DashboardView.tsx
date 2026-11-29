import { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  Check,
  FileSpreadsheet,
  PiggyBank,
  Plus,
  Repeat,
  Send,
  Sparkles,
  Table2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { callHost } from '../api';
import type { PageId, ToastKind } from '../App';
import { formatMoney, MONTHS_LONG, MONTHS_SHORT } from '../format';
import type { CategorySection, OllamaStatus, ParsedQuickEntry, YearSnapshot } from '../types';

interface Props {
  snapshot: YearSnapshot;
  month: number;
  currency: string;
  ollamaStatus: OllamaStatus | null;
  onSelectMonth: (m: number) => void;
  onSnapshotUpdated: (snap: YearSnapshot) => void;
  onToast: (msg: string, kind?: ToastKind) => void;
  onNavigate: (page: PageId, opts?: { categoryId?: number; month?: number }) => void;
  onOpenQuickAdd: () => void;
  onImportExcel: () => void;
  onLoadDemo: () => void;
}

const QUICK_EXAMPLES = [
  '42,50 courses Leclerc hier',
  '19€ resto',
  '+2400 salaire',
  '65 essence',
];

export function DashboardView({
  snapshot,
  month,
  currency,
  ollamaStatus,
  onSelectMonth,
  onSnapshotUpdated,
  onToast,
  onNavigate,
  onOpenQuickAdd,
  onImportExcel,
  onLoadDemo,
}: Props) {
  const [quickText, setQuickText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [preview, setPreview] = useState<ParsedQuickEntry | null>(null);
  const [saving, setSaving] = useState(false);
  const [chartMode, setChartMode] = useState<'flow' | 'savings'>('flow');
  const [breakdownTab, setBreakdownTab] = useState<CategorySection>('variable');

  const mSummary = snapshot.months[month - 1];
  const prevSummary = month > 1 ? snapshot.months[month - 2] : null;
  const hasPrevData =
    prevSummary !== null &&
    (prevSummary.totalIncome !== 0 || prevSummary.totalFixed !== 0 || prevSummary.totalVariable !== 0);

  const isYearEmpty =
    snapshot.annual.totalIncome === 0 &&
    snapshot.annual.totalFixed === 0 &&
    snapshot.annual.totalVariable === 0;

  const chartData = useMemo(() => {
    let cumSavings = 0;
    return snapshot.months.map((m, idx) => {
      cumSavings = Math.round((cumSavings + m.netSavings) * 100) / 100;
      return {
        monthNum: idx + 1,
        name: MONTHS_SHORT[idx],
        Revenus: m.totalIncome,
        Fixes: m.totalFixed,
        Variables: m.totalVariable,
        Épargne: m.netSavings,
        Cumul: cumSavings,
      };
    });
  }, [snapshot.months]);

  const breakdownItems = useMemo(() => {
    return snapshot.rows
      .filter((r) => {
        if (r.category.section !== breakdownTab) return false;
        return r.months[month - 1].total > 0 || (breakdownTab !== 'income' && r.category.monthlyBudget > 0);
      })
      .sort((a, b) => b.months[month - 1].total - a.months[month - 1].total);
  }, [snapshot.rows, breakdownTab, month]);

  const activeInstallmentsThisMonth = useMemo(() => {
    return snapshot.installments
      .map((p) => {
        const idx = (snapshot.year - p.startYear) * 12 + (month - p.startMonth) + 1;
        const isActive = idx >= 1 && idx <= p.totalMonths;
        return { plan: p, currentStep: idx, isActive };
      })
      .filter((x) => x.isActive);
  }, [snapshot.installments, snapshot.year, month]);

  const catMap = useMemo(
    () => new Map(snapshot.categories.map((c) => [c.id, c])),
    [snapshot.categories]
  );

  async function runParse(text: string) {
    if (!text.trim()) return;
    setParsing(true);
    try {
      const parsed = await callHost<ParsedQuickEntry>('ai.parseQuick', { text: text.trim(), useAi: true });
      setPreview(parsed);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Impossible d’analyser la saisie', 'error');
    } finally {
      setParsing(false);
    }
  }

  async function handleParseQuick(e: React.FormEvent) {
    e.preventDefault();
    await runParse(quickText);
  }

  async function handleConfirmQuick() {
    if (!preview || !preview.categoryId || preview.amount <= 0) {
      onToast('Vérifie le montant et la catégorie.', 'error');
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
      setPreview(null);
      setQuickText('');
      onToast(`Ajouté : ${preview.label} (${formatMoney(preview.amount, currency)})`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur lors de l’ajout', 'error');
    } finally {
      setSaving(false);
    }
  }

  function renderDelta(current: number, previous: number, higherIsGood: boolean) {
    if (!hasPrevData) return null;
    const diff = Math.round((current - previous) * 100) / 100;
    if (Math.abs(diff) < 0.01) return <span className="pill pill-neutral num">= vs {MONTHS_SHORT[month - 2]}</span>;
    const good = higherIsGood ? diff > 0 : diff < 0;
    const Icon = diff > 0 ? TrendingUp : TrendingDown;
    return (
      <span className={`pill ${good ? 'pill-green' : 'pill-red'} num`} style={{ fontSize: 11.5, padding: '2px 7px' }}>
        <Icon size={11} />
        {formatMoney(diff, currency, true)}
      </span>
    );
  }

  // Flow bar percentages
  const flowBase = Math.max(mSummary.totalIncome, mSummary.totalFixed + mSummary.totalVariable, 1);
  const fixedPct = Math.min(100, (mSummary.totalFixed / flowBase) * 100);
  const varPct = Math.min(100 - fixedPct, (mSummary.totalVariable / flowBase) * 100);
  const savingsPctBar = mSummary.netSavings > 0 ? Math.max(0, 100 - fixedPct - varPct) : 0;

  return (
    <div>
      {/* Month selector with activity indicators */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
        <div className="month-tabs" role="tablist" aria-label="Choisir le mois">
          {MONTHS_SHORT.map((lbl, idx) => {
            const m = snapshot.months[idx];
            const hasData = m.totalIncome !== 0 || m.totalFixed !== 0 || m.totalVariable !== 0;
            return (
              <button
                key={lbl}
                role="tab"
                aria-selected={month === idx + 1}
                className={`month-tab ${month === idx + 1 ? 'active' : ''}`}
                onClick={() => onSelectMonth(idx + 1)}
              >
                {lbl}
                {hasData && <span className="month-tab-dot" />}
              </button>
            );
          })}
        </div>

        <span className={`pill ${snapshot.annual.netSavings >= 0 ? 'pill-green' : 'pill-red'} num`}>
          Épargne {snapshot.year} : {formatMoney(snapshot.annual.netSavings, currency, true)}
        </span>
      </div>

      {/* Quick-start checklist for empty budgets */}
      {isYearEmpty && (
        <div className="quickstart-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
            <div>
              <h3 className="card-title" style={{ fontSize: 16 }}>
                Démarrez votre budget {snapshot.year} en 30 secondes
              </h3>
              <p className="card-subtitle">
                Votre espace est prêt. Choisissez l’action la plus simple pour commencer :
              </p>
            </div>
            <button className="btn btn-sm" onClick={onLoadDemo}>
              <Sparkles size={14} color="var(--blue)" /> Charger un exemple complet
            </button>
          </div>
          <div className="grid-3">
            <button className="step-card" onClick={() => onNavigate('sheet')}>
              <div className="icon-badge icon-badge-blue">
                <Table2 size={17} />
              </div>
              <div style={{ fontWeight: 650 }}>1. Remplir le tableau annuel</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-2)' }}>
                Saisissez votre salaire et vos charges fixes mois par mois, comme sur Excel.
              </div>
            </button>

            <button className="step-card" onClick={onOpenQuickAdd}>
              <div className="icon-badge icon-badge-green">
                <Plus size={17} />
              </div>
              <div style={{ fontWeight: 650 }}>2. Ajouter une dépense</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-2)' }}>
                Notez vos courses ou sorties au fil de l’eau, manuellement ou en français naturel.
              </div>
            </button>

            <button className="step-card" onClick={onImportExcel}>
              <div className="icon-badge icon-badge-indigo">
                <FileSpreadsheet size={17} />
              </div>
              <div style={{ fontWeight: 650 }}>3. Importer un Excel (.xlsx)</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-2)' }}>
                Vous avez déjà un tableau de budget ? Importez-le avec ses catégories en 1 clic.
              </div>
            </button>
          </div>
        </div>
      )}

      {/* Smart Quick Entry */}
      <div style={{ marginBottom: 18 }}>
        <form className="quick-bar" onSubmit={handleParseQuick}>
          <Sparkles size={17} color={ollamaStatus?.available ? 'var(--green)' : 'var(--blue)'} />
          <input
            value={quickText}
            onChange={(e) => setQuickText(e.target.value)}
            placeholder='Saisie rapide en français : ex. "42,50 courses Leclerc hier" ou "+2400 salaire"…'
          />
          <span className={`pill ${ollamaStatus?.available ? 'pill-green' : 'pill-neutral'}`}>
            {ollamaStatus?.available ? `IA · ${ollamaStatus.selectedModel}` : 'Parseur hors-ligne'}
          </span>
          <button type="submit" className="btn btn-primary btn-sm" disabled={parsing || !quickText.trim()}>
            {parsing ? 'Analyse…' : 'Analyser'}
          </button>
        </form>

        {!preview && !quickText && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', paddingLeft: 4 }}>
            <span style={{ fontSize: 12, color: 'var(--text-3)' }}>Essayez :</span>
            {QUICK_EXAMPLES.map((ex) => (
              <button
                key={ex}
                type="button"
                className="chip-btn"
                onClick={() => {
                  setQuickText(ex);
                  runParse(ex);
                }}
              >
                {ex}
              </button>
            ))}
          </div>
        )}
      </div>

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
            aria-label="Libellé"
          />
          <input
            type="number"
            step="0.01"
            className="input num"
            style={{ width: 108 }}
            value={preview.amount}
            onChange={(e) => setPreview({ ...preview, amount: Number(e.target.value) })}
            aria-label="Montant"
          />
          <select
            className="select"
            value={preview.categoryId ?? ''}
            onChange={(e) => {
              const id = Number(e.target.value);
              const cat = catMap.get(id);
              setPreview({ ...preview, categoryId: id, categoryName: cat?.name ?? '' });
            }}
            aria-label="Catégorie"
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
            aria-label="Date"
          />
          <button className="btn btn-primary btn-sm" disabled={saving} onClick={handleConfirmQuick}>
            <Check size={14} /> Enregistrer
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => setPreview(null)} aria-label="Annuler">
            <X size={14} />
          </button>
        </div>
      )}

      {/* 4 KPI cards with clear labels, icons and month-over-month deltas */}
      <div className="kpi-grid">
        <div className="kpi-card clickable" onClick={() => onNavigate('sheet')}>
          <div className="kpi-top">
            <div>
              <div className="kpi-label">Revenus · {MONTHS_LONG[month - 1]}</div>
              <div className="kpi-hint">Salaires, aides, primes</div>
            </div>
            <div className="icon-badge icon-badge-green">
              <ArrowDownLeft size={17} />
            </div>
          </div>
          <div className="kpi-value num" style={{ color: 'var(--green)' }}>
            {formatMoney(mSummary.totalIncome, currency)}
          </div>
          <div className="kpi-footer">
            <span className="num">Annuel : {formatMoney(snapshot.annual.totalIncome, currency)}</span>
            {prevSummary && renderDelta(mSummary.totalIncome, prevSummary.totalIncome, true)}
          </div>
        </div>

        <div className="kpi-card clickable" onClick={() => onNavigate('sheet')}>
          <div className="kpi-top">
            <div>
              <div className="kpi-label">Dépenses fixes</div>
              <div className="kpi-hint">Loyer, factures, abonnements</div>
            </div>
            <div className="icon-badge icon-badge-blue">
              <Repeat size={17} />
            </div>
          </div>
          <div className="kpi-value num">{formatMoney(mSummary.totalFixed, currency)}</div>
          <div className="kpi-footer">
            <span className="num">Reste à vivre : {formatMoney(mSummary.remainingForVariable, currency)}</span>
            {prevSummary && renderDelta(mSummary.totalFixed, prevSummary.totalFixed, false)}
          </div>
        </div>

        <div className="kpi-card clickable" onClick={() => onNavigate('transactions')}>
          <div className="kpi-top">
            <div>
              <div className="kpi-label">Dépenses variables</div>
              <div className="kpi-hint">Courses, sorties, achats</div>
            </div>
            <div className="icon-badge icon-badge-red">
              <ArrowUpRight size={17} />
            </div>
          </div>
          <div className="kpi-value num">{formatMoney(mSummary.totalVariable, currency)}</div>
          <div className="kpi-footer">
            <span className="num">Annuel : {formatMoney(snapshot.annual.totalVariable, currency)}</span>
            {prevSummary && renderDelta(mSummary.totalVariable, prevSummary.totalVariable, false)}
          </div>
        </div>

        <div className="kpi-card clickable" onClick={() => onNavigate('assistant')}>
          <div className="kpi-top">
            <div>
              <div className="kpi-label">Reste à épargner</div>
              <div className="kpi-hint">Revenus − Fixes − Variables</div>
            </div>
            <div className={`icon-badge ${mSummary.netSavings >= 0 ? 'icon-badge-green' : 'icon-badge-red'}`}>
              <PiggyBank size={17} />
            </div>
          </div>
          <div
            className="kpi-value num"
            style={{ color: mSummary.netSavings >= 0 ? 'var(--green)' : 'var(--red)' }}
          >
            {formatMoney(mSummary.netSavings, currency, true)}
          </div>
          <div className="kpi-footer">
            <span className="num">Taux d’épargne : {mSummary.savingsRatePct.toFixed(1)} %</span>
            {prevSummary && renderDelta(mSummary.netSavings, prevSummary.netSavings, true)}
          </div>
        </div>
      </div>

      {/* Visual Cashflow Allocation Bar — immediate mental model */}
      {(mSummary.totalIncome > 0 || mSummary.totalFixed > 0 || mSummary.totalVariable > 0) && (
        <div className="flow-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ fontWeight: 650, fontSize: 14 }}>
              Répartition de votre mois ({MONTHS_LONG[month - 1]})
            </div>
            <div className="num" style={{ fontSize: 13, color: 'var(--text-2)' }}>
              Reste pour dépenses variables après fixes :{' '}
              <strong style={{ color: mSummary.remainingForVariable >= 0 ? 'var(--text)' : 'var(--red)' }}>
                {formatMoney(mSummary.remainingForVariable, currency)}
              </strong>
            </div>
          </div>

          <div className="flow-bar" title="Répartition Revenus → Fixes / Variables / Épargne">
            {fixedPct > 0 && <div className="flow-seg" style={{ width: `${fixedPct}%`, background: '#3B82F6' }} />}
            {varPct > 0 && <div className="flow-seg" style={{ width: `${varPct}%`, background: '#E11D48' }} />}
            {savingsPctBar > 0 && <div className="flow-seg" style={{ width: `${savingsPctBar}%`, background: '#10B981' }} />}
          </div>

          <div className="flow-legend">
            <span className="flow-legend-item">
              <span className="dot" style={{ background: '#3B82F6' }} />
              Fixes : <strong className="num">{formatMoney(mSummary.totalFixed, currency)}</strong>
              {mSummary.totalIncome > 0 && (
                <span className="num" style={{ color: 'var(--text-3)' }}>
                  ({Math.round((mSummary.totalFixed / mSummary.totalIncome) * 100)} %)
                </span>
              )}
            </span>
            <span className="flow-legend-item">
              <span className="dot" style={{ background: '#E11D48' }} />
              Variables : <strong className="num">{formatMoney(mSummary.totalVariable, currency)}</strong>
              {mSummary.totalIncome > 0 && (
                <span className="num" style={{ color: 'var(--text-3)' }}>
                  ({Math.round((mSummary.totalVariable / mSummary.totalIncome) * 100)} %)
                </span>
              )}
            </span>
            <span className="flow-legend-item">
              <span className="dot" style={{ background: mSummary.netSavings >= 0 ? '#10B981' : '#DC2626' }} />
              {mSummary.netSavings >= 0 ? 'Épargne' : 'Déficit'} :{' '}
              <strong className="num" style={{ color: mSummary.netSavings >= 0 ? 'var(--green)' : 'var(--red)' }}>
                {formatMoney(mSummary.netSavings, currency, true)}
              </strong>
              {mSummary.totalIncome > 0 && (
                <span className="num" style={{ color: 'var(--text-3)' }}>
                  ({mSummary.savingsRatePct.toFixed(1)} %)
                </span>
              )}
            </span>
          </div>
        </div>
      )}

      {/* Transfer rules & active installments highlights */}
      {(snapshot.transferRules.length > 0 || activeInstallmentsThisMonth.length > 0) && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(270px, 1fr))', gap: 14, marginBottom: 18 }}>
          {snapshot.transferRules.map((tr) => (
            <div
              key={tr.rule.id}
              className="card"
              onClick={() => onNavigate('rules')}
              style={{
                padding: '15px 18px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                borderLeft: '3px solid var(--indigo)',
                cursor: 'pointer',
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 13.5 }}>
                  <Send size={14} color="var(--indigo)" />
                  {tr.rule.name}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 2 }}>
                  Virement calculé · Annuel : <span className="num">{formatMoney(tr.annualTotal, currency)}</span>
                </div>
              </div>
              <div className="num" style={{ fontSize: 21, fontWeight: 750, color: 'var(--indigo)' }}>
                {formatMoney(tr.months[month - 1], currency)}
              </div>
            </div>
          ))}

          {activeInstallmentsThisMonth.length > 0 && (
            <div
              className="card"
              onClick={() => onNavigate('rules')}
              style={{
                padding: '15px 18px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                borderLeft: '3px solid var(--teal)',
                cursor: 'pointer',
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 13.5 }}>
                  <CalendarClock size={14} color="var(--teal)" />
                  {activeInstallmentsThisMonth.length} paiement{activeInstallmentsThisMonth.length > 1 ? 's' : ''} en N fois actif{activeInstallmentsThisMonth.length > 1 ? 's' : ''}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 2 }}>
                  {activeInstallmentsThisMonth
                    .slice(0, 2)
                    .map((x) => `${x.plan.name} (${x.currentStep}/${x.plan.totalMonths})`)
                    .join(' · ')}
                </div>
              </div>
              <div className="num" style={{ fontSize: 21, fontWeight: 750, color: 'var(--teal)' }}>
                {formatMoney(
                  activeInstallmentsThisMonth.reduce((s, x) => s + x.plan.monthlyAmount, 0),
                  currency
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Main charts + category breakdown */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header" style={{ flexWrap: 'wrap' }}>
            <div>
              <h3 className="card-title">
                {chartMode === 'flow' ? `Évolution mensuelle (${snapshot.year})` : `Épargne cumulée (${snapshot.year})`}
              </h3>
              <p className="card-subtitle">
                {chartMode === 'flow'
                  ? 'Cliquez sur un mois pour afficher son détail'
                  : 'Progression de votre épargne nette au fil de l’année'}
              </p>
            </div>
            <div className="segmented">
              <button
                type="button"
                className={`segmented-btn ${chartMode === 'flow' ? 'active' : ''}`}
                onClick={() => setChartMode('flow')}
              >
                Flux mensuels
              </button>
              <button
                type="button"
                className={`segmented-btn ${chartMode === 'savings' ? 'active' : ''}`}
                onClick={() => setChartMode('savings')}
              >
                Épargne cumulée
              </button>
            </div>
          </div>

          <div style={{ width: '100%', height: 270 }}>
            <ResponsiveContainer>
              {chartMode === 'flow' ? (
                <BarChart
                  data={chartData}
                  barGap={3}
                  onClick={(state) => {
                    const idx = typeof state?.activeTooltipIndex === 'number' ? state.activeTooltipIndex : -1;
                    if (idx >= 0 && idx < 12) onSelectMonth(idx + 1);
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: 'var(--text-2)', fontSize: 12 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: 'var(--text-2)', fontSize: 12 }} axisLine={false} tickLine={false} width={54} />
                  <Tooltip
                    cursor={{ fill: 'var(--surface-hover)' }}
                    contentStyle={{
                      background: 'var(--surface)',
                      border: '1px solid var(--border-strong)',
                      borderRadius: 10,
                      fontSize: 12.5,
                      boxShadow: 'var(--shadow-md)',
                    }}
                    formatter={(v) => formatMoney(Number(v ?? 0), currency)}
                  />
                  <Bar dataKey="Revenus" fill="#10B981" radius={[5, 5, 0, 0]} maxBarSize={18} style={{ cursor: 'pointer' }} />
                  <Bar dataKey="Fixes" fill="#3B82F6" radius={[5, 5, 0, 0]} maxBarSize={18} style={{ cursor: 'pointer' }} />
                  <Bar dataKey="Variables" fill="#E11D48" radius={[5, 5, 0, 0]} maxBarSize={18} style={{ cursor: 'pointer' }} />
                </BarChart>
              ) : (
                <AreaChart data={chartData}>
                  <defs>
                    <linearGradient id="cumulFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10B981" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#10B981" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: 'var(--text-2)', fontSize: 12 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: 'var(--text-2)', fontSize: 12 }} axisLine={false} tickLine={false} width={58} />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--surface)',
                      border: '1px solid var(--border-strong)',
                      borderRadius: 10,
                      fontSize: 12.5,
                      boxShadow: 'var(--shadow-md)',
                    }}
                    formatter={(v) => formatMoney(Number(v ?? 0), currency, true)}
                  />
                  <Area
                    type="monotone"
                    dataKey="Cumul"
                    name="Épargne cumulée"
                    stroke="#10B981"
                    strokeWidth={2.5}
                    fill="url(#cumulFill)"
                  />
                </AreaChart>
              )}
            </ResponsiveContainer>
          </div>

          {chartMode === 'flow' && (
            <div className="flow-legend" style={{ marginTop: 10, justifyContent: 'center' }}>
              <span className="flow-legend-item">
                <span className="dot" style={{ background: '#10B981' }} /> Revenus
              </span>
              <span className="flow-legend-item">
                <span className="dot" style={{ background: '#3B82F6' }} /> Dépenses fixes
              </span>
              <span className="flow-legend-item">
                <span className="dot" style={{ background: '#E11D48' }} /> Dépenses variables
              </span>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-header" style={{ flexWrap: 'wrap' }}>
            <div>
              <h3 className="card-title">Postes de {MONTHS_LONG[month - 1]}</h3>
              <p className="card-subtitle">Cliquez sur un poste pour voir ses opérations</p>
            </div>
            <div className="segmented">
              <button
                type="button"
                className={`segmented-btn ${breakdownTab === 'variable' ? 'active' : ''}`}
                style={{ padding: '4px 9px', fontSize: 12 }}
                onClick={() => setBreakdownTab('variable')}
              >
                Variables
              </button>
              <button
                type="button"
                className={`segmented-btn ${breakdownTab === 'fixed' ? 'active' : ''}`}
                style={{ padding: '4px 9px', fontSize: 12 }}
                onClick={() => setBreakdownTab('fixed')}
              >
                Fixes
              </button>
              <button
                type="button"
                className={`segmented-btn ${breakdownTab === 'income' ? 'active' : ''}`}
                style={{ padding: '4px 9px', fontSize: 12 }}
                onClick={() => setBreakdownTab('income')}
              >
                Revenus
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxHeight: 285, overflowY: 'auto', paddingRight: 4 }}>
            {breakdownItems.map((r) => {
              const val = r.months[month - 1].total;
              const budget = r.category.monthlyBudget;
              const sectionTotal =
                breakdownTab === 'income'
                  ? Math.max(mSummary.totalIncome, 1)
                  : breakdownTab === 'fixed'
                    ? Math.max(mSummary.totalFixed, 1)
                    : Math.max(mSummary.totalVariable, 1);
              const base = budget > 0 ? budget : sectionTotal;
              const pct = Math.min(100, Math.round((val / base) * 100));
              const over = budget > 0 && val > budget;

              return (
                <div
                  key={r.category.id}
                  onClick={() => onNavigate('transactions', { categoryId: r.category.id, month })}
                  style={{ cursor: 'pointer', padding: '4px 6px', borderRadius: 8 }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13, marginBottom: 5, gap: 8 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 550 }}>
                      <span className="dot" style={{ background: r.category.color }} />
                      {r.category.name}
                      {over && (
                        <span className="pill pill-red" style={{ fontSize: 10.5, padding: '1px 6px' }}>
                          Dépassé
                        </span>
                      )}
                    </span>
                    <span className="num" style={{ fontWeight: 650, color: over ? 'var(--red)' : 'var(--text)' }}>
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

            {breakdownItems.length === 0 && (
              <div className="empty-state" style={{ padding: '28px 12px' }}>
                <p>
                  Aucun montant en{' '}
                  {breakdownTab === 'income' ? 'revenus' : breakdownTab === 'fixed' ? 'dépenses fixes' : 'dépenses variables'}{' '}
                  pour {MONTHS_LONG[month - 1]} {snapshot.year}.
                </p>
                <button className="btn btn-sm" onClick={() => onNavigate('sheet')}>
                  Ouvrir le tableau annuel <ArrowRight size={13} />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
