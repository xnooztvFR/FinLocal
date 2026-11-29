import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ExternalLink,
  PiggyBank,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { callHost } from '../api';
import type { PageId } from '../App';
import { formatMoney, MONTHS_LONG } from '../format';
import type { ChatMessage, OllamaStatus, YearSnapshot } from '../types';

interface Props {
  snapshot: YearSnapshot;
  month: number;
  currency: string;
  ollamaStatus: OllamaStatus | null;
  onRefreshOllama: () => Promise<void>;
  onNavigate: (page: PageId, opts?: { categoryId?: number; month?: number }) => void;
}

const SUGGESTIONS = [
  'Fais-moi un bilan clair de ce mois-ci.',
  'Quels sont mes 3 plus gros postes de dépenses sur l’année ?',
  'Combien puis-je épargner sur l’année à ce rythme ?',
  'Repères-tu des pistes simples pour optimiser mes charges ?',
];

export function AssistantView({ snapshot, month, currency, ollamaStatus, onRefreshOllama, onNavigate }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [showSetup, setShowSetup] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  // Deterministic 100% local insights (works even without Ollama!)
  const insights = useMemo(() => {
    const m = snapshot.months[month - 1];
    const prev = month > 1 ? snapshot.months[month - 2] : null;
    const activeMonths = snapshot.months.filter(
      (x) => x.totalIncome !== 0 || x.totalFixed !== 0 || x.totalVariable !== 0
    );
    const activeCount = Math.max(activeMonths.length, 1);
    const avgMonthlySavings = snapshot.annual.netSavings / activeCount;
    const projectedAnnualSavings = Math.round(avgMonthlySavings * 12 * 100) / 100;

    const fixedRatio = m.totalIncome > 0 ? Math.round((m.totalFixed / m.totalIncome) * 100) : 0;
    const varRatio = m.totalIncome > 0 ? Math.round((m.totalVariable / m.totalIncome) * 100) : 0;

    const overBudgets = snapshot.rows
      .filter((r) => r.category.section !== 'income' && r.category.monthlyBudget > 0 && r.months[month - 1].total > r.category.monthlyBudget)
      .map((r) => ({
        cat: r.category,
        spent: r.months[month - 1].total,
        budget: r.category.monthlyBudget,
        excess: Math.round((r.months[month - 1].total - r.category.monthlyBudget) * 100) / 100,
      }))
      .sort((a, b) => b.excess - a.excess);

    const topExpenses = snapshot.rows
      .filter((r) => r.category.section !== 'income' && r.months[month - 1].total > 0)
      .sort((a, b) => b.months[month - 1].total - a.months[month - 1].total)
      .slice(0, 4);

    // Biggest increase vs previous month
    let biggestJump: { name: string; diff: number; catId: number } | null = null;
    if (prev && (prev.totalFixed > 0 || prev.totalVariable > 0)) {
      for (const r of snapshot.rows) {
        if (r.category.section === 'income') continue;
        const diff = Math.round((r.months[month - 1].total - r.months[month - 2].total) * 100) / 100;
        if (diff > 20 && (!biggestJump || diff > biggestJump.diff)) {
          biggestJump = { name: r.category.name, diff, catId: r.category.id };
        }
      }
    }

    return {
      m,
      activeCount,
      avgMonthlySavings,
      projectedAnnualSavings,
      fixedRatio,
      varRatio,
      overBudgets,
      topExpenses,
      biggestJump,
      hasData: activeMonths.length > 0,
    };
  }, [snapshot, month]);

  async function ask(question: string) {
    if (!question.trim() || loading) return;
    const nextHistory: ChatMessage[] = [...messages, { role: 'user', content: question.trim() }];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);
    try {
      const res = await callHost<{ reply: string; model: string }>('ai.chat', {
        question: question.trim(),
        year: snapshot.year,
        month,
        history: messages,
      });
      setMessages([...nextHistory, { role: 'assistant', content: res.reply }]);
    } catch (err) {
      setMessages([
        ...nextHistory,
        {
          role: 'assistant',
          content: err instanceof Error ? err.message : 'Erreur lors de la réponse Ollama.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  const aiReady = Boolean(ollamaStatus?.available && ollamaStatus.installedModels.length > 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Section 1: Instant Local Analysis (100% offline, NO AI required) */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={16} color="var(--blue)" />
              Analyse instantanée · {MONTHS_LONG[month - 1]} {snapshot.year}
            </h3>
            <p className="card-subtitle">
              Calculée en temps réel sur votre base locale (fonctionne à 100 % sans IA)
            </p>
          </div>
          <span className="pill pill-green">
            <ShieldCheck size={13} /> 100 % hors-ligne
          </span>
        </div>

        {!insights.hasData ? (
          <div className="empty-state" style={{ padding: '20px 10px' }}>
            <p>Ajoutez quelques montants dans votre budget pour afficher votre diagnostic automatique.</p>
          </div>
        ) : (
          <>
            <div className="grid-3" style={{ marginBottom: 16 }}>
              {/* Health / 50-30-20 diagnosis */}
              <div style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 12, padding: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <div className={`icon-badge ${insights.m.savingsRatePct >= 20 ? 'icon-badge-green' : insights.m.netSavings >= 0 ? 'icon-badge-blue' : 'icon-badge-red'}`}>
                    <CheckCircle2 size={16} />
                  </div>
                  <div style={{ fontWeight: 650, fontSize: 13.5 }}>Équilibre du mois</div>
                </div>
                <div className="num" style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.55 }}>
                  Fixes : <strong>{insights.fixedRatio} %</strong> (repère ≤ 50 %)<br />
                  Variables : <strong>{insights.varRatio} %</strong> (repère ≤ 30 %)<br />
                  Épargne : <strong style={{ color: insights.m.netSavings >= 0 ? 'var(--green)' : 'var(--red)' }}>{insights.m.savingsRatePct.toFixed(1)} %</strong> (repère ≥ 20 %)
                </div>
              </div>

              {/* Annual Projection */}
              <div style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 12, padding: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <div className="icon-badge icon-badge-green">
                    <PiggyBank size={16} />
                  </div>
                  <div style={{ fontWeight: 650, fontSize: 13.5 }}>Projection annuelle</div>
                </div>
                <div
                  className="num"
                  style={{
                    fontSize: 20,
                    fontWeight: 750,
                    color: insights.projectedAnnualSavings >= 0 ? 'var(--green)' : 'var(--red)',
                    marginBottom: 4,
                  }}
                >
                  {formatMoney(insights.projectedAnnualSavings, currency, true)}
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-2)' }}>
                  À ce rythme (<span className="num">{formatMoney(insights.avgMonthlySavings, currency, true)}</span> / mois sur {insights.activeCount} mois actifs).
                </div>
              </div>

              {/* Alerts / Biggest mover */}
              <div style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 12, padding: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <div className={`icon-badge ${insights.overBudgets.length > 0 ? 'icon-badge-red' : 'icon-badge-indigo'}`}>
                    {insights.overBudgets.length > 0 ? <AlertTriangle size={16} /> : <TrendingUp size={16} />}
                  </div>
                  <div style={{ fontWeight: 650, fontSize: 13.5 }}>Points d’attention</div>
                </div>
                {insights.overBudgets.length > 0 ? (
                  <div style={{ fontSize: 12.5, color: 'var(--text-2)', lineHeight: 1.5 }}>
                    <strong style={{ color: 'var(--red)' }}>{insights.overBudgets.length} plafond{insights.overBudgets.length > 1 ? 's' : ''} dépassé{insights.overBudgets.length > 1 ? 's' : ''} :</strong>{' '}
                    {insights.overBudgets
                      .slice(0, 2)
                      .map((o) => `${o.cat.name} (+${formatMoney(o.excess, currency)})`)
                      .join(', ')}
                  </div>
                ) : insights.biggestJump ? (
                  <div style={{ fontSize: 12.5, color: 'var(--text-2)', lineHeight: 1.5 }}>
                    Plus forte hausse vs mois préc. :{' '}
                    <strong>{insights.biggestJump.name}</strong>{' '}
                    (<span className="num" style={{ color: 'var(--red)' }}>+{formatMoney(insights.biggestJump.diff, currency)}</span>)
                  </div>
                ) : (
                  <div style={{ fontSize: 12.5, color: 'var(--text-2)' }}>
                    Aucun dépassement de plafond détecté sur {MONTHS_LONG[month - 1]}.
                  </div>
                )}
              </div>
            </div>

            {insights.topExpenses.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-2)' }}>Principaux postes :</span>
                {insights.topExpenses.map((r) => (
                  <button
                    key={r.category.id}
                    type="button"
                    className="chip-btn"
                    onClick={() => onNavigate('transactions', { categoryId: r.category.id, month })}
                  >
                    <span className="dot" style={{ background: r.category.color, marginRight: 6 }} />
                    {r.category.name} · <strong className="num">{formatMoney(r.months[month - 1].total, currency)}</strong>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* Section 2: Optional Local AI Chat (Ollama) */}
      {aiReady ? (
        <div className="chat-shell">
          <div
            style={{
              padding: '12px 18px',
              borderBottom: '1px solid var(--border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Bot size={16} color="var(--green)" />
              <strong>Chat IA local · {ollamaStatus!.selectedModel}</strong>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="pill pill-green">
                <ShieldCheck size={13} /> Privé · Contexte {snapshot.year}
              </span>
              {messages.length > 0 && (
                <button className="btn btn-ghost btn-sm" onClick={() => setMessages([])} title="Nouvelle conversation">
                  <Trash2 size={13} /> Effacer
                </button>
              )}
            </div>
          </div>

          <div className="chat-messages">
            {messages.length === 0 && (
              <div style={{ margin: 'auto', textAlign: 'center', maxWidth: 540 }}>
                <h3 style={{ margin: '0 0 6px' }}>Pose une question libre sur ton budget {snapshot.year}</h3>
                <p style={{ margin: '0 0 18px', color: 'var(--text-2)', fontSize: 13 }}>
                  L’assistant lit uniquement ton résumé SQLite local sur ton PC — rien ne quitte ta machine.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
                  {SUGGESTIONS.map((s) => (
                    <button key={s} className="btn btn-sm" onClick={() => ask(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m, i) => (
              <div key={i} className={`chat-bubble ${m.role}`}>
                {m.content}
              </div>
            ))}
            {loading && <div className="chat-bubble assistant">Réflexion en local…</div>}
            <div ref={endRef} />
          </div>

          <form
            className="chat-input-bar"
            onSubmit={(e) => {
              e.preventDefault();
              ask(input);
            }}
          >
            <input
              className="input"
              style={{ flex: 1 }}
              placeholder="Ex. Combien me reste-t-il en moyenne par mois cette année ?"
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <button type="submit" className="btn btn-primary" disabled={loading || !input.trim()}>
              <Send size={14} /> Envoyer
            </button>
          </form>
        </div>
      ) : (
        <div className="card">
          <div className="card-header" style={{ marginBottom: showSetup ? 14 : 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div className="icon-badge icon-badge-blue">
                <Bot size={18} />
              </div>
              <div>
                <h3 className="card-title">Chat IA local optionnel (Ollama)</h3>
                <p className="card-subtitle">
                  {!ollamaStatus?.available
                    ? 'Non installé — entièrement facultatif. Permet de discuter librement de votre budget 100 % hors-ligne.'
                    : 'Ollama détecté, aucun modèle téléchargé pour le moment.'}
                </p>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn btn-sm" onClick={() => setShowSetup((v) => !v)}>
                {showSetup ? 'Masquer le guide' : 'Configurer Ollama'}
              </button>
              <button className="btn btn-sm" onClick={onRefreshOllama}>
                <RefreshCw size={14} /> Vérifier
              </button>
            </div>
          </div>

          {showSetup && (
            <div style={{ paddingTop: 6, borderTop: '1px solid var(--border)' }}>
              <ol style={{ color: 'var(--text-2)', paddingLeft: 20, lineHeight: 1.8, marginBottom: 14 }}>
                <li>Installez <strong>Ollama pour Windows</strong> (gratuit, ~2 minutes).</li>
                <li>
                  Ouvrez un terminal PowerShell et téléchargez un modèle local :
                  <div
                    style={{
                      background: 'var(--surface-2)',
                      border: '1px solid var(--border)',
                      borderRadius: 10,
                      padding: '9px 14px',
                      margin: '6px 0',
                      fontFamily: 'Consolas, monospace',
                      fontSize: 13,
                      color: 'var(--text)',
                    }}
                  >
                    ollama pull qwen2.5:7b
                  </div>
                  <span style={{ fontSize: 12 }}>
                    Recommandé : <code>qwen2.5:7b</code> (~5 Go) ou <code>qwen2.5:3b</code> pour les PC plus modestes.
                  </span>
                </li>
                <li>Cliquez sur <strong>Vérifier</strong> pour activer le chat privé.</li>
              </ol>

              <button className="btn btn-primary btn-sm" onClick={() => callHost('ai.openOllamaDownload')}>
                <ExternalLink size={14} /> Télécharger Ollama
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
