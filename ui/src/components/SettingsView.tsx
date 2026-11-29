import { useEffect, useState } from 'react';
import {
  Bot,
  Database,
  Download,
  FileSpreadsheet,
  FolderOpen,
  Moon,
  RefreshCw,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import { callHost } from '../api';
import type { ToastKind } from '../App';
import type { AppSettings, OllamaStatus, UpdateCheckResult, YearSnapshot } from '../types';
import { ConfirmModal } from './ConfirmModal';

interface Props {
  version: string;
  dbPath: string;
  settings: AppSettings;
  ollamaStatus: OllamaStatus | null;
  updateInfo: UpdateCheckResult | null;
  updateProgress: number | null;
  onSaveSettings: (s: AppSettings) => Promise<void>;
  onImportExcel: (filePath: string | null, year: number, replace?: boolean) => Promise<void>;
  onLoadDemo: () => Promise<void>;
  onRefreshOllama: () => Promise<void>;
  onCheckUpdates: () => Promise<void>;
  onApplyUpdate: () => Promise<void>;
  onToast: (msg: string, kind?: ToastKind) => void;
  onSnapshotUpdated: (snap: YearSnapshot) => void;
  onSettingsReplaced: (settings: AppSettings, snap: YearSnapshot) => void;
}

const CURRENCIES = [
  { value: '€', label: 'Euro (€)' },
  { value: '$', label: 'Dollar ($)' },
  { value: 'CHF', label: 'Franc suisse (CHF)' },
  { value: '£', label: 'Livre sterling (£)' },
];

export function SettingsView({
  version,
  dbPath,
  settings,
  ollamaStatus,
  updateInfo,
  updateProgress,
  onSaveSettings,
  onImportExcel,
  onLoadDemo,
  onRefreshOllama,
  onCheckUpdates,
  onApplyUpdate,
  onToast,
  onSnapshotUpdated,
  onSettingsReplaced,
}: Props) {
  const [displayName, setDisplayName] = useState(settings.displayName);
  const [url, setUrl] = useState(settings.ollamaUrl);
  const [model, setModel] = useState(settings.ollamaModel);
  const [importYear, setImportYear] = useState(settings.activeYear);
  const [importReplace, setImportReplace] = useState(true);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);

  useEffect(() => {
    setDisplayName(settings.displayName);
    setUrl(settings.ollamaUrl);
    setModel(settings.ollamaModel);
    setImportYear(settings.activeYear);
  }, [settings]);

  async function saveProfile() {
    await onSaveSettings({ ...settings, displayName: displayName.trim() });
    onToast('Profil mis à jour', 'success');
  }

  async function saveAi() {
    await onSaveSettings({ ...settings, ollamaUrl: url.trim(), ollamaModel: model.trim() });
    await onRefreshOllama();
    onToast('Paramètres Ollama enregistrés', 'success');
  }

  async function backupDb() {
    try {
      const res = await callHost<{ cancelled: boolean; path?: string }>('backup.exportDb');
      if (!res.cancelled) onToast(`Sauvegarde complète enregistrée : ${res.path}`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde', 'error');
    }
  }

  function askRestoreDb() {
    setConfirmAction({
      title: 'Restaurer une sauvegarde (.db) ?',
      message:
        'La base actuelle sera remplacée par le fichier choisi. Une copie de sécurité automatique (.before-restore.bak) est créée avant le remplacement.',
      confirmLabel: 'Choisir un fichier .db',
      danger: false,
      onConfirm: async () => {
        try {
          const res = await callHost<{
            cancelled: boolean;
            settings?: AppSettings;
            snapshot?: YearSnapshot;
          }>('backup.restoreDb');
          if (!res.cancelled && res.settings && res.snapshot) {
            onSettingsReplaced(res.settings, res.snapshot);
            onToast('Sauvegarde restaurée avec succès !', 'success');
          }
        } catch (err) {
          onToast(err instanceof Error ? err.message : 'Erreur restauration sauvegarde', 'error');
        }
      },
    });
  }

  async function exportExcel() {
    try {
      const res = await callHost<{ cancelled: boolean; path?: string }>('excel.export', { year: settings.activeYear });
      if (!res.cancelled) onToast(`Export Excel enregistré : ${res.path}`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erreur export Excel', 'error');
    }
  }

  function askLoadDemo() {
    setConfirmAction({
      title: 'Charger le budget d’exemple ?',
      message:
        'Cela remplacera les données actuelles par un jeu d’exemple fictif pour tester toutes les fonctionnalités. Fais une sauvegarde (.db) avant si tu as déjà saisi tes vrais chiffres.',
      confirmLabel: 'Charger l’exemple',
      danger: true,
      onConfirm: async () => {
        await onLoadDemo();
      },
    });
  }

  function askResetAll() {
    setConfirmAction({
      title: 'Réinitialiser tout le budget ?',
      message:
        'Toutes les opérations, règles et échéanciers seront supprimés et les catégories par défaut seront recréées à vide. Cette action est irréversible (sauf sauvegarde .db).',
      confirmLabel: 'Tout effacer',
      danger: true,
      onConfirm: async () => {
        try {
          const snap = await callHost<YearSnapshot>('data.resetAll', { year: settings.activeYear });
          onSnapshotUpdated(snap);
          onToast('Budget réinitialisé proprement.', 'success');
        } catch (err) {
          onToast(err instanceof Error ? err.message : 'Erreur réinitialisation', 'error');
        }
      },
    });
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 860 }}>
      {/* Profile & Appearance */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <User size={16} /> Profil & Apparence
            </h3>
            <p className="card-subtitle">Personnalisation locale, devise et thème synchronisé avec Windows</p>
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

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label className="field" style={{ flex: '1 1 200px' }}>
            <span className="field-label">Prénom affiché sur la synthèse (optionnel)</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="input"
                style={{ flex: 1 }}
                placeholder="Ex. Alex"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
              />
              <button className="btn btn-sm" onClick={saveProfile}>
                Enregistrer
              </button>
            </div>
          </label>

          <label className="field" style={{ minWidth: 190 }}>
            <span className="field-label">Devise</span>
            <select
              className="select"
              value={settings.currency}
              onChange={(e) => {
                onSaveSettings({ ...settings, currency: e.target.value });
                onToast(`Devise changée en ${e.target.value}`, 'success');
              }}
            >
              {CURRENCIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* Ollama */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Bot size={16} /> IA locale (Ollama)
            </h3>
            <p className="card-subtitle">Optionnelle — saisie rapide enrichie et chat privé 100 % hors-ligne</p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className={`pill ${ollamaStatus?.available ? 'pill-green' : 'pill-neutral'}`}>
              {ollamaStatus?.available ? 'Connecté' : 'Non détecté'}
            </span>
            <button
              type="button"
              className={`switch ${settings.aiEnabled ? 'on' : ''}`}
              onClick={() => onSaveSettings({ ...settings, aiEnabled: !settings.aiEnabled })}
              aria-label="Activer ou désactiver Ollama"
              title={settings.aiEnabled ? 'IA locale activée' : 'IA locale désactivée'}
            >
              <span className="switch-knob" />
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', opacity: settings.aiEnabled ? 1 : 0.55 }}>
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

      {/* Data, Excel & Backups */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Database size={16} /> Données locales, Excel & Sauvegardes
            </h3>
            <p className="card-subtitle">
              Stockage 100 % privé : <code>{dbPath}</code>
            </p>
          </div>
          <button className="btn btn-sm" onClick={() => callHost('backup.openDataFolder')}>
            <FolderOpen size={14} /> Ouvrir le dossier
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="number"
              className="input num"
              style={{ width: 88 }}
              value={importYear}
              onChange={(e) => setImportYear(Number(e.target.value) || settings.activeYear)}
              aria-label="Année d’import"
            />
            <select
              className="select"
              value={importReplace ? 'replace' : 'merge'}
              onChange={(e) => setImportReplace(e.target.value === 'replace')}
            >
              <option value="replace">Remplacer les données existantes</option>
              <option value="merge">Fusionner avec les données existantes</option>
            </select>
            <button className="btn btn-sm" onClick={() => onImportExcel(null, importYear, importReplace)}>
              <FileSpreadsheet size={14} /> Importer Excel (.xlsx)
            </button>
            <button className="btn btn-sm" onClick={exportExcel}>
              <Download size={14} /> Exporter Excel ({settings.activeYear})
            </button>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', paddingTop: 12, borderTop: '1px solid var(--border)' }}>
            <button className="btn btn-primary btn-sm" onClick={backupDb}>
              <Download size={14} /> Sauvegarder la base (.db)
            </button>
            <button className="btn btn-sm" onClick={askRestoreDb}>
              <Upload size={14} /> Restaurer une sauvegarde (.db)
            </button>
            <button className="btn btn-sm" onClick={askLoadDemo}>
              <Sparkles size={14} /> Charger un exemple
            </button>
            <button className="btn btn-danger btn-sm" onClick={askResetAll}>
              <Trash2 size={14} /> Réinitialiser le budget
            </button>
          </div>
        </div>
      </div>

      {/* Updates */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Mises à jour automatiques (GitHub)</h3>
            <p className="card-subtitle">
              Version installée : <strong className="num">v{version}</strong> · Dépôt public <code>xnooztvFR/FinLocal</code>
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12.5, color: 'var(--text-2)', marginRight: 6 }}>
              <span>Auto au démarrage</span>
              <button
                type="button"
                className={`switch ${settings.autoCheckUpdates ? 'on' : ''}`}
                onClick={() => onSaveSettings({ ...settings, autoCheckUpdates: !settings.autoCheckUpdates })}
                aria-label="Vérification automatique des mises à jour"
              >
                <span className="switch-knob" />
              </button>
            </label>
            <button className="btn btn-sm" onClick={onCheckUpdates}>
              <RefreshCw size={14} /> Vérifier
            </button>
            {updateInfo?.updateAvailable && (
              <button className="btn btn-blue btn-sm" onClick={onApplyUpdate}>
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

      {confirmAction && (
        <ConfirmModal
          title={confirmAction.title}
          message={confirmAction.message}
          confirmLabel={confirmAction.confirmLabel}
          danger={confirmAction.danger}
          onConfirm={async () => {
            const fn = confirmAction.onConfirm;
            setConfirmAction(null);
            await fn();
          }}
          onCancel={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}
