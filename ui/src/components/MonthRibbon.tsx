import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatMoney, MONTHS_LONG, MONTHS_SHORT } from '../format';
import { lastElapsedMonth, useApp } from '../store';

/** Sélecteur de période global : 12 mois avec une barre d’épargne chacun, et l’année. */
export function MonthRibbon({ showYear = true }: { showYear?: boolean }) {
  const { snapshot, month, setMonth, year, changeYear, currency } = useApp();
  const last = lastElapsedMonth(year);
  const nets = snapshot.months.map((m) => m.netSavings);
  const maxAbs = Math.max(1, ...nets.map((v) => Math.abs(v)));

  return (
    <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
      {showYear && (
        <div className="ribbon-year">
          <button className="icon-btn" onClick={() => changeYear(year - 1, 12)} aria-label="Année précédente">
            <ChevronLeft size={18} />
          </button>
          <strong className="num">{year}</strong>
          <button className="icon-btn" onClick={() => changeYear(year + 1, 1)} aria-label="Année suivante">
            <ChevronRight size={18} />
          </button>
        </div>
      )}
      <div className="ribbon" role="group" aria-label="Choisir le mois">
        {snapshot.months.map((m, i) => {
          const idx = i + 1;
          const hasData = m.totalIncome !== 0 || m.totalFixed !== 0 || m.totalVariable !== 0;
          const future = idx > last && !hasData;
          const h = hasData ? Math.max(4, Math.round((Math.abs(m.netSavings) / maxAbs) * 28)) : 6;
          return (
            <button
              key={idx}
              className={`${idx === month ? 'on' : ''} ${future ? 'future' : ''}`}
              aria-pressed={idx === month}
              aria-label={
                hasData
                  ? `${MONTHS_LONG[i]}, épargne ${formatMoney(m.netSavings, currency)}`
                  : `${MONTHS_LONG[i]}, aucune donnée`
              }
              title={hasData ? `Épargne : ${formatMoney(m.netSavings, currency)}` : 'Aucune donnée'}
              onClick={() => setMonth(idx)}
            >
              <span className="rb-bar-box">
                <span
                  className={`rb-bar ${!hasData ? 'rb-empty' : ''} ${m.netSavings < 0 ? 'negative' : ''}`}
                  style={{ height: h }}
                />
              </span>
              <span className="rb-label">{MONTHS_SHORT[i]}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
