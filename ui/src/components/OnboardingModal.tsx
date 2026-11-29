import { useState } from 'react';
import { FileSpreadsheet, Sparkles, ArrowRight, ShieldCheck } from 'lucide-react';

interface Props {
  desktopBudgetPath: string | null;
  defaultYear: number;
  onImportExcel: (filePath: string | null, year: number) => Promise<void>;
  onStartFresh: (displayName: string) => Promise<void>;
}

export function OnboardingModal({ desktopBudgetPath, defaultYear, onImportExcel, onStartFresh }: Props) {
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
      <div className="modal-card" style={{ maxWidth: 620 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
          <div className="brand-mark" style={{ width: 42, height: 42, fontSize: 19 }}>F</div>
          <div>
            <h2 style={{ margin: 0, fontSize: 22, letterSpacing: '-0.025em' }}>Bienvenue sur FinLocal</h2>
            <p style={{ margin: '2px 0 0', color: 'var(--text-2)', fontSize: 13.5 }}>
              Tes finances personnelles, 100 % en local sur ton PC — aucun compte, aucun cloud.
            </p>
          </div>
        </div>

        <div className="pill pill-green" style={{ marginBottom: 18 }}>
          <ShieldCheck size={14} /> Base SQLite locale privée · Auto-update GitHub inclus
        </div>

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
                  Budget.xlsx détecté sur ton bureau
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--text-2)' }}>
                  Importe tes catégories, montants mensuels et formules de virement en 1 clic (le fichier Excel d’origine n’est pas modifié).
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

        <div className="grid-equal" style={{ marginBottom: 14 }}>
          <div className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 7 }}>
              <Sparkles size={16} color="var(--green)" />
              Démarrer proprement
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-2)', flex: 1 }}>
              Crée un budget prêt à l’emploi (Revenus, Fixes, Variables) entièrement personnalisable.
            </p>
            <input
              className="input"
              placeholder="Ton prénom (optionnel)"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={() => run(() => onStartFresh(displayName))}
            >
              Créer mon budget
            </button>
          </div>

          <div className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 7 }}>
              <FileSpreadsheet size={16} color="var(--indigo)" />
              Importer un fichier Excel
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-2)', flex: 1 }}>
              Choisis un autre classeur <code>.xlsx</code> sur ton ordinateur pour l’importer dans l’année {year}.
            </p>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="number"
                className="input num"
                style={{ width: 88 }}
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
                Parcourir…
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
