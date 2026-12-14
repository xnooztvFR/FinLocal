import { ArrowDownUp, CalendarDays, Eye, EyeOff, Home, Landmark, LineChart, Lock, Moon, Plus, Repeat2, SlidersHorizontal, Sun, Target } from 'lucide-react';
import { GlassButton } from '@/components/liquid-glass';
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

/** Rail flottant affiné : jamais coupé même à 125/150 % DPI, utilitaires regroupés en grille compacte en bas. */
export function Rail({ page, alerts }: { page: PageId; alerts: number }) {
  const { navigate, openQuickAdd, settings, saveSettings, privacy, togglePrivacy, vault, lockVault } = useApp();
  const dark = settings.theme === 'dark';

  return (
    <div className="rail-wrap">
      <nav className="rail" data-tour="rail-nav" aria-label="Navigation principale">
        <img src="./finlocal-icon.png" alt="FinLocal" className="rail-logo" />
        {/* Action principale : verre teinté indigo (kit Liquid Glass). */}
        <GlassButton
          material="tinted"
          size="lg"
          className="mb-1.5 w-12 !px-0 bg-indigo-600 text-white"
          onClick={() => openQuickAdd()}
          aria-label="Ajouter une opération (Ctrl K)"
          title="Ajouter ou commande (Ctrl K)"
        >
          <Plus strokeWidth={2.4} />
        </GlassButton>

        <div className="rail-nav-list">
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
                <Icon size={18} strokeWidth={on ? 2.2 : 1.85} />
                <span>{n.label}</span>
                {n.id === 'dashboard' && alerts > 0 && <span className="dot-badge" aria-label={`${alerts} plafond(s) dépassé(s)`} />}
              </button>
            );
          })}
        </div>

        <div className="rail-utils" aria-label="Outils rapides">
          <button
            className={`rail-util ${privacy ? 'active' : ''}`}
            aria-pressed={privacy}
            onClick={togglePrivacy}
            aria-label={privacy ? 'Afficher les montants' : 'Mode Discrétion'}
            title={privacy ? 'Afficher les montants (Ctrl+H)' : 'Mode Discrétion : flouter les montants (Ctrl+H)'}
          >
            {privacy ? <EyeOff size={16} strokeWidth={2} /> : <Eye size={16} strokeWidth={1.85} />}
          </button>
          <button
            className="rail-util"
            onClick={() => saveSettings({ theme: dark ? 'light' : 'dark' })}
            aria-label={dark ? 'Thème clair' : 'Thème sombre'}
            title={dark ? 'Passer en thème clair (Ctrl+Maj+L)' : 'Passer en thème sombre (Ctrl+Maj+L)'}
          >
            {dark ? <Sun size={16} strokeWidth={1.85} /> : <Moon size={16} strokeWidth={1.85} />}
          </button>
          {vault.isEncrypted && (
            <button
              className="rail-util"
              onClick={lockVault}
              aria-label="Verrouiller le coffre-fort"
              title="Verrouiller le coffre-fort"
            >
              <Lock size={16} strokeWidth={1.85} />
            </button>
          )}
          <button
            className={`rail-util ${page === 'settings' ? 'active' : ''}`}
            aria-current={page === 'settings' ? 'page' : undefined}
            aria-label="Réglages"
            title="Réglages (Alt+8)"
            onClick={() => navigate('settings')}
          >
            <SlidersHorizontal size={16} strokeWidth={page === 'settings' ? 2.2 : 1.85} />
          </button>
        </div>
      </nav>
    </div>
  );
}
