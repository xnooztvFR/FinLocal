import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { capitalize, formatMoney, MONTHS_LONG, MONTHS_SHORT } from '../format';
import { useApp } from '../store';

/**
 * Grand titre « Novembre 2026 » : flèches pour changer de mois,
 * clic sur le titre pour ouvrir un sélecteur des 12 mois (avec l’épargne de chacun).
 */
export function MonthHeader({ kicker }: { kicker?: string }) {
  const { snapshot, month, setMonth, year, changeYear, currency } = useApp();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function step(delta: number) {
    const m = month + delta;
    if (m < 1) changeYear(year - 1, 12);
    else if (m > 12) changeYear(year + 1, 1);
    else setMonth(m);
  }

  const now = new Date();
  const isTodayMonth = year === now.getFullYear() && month === now.getMonth() + 1;
  const maxAbs = Math.max(1, ...snapshot.months.map((m) => Math.abs(m.netSavings)));

  function goToday() {
    const ty = now.getFullYear();
    const tm = now.getMonth() + 1;
    if (ty !== year) changeYear(ty, tm);
    else setMonth(tm);
  }

  return (
    <div className="month-head" ref={ref}>
      <div>
        {kicker && <div className="page-kicker">{kicker}</div>}
        <button className="month-title-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label="Choisir le mois">
          <h1 className="page-title">
            {capitalize(MONTHS_LONG[month - 1])} <span className="soft num">{year}</span>
            <ChevronDown size={20} className="chev" />
          </h1>
        </button>
      </div>
      <div className="month-arrows">
        <button onClick={() => step(-1)} aria-label="Mois précédent" title="Mois précédent (Page préc.)">
          <ChevronLeft size={16} />
        </button>
        <button onClick={() => step(1)} aria-label="Mois suivant" title="Mois suivant (Page suiv.)">
          <ChevronRight size={16} />
        </button>
        {!isTodayMonth && (
          <button
            className="today-pill"
            onClick={goToday}
            title={`Revenir à ${MONTHS_LONG[now.getMonth()]} ${now.getFullYear()}`}
          >
            Aujourd’hui
          </button>
        )}
      </div>

      {open && (
        <div className="month-picker" role="dialog" aria-label="Choisir le mois">
          <div className="yr">
            <button className="icon-btn" onClick={() => changeYear(year - 1, month)} aria-label="Année précédente">
              <ChevronLeft size={18} />
            </button>
            <span className="num">{year}</span>
            <button className="icon-btn" onClick={() => changeYear(year + 1, month)} aria-label="Année suivante">
              <ChevronRight size={18} />
            </button>
          </div>
          <div className="month-grid">
            {snapshot.months.map((m, i) => {
              const has = m.totalIncome !== 0 || m.totalFixed !== 0 || m.totalVariable !== 0;
              const h = has ? Math.max(4, Math.round((Math.abs(m.netSavings) / maxAbs) * 22)) : 3;
              return (
                <button
                  key={i}
                  className={`month-cell ${i + 1 === month ? 'on' : ''}`}
                  title={has ? `Épargne : ${formatMoney(m.netSavings, currency)}` : 'Aucune donnée'}
                  onClick={() => {
                    setMonth(i + 1);
                    setOpen(false);
                  }}
                >
                  <span className={`mb ${!has ? 'none' : m.netSavings < 0 ? 'neg' : ''}`} style={{ height: h }} />
                  {MONTHS_SHORT[i]}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
