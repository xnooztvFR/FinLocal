import { useState } from 'react';
import { Bot, ExternalLink, RefreshCw, Send, ShieldCheck } from 'lucide-react';
import { callHost } from '../api';
import type { ChatMessage, OllamaStatus } from '../types';

interface Props {
  year: number;
  month: number;
  ollamaStatus: OllamaStatus | null;
  onRefreshOllama: () => Promise<void>;
}

const SUGGESTIONS = [
  'Fais-moi un bilan clair de ce mois-ci.',
  'Quels sont mes 3 plus gros postes de dépenses sur l’année ?',
  'Combien puis-je épargner sur l’année à ce rythme ?',
  'Repères-tu des pistes simples pour optimiser mes charges ?',
];

export function AssistantView({ year, month, ollamaStatus, onRefreshOllama }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);

  async function ask(question: string) {
    if (!question.trim() || loading) return;
    const nextHistory: ChatMessage[] = [...messages, { role: 'user', content: question.trim() }];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);
    try {
      const res = await callHost<{ reply: string; model: string }>('ai.chat', {
        question: question.trim(),
        year,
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

  if (!ollamaStatus?.available || ollamaStatus.installedModels.length === 0) {
    return (
      <div className="card" style={{ maxWidth: 680 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
          <div className="brand-mark" style={{ background: 'var(--blue-soft)', color: 'var(--blue)' }}>
            <Bot size={20} />
          </div>
          <div>
            <h3 className="card-title" style={{ fontSize: 17 }}>Assistant IA 100 % local (Ollama)</h3>
            <p className="card-subtitle">
              Optionnel : tes finances ne quittent jamais ton PC. Tout tourne localement sur ta carte graphique.
            </p>
          </div>
        </div>

        <div className="pill pill-neutral" style={{ marginBottom: 14 }}>
          {!ollamaStatus?.available
            ? 'Ollama non détecté sur http://127.0.0.1:11434'
            : 'Ollama est actif mais aucun modèle n’est encore téléchargé'}
        </div>

        <ol style={{ color: 'var(--text-2)', paddingLeft: 20, lineHeight: 1.8 }}>
          <li>Installe <strong>Ollama pour Windows</strong> (gratuit, ~2 minutes).</li>
          <li>
            Ouvre un terminal PowerShell et télécharge un modèle recommandé :
            <div
              style={{
                background: 'var(--surface-2)',
                border: '1px solid var(--border)',
                borderRadius: 10,
                padding: '10px 14px',
                margin: '8px 0',
                fontFamily: 'Consolas, monospace',
                fontSize: 13,
                color: 'var(--text)',
              }}
            >
              ollama pull qwen2.5:7b
            </div>
            <span style={{ fontSize: 12 }}>
              (Sur une RTX 4070 SUPER 12 Go, <code>qwen2.5:7b</code> est instantané et <code>qwen2.5:14b</code> passe aussi très bien.)
            </span>
          </li>
          <li>Clique sur <strong>Vérifier la connexion</strong> ci-dessous.</li>
        </ol>

        <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
          <button className="btn btn-primary" onClick={() => callHost('ai.openOllamaDownload')}>
            <ExternalLink size={14} /> Télécharger Ollama
          </button>
          <button className="btn" onClick={onRefreshOllama}>
            <RefreshCw size={14} /> Vérifier la connexion
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="chat-shell">
      <div
        style={{
          padding: '12px 18px',
          borderBottom: '1px solid var(--border)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Bot size={16} color="var(--green)" />
          <strong>Assistant local · {ollamaStatus.selectedModel}</strong>
        </div>
        <span className="pill pill-green">
          <ShieldCheck size={13} /> 100 % hors-ligne · Contexte {year}
        </span>
      </div>

      <div className="chat-messages">
        {messages.length === 0 && (
          <div style={{ margin: 'auto', textAlign: 'center', maxWidth: 520 }}>
            <h3 style={{ margin: '0 0 6px' }}>Pose une question sur ton budget {year}</h3>
            <p style={{ margin: '0 0 18px', color: 'var(--text-2)', fontSize: 13 }}>
              L’assistant lit uniquement ton résumé SQLite local, sans rien envoyer sur Internet.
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
  );
}
