import { ArrowDownUp, CalendarDays, Eye, EyeOff, Home, Landmark, LineChart, Lock, Moon, Plus, Repeat2, SlidersHorizontal, Sun, Target } from 'lucide-react';
import type { PageId } from '../store';
import { useApp } from '../store';

export const NAV: { id: PageId; label: string; icon: typeof Home }[] = [
  { id: 'dashboard', label: 'Synthèse', icon: Home },
  { id: 'year', label: 'Année', icon: CalendarDays },
  { id: 'operations', label: 'Opérations', icon: ArrowDownUp },
  { id: 'accounts', label: 'Comptes', icon: Landmark },
  { id: 'goals', label: 'Objectifs', icon: Target },
  { id: 'rules', label: 'Règles', icon: Repeat2 },
  { id: 'analysis', label: 'Analyse', icon: LineChart },
];

/** Rail de navigation flottant : icône + libellé court, bouton « + », discrétion (Ctrl+H) et verrouillage. */
export function Rail({ page, alerts }: { page: PageId; alerts: number }) {
  const { navigate, openQuickAdd, settings, saveSettings, privacy, togglePrivacy, vault, lockVault } = useApp();
  const dark = settings.theme === 'dark';

  return (
    <div className="rail-wrap">
      <nav className="rail" data-tour="rail-nav" aria-label="Navigation principale">
        <img src="./finlocal-icon.png" alt="FinLocal" className="rail-logo" />
        <button className="rail-add" onClick={() => openQuickAdd()} aria-label="Ajouter une opération (Ctrl K)" title="Ajouter ou commande (Ctrl K)">
          <Plus size={24} strokeWidth={2.2} />
        </button>

        {NAV.map((n, i) => {
          const Icon = n.icon;
          const on = page === n.id;
          return (
            <button
              key={n.id}
              className={`rail-item ${on ? 'active' : ''}`}
              aria-current={on ? 'page' : undefined}
              title={`${n.label} (Alt+${i + 1})`}
              onClick={() => navigate(n.id)}
            >
              <Icon size={21} strokeWidth={on ? 2.2 : 1.8} />
              {n.label}
              {n.id === 'dashboard' && alerts > 0 && <span className="dot-badge" aria-label={`${alerts} plafond(s) dépassé(s)`} />}
            </button>
          );
        })}

        <div className="grow" />

        <button
          className={`rail-item ${privacy ? 'active' : ''}`}
          aria-pressed={privacy}
          onClick={togglePrivacy}
          title={privacy ? 'Afficher les montants (Ctrl+H)' : 'Mode Discrétion : flouter les montants (Ctrl+H)'}
        >
          {privacy ? <EyeOff size={19} strokeWidth={2} /> : <Eye size={19} strokeWidth={1.8} />}
          {privacy ? 'Masqué' : 'Discret'}
        </button>
        {vault.isEncrypted && (
          <button className="rail-item" onClick={lockVault} title="Verrouiller le coffre-fort">
            <Lock size={19} strokeWidth={1.8} />
            Verrou
          </button>
        )}
        <button className="rail-item" onClick={() => saveSettings({ theme: dark ? 'light' : 'dark' })} title="Basculer le thème (Ctrl+Maj+L)">
          {dark ? <Sun size={19} strokeWidth={1.8} /> : <Moon size={19} strokeWidth={1.8} />}
          {dark ? 'Clair' : 'Sombre'}
        </button>
        <button
          className={`rail-item ${page === 'settings' ? 'active' : ''}`}
          aria-current={page === 'settings' ? 'page' : undefined}
          title="Réglages (Alt+8)"
          onClick={() => navigate('settings')}
        >
          <SlidersHorizontal size={20} strokeWidth={page === 'settings' ? 2.2 : 1.8} />
          Réglages
        </button>
      </nav>
    </div>
  );
}
