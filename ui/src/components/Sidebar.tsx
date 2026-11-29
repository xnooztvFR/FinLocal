import { ArrowDownUp, CalendarDays, Home, LineChart, Lock, Moon, Plus, Repeat2, SlidersHorizontal, Sun } from 'lucide-react';
import type { PageId } from '../store';
import { useApp } from '../store';

export const NAV: { id: PageId; label: string; icon: typeof Home }[] = [
  { id: 'dashboard', label: 'Synthèse', icon: Home },
  { id: 'year', label: 'Année', icon: CalendarDays },
  { id: 'operations', label: 'Opérations', icon: ArrowDownUp },
  { id: 'rules', label: 'Règles & échéances', icon: Repeat2 },
  { id: 'analysis', label: 'Analyse', icon: LineChart },
];

export function Sidebar({ page, alerts }: { page: PageId; alerts: number }) {
  const { navigate, openQuickAdd, settings, saveSettings, boot } = useApp();
  const dark = settings.theme === 'dark';

  return (
    <nav className="sidebar" aria-label="Navigation principale">
      <div className="brand">
        <img src="./finlocal-icon.png" alt="" />
        <span className="brand-name">FinLocal</span>
      </div>

      <button className="side-add" onClick={() => openQuickAdd()}>
        <Plus size={18} strokeWidth={2.2} />
        <span className="grow">Ajouter</span>
        <kbd className="kbd">Ctrl K</kbd>
      </button>

      {NAV.map((n, i) => {
        const Icon = n.icon;
        return (
          <button
            key={n.id}
            className={`nav-item ${page === n.id ? 'active' : ''}`}
            aria-current={page === n.id ? 'page' : undefined}
            title={`${n.label} (Alt+${i + 1})`}
            onClick={() => navigate(n.id)}
          >
            <Icon size={18} />
            {n.label}
            {n.id === 'dashboard' && alerts > 0 && (
              <span className="badge num" aria-label={`${alerts} budget(s) dépassé(s)`}>
                {alerts}
              </span>
            )}
          </button>
        );
      })}

      <div className="grow" />

      <button
        className={`nav-item ${page === 'settings' ? 'active' : ''}`}
        aria-current={page === 'settings' ? 'page' : undefined}
        title="Paramètres (Alt+6)"
        onClick={() => navigate('settings')}
      >
        <SlidersHorizontal size={18} />
        Paramètres
      </button>
      <button
        className="nav-item"
        onClick={() => saveSettings({ theme: dark ? 'light' : 'dark' })}
        title="Basculer le thème (Ctrl+Maj+L)"
      >
        {dark ? <Sun size={18} /> : <Moon size={18} />}
        {dark ? 'Thème clair' : 'Thème sombre'}
      </button>

      <div className="side-foot">
        <Lock size={14} color="var(--pos)" />
        <span className="grow">Données sur cet ordinateur</span>
        <span className="num">v{boot.version}</span>
      </div>
    </nav>
  );
}
