import { useState } from 'react';
import { FileSpreadsheet, Sparkles, SquarePen } from 'lucide-react';
import { callHost } from '../api';
import { CURRENCIES, currencySymbol } from '../format';
import { Select } from './Select';
import { useApp } from '../store';
import type { AppSettings, ExcelImportResult, YearSnapshot } from '../types';
import { Modal } from './ui';

export function OnboardingModal() {
  const { boot, settings, year, currency, run, replaceAll, toast } = useApp();
  const [name, setName] = useState(settings.displayName);
  const [cur, setCur] = useState(currency);
  const [busy, setBusy] = useState(false);

  async function finish(res: { settings: AppSettings; snapshot: YearSnapshot } | undefined, msg: string) {
    if (!res) return;
    const s = { ...res.settings, currency: cur, displayName: name.trim(), onboarded: true };
    const saved = await run(() => callHost<AppSettings>('settings.save', s as unknown as Record<string, unknown>));
    replaceAll(saved ?? s, res.snapshot);
    toast(msg);
  }

  async function start(kind: 'fresh' | 'demo' | 'excel', filePath: string | null = null) {
    setBusy(true);
    try {
      if (kind === 'fresh') {
        const res = await run(() => callHost<{ settings: AppSettings; snapshot: YearSnapshot }>('onboarding.startFresh', { displayName: name.trim() }), 'Démarrage');
        await finish(res, 'C’est parti ! Ajoutez vos revenus et charges dans la page Année.');
      } else if (kind === 'demo') {
        const res = await run(() => callHost<{ settings: AppSettings; snapshot: YearSnapshot }>('onboarding.loadDemo', { displayName: name.trim(), year }), 'Exemple');
        await finish(res, 'Budget d’exemple chargé. Vous pourrez tout effacer depuis les paramètres.');
      } else {
        const res = await run(() => callHost<ExcelImportResult>('excel.pickAndImport', { filePath, year, replace: true }), 'Import Excel');
        if (res && !res.cancelled && res.settings && res.snapshot) {
          await finish({ settings: res.settings, snapshot: res.snapshot }, `Excel importé : ${res.summary?.entriesImported ?? 0} montant(s).`);
        }
      }
    } finally {
      setBusy(false);
    }
  }

  const choice = (icon: React.ReactNode, title: string, text: string, onClick: () => void, primary = false) => (
    <button
      className="row"
      onClick={onClick}
      disabled={busy}
      style={{
        gap: 14,
        padding: '14px 16px',
        border: 0,
        borderRadius: 14,
        textAlign: 'left',
        background: primary ? 'var(--accent-wash)' : 'var(--sunk)',
        boxShadow: primary ? 'inset 0 0 0 1.5px var(--accent)' : 'none',
      }}
    >
      <span className="avatar tone-fixed" style={{ width: 40, height: 40, background: 'var(--surface)' }}>{icon}</span>
      <span className="grow">
        <span style={{ display: 'block', fontSize: 15, fontWeight: 600 }}>{title}</span>
        <span className="muted" style={{ display: 'block', fontSize: 13 }}>{text}</span>
      </span>
    </button>
  );

  return (
    <Modal title="Bienvenue dans FinLocal" locked headExtra={<img src="./finlocal-icon.png" alt="" width={36} height={36} style={{ borderRadius: 9 }} />}>
      <p className="muted" style={{ lineHeight: 1.55 }}>
        Vos finances restent sur cet ordinateur : pas de compte, pas de cloud. Deux réglages, puis choisissez comment commencer.
      </p>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 200px', gap: 12 }}>
        <label className="field">
          Votre prénom (facultatif)
          <input className="input" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          Devise
          <Select<string> ariaLabel="Devise" value={cur} onChange={setCur} searchable options={CURRENCIES.map((c) => ({ value: c.code, label: `${c.code}, ${c.name}`, icon: currencySymbol(c.code) }))} />
        </label>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        {boot.desktopBudgetPath &&
          choice(<FileSpreadsheet size={18} />, 'Reprendre mon Budget.xlsx', 'Trouvé sur votre bureau : catégories, montants et règles sont importés.', () => start('excel', boot.desktopBudgetPath), true)}
        {choice(<SquarePen size={18} />, 'Partir de zéro', 'Des catégories courantes sont créées, à adapter librement.', () => start('fresh'), !boot.desktopBudgetPath)}
        {choice(<FileSpreadsheet size={18} />, 'Importer un tableau Excel', 'Choisissez un classeur .xlsx existant.', () => start('excel'))}
        {choice(<Sparkles size={18} />, 'Explorer avec un exemple', 'Un budget fictif pour tout essayer. Effaçable ensuite.', () => start('demo'))}
      </div>
    </Modal>
  );
}
