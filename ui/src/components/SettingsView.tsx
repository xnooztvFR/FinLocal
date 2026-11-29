import { useState } from 'react';
import {
  Bot,
  Database,
  Download,
  FileSpreadsheet,
  FolderOpen,
  Moon,
  RefreshCw,
  Sun,
} from 'lucide-react';
import { callHost } from '../api';
import type { AppSettings, OllamaStatus, UpdateCheckResult, YearSnapshot } from '../types';

interface Props {
  version: string;
  dbPath: string;
  settings: AppSettings;
  ollamaStatus: OllamaStatus | null;
  updateInfo: UpdateCheckResult | null;
  updateProgress: number | null;
  onSaveSettings: (s: AppSettings) => Promise<void>;
  onImportExcel: (filePath: string | null, year: number) => Promise<void>;
  onRefreshOllama: () => Promise<void>;
  onCheckUpdates: () => Promise<void>;
  onApplyUpdate: () => Promise<void>;
  onToast: (msg: string) => void;
  onSnapshotUpdated: (snap: YearSnapshot) => void;
}

export function SettingsView({
  version,
  dbPath,
  settings,
  ollamaStatus,
  updateInfo,
  updateProgress,
  onSaveSettings,
  onImportExcel,
  onRefreshOllama,
  onCheckUpdates,
  onApplyUpdate,
  onToast,
}: Props) {
  const [url, setUrl] = useState(settings.ollamaUrl);
  const [model, setModel] = useState(settings.ollamaModel);
  const [importYear, setImportYear] = useState(settings.activeYear);

  async function saveAi() {
    await onSaveSettings({ ...settings, ollamaUrl: url.trim(), ollamaModel: model.trim() });
    await onRefreshOllama();
    onToast('Paramètres Ollama enregistrés');
  }

  async function backupDb() {
    const res = await callHost<{ cancelled: boolean; path?: string }>('backup.exportDb');
    if (!res.cancelled) onToast(`Sauvegarde créée : ${res.path}`);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 820 }}>
      {/* Appearance */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Apparence</h3>
            <p className="card-subtitle">Thème de l’application et de la barre de titre Windows</p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className={`btn btn-sm ${settings.theme === 'light' ? 'btn-primary' : ''}`}
              onClick={() => onSaveSettings({ ...settings, theme: 'light' })}
            >
              <Sun size={14} /> Clair
            </button>
            <button
              className={`btn btn-sm ${settings.theme === 'dark' ? 'btn-primary' : ''}`}
              onClick={() => onSaveSettings({ ...settings, theme: 'dark' })}
            >
              <Moon size={14} /> Sombre
            </button>
          </div>
        </div>
      </div>

      {/* Ollama */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Bot size={16} /> IA locale (Ollama)
            </h3>
            <p className="card-subtitle">Optionnelle — saisie en langage naturel et chat privé sur ton budget</p>
          </div>
          <span className={`pill ${ollamaStatus?.available ? 'pill-green' : 'pill-neutral'}`}>
            {ollamaStatus?.available ? 'Connecté' : 'Non détecté'}
          </span>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            className="input"
            style={{ width: 220 }}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="http://127.0.0.1:11434"
          />
          {ollamaStatus && ollamaStatus.installedModels.length > 0 ? (
            <select className="select" value={model} onChange={(e) => setModel(e.target.value)}>
              {ollamaStatus.installedModels.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          ) : (
            <input
              className="input"
              style={{ width: 180 }}
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="qwen2.5:7b"
            />
          )}
          <button className="btn btn-primary btn-sm" onClick={saveAi}>
            Enregistrer & tester
          </button>
          <button className="btn btn-sm" onClick={() => callHost('ai.openOllamaDownload')}>
            Installer Ollama
          </button>
        </div>
      </div>

      {/* Data & Excel */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Database size={16} /> Données locales & Excel
            </h3>
            <p className="card-subtitle">Base SQLite : <code>{dbPath}</code></p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            type="number"
            className="input num"
            style={{ width: 88 }}
            value={importYear}
            onChange={(e) => setImportYear(Number(e.target.value) || settings.activeYear)}
          />
          <button className="btn btn-sm" onClick={() => onImportExcel(null, importYear)}>
            <FileSpreadsheet size={14} /> Importer un fichier Excel (.xlsx)
          </button>
          <button className="btn btn-sm" onClick={backupDb}>
            <Download size={14} /> Sauvegarder la base (.db)
          </button>
          <button className="btn btn-sm" onClick={() => callHost('backup.openDataFolder')}>
            <FolderOpen size={14} /> Ouvrir le dossier des données
          </button>
        </div>
      </div>

      {/* Updates (Velopack + GitHub Releases) */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Mises à jour automatiques (GitHub)</h3>
            <p className="card-subtitle">
              Version installée : <strong className="num">v{version}</strong> · Dépôt public <code>xnooztvFR/FinLocal</code>
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-sm" onClick={onCheckUpdates}>
              <RefreshCw size={14} /> Vérifier
            </button>
            {updateInfo?.updateAvailable && (
              <button className="btn btn-primary btn-sm" onClick={onApplyUpdate}>
                <Download size={14} /> Installer v{updateInfo.newVersion}
              </button>
            )}
          </div>
        </div>

        {updateProgress !== null && (
          <div style={{ marginTop: 8 }}>
            <div style={{ fontSize: 12.5, marginBottom: 4 }}>Téléchargement de la mise à jour : {updateProgress} %</div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${updateProgress}%`, background: 'var(--green)' }} />
            </div>
          </div>
        )}

        {updateInfo && !updateInfo.updateAvailable && (
          <div style={{ fontSize: 13, color: 'var(--text-2)' }}>
            {updateInfo.isInstalled
              ? 'Tu utilises la dernière version publiée sur GitHub.'
              : 'Mode développement (l’auto-update s’active dès l’installation via Setup.exe).'}
          </div>
        )}
      </div>
    </div>
  );
}
