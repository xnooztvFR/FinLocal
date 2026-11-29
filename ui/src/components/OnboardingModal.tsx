import { useState } from 'react';
import { ArrowRight, Eye, FileSpreadsheet, Lock, ShieldCheck, Sparkles } from 'lucide-react';

interface Props {
  desktopBudgetPath: string | null;
  defaultYear: number;
  onImportExcel: (filePath: string | null, year: number) => Promise<void>;
  onStartFresh: (displayName: string) => Promise<void>;
  onLoadDemo: (displayName: string, year: number) => Promise<void>;
}

export function OnboardingModal({
  desktopBudgetPath,
  defaultYear,
  onImportExcel,
  onStartFresh,
  onLoadDemo,
}: Props) {
  const [year, setYear] = useState(defaultYear);
  const [displayName, setDisplayName] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal-card" style={{ maxWidth: 680 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 14 }}>
          <img src="./finlocal-icon.png" alt="FinLocal" className="brand-logo" style={{ width: 48, height: 48 }} />
          <div>
            <h2 style={{ margin: 0, fontSize: 22, letterSpacing: '-0.025em' }}>Bienvenue sur FinLocal</h2>
            <p style={{ margin: '2px 0 0', color: 'var(--text-2)', fontSize: 13.5 }}>
              Pilotez votre budget en toute simplicité — 100 % local, privé et sans abonnement.
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>
          <span className="pill pill-green">
            <ShieldCheck size={13} /> 100 % sur votre PC
          </span>
          <span className="pill pill-blue">
            <Lock size={13} /> Aucun compte ni cloud
          </span>
          <span className="pill pill-neutral">
            <FileSpreadsheet size={13} /> Compatible Excel & CSV bancaire
          </span>
        </div>

        <label className="field" style={{ marginBottom: 16 }}>
          <span className="field-label">Votre prénom (optionnel — affiché uniquement en local)</span>
          <input
            className="input"
            placeholder="Ex. Camille"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </label>

        {desktopBudgetPath && (
          <div
            className="card"
            style={{
              marginBottom: 14,
              borderColor: 'var(--blue)',
              background: 'var(--blue-soft)',
              padding: 16,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 220 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, marginBottom: 3 }}>
                  <FileSpreadsheet size={16} color="var(--blue)" />
                  Budget.xlsx détecté sur votre bureau
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-2)' }}>
                  Importez vos catégories, montants et formules de partage en 1 clic (le fichier Excel d’origine n’est jamais modifié).
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="number"
                  className="input num"
                  style={{ width: 84 }}
                  value={year}
                  onChange={(e) => setYear(Number(e.target.value) || defaultYear)}
                  min={2020}
                  max={2035}
                />
                <button
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() => run(() => onImportExcel(desktopBudgetPath, year))}
                >
                  Importer <ArrowRight size={14} />
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="grid-3">
          <div className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="icon-badge icon-badge-green">
              <Sparkles size={17} />
            </div>
            <div style={{ fontWeight: 700 }}>Démarrer à zéro</div>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-2)', flex: 1 }}>
              Crée un budget propre avec des catégories prêtes à l’emploi (Revenus, Fixes, Variables).
            </p>
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={() => run(() => onStartFresh(displayName))}
            >
              Créer mon budget
            </button>
          </div>

          <div className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="icon-badge icon-badge-blue">
              <Eye size={17} />
            </div>
            <div style={{ fontWeight: 700 }}>Explorer un exemple</div>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-2)', flex: 1 }}>
              Charge un budget fictif complet pour découvrir immédiatement les graphiques, le tableau et les règles.
            </p>
            <button
              className="btn"
              disabled={busy}
              onClick={() => run(() => onLoadDemo(displayName, year))}
            >
              Voir l’exemple
            </button>
          </div>

          <div className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="icon-badge icon-badge-indigo">
              <FileSpreadsheet size={17} />
            </div>
            <div style={{ fontWeight: 700 }}>Importer un Excel</div>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-2)', flex: 1 }}>
              Importez un classeur <code>.xlsx</code> existant sur l’année {year}.
            </p>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                type="number"
                className="input num"
                style={{ width: 76, padding: '0 8px' }}
                value={year}
                onChange={(e) => setYear(Number(e.target.value) || defaultYear)}
                min={2020}
                max={2035}
              />
              <button
                className="btn"
                style={{ flex: 1 }}
                disabled={busy}
                onClick={() => run(() => onImportExcel(null, year))}
              >
                Choisir…
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
