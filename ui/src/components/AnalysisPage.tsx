import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowUpRight, PiggyBank, Send, Sparkles, TrendingUp, Wallet } from 'lucide-react';
import { callHost } from '../api';
import { capitalize, formatMoney, MONTHS_LONG, MONTHS_SHORT } from '../format';
import { lastElapsedMonth, useApp } from '../store';
import type { ChatMessage } from '../types';
import { MonthHeader } from './MonthHeader';

const SUGGESTIONS = [
  'Fais-moi un bilan clair de ce mois-ci.',
  'Quels sont mes 3 plus gros postes de dépenses sur l’année ?',
  'Combien puis-je épargner d’ici la fin de l’année à ce rythme ?',
  'Quelles charges fixes pourrais-je réduire ?',
];

interface Insight {
  key: string;
  tone: 'pos' | 'neg' | 'neutral';
  icon: typeof Wallet;
  title: string;
  text: string;
  action?: { label: string; run: () => void };
}

export function AnalysisPage() {
  const { snapshot, month, year, currency, navigate, ollama, settings, refreshOllama } = useApp();
  const last = lastElapsedMonth(year);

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
      .filter((r) => r.category.section !== 'income' && r.category.monthlyBudget > 0 && r.months[month - 1].total > r.category.monthlyBudget)
      .sort((a, b) => b.months[month - 1].total - b.category.monthlyBudget - (a.months[month - 1].total - a.category.monthlyBudget));
    if (over.length) {
      const top = over[0];
      out.push({
        key: 'over',
        tone: 'neg',
        icon: AlertTriangle,
        title: over.length === 1 ? `Plafond dépassé : ${top.category.name}` : `${over.length} plafonds dépassés`,
        text: over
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
                    <div className="ic" style={{ background: i.tone === 'pos' ? 'var(--pos-wash)' : i.tone === 'neg' ? 'var(--neg-wash)' : 'var(--sunk)', color: i.tone === 'pos' ? 'var(--pos)' : i.tone === 'neg' ? 'var(--neg)' : 'var(--ink-2)' }}>
                      <Icon size={18} />
                    </div>
                    <div className="grow num">
                      <div style={{ fontSize: 15, fontWeight: 600 }}>{i.title}</div>
                      <div className="muted" style={{ fontSize: 14, marginTop: 2 }}>{i.text}</div>
                      {i.action && (
                        <button className="link-btn" style={{ marginTop: 6 }} onClick={i.action.run}>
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
                  <div key={i} className="stack" style={{ alignItems: 'center', gap: 8 }} title={`${capitalize(MONTHS_LONG[i])} : revenus ${formatMoney(x.totalIncome, currency)}, dépenses ${formatMoney(exp, currency)}`}>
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

        <section className="card" style={{ display: 'flex', flexDirection: 'column', minHeight: 520 }}>
          <div className="card-head">
            <h2 className="card-title">Poser une question</h2>
            {aiReady && <span className="pill pill-neutral" style={{ fontSize: 12 }}><Sparkles size={12} /> {ollama!.selectedModel}</span>}
          </div>
          {aiReady ? (
            <Chat />
          ) : (
            <div className="empty grow">
              <div className="avatar tone-variable" style={{ width: 52, height: 52 }}>
                <Sparkles size={22} />
              </div>
              <strong>Assistant local facultatif</strong>
              <span style={{ maxWidth: 360 }}>
                {!settings.aiEnabled
                  ? 'L’assistant est désactivé. Le bilan ci-contre fonctionne sans lui.'
                  : ollama?.available
                    ? 'Ollama est lancé mais aucun modèle n’est installé. Dans un terminal : ollama pull qwen2.5:7b'
                    : 'Installez Ollama pour discuter de votre budget avec une IA qui tourne sur votre ordinateur. Rien ne sort de chez vous.'}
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
    </div>
  );
}

function Chat() {
  const { year, month } = useApp();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // scrollIntoView peut renvoyer une promesse dans les WebView2 récents : ne jamais la renvoyer à React.
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages, loading]);

  async function ask(q: string) {
    const question = q.trim();
    if (!question || loading) return;
    const history = messages;
    setMessages([...history, { role: 'user', content: question }]);
    setInput('');
    setLoading(true);
    try {
      const res = await callHost<{ reply: string }>('ai.chat', { question, year, month, history });
      setMessages((cur) => [...cur, { role: 'assistant', content: res.reply }]);
    } catch (err) {
      setMessages((cur) => [...cur, { role: 'assistant', content: err instanceof Error ? err.message : 'Pas de réponse de l’assistant.' }]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <div className="chat grow" style={{ overflow: 'auto', maxHeight: 460, padding: '6px 0' }}>
        {messages.length === 0 && (
          <div className="stack" style={{ gap: 8 }}>
            {SUGGESTIONS.map((s) => (
              <button key={s} className="btn btn-sm" style={{ justifyContent: 'flex-start', height: 'auto', minHeight: 40, padding: '8px 12px', whiteSpace: 'normal', textAlign: 'left', fontWeight: 500 }} onClick={() => ask(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>{m.role === 'assistant' ? <MiniMarkdown text={m.content} /> : m.content}</div>
        ))}
        {loading && <div className="bubble assistant faint">Réflexion…</div>}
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
        <input className="input grow" value={input} placeholder="Votre question" onChange={(e) => setInput(e.target.value)} aria-label="Votre question" />
        <button className="btn btn-primary" type="submit" disabled={!input.trim() || loading} aria-label="Envoyer">
          <Send size={16} />
        </button>
      </form>
    </>
  );
}

/** Rendu Markdown minimal et sûr (pas de HTML injecté) : titres, **gras**, listes à puces. */
function MiniMarkdown({ text }: { text: string }) {
  const inline = (line: string) =>
    line.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
      part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : <span key={i}>{part}</span>
    );
  return (
    <div style={{ whiteSpace: 'normal' }}>
      {text.split(/\r?\n/).map((raw, i) => {
        const line = raw.trimEnd();
        if (!line.trim()) return <div key={i} style={{ height: 6 }} />;
        const h = line.match(/^#{1,6}\s+(.*)$/);
        if (h) return <div key={i} style={{ fontFamily: 'var(--display)', fontWeight: 700, fontSize: 16, margin: '4px 0 2px' }}>{inline(h[1])}</div>;
        const li = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/);
        if (li) return <div key={i} style={{ display: 'flex', gap: 8, paddingLeft: 4 }}><span style={{ opacity: 0.6 }}>•</span><span>{inline(li[1])}</span></div>;
        return <div key={i}>{inline(line)}</div>;
      })}
    </div>
  );
}
