import { useState } from 'react';
import { Fingerprint, Lock, ShieldCheck } from 'lucide-react';
import { callHost } from '../api';
import type { BootstrapPayload, VaultStatus } from '../types';

export function VaultLockScreen({
  vault,
  version,
  onUnlocked,
}: {
  vault: VaultStatus;
  version: string;
  onUnlocked: (payload: BootstrapPayload) => void;
}) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function unlockPassword(e?: React.FormEvent) {
    e?.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      const payload = await callHost<BootstrapPayload>('vault.unlock', { password });
      onUnlocked(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Code incorrect.');
    } finally {
      setBusy(false);
    }
  }

  async function unlockHello() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const payload = await callHost<BootstrapPayload>('vault.unlockHello');
      onUnlocked(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentification Windows Hello annulée.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="vault-lock">
      <div className="vault-card">
        <div className="row" style={{ gap: 14, justifyContent: 'center' }}>
          <img src="./finlocal-icon.png" alt="FinLocal" width={48} height={48} style={{ borderRadius: 14 }} />
          <div style={{ textAlign: 'left' }}>
            <h1 style={{ fontFamily: 'var(--display)', fontSize: 22, fontWeight: 750 }}>FinLocal</h1>
            <div className="faint" style={{ fontSize: 13 }}>Coffre-fort chiffré AES-256 · v{version}</div>
          </div>
        </div>

        <form className="stack" style={{ gap: 12 }} onSubmit={unlockPassword}>
          <label className="field">
            Code PIN ou mot de passe
            <input
              className="input"
              type="password"
              autoFocus
              value={password}
              placeholder="Entrez votre code…"
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>

          {error && (
            <div className="well" style={{ background: 'var(--neg-soft)', color: 'var(--neg)', fontSize: 13.5, padding: '10px 14px' }}>
              {error}
            </div>
          )}

          <button className="btn btn-primary" type="submit" disabled={!password || busy} style={{ width: '100%', height: 44 }}>
            <Lock size={16} /> {busy ? 'Déverrouillage…' : 'Déverrouiller'}
          </button>

          {vault.windowsHelloEnabled && (
            <button className="btn" type="button" onClick={unlockHello} disabled={busy} style={{ width: '100%', height: 44 }}>
              <Fingerprint size={18} /> Déverrouiller avec Windows Hello
            </button>
          )}
        </form>

        <div className="faint row" style={{ justifyContent: 'center', fontSize: 12, gap: 6 }}>
          <ShieldCheck size={14} /> Base SQLCipher chiffrée 100 % locale
        </div>
      </div>
    </div>
  );
}
