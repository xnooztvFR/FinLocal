import { ArrowDownUp, CalendarDays, Home, LineChart, Moon, Plus, Repeat2, SlidersHorizontal, Sun, Target } from 'lucide-react';
import type { PageId } from '../store';
import { useApp } from '../store';

export const NAV: { id: PageId; label: string; icon: typeof Home }[] = [
  { id: 'dashboard', label: 'Synthèse', icon: Home },
  { id: 'year', label: 'Année', icon: CalendarDays },
  { id: 'operations', label: 'Opérations', icon: ArrowDownUp },
  { id: 'goals', label: 'Objectifs', icon: Target },
  { id: 'rules', label: 'Règles', icon: Repeat2 },
  { id: 'analysis', label: 'Analyse', icon: LineChart },
];

/** Rail de navigation flottant : icône + libellé court, bouton « + » toujours à portée. */
export function Rail({ page, alerts }: { page: PageId; alerts: number }) {
  const { navigate, openQuickAdd, settings, saveSettings } = useApp();
  const dark = settings.theme === 'dark';

  return (
    <div className="rail-wrap">
      <nav className="rail" data-tour="rail-nav" aria-label="Navigation principale">
        <img src="./finlocal-icon.png" alt="FinLocal" className="rail-logo" />
        <button className="rail-add" onClick={() => openQuickAdd()} aria-label="Ajouter une opération (Ctrl K)" title="Ajouter une opération (Ctrl K)">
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
              <Icon size={22} strokeWidth={on ? 2.2 : 1.8} />
              {n.label}
              {n.id === 'dashboard' && alerts > 0 && <span className="dot-badge" aria-label={`${alerts} plafond(s) dépassé(s)`} />}
            </button>
          );
        })}

        <div className="grow" />

        <button className="rail-item" onClick={() => saveSettings({ theme: dark ? 'light' : 'dark' })} title="Basculer le thème (Ctrl+Maj+L)">
          {dark ? <Sun size={20} strokeWidth={1.8} /> : <Moon size={20} strokeWidth={1.8} />}
          {dark ? 'Clair' : 'Sombre'}
        </button>
        <button
          className={`rail-item ${page === 'settings' ? 'active' : ''}`}
          aria-current={page === 'settings' ? 'page' : undefined}
          title="Réglages (Alt+7)"
          onClick={() => navigate('settings')}
        >
          <SlidersHorizontal size={21} strokeWidth={page === 'settings' ? 2.2 : 1.8} />
          Réglages
        </button>
      </nav>
    </div>
  );
}
