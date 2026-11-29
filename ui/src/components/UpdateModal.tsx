import { useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { callHost, onHostEvent } from '../api';
import { useApp } from '../store';
import type { UpdateCheckResult } from '../types';
import { Modal } from './ui';

/**
 * Mise à jour obligatoire : la fenêtre ne peut pas être fermée tant que l’installation n’a pas été tentée.
 * En cas d’échec seulement, on laisse continuer pour ne jamais bloquer l’accès aux données.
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
      title="Mise à jour requise"
      locked
      footer={
        <>
          {error ? (
            <button className="btn btn-ghost" onClick={onSkip}>
              Continuer sans mettre à jour
            </button>
          ) : (
            <span className="faint" style={{ fontSize: 13 }}>
              FinLocal redémarre tout seul à la fin. Vos données sont conservées.
            </span>
          )}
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
          <Download size={22} />
        </div>
        <div>
          <div style={{ fontSize: 17, fontWeight: 600 }}>Version {info.newVersion} disponible</div>
          <div className="faint num" style={{ fontSize: 14 }}>
            Vous utilisez la version {info.currentVersion || boot.version}
          </div>
        </div>
      </div>

      {notes && (
        <div className="well" style={{ maxHeight: 220, overflow: 'auto', fontSize: 14, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
          {notes}
        </div>
      )}

      {installing && (
        <div className="stack" style={{ gap: 8 }}>
          <div className="row num" style={{ fontSize: 14 }}>
            <span className="grow muted">Téléchargement</span>
            <strong>{progress ?? 0} %</strong>
          </div>
          <div className="progress">
            <span style={{ width: `${progress ?? 0}%` }} />
          </div>
        </div>
      )}

      {error && (
        <div className="well" style={{ background: 'var(--neg-wash)', color: 'var(--neg)', fontSize: 14 }}>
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
