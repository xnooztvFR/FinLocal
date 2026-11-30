import { useEffect, useState } from 'react';
import { Archive, ArchiveRestore, Download, Fingerprint, FolderOpen, KeyRound, Lock, Pencil, Plus, RefreshCw, ShieldCheck, Sparkles, Trash2, Upload } from 'lucide-react';
import { callHost } from '../api';
import { CURRENCIES, currencySymbol, formatMoney, sectionColorVar, sectionLabel } from '../format';
import { useApp } from '../store';
import type { AppSettings, CategoryRecord, ExcelImportResult, VaultStatus, YearSnapshot } from '../types';
import { CategoryModal, emptyCategory } from './CategoryModal';
import { Modal, Segmented, Switch } from './ui';
import { Select } from './Select';
import { catIcon, sectionWash } from '../categories';

const SECTIONS = [
  { id: 'general', label: 'Général' },
  { id: 'security', label: 'Coffre-fort & Sécurité' },
  { id: 'categories', label: 'Catégories' },
  { id: 'data', label: 'Données et sauvegardes' },
  { id: 'ai', label: 'Assistant local' },
  { id: 'updates', label: 'Mises à jour' },
  { id: 'shortcuts', label: 'Raccourcis clavier' },
];

export function SettingsPage() {
  const app = useApp();
  const { settings, saveSettings, currency, snapshot, boot, year, run, toast, confirm, replaceAll, setSnapshot, ollama, refreshOllama, updateInfo, checkUpdates, startTour, openWhatsNew, vault, refreshVault, lockVault } = app;
  const [name, setName] = useState(settings.displayName);
  const [catModal, setCatModal] = useState<CategoryRecord | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [ollamaUrl, setOllamaUrl] = useState(settings.ollamaUrl);
  const [checking, setChecking] = useState(false);
  const [vaultModal, setVaultModal] = useState<'enable' | 'change' | 'disable' | 'hello' | null>(null);

  useEffect(() => {
    setName(settings.displayName);
    setOllamaUrl(settings.ollamaUrl);
  }, [settings.displayName, settings.ollamaUrl]);

  const scrollTo = (id: string) => document.getElementById(`set-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  /* ───── Données ───── */
  async function exportExcel() {
    const res = await run(() => callHost<{ cancelled: boolean; path?: string }>('excel.export', { year }), 'Export Excel');
    if (res && !res.cancelled) toast(`Exporté : ${res.path}`);
  }
  async function importExcel() {
    const replace = await confirm({
      title: 'Importer un classeur Excel',
      message: `Les montants de ${year} trouvés dans le classeur remplaceront ceux déjà saisis pour ${year}. Les autres années ne changent pas.`,
      confirmLabel: 'Choisir le fichier',
    });
    if (!replace) return;
    const res = await run(() => callHost<ExcelImportResult>('excel.pickAndImport', { useDesktopBudget: false, year, replace: true }), 'Import Excel');
    if (!res || res.cancelled || !res.settings || !res.snapshot) return;
    replaceAll(res.settings, res.snapshot);
    toast(`Excel importé : ${res.summary?.categoriesCreated ?? 0} catégorie(s), ${res.summary?.entriesImported ?? 0} montant(s).`);
  }
  async function backup() {
    const res = await run(() => callHost<{ cancelled: boolean; path?: string }>('backup.exportDb'), 'Sauvegarde');
    if (res && !res.cancelled) toast(`Sauvegarde enregistrée : ${res.path}`);
  }
  async function restore() {
    const ok = await confirm({
      title: 'Restaurer une sauvegarde ?',
      message: 'Toutes les données actuelles seront remplacées par celles du fichier choisi. Pensez à faire une sauvegarde avant.',
      confirmLabel: 'Choisir la sauvegarde',
      danger: true,
    });
    if (!ok) return;
    const res = await run(
      () => callHost<{ cancelled: boolean; settings?: AppSettings; snapshot?: YearSnapshot }>('backup.restoreDb'),
      'Restauration'
    );
    if (!res || res.cancelled || !res.settings || !res.snapshot) return;
    replaceAll(res.settings, res.snapshot);
    toast('Sauvegarde restaurée.');
  }
  async function loadDemo() {
    const ok = await confirm({
      title: 'Charger le budget d’exemple ?',
      message: 'Toutes vos données seront effacées et remplacées par un budget fictif. Faites une sauvegarde avant si besoin.',
      confirmLabel: 'Effacer et charger l’exemple',
      danger: true,
    });
    if (!ok) return;
    const res = await run(() => callHost<{ settings: AppSettings; snapshot: YearSnapshot }>('onboarding.loadDemo', { year, displayName: settings.displayName }), 'Exemple');
    if (res) {
      replaceAll(res.settings, res.snapshot);
      toast('Budget d’exemple chargé.');
    }
  }
  async function resetAll() {
    const ok = await confirm({
      title: 'Tout effacer ?',
      message: 'Toutes les opérations, règles et paiements seront supprimés et les catégories remises à zéro. Cette action est définitive.',
      confirmLabel: 'Tout effacer',
      danger: true,
    });
    if (!ok) return;
    const snap = await run(() => callHost<YearSnapshot>('data.resetAll', { year }), 'Réinitialisation');
    if (snap) {
      replaceAll(settings, snap);
      toast('Toutes les données ont été effacées.');
    }
  }

  /* ───── Catégories ───── */
  async function archive(c: CategoryRecord, isArchived: boolean) {
    const res = await run(() => callHost<{ snapshot: YearSnapshot }>('categories.upsert', { category: { ...c, isArchived }, year }), 'Catégorie');
    if (!res) return;
    setSnapshot(res.snapshot);
    toast(isArchived ? `« ${c.name} » archivée : elle n’apparaît plus dans les listes.` : `« ${c.name} » réactivée.`, {
      action: isArchived ? { label: 'Annuler', run: () => archive(c, false) } : undefined,
    });
  }
  async function removeCat(c: CategoryRecord) {
    const row = snapshot.rows.find((r) => r.category.id === c.id);
    const ok = await confirm({
      title: `Supprimer « ${c.name} » ?`,
      message:
        row && row.annualTotal !== 0
          ? `Cette catégorie contient ${formatMoney(row.annualTotal, currency)} en ${year}. Toutes ses opérations seront supprimées. Pour la masquer sans rien perdre, archivez-la plutôt.`
          : 'Cette catégorie et ses éventuelles opérations seront supprimées.',
      confirmLabel: 'Supprimer',
      danger: true,
    });
    if (!ok) return;
    const snap = await run(() => callHost<YearSnapshot>('categories.delete', { id: c.id, year }), 'Suppression');
    if (snap) {
      setSnapshot(snap);
      toast('Catégorie supprimée.');
    }
  }

  async function checkNow() {
    setChecking(true);
    await checkUpdates(false);
    setChecking(false);
  }

  const [allCats, setAllCats] = useState<CategoryRecord[]>(snapshot.categories);
  useEffect(() => {
    callHost<CategoryRecord[]>('categories.all').then(setAllCats).catch(() => setAllCats(snapshot.categories));
  }, [snapshot]);
  const cats = allCats.filter((c) => showArchived || !c.isArchived);
  const archivedCount = allCats.filter((c) => c.isArchived).length;

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="page-title grow">Paramètres</h1>
      </header>

      <div className="settings-grid">
        <nav className="settings-nav" aria-label="Sections des paramètres">
          {SECTIONS.map((s) => (
            <button key={s.id} className="nav-item" onClick={() => scrollTo(s.id)}>
              {s.label}
            </button>
          ))}
        </nav>

        <div className="stack" style={{ gap: 20 }}>
          {/* Général */}
          <section className="card" id="set-general">
            <h2 className="section-title" style={{ marginBottom: 8 }}>Général</h2>
            <div className="set-row">
              <div className="lbl">
                <strong>Votre prénom</strong>
                <span>Facultatif, pour personnaliser l’accueil.</span>
              </div>
              <input
                className="input"
                style={{ width: 260 }}
                value={name}
                placeholder="Prénom"
                onChange={(e) => setName(e.target.value)}
                onBlur={() => name !== settings.displayName && saveSettings({ displayName: name.trim() })}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              />
            </div>
            <div className="set-row">
              <div className="lbl">
                <strong>Thème</strong>
                <span>La barre de titre Windows suit aussi le thème.</span>
              </div>
              <Segmented<'light' | 'dark'>
                label="Thème"
                value={settings.theme === 'dark' ? 'dark' : 'light'}
                onChange={(v) => saveSettings({ theme: v })}
                options={[
                  { value: 'light', label: 'Clair' },
                  { value: 'dark', label: 'Sombre' },
                ]}
              />
            </div>
            <div className="set-row">
              <div className="lbl">
                <strong>Visite guidée</strong>
                <span>Parcourez les écrans essentiels de FinLocal en 10 étapes rapides.</span>
              </div>
              <button className="btn" onClick={startTour}>Relancer le tutoriel</button>
            </div>
            <div className="set-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 14 }}>
              <div className="lbl">
                <strong>Devise</strong>
                <span>
                  Change l’affichage de tous les montants et le format des exports Excel. Les montants ne sont pas convertis. Exemple : {formatMoney(1234.5, currency)}
                </span>
              </div>
              <div className="cur-grid">
                {CURRENCIES.map((c) => (
                  <button key={c.code} className="cur-opt" aria-pressed={currency === c.code} onClick={() => saveSettings({ currency: c.code })}>
                    <span className="sym">{currencySymbol(c.code)}</span>
                    <span className="grow" style={{ minWidth: 0 }}>
                      <span style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>{c.code}</span>
                      <span className="faint" style={{ display: 'block', fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.name}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Coffre-fort & Sécurité (#17 / SEC-01) */}
          <section className="card" id="set-security">
            <div className="row" style={{ marginBottom: 8, gap: 10 }}>
              <ShieldCheck size={20} style={{ color: vault.isEncrypted ? 'var(--pos)' : 'var(--accent)' }} />
              <h2 className="section-title grow">Coffre-fort & Sécurité</h2>
              <span className={`pill ${vault.isEncrypted ? 'pill-pos' : 'pill-neutral'}`}>
                {vault.isEncrypted ? 'AES-256 SQLCipher actif' : 'Base non chiffrée'}
              </span>
            </div>

            <div className="set-row">
              <div className="lbl">
                <strong>Chiffrement SQLite au repos (AES-256)</strong>
                <span>
                  {vault.isEncrypted
                    ? 'Votre fichier finlocal.db et ses sauvegardes sont chiffrés avec SQLCipher.'
                    : 'Protégez votre base locale par un code PIN ou mot de passe. Indéchiffrable hors de FinLocal.'}
                </span>
              </div>
              {vault.isEncrypted ? (
                <div className="row" style={{ gap: 8 }}>
                  <button className="btn" onClick={() => setVaultModal('change')}><KeyRound size={15} /> Changer le code</button>
                  <button className="btn btn-danger" onClick={() => setVaultModal('disable')}>Désactiver</button>
                </div>
              ) : (
                <button className="btn btn-primary" onClick={() => setVaultModal('enable')}>
                  <Lock size={15} /> Activer le chiffrement
                </button>
              )}
            </div>

            {vault.isEncrypted && (
              <>
                <div className="set-row">
                  <div className="lbl">
                    <strong>Déverrouillage Windows Hello</strong>
                    <span>Utilisez votre empreinte, visage ou PIN Windows (clé protégée par DPAPI utilisateur).</span>
                  </div>
                  <div className="row" style={{ gap: 10 }}>
                    <span className={`pill ${vault.windowsHelloEnabled ? 'pill-pos' : 'pill-neutral'}`}>
                      {vault.windowsHelloEnabled ? 'Activé' : 'Désactivé'}
                    </span>
                    <button className="btn" onClick={() => setVaultModal('hello')}>
                      <Fingerprint size={15} /> {vault.windowsHelloEnabled ? 'Désactiver' : 'Activer'}
                    </button>
                  </div>
                </div>

                <div className="set-row">
                  <div className="lbl">
                    <strong>Verrouillage automatique après inactivité</strong>
                    <span>Reverrouille le coffre-fort automatiquement si vous quittez votre poste.</span>
                  </div>
                  <div style={{ width: 200 }}>
                    <Select<number>
                      ariaLabel="Délai de verrouillage automatique"
                      value={settings.autoLockMinutes ?? 0}
                      onChange={(v) => saveSettings({ autoLockMinutes: v })}
                      options={[
                        { value: 0, label: 'Jamais', icon: '🔓' },
                        { value: 5, label: 'Après 5 minutes', icon: '🔒' },
                        { value: 15, label: 'Après 15 minutes', icon: '🔒' },
                        { value: 30, label: 'Après 30 minutes', icon: '🔒' },
                      ]}
                    />
                  </div>
                </div>

                <div className="set-row">
                  <div className="lbl">
                    <strong>Verrouiller maintenant</strong>
                    <span>Ferme immédiatement la session et affiche l’écran de verrouillage.</span>
                  </div>
                  <button className="btn" onClick={lockVault}><Lock size={15} /> Verrouiller</button>
                </div>
              </>
            )}
          </section>

          {/* Catégories */}
          <section className="card" id="set-categories">
            <div className="row" style={{ marginBottom: 8 }}>
              <h2 className="section-title grow">Catégories</h2>
              {archivedCount > 0 && (
                <button className="btn btn-ghost btn-sm" onClick={() => setShowArchived((v) => !v)}>
                  {showArchived ? 'Masquer les archivées' : `Archivées (${archivedCount})`}
                </button>
              )}
              <button className="btn btn-sm" onClick={() => setCatModal(emptyCategory('variable'))}>
                <Plus size={15} /> Nouvelle catégorie
              </button>
            </div>
            {(['income', 'fixed', 'variable'] as const).map((s) => (
              <div key={s} style={{ marginTop: 14 }}>
                <div className="row faint" style={{ fontSize: 13, fontWeight: 600, gap: 8, marginBottom: 4 }}>
                  <span className="dot" style={{ background: sectionColorVar(s) }} />
                  {sectionLabel(s)}
                </div>
                {cats
                  .filter((c) => c.section === s)
                  .map((c) => (
                    <div className="cat-line" key={c.id} style={c.isArchived ? { opacity: 0.55 } : undefined}>
                      <span className="ico sm" style={{ background: sectionWash(c.section) }}>{catIcon(c)}</span>
                      <span className="grow" style={{ fontSize: 15, fontWeight: 500 }}>
                        {c.name}
                        {c.isArchived && <span className="faint" style={{ fontSize: 13, fontWeight: 400 }}> (archivée)</span>}
                      </span>
                      {c.monthlyBudget > 0 && (
                        <span className="faint num" style={{ fontSize: 13 }}>Plafond {formatMoney(c.monthlyBudget, currency, { decimals: 'auto' })}</span>
                      )}
                      <button className="icon-btn" aria-label={`Modifier ${c.name}`} title="Modifier" onClick={() => setCatModal(c)}>
                        <Pencil size={16} />
                      </button>
                      <button className="icon-btn" aria-label={c.isArchived ? `Réactiver ${c.name}` : `Archiver ${c.name}`} title={c.isArchived ? 'Réactiver' : 'Archiver'} onClick={() => archive(c, !c.isArchived)}>
                        {c.isArchived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
                      </button>
                      <button className="icon-btn" aria-label={`Supprimer ${c.name}`} title="Supprimer" onClick={() => removeCat(c)}>
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
              </div>
            ))}
          </section>

          {/* Données */}
          <section className="card" id="set-data">
            <h2 className="section-title" style={{ marginBottom: 8 }}>Données et sauvegardes</h2>
            <div className="set-row">
              <div className="lbl">
                <strong>Excel</strong>
                <span>Importer un tableau de budget ou exporter l’année {year} avec ses formules.</span>
              </div>
              <button className="btn" onClick={importExcel}><Upload size={16} /> Importer</button>
              <button className="btn" onClick={exportExcel}><Download size={16} /> Exporter</button>
            </div>
            <div className="set-row">
              <div className="lbl">
                <strong>Sauvegarde</strong>
                <span>Une copie complète de vos données dans un seul fichier, à garder en lieu sûr.</span>
              </div>
              <button className="btn" onClick={restore}>Restaurer</button>
              <button className="btn btn-primary" onClick={backup}>Sauvegarder</button>
            </div>
            <div className="set-row">
              <div className="lbl">
                <strong>Dossier des données</strong>
                <span className="num" style={{ wordBreak: 'break-all' }}>{boot.dbPath}</span>
              </div>
              <button className="btn" onClick={() => run(() => callHost('backup.openDataFolder'))}><FolderOpen size={16} /> Ouvrir</button>
            </div>
            <div className="set-row">
              <div className="lbl">
                <strong>Budget d’exemple</strong>
                <span>Pour découvrir FinLocal avec des données fictives. Remplace vos données.</span>
              </div>
              <button className="btn" onClick={loadDemo}>Charger</button>
            </div>
            <div className="set-row">
              <div className="lbl">
                <strong style={{ color: 'var(--neg)' }}>Tout effacer</strong>
                <span>Supprime définitivement toutes vos données.</span>
              </div>
              <button className="btn btn-danger" onClick={resetAll}>Tout effacer</button>
            </div>
          </section>

          {/* IA */}
          <section className="card" id="set-ai">
            <h2 className="section-title" style={{ marginBottom: 8 }}>Assistant local</h2>
            <div className="set-row">
              <div className="lbl">
                <strong>Utiliser Ollama</strong>
                <span>Facultatif. Améliore l’ajout rapide et permet de poser des questions. Tout reste sur votre ordinateur.</span>
              </div>
              <Switch checked={settings.aiEnabled} onChange={(v) => saveSettings({ aiEnabled: v })} label="Utiliser Ollama" />
            </div>
            {settings.aiEnabled && (
              <>
                <div className="set-row">
                  <div className="lbl">
                    <strong>État</strong>
                    <span>
                      {ollama?.available
                        ? `Connecté, ${ollama.installedModels.length} modèle(s) installé(s).`
                        : 'Ollama ne répond pas à cette adresse.'}
                    </span>
                  </div>
                  <span className={`pill ${ollama?.available ? 'pill-pos' : 'pill-neutral'}`}>{ollama?.available ? 'Prêt' : 'Indisponible'}</span>
                  <button className="icon-btn" onClick={() => refreshOllama(true)} aria-label="Vérifier à nouveau" title="Vérifier à nouveau">
                    <RefreshCw size={16} />
                  </button>
                  {!ollama?.available && (
                    <button className="btn" onClick={() => callHost('ai.openOllamaDownload')}>Télécharger</button>
                  )}
                </div>
                <div className="set-row">
                  <div className="lbl">
                    <strong>Adresse</strong>
                    <span>Par défaut http://127.0.0.1:11434</span>
                  </div>
                  <input
                    className="input num"
                    style={{ width: 260 }}
                    value={ollamaUrl}
                    onChange={(e) => setOllamaUrl(e.target.value)}
                    onBlur={async () => {
                      if (ollamaUrl.trim() && ollamaUrl !== settings.ollamaUrl) {
                        await saveSettings({ ollamaUrl: ollamaUrl.trim() });
                        refreshOllama(true);
                      }
                    }}
                  />
                </div>
                {ollama && ollama.installedModels.length > 0 && (
                  <div className="set-row">
                    <div className="lbl">
                      <strong>Modèle</strong>
                      <span>qwen2.5:7b est rapide, qwen2.5:14b plus précis.</span>
                    </div>
                    <div style={{ width: 260 }}>
                      <Select<string>
                        ariaLabel="Modèle"
                        value={settings.ollamaModel}
                        onChange={async (v) => {
                          await saveSettings({ ollamaModel: v });
                          refreshOllama();
                        }}
                        options={ollama.installedModels.map((m) => ({ value: m, label: m, icon: '🧠' }))}
                      />
                    </div>
                  </div>
                )}
              </>
            )}
          </section>

          {/* Mises à jour */}
          <section className="card" id="set-updates">
            <h2 className="section-title" style={{ marginBottom: 8 }}>Mises à jour</h2>
            <div className="set-row">
              <div className="lbl">
                <strong className="num">FinLocal {boot.version}</strong>
                <span>
                  {updateInfo?.updateAvailable
                    ? `La version ${updateInfo.newVersion} est disponible.`
                    : 'FinLocal vérifie les mises à jour au démarrage (installables immédiatement ou plus tard).'}
                </span>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <button className="btn" onClick={openWhatsNew}>
                  <Sparkles size={15} /> Nouveautés
                </button>
                <button className="btn" onClick={checkNow} disabled={checking}>
                  <RefreshCw size={16} /> {checking ? 'Vérification…' : 'Vérifier maintenant'}
                </button>
              </div>
            </div>
          </section>

          {/* Raccourcis */}
          <section className="card" id="set-shortcuts">
            <h2 className="section-title" style={{ marginBottom: 8 }}>Raccourcis clavier</h2>
            {[
              ['Ctrl K', 'Ajout rapide ou palette de commandes (préfixe >)'],
              ['Maj Entrée', 'Ajouter et enchaîner une autre saisie'],
              ['Ctrl H', 'Activer / désactiver le mode Discrétion (floute les montants)'],
              ['Alt 1 à 8', 'Aller directement à une page'],
              ['Page préc. / Page suiv.', 'Mois précédent / suivant'],
              ['/', 'Rechercher dans les opérations'],
              ['Ctrl / Maj + Clic', 'Sélection multiple & actions par lot (Opérations)'],
              ['↑ ↓, Suppr', 'Parcourir et supprimer des opérations'],
              ['Ctrl S', 'Enregistrer l’opération modifiée'],
              ['Tab, Entrée, Ctrl C / V', 'Naviguer et copier-coller dans la grille 12 mois'],
              ['Ctrl Maj L', 'Basculer le thème clair / sombre'],
            ].map(([k, v]) => (
              <div className="set-row" key={k} style={{ minHeight: 48 }}>
                <span className="lbl" style={{ fontSize: 15 }}>{v}</span>
                <kbd className="kbd" style={{ fontSize: 13, padding: '4px 8px' }}>{k}</kbd>
              </div>
            ))}
          </section>
        </div>
      </div>

      {catModal && <CategoryModal initial={catModal} onClose={() => setCatModal(null)} />}
      {vaultModal && (
        <VaultActionModal
          mode={vaultModal}
          windowsHelloEnabled={vault.windowsHelloEnabled}
          onClose={() => setVaultModal(null)}
          onDone={async () => {
            await refreshVault();
            setVaultModal(null);
          }}
        />
      )}
    </div>
  );
}

function VaultActionModal({
  mode,
  windowsHelloEnabled,
  onClose,
  onDone,
}: {
  mode: 'enable' | 'change' | 'disable' | 'hello';
  windowsHelloEnabled: boolean;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const { run, toast } = useApp();
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [hello, setHello] = useState(true);
  const [busy, setBusy] = useState(false);

  const title =
    mode === 'enable'
      ? 'Activer le chiffrement AES-256'
      : mode === 'change'
        ? 'Changer le code du coffre-fort'
        : mode === 'disable'
          ? 'Désactiver le chiffrement'
          : windowsHelloEnabled
            ? 'Désactiver Windows Hello'
            : 'Activer Windows Hello';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (mode === 'enable' || mode === 'change') {
      if (newPwd.length < 4) return toast('Le code doit contenir au moins 4 caractères.', { kind: 'error' });
      if (newPwd !== confirmPwd) return toast('Les deux codes ne correspondent pas.', { kind: 'error' });
    }
    setBusy(true);
    try {
      if (mode === 'enable') {
        const res = await run(() => callHost<VaultStatus>('vault.enable', { password: newPwd, windowsHello: hello }), 'Chiffrement');
        if (!res) return;
        toast('Coffre-fort chiffré AES-256 activé ! Conservez bien votre code.');
      } else if (mode === 'change') {
        const res = await run(() => callHost<VaultStatus>('vault.changePassword', { currentPassword: currentPwd, newPassword: newPwd }), 'Changement de code');
        if (!res) return;
        toast('Code du coffre-fort mis à jour.');
      } else if (mode === 'disable') {
        const res = await run(() => callHost<VaultStatus>('vault.disable', { currentPassword: currentPwd }), 'Déchiffrement');
        if (!res) return;
        toast('Chiffrement désactivé — la base est de nouveau en clair.');
      } else {
        const res = await run(() => callHost<VaultStatus>('vault.setHello', { currentPassword: currentPwd, enabled: !windowsHelloEnabled }), 'Windows Hello');
        if (!res) return;
        toast(!windowsHelloEnabled ? 'Windows Hello activé.' : 'Windows Hello désactivé.');
      }
      await onDone();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={title} onClose={onClose}>
      <form className="stack" style={{ gap: 14 }} onSubmit={submit}>
        {mode !== 'enable' && !(mode === 'hello' && windowsHelloEnabled) && (
          <label className="field">
            Code actuel du coffre-fort
            <input className="input" type="password" autoFocus value={currentPwd} onChange={(e) => setCurrentPwd(e.target.value)} />
          </label>
        )}
        {(mode === 'enable' || mode === 'change') && (
          <>
            <label className="field">
              Nouveau code PIN ou mot de passe (min. 4 caractères)
              <input className="input" type="password" autoFocus={mode === 'enable'} value={newPwd} onChange={(e) => setNewPwd(e.target.value)} />
            </label>
            <label className="field">
              Confirmer le code
              <input className="input" type="password" value={confirmPwd} onChange={(e) => setConfirmPwd(e.target.value)} />
            </label>
          </>
        )}
        {mode === 'enable' && (
          <label className="row" style={{ gap: 10, cursor: 'pointer', fontSize: 14 }}>
            <input type="checkbox" checked={hello} onChange={(e) => setHello(e.target.checked)} style={{ accentColor: 'var(--accent)' }} />
            <span>Autoriser le déverrouillage via Windows Hello</span>
          </label>
        )}
        {mode === 'enable' && (
          <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.5 }}>
            Attention : si vous oubliez votre code (et n’avez pas Windows Hello), votre base chiffrée ne pourra pas être récupérée.
          </p>
        )}
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
          <button type="button" className="btn" onClick={onClose}>Annuler</button>
          <button type="submit" className={`btn ${mode === 'disable' ? 'btn-danger' : 'btn-primary'}`} disabled={busy}>
            {busy ? 'Traitement…' : 'Confirmer'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
