import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowUpRight, Database, FileDown, PiggyBank, Send, Sparkles, TrendingUp, Wallet } from 'lucide-react';
import { callHost, onHostEvent } from '../api';
import { capitalize, formatMoney, formatShortDate, MONTHS_LONG, MONTHS_SHORT } from '../format';
import { lastElapsedMonth, useApp } from '../store';
import type { ChatMessage, DailyHeatmapPoint, MultiYearSummary } from '../types';
import { MonthHeader } from './MonthHeader';
import { MiniMarkdown } from './ui';

const SUGGESTIONS = [
  'Fais-moi un bilan clair de ce mois-ci.',
  'Quels sont mes abonnements et y a-t-il des hausses ?',
  'Compare mon année actuelle avec l’année précédente.',
  'Combien ai-je dépensé en courses cette année ?',
];

const TOOL_LABELS: Record<string, string> = {
  search_transactions: 'Recherche opérations',
  compare_years: 'Comparaison annuelle',
  get_goals: 'Objectifs d’épargne',
  list_recurring: 'Récurrences',
  get_accounts: 'Comptes & patrimoine',
  get_subscriptions: 'Radar abonnements',
};

interface Insight {
  key: string;
  tone: 'pos' | 'neg' | 'neutral';
  icon: typeof Wallet;
  title: string;
  text: string;
  action?: { label: string; run: () => void };
}

export function AnalysisPage() {
  const { snapshot, month, year, currency, navigate, ollama, settings, refreshOllama, run, toast } = useApp();
  const last = lastElapsedMonth(year);
  const [multiYear, setMultiYear] = useState<MultiYearSummary[]>([]);
  const [heatmap, setHeatmap] = useState<DailyHeatmapPoint[]>([]);
  const [pdfBusy, setPdfBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    callHost<MultiYearSummary[]>('analysis.multiYear')
      .then((res) => alive && setMultiYear(res ?? []))
      .catch(() => alive && setMultiYear([]));
    callHost<DailyHeatmapPoint[]>('analysis.heatmap', { year })
      .then((res) => alive && setHeatmap(res ?? []))
      .catch(() => alive && setHeatmap([]));
    return () => {
      alive = false;
    };
  }, [snapshot, year]);

  async function exportPdf() {
    setPdfBusy(true);
    const res = await run(() => callHost<{ cancelled: boolean; path?: string }>('analysis.exportPdf', { year }), 'Export PDF');
    setPdfBusy(false);
    if (res && !res.cancelled && res.path) toast(`Bilan PDF enregistré : ${res.path}`);
  }

  const insights = useMemo<Insight[]>(() => {
    const out: Insight[] = [];
    const m = snapshot.months[month - 1];
    const name = MONTHS_LONG[month - 1];
    const active = snapshot.months.filter((x) => x.totalIncome !== 0 || x.totalFixed !== 0 || x.totalVariable !== 0);
    if (active.length === 0) return out;
    const avgSavings = snapshot.annual.netSavings / active.length;
    const avgRate = snapshot.annual.totalIncome > 0 ? (snapshot.annual.netSavings / snapshot.annual.totalIncome) * 100 : 0;

    if (m.totalIncome > 0) {
      const diff = m.savingsRatePct - avgRate;
      out.push({
        key: 'rate',
        tone: m.netSavings >= 0 ? 'pos' : 'neg',
        icon: PiggyBank,
        title: `${Math.round(m.savingsRatePct)} % de vos revenus épargnés en ${name}`,
        text:
          Math.abs(diff) < 2
            ? `C’est dans votre moyenne de l’année (${Math.round(avgRate)} %).`
            : diff > 0
              ? `C’est mieux que votre moyenne de l’année (${Math.round(avgRate)} %).`
              : `C’est moins que votre moyenne de l’année (${Math.round(avgRate)} %).`,
      });
    }

    const over = snapshot.rows
      .filter((r) => {
        if (r.category.section === 'income' || r.category.monthlyBudget <= 0) return false;
        const c = r.months[month - 1];
        const cap = r.category.monthlyBudget + (r.category.rolloverEnabled ? c.rolloverCarry ?? 0 : 0);
        return c.total > cap;
      })
      .sort((a, b) => b.months[month - 1].total - b.category.monthlyBudget - (a.months[month - 1].total - a.category.monthlyBudget));
    if (over.length) {
      const top = over[0];
      out.push({
        key: 'over',
        tone: 'neg',
        icon: AlertTriangle,
        title: over.length === 1 ? `Plafond dépassé : ${top.category.name}` : `${over.length} plafonds dépassés`,
        text:
          over
            .slice(0, 3)
            .map((r) => `${r.category.name} de ${formatMoney(r.months[month - 1].total - r.category.monthlyBudget, currency)}`)
            .join(', ') + '.',
        action: { label: 'Voir les opérations', run: () => navigate('operations', { categoryId: top.category.id }) },
      });
    }

    if (month > 1) {
      let jump: { name: string; id: number; diff: number } | null = null;
      for (const r of snapshot.rows) {
        if (r.category.section === 'income') continue;
        const d = r.months[month - 1].total - r.months[month - 2].total;
        if (d > 20 && (!jump || d > jump.diff)) jump = { name: r.category.name, id: r.category.id, diff: d };
      }
      if (jump) {
        out.push({
          key: 'jump',
          tone: 'neutral',
          icon: ArrowUpRight,
          title: `${jump.name} augmente de ${formatMoney(jump.diff, currency)}`,
          text: `C’est la plus forte hausse par rapport à ${MONTHS_LONG[month - 2]}.`,
          action: { label: 'Comprendre', run: () => navigate('operations', { categoryId: jump!.id }) },
        });
      }
    }

    const remaining = Math.max(0, 12 - last);
    if (year === new Date().getFullYear() && remaining > 0) {
      out.push({
        key: 'proj',
        tone: avgSavings >= 0 ? 'pos' : 'neg',
        icon: TrendingUp,
        title: `Environ ${formatMoney(snapshot.annual.netSavings + avgSavings * remaining, currency, { decimals: 'none' })} épargnés fin ${year}`,
        text: `En gardant votre rythme moyen de ${formatMoney(avgSavings, currency, { decimals: 'none' })} par mois.`,
      });
    }

    if (m.totalIncome > 0) {
      const ratio = (m.totalFixed / m.totalIncome) * 100;
      out.push({
        key: 'fixed',
        tone: ratio > 60 ? 'neg' : 'neutral',
        icon: Wallet,
        title: `Les charges fixes prennent ${Math.round(ratio)} % de vos revenus`,
        text: ratio > 60 ? 'C’est élevé : vos marges de manœuvre se jouent surtout là.' : 'Il vous reste de la souplesse pour les dépenses courantes et l’épargne.',
      });
    }
    return out;
  }, [snapshot, month, year, last, currency, navigate]);

  const maxBar = Math.max(1, ...snapshot.months.map((x) => Math.max(x.totalIncome, x.totalFixed + x.totalVariable)));
  const aiReady = Boolean(settings.aiEnabled && ollama?.available && ollama.installedModels.length > 0);

  return (
    <div className="page">
      <header className="page-head">
        <div className="grow">
          <MonthHeader kicker="Calculé sur votre ordinateur" />
        </div>
        <button className="btn no-print" onClick={exportPdf} disabled={pdfBusy}>
          <FileDown size={16} /> {pdfBusy ? 'Génération PDF…' : 'Exporter en PDF'}
        </button>
      </header>

      <div className="dash-grid" data-tour="analysis-board">
        <div className="stack" style={{ gap: 20 }}>
          <section className="card">
            <div className="card-head">
              <h2 className="card-title">Bilan de {MONTHS_LONG[month - 1]}</h2>
              <span className="faint" style={{ fontSize: 13 }}>Calculé sur cet ordinateur</span>
            </div>
            {insights.length === 0 ? (
              <div className="empty">
                <strong>Pas encore assez de données</strong>
                Saisissez quelques revenus et dépenses pour obtenir un bilan.
              </div>
            ) : (
              insights.map((i) => {
                const Icon = i.icon;
                return (
                  <div className="insight" key={i.key}>
                    <div
                      className="ic"
                      style={{
                        background: i.tone === 'pos' ? 'var(--pos-wash)' : i.tone === 'neg' ? 'var(--neg-wash)' : 'var(--sunk)',
                        color: i.tone === 'pos' ? 'var(--pos)' : i.tone === 'neg' ? 'var(--neg)' : 'var(--ink-2)',
                      }}
                    >
                      <Icon size={18} />
                    </div>
                    <div className="grow num">
                      <div style={{ fontSize: 15, fontWeight: 600 }}>{i.title}</div>
                      <div className="muted" style={{ fontSize: 14, marginTop: 2 }}>{i.text}</div>
                      {i.action && (
                        <button className="link-btn no-print" style={{ marginTop: 6 }} onClick={i.action.run}>
                          {i.action.label}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <h2 className="card-title">Revenus et dépenses {year}</h2>
              <span className="row faint" style={{ fontSize: 12, gap: 6 }}><span className="dot" style={{ background: 'color-mix(in srgb, var(--sec-income) 45%, transparent)' }} />Revenus</span>
              <span className="row faint" style={{ fontSize: 12, gap: 6 }}><span className="dot" style={{ background: 'var(--accent)' }} />Dépenses</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', gap: 8, alignItems: 'end', paddingTop: 12 }}>
              {snapshot.months.map((x, i) => {
                const exp = x.totalFixed + x.totalVariable;
                return (
                  <div
                    key={i}
                    className="stack"
                    style={{ alignItems: 'center', gap: 8 }}
                    title={`${capitalize(MONTHS_LONG[i])} : revenus ${formatMoney(x.totalIncome, currency)}, dépenses ${formatMoney(exp, currency)}`}
                  >
                    <div className="row" style={{ height: 150, alignItems: 'flex-end', gap: 4 }}>
                      <span style={{ width: 12, height: Math.max(3, (x.totalIncome / maxBar) * 150), borderRadius: '4px 4px 2px 2px', background: 'color-mix(in srgb, var(--sec-income) 45%, transparent)' }} />
                      <span style={{ width: 12, height: Math.max(3, (exp / maxBar) * 150), borderRadius: '4px 4px 2px 2px', background: 'var(--accent)', opacity: i + 1 > last ? 0.35 : 1 }} />
                    </div>
                    <span style={{ fontSize: 12, fontWeight: i + 1 === month ? 700 : 500, color: i + 1 === month ? 'var(--ink)' : 'var(--ink-3)' }}>{MONTHS_SHORT[i]}</span>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        <section className="card no-print" style={{ display: 'flex', flexDirection: 'column', minHeight: 520 }}>
          <div className="card-head">
            <h2 className="card-title">Assistant local v2</h2>
            {aiReady && <span className="pill pill-neutral" style={{ fontSize: 12 }}><Sparkles size={12} /> {ollama!.selectedModel}</span>}
          </div>
          {aiReady ? (
            <Chat />
          ) : (
            <div className="empty grow">
              <div className="avatar tone-variable" style={{ width: 52, height: 52 }}>
                <Sparkles size={22} />
              </div>
              <strong>Assistant local facultatif (Streaming + SQL)</strong>
              <span style={{ maxWidth: 360 }}>
                {!settings.aiEnabled
                  ? 'L’assistant est désactivé. Le bilan et les graphiques fonctionnent sans lui.'
                  : ollama?.available
                    ? 'Ollama est lancé mais aucun modèle n’est installé. Dans un terminal : ollama pull qwen2.5:7b'
                    : 'Installez Ollama pour discuter de votre budget avec une IA qui interroge votre base locale en lecture seule.'}
              </span>
              <div className="row" style={{ marginTop: 6 }}>
                {settings.aiEnabled && !ollama?.available && (
                  <button className="btn" onClick={() => callHost('ai.openOllamaDownload')}>Télécharger Ollama</button>
                )}
                {settings.aiEnabled ? (
                  <button className="btn btn-ghost" onClick={() => refreshOllama(true)}>Vérifier à nouveau</button>
                ) : (
                  <button className="btn" onClick={() => navigate('settings')}>Ouvrir les paramètres</button>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* #12 Visualisations avancées : Sankey, Heatmap annuelle, Multi-années */}
      <SankeySection year={year} currency={currency} />
      <HeatmapSection year={year} points={heatmap} currency={currency} />
      {multiYear.length > 0 && <MultiYearSection rows={multiYear} currency={currency} activeYear={year} />}
    </div>
  );
}

/** #12 Diagramme de flux Sankey en SVG pur : Revenus → Grandes masses → Top catégories */
function SankeySection({ year, currency }: { year: number; currency: string }) {
  const { snapshot } = useApp();
  const inc = snapshot.annual.totalIncome;
  const fix = snapshot.annual.totalFixed;
  const vari = snapshot.annual.totalVariable;
  const sav = Math.max(0, snapshot.annual.netSavings);
  const totalOut = Math.max(1, fix + vari + sav, inc);

  const topCats = useMemo(
    () =>
      snapshot.rows
        .filter((r) => r.category.section !== 'income' && r.annualTotal > 0)
        .sort((a, b) => b.annualTotal - a.annualTotal)
        .slice(0, 6),
    [snapshot.rows]
  );

  if (inc <= 0 && fix + vari <= 0) return null;

  const H = 260;
  const W = 880;
  const padY = 16;
  const usableH = H - padY * 2;
  const scale = usableH / totalOut;

  const midNodes = [
    { id: 'fixed', label: 'Charges fixes', val: fix, color: '#4F46E5' },
    { id: 'variable', label: 'Dépenses courantes', val: vari, color: '#7C3AED' },
    ...(sav > 0 ? [{ id: 'savings', label: 'Épargne nette', val: sav, color: '#059669' }] : []),
  ].filter((n) => n.val > 0);

  let yLeft = padY;
  let yMid = padY;
  const midPositions = midNodes.map((n) => {
    const h = Math.max(12, n.val * scale);
    const pos = { ...n, y: yMid, h };
    yMid += h + 10;
    return pos;
  });

  const catSum = Math.max(1, topCats.reduce((s, r) => s + r.annualTotal, 0));
  const catScale = (usableH - topCats.length * 8) / Math.max(catSum, fix + vari);
  let yRight = padY;
  const rightNodes = topCats.map((r) => {
    const h = Math.max(10, r.annualTotal * catScale);
    const pos = {
      id: r.category.id,
      label: r.category.name,
      val: r.annualTotal,
      section: r.category.section,
      color: r.category.section === 'fixed' ? '#4F46E5' : '#A855F7',
      y: yRight,
      h,
    };
    yRight += h + 8;
    return pos;
  });

  const curve = (x1: number, y1: number, x2: number, y2: number, thickness: number) => {
    const cx = (x1 + x2) / 2;
    const t = Math.max(2, thickness);
    return `M${x1} ${y1} C${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2} L${x2} ${y2 + t} C${cx} ${y2 + t}, ${cx} ${y1 + t}, ${x1} ${y1 + t} Z`;
  };

  const midCursor = new Map<string, number>(midPositions.map((m) => [m.id, m.y]));

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2 className="card-title">Flux budgétaire {year} (Sankey)</h2>
          <p className="muted" style={{ fontSize: 13 }}>De vos revenus annuels vers vos grandes masses et vos principaux postes de dépenses.</p>
        </div>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <svg viewBox={`0 0 ${W} ${Math.max(H, yMid + 16, yRight + 16)}`} className="sankey-svg" aria-label="Diagramme Sankey des flux budgétaires">
          {/* Nœud Revenus à gauche */}
          <rect x={16} y={padY} width={16} height={Math.max(24, inc * scale)} rx={4} fill="#059669" />
          <text x={38} y={padY + 16} fontSize="13" fontWeight="700" fill="var(--ink)">Revenus</text>
          <text x={38} y={padY + 34} fontSize="12" fill="var(--ink-2)" className="num">{formatMoney(inc, currency, { decimals: 'none' })}</text>

          {/* Liens Revenus -> Masses */}
          {midPositions.map((m) => {
            const lh = Math.max(4, m.val * scale);
            const y0 = yLeft;
            yLeft += lh;
            return (
              <g key={m.id}>
                <path d={curve(32, y0, 340, m.y, Math.min(lh, m.h))} fill={m.color} opacity="0.22" />
                <rect x={340} y={m.y} width={16} height={m.h} rx={4} fill={m.color} />
                <text x={364} y={m.y + 14} fontSize="12.5" fontWeight="650" fill="var(--ink)">{m.label}</text>
                <text x={364} y={m.y + 29} fontSize="11.5" fill="var(--ink-2)" className="num">{formatMoney(m.val, currency, { decimals: 'none' })}</text>
              </g>
            );
          })}

          {/* Liens Masses -> Top Catégories */}
          {rightNodes.map((rn) => {
            const parentKey = rn.section === 'fixed' ? 'fixed' : 'variable';
            const py = midCursor.get(parentKey) ?? padY;
            midCursor.set(parentKey, py + rn.h * 0.7);
            return (
              <g key={rn.id}>
                <path d={curve(356, py, 640, rn.y, rn.h * 0.75)} fill={rn.color} opacity="0.2" />
                <rect x={640} y={rn.y} width={14} height={rn.h} rx={3} fill={rn.color} />
                <text x={662} y={rn.y + Math.min(14, rn.h)} fontSize="12" fontWeight="600" fill="var(--ink)">{rn.label}</text>
                <text x={868} y={rn.y + Math.min(14, rn.h)} textAnchor="end" fontSize="11.5" fill="var(--ink-2)" className="num">
                  {formatMoney(rn.val, currency, { decimals: 'none' })}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
}

/** #12 Heatmap calendrier annuelle (intensité des dépenses jour par jour) */
function HeatmapSection({ year, points, currency }: { year: number; points: DailyHeatmapPoint[]; currency: string }) {
  const [hover, setHover] = useState<DailyHeatmapPoint | null>(null);
  const byDate = useMemo(() => new Map(points.map((p) => [p.date, p])), [points]);
  const maxAmt = useMemo(() => Math.max(1, ...points.map((p) => p.amount)), [points]);

  const cells = useMemo(() => {
    const start = new Date(year, 0, 1);
    const end = new Date(year, 11, 31);
    const out: { date: string; amount: number; count: number; level: number }[] = [];
    // Décalage lundi = 0
    const padStart = (start.getDay() + 6) % 7;
    for (let i = 0; i < padStart; i++) out.push({ date: '', amount: 0, count: 0, level: -1 });
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const pt = byDate.get(iso);
      const amt = pt?.amount ?? 0;
      const lvl = amt <= 0 ? 0 : amt < maxAmt * 0.2 ? 1 : amt < maxAmt * 0.45 ? 2 : amt < maxAmt * 0.75 ? 3 : 4;
      out.push({ date: iso, amount: amt, count: pt?.count ?? 0, level: lvl });
    }
    return out;
  }, [year, byDate, maxAmt]);

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2 className="card-title">Calendrier d’intensité des dépenses {year}</h2>
          <p className="muted" style={{ fontSize: 13 }}>Chaque carré représente un jour de l’année ; survolez pour voir le détail.</p>
        </div>
        {hover && hover.date && (
          <span className="pill pill-accent num">
            {formatShortDate(hover.date)} : {formatMoney(hover.amount, currency)} ({hover.count} op.)
          </span>
        )}
      </div>
      <div className="heatmap-wrap">
        <div className="heatmap-grid" onMouseLeave={() => setHover(null)}>
          {cells.map((c, idx) =>
            c.level === -1 ? (
              <span key={idx} className="hm-cell empty" />
            ) : (
              <span
                key={c.date}
                className={`hm-cell l${c.level}`}
                title={`${formatShortDate(c.date)} : ${formatMoney(c.amount, currency)}`}
                onMouseEnter={() => setHover({ date: c.date, amount: c.amount, count: c.count })}
              />
            )
          )}
        </div>
      </div>
    </section>
  );
}

/** #12 Comparaison multi-années */
function MultiYearSection({ rows, currency, activeYear }: { rows: MultiYearSummary[]; currency: string; activeYear: number }) {
  const maxVal = Math.max(1, ...rows.map((r) => Math.max(r.totalIncome, r.totalFixed + r.totalVariable)));
  return (
    <section className="card">
      <div className="card-head">
        <h2 className="card-title">Comparaison multi-années</h2>
        <span className="faint" style={{ fontSize: 12 }}>{rows.length} année{rows.length > 1 ? 's' : ''} en base</span>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="data-table num">
          <thead>
            <tr>
              <th>Année</th>
              <th className="r">Revenus</th>
              <th className="r">Charges fixes</th>
              <th className="r">Courantes</th>
              <th className="r">Épargne nette</th>
              <th className="r">Taux</th>
              <th style={{ width: 160 }}>Équilibre</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const exp = r.totalFixed + r.totalVariable;
              return (
                <tr key={r.year} style={r.year === activeYear ? { fontWeight: 700, background: 'var(--accent-soft)' } : undefined}>
                  <td>{r.year}</td>
                  <td className="r" style={{ color: 'var(--pos)' }}>{formatMoney(r.totalIncome, currency, { decimals: 'none' })}</td>
                  <td className="r">{formatMoney(r.totalFixed, currency, { decimals: 'none' })}</td>
                  <td className="r">{formatMoney(r.totalVariable, currency, { decimals: 'none' })}</td>
                  <td className="r" style={{ color: r.netSavings >= 0 ? 'var(--pos)' : 'var(--neg)' }}>{formatMoney(r.netSavings, currency, { decimals: 'none', sign: 'always' })}</td>
                  <td className="r">{r.totalIncome > 0 ? `${Math.round(r.savingsRatePct)} %` : '—'}</td>
                  <td>
                    <div className="stack" style={{ gap: 3 }}>
                      <div style={{ height: 5, width: `${(r.totalIncome / maxVal) * 100}%`, background: 'var(--pos)', borderRadius: 3 }} />
                      <div style={{ height: 5, width: `${(exp / maxVal) * 100}%`, background: 'var(--accent)', borderRadius: 3 }} />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** #18 Chat Ollama v2 avec streaming token-par-token + badges Tool-Calling SQLite */
function Chat() {
  const { year, month } = useApp();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [activeTools, setActiveTools] = useState<string[]>([]);
  const activeStreamId = useRef('');
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const offChunk = onHostEvent('ai.chunk', (payload) => {
      const p = payload as { streamId?: string; chunk?: string } | null;
      if (!p || p.streamId !== activeStreamId.current || !p.chunk) return;
      setStreamingText((prev) => prev + p.chunk);
    });
    const offTool = onHostEvent('ai.tool', (payload) => {
      const p = payload as { streamId?: string; tool?: string } | null;
      if (!p || p.streamId !== activeStreamId.current || !p.tool) return;
      setActiveTools((prev) => (prev.includes(p.tool!) ? prev : [...prev, p.tool!]));
    });
    return () => {
      offChunk();
      offTool();
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages, streamingText, activeTools, loading]);

  async function ask(q: string) {
    const question = q.trim();
    if (!question || loading) return;
    const history = messages.map((m) => ({ role: m.role, content: m.content }));
    const streamId = `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    activeStreamId.current = streamId;
    setMessages([...messages, { role: 'user', content: question }]);
    setInput('');
    setStreamingText('');
    setActiveTools([]);
    setLoading(true);
    try {
      const res = await callHost<{ reply: string; toolsUsed?: string[] }>('ai.chatStream', {
        streamId,
        question,
        year,
        month,
        history,
      });
      setMessages((cur) => [...cur, { role: 'assistant', content: res.reply, toolsUsed: res.toolsUsed }]);
    } catch (err) {
      setMessages((cur) => [...cur, { role: 'assistant', content: err instanceof Error ? err.message : 'Pas de réponse de l’assistant.' }]);
    } finally {
      activeStreamId.current = '';
      setStreamingText('');
      setActiveTools([]);
      setLoading(false);
    }
  }

  return (
    <>
      <div className="chat grow" style={{ overflow: 'auto', maxHeight: 460, padding: '6px 0' }}>
        {messages.length === 0 && (
          <div className="stack" style={{ gap: 8 }}>
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                className="btn btn-sm"
                style={{ justifyContent: 'flex-start', height: 'auto', minHeight: 40, padding: '8px 12px', whiteSpace: 'normal', textAlign: 'left', fontWeight: 500 }}
                onClick={() => ask(s)}
              >
                {s}
              </button>
            ))}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>
            {m.role === 'assistant' && m.toolsUsed && m.toolsUsed.length > 0 && (
              <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
                {m.toolsUsed.map((t) => (
                  <span key={t} className="pill pill-accent" style={{ fontSize: 10 }}>
                    <Database size={10} style={{ marginRight: 3 }} />
                    {TOOL_LABELS[t] ?? t}
                  </span>
                ))}
              </div>
            )}
            {m.role === 'assistant' ? <MiniMarkdown text={m.content} /> : m.content}
          </div>
        ))}
        {loading && (
          <div className="bubble assistant">
            {activeTools.length > 0 && (
              <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
                {activeTools.map((t) => (
                  <span key={t} className="pill pill-accent" style={{ fontSize: 10 }}>
                    <Database size={10} style={{ marginRight: 3 }} />
                    {TOOL_LABELS[t] ?? t}
                  </span>
                ))}
              </div>
            )}
            {streamingText ? <MiniMarkdown text={streamingText} /> : <span className="faint">Consultation locale et réflexion…</span>}
          </div>
        )}
        <div ref={endRef} />
      </div>
      <form
        className="row"
        style={{ marginTop: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
      >
        <input className="input grow" value={input} placeholder="Posez une question sur vos chiffres…" onChange={(e) => setInput(e.target.value)} aria-label="Votre question" />
        <button className="btn btn-primary" type="submit" disabled={!input.trim() || loading} aria-label="Envoyer">
          <Send size={16} />
        </button>
      </form>
    </>
  );
}
