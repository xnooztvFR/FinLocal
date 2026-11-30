import { useEffect, useState } from 'react';
import { Clock, Download, RefreshCw, Sparkles } from 'lucide-react';
import { callHost, onHostEvent } from '../api';
import { useApp } from '../store';
import type { UpdateCheckResult } from '../types';
import { MiniMarkdown, Modal } from './ui';

/**
 * Popup de mise à jour avec affichage riche des nouveautés (Markdown) et possibilité
 * de reporter l'installation (« Plus tard » — SEC-04).
 */
export function UpdateModal({ info, onSkip }: { info: UpdateCheckResult; onSkip: () => void }) {
  const { boot } = useApp();
  const [progress, setProgress] = useUpdateProgress();
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function install() {
    setError(null);
    setInstalling(true);
    setProgress(0);
    try {
      await callHost('updates.apply');
      // Velopack redémarre l’application : rien d’autre à faire ici.
    } catch (err) {
      setInstalling(false);
      setProgress(null);
      setError(err instanceof Error ? err.message : 'L’installation a échoué.');
    }
  }

  const notes = (info.releaseNotes ?? '').trim();

  return (
    <Modal
      title="Nouvelle version disponible"
      onClose={installing ? undefined : onSkip}
      locked={installing}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onSkip} disabled={installing}>
            <Clock size={15} /> {error ? 'Continuer sans mettre à jour' : 'Plus tard'}
          </button>
          <div className="grow" />
          <button className="btn btn-primary" onClick={install} disabled={installing} autoFocus>
            {error ? <RefreshCw size={16} /> : <Download size={16} />}
            {installing ? 'Installation…' : error ? 'Réessayer' : 'Installer maintenant'}
          </button>
        </>
      }
    >
      <div className="row" style={{ gap: 14 }}>
        <div className="avatar tone-fixed" style={{ width: 48, height: 48 }}>
          <Sparkles size={22} />
        </div>
        <div>
          <div style={{ fontSize: 17, fontWeight: 650 }}>FinLocal {info.newVersion} est prêt</div>
          <div className="faint num" style={{ fontSize: 14 }}>
            Version installée : {info.currentVersion || boot.version} · Vos données sont conservées
          </div>
        </div>
      </div>

      {notes ? (
        <div className="well" style={{ maxHeight: 280, overflow: 'auto', fontSize: 14, lineHeight: 1.55 }}>
          <MiniMarkdown text={notes} />
        </div>
      ) : (
        <div className="well muted" style={{ fontSize: 14 }}>
          Améliorations de stabilité, sécurité et nouvelles fonctionnalités. FinLocal redémarre automatiquement après le téléchargement.
        </div>
      )}

      {installing && (
        <div className="stack" style={{ gap: 8 }}>
          <div className="row num" style={{ fontSize: 14 }}>
            <span className="grow muted">Téléchargement de la mise à jour</span>
            <strong>{progress ?? 0} %</strong>
          </div>
          <div className="progress">
            <span style={{ width: `${progress ?? 0}%` }} />
          </div>
        </div>
      )}

      {error && (
        <div className="well" style={{ background: 'var(--neg-soft)', color: 'var(--neg)', fontSize: 14 }}>
          {error}
        </div>
      )}
    </Modal>
  );
}

function useUpdateProgress(): [number | null, (v: number | null) => void] {
  const [pct, setPct] = useState<number | null>(null);
  useEffect(
    () =>
      onHostEvent('update.progress', (d) => {
        const p = (d as { percent?: number })?.percent;
        if (typeof p === 'number') setPct(p);
      }),
    []
  );
  return [pct, setPct];
}
