import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Sparkles } from 'lucide-react';
import { callHost } from '../api';
import { defaultDateFor, evalSimpleAmount, formatMoney, MONTHS_LONG, sectionLabel, toEditable } from '../format';
import { useApp, type QuickAddPrefill } from '../store';
import type { ParsedQuickEntry, TransactionRecord, YearSnapshot } from '../types';

interface Overrides {
  amount?: string;
  categoryId?: number;
  date?: string;
  label?: string;
}

export function QuickAddModal({ prefill, onClose }: { prefill: QuickAddPrefill; onClose: () => void }) {
  const { snapshot, year, month, currency, run, setSnapshot, toast } = useApp();
  const [text, setText] = useState(prefill.text ?? '');
  const [parsed, setParsed] = useState<ParsedQuickEntry | null>(null);
  const [parsing, setParsing] = useState(false);
  const [ov, setOv] = useState<Overrides>(prefill.categoryId ? { categoryId: prefill.categoryId } : {});
  const [busy, setBusy] = useState(false);
  const [addedCount, setAddedCount] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  useEffect(() => inputRef.current?.focus(), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Analyse au fil de la frappe (locale, ou Ollama si activé et disponible)
  useEffect(() => {
    const t = text.trim();
    if (!t) {
      setParsed(null);
      return;
    }
    const id = ++seq.current;
    setParsing(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await callHost<ParsedQuickEntry>('ai.parseQuick', { text: t, useAi: true });
        if (id === seq.current) setParsed(res);
      } catch {
        if (id === seq.current) setParsed(null);
      } finally {
        if (id === seq.current) setParsing(false);
      }
    }, 320);
    return () => window.clearTimeout(timer);
  }, [text]);

  const fallbackDate = defaultDateFor(year, month);
  const amountStr = ov.amount ?? (parsed && parsed.amount ? toEditable(Math.abs(parsed.amount)) : '');
  const amount = evalSimpleAmount(amountStr);
  const categoryId = ov.categoryId ?? parsed?.categoryId ?? 0;
  const date = ov.date ?? (parsed?.date && /^\d{4}-\d{2}-\d{2}/.test(parsed.date) ? parsed.date.slice(0, 10) : fallbackDate);
  const label = ov.label ?? (parsed?.label || '');
  const cat = snapshot.categories.find((c) => c.id === categoryId);
  const income = cat?.section === 'income';
  const valid = amount !== null && amount > 0 && categoryId > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date);

  const impact = useMemo(() => {
    if (!cat || income || amount === null || cat.monthlyBudget <= 0) return null;
    const [y, m] = date.split('-').map(Number);
    if (y !== year) return null;
    const row = snapshot.rows.find((r) => r.category.id === cat.id);
    const before = row ? row.months[m - 1].total : 0;
    return { before, after: before + amount, cap: cat.monthlyBudget, monthName: MONTHS_LONG[m - 1] };
  }, [cat, income, amount, date, snapshot, year]);

  async function add(keepOpen: boolean) {
    if (!valid || busy) return;
    setBusy(true);
    const [y, m] = date.split('-').map(Number);
    const res = await run(
      () =>
        callHost<{ transaction: TransactionRecord; snapshot: YearSnapshot }>('transactions.add', {
          transaction: {
            id: 0,
            date,
            year: y,
            month: m,
            categoryId,
            amount,
            label: label.trim() || cat?.name || '',
            isMonthlyBase: false,
            source: parsed?.usedAi ? 'AiQuickEntry' : 'QuickEntry',
            installmentPlanId: null,
            externalHash: null,
          },
          activeYear: year,
        }),
      'Ajout'
    );
    setBusy(false);
    if (!res) return;
    setSnapshot(res.snapshot);
    const added = res.transaction;
    const msg = `${label.trim() || cat?.name} : ${formatMoney(income ? amount! : -amount!, currency, { sign: 'always' })} ajouté.`;
    toast(msg, {
      action: {
        label: 'Annuler',
        run: async () => {
          const snap = await run(() => callHost<YearSnapshot>('transactions.delete', { id: added.id, year }));
          if (snap) setSnapshot(snap);
        },
      },
    });
    if (keepOpen) {
      setText('');
      setParsed(null);
      setOv({});
      setAddedCount((c) => c + 1);
      inputRef.current?.focus();
    } else onClose();
  }

  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      add(e.shiftKey || e.ctrlKey);
    }
  };

  const pct = impact ? Math.min(100, (impact.before / impact.cap) * 100) : 0;
  const pctAfter = impact ? Math.min(100 - pct, ((impact.after - impact.before) / impact.cap) * 100) : 0;

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Ajouter une opération" style={{ width: 660 }}>
        <div style={{ padding: '26px 28px 8px' }}>
          <label htmlFor="qa-text" className="muted" style={{ display: 'block', fontSize: 14, marginBottom: 8 }}>
            Écrivez comme vous parlez
          </label>
          <input
            id="qa-text"
            ref={inputRef}
            className="qa-input"
            value={text}
            placeholder="Ex. : courses 42,50 hier"
            autoComplete="off"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onEnter}
          />
        </div>

        <div style={{ padding: '18px 28px 22px' }}>
          <div className="qa-fields">
            <label className="qa-field">
              Montant
              <input
                className="amount"
                inputMode="decimal"
                value={amountStr}
                placeholder="0,00"
                onChange={(e) => setOv({ ...ov, amount: e.target.value })}
                onKeyDown={onEnter}
              />
            </label>
            <label className="qa-field">
              Catégorie
              <select value={categoryId} onChange={(e) => setOv({ ...ov, categoryId: Number(e.target.value) })} style={!categoryId ? { color: 'var(--neg)' } : undefined}>
                <option value={0}>À choisir</option>
                {(['variable', 'fixed', 'income'] as const).map((s) => (
                  <optgroup key={s} label={sectionLabel(s)}>
                    {snapshot.categories
                      .filter((c) => c.section === s && !c.isArchived)
                      .map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <label className="qa-field">
              Date
              <input type="date" value={date} onChange={(e) => setOv({ ...ov, date: e.target.value })} onKeyDown={onEnter} />
            </label>
          </div>
          <label className="qa-field" style={{ marginTop: 10 }}>
            Libellé
            <input value={label} placeholder={cat?.name ?? 'Facultatif'} onChange={(e) => setOv({ ...ov, label: e.target.value })} onKeyDown={onEnter} />
          </label>

          {impact && (
            <div className="stack" style={{ marginTop: 14, gap: 8 }}>
              <div className="row num" style={{ fontSize: 14 }}>
                <span className="grow muted">
                  Budget {cat!.name} en {impact.monthName} après l’ajout
                </span>
                <strong style={{ fontWeight: 600, color: impact.after > impact.cap ? 'var(--neg)' : undefined }}>
                  {formatMoney(impact.after, currency)}
                </strong>
                <span className="faint">&nbsp;/ {formatMoney(impact.cap, currency, { decimals: 'auto' })}</span>
              </div>
              <div className="progress" style={{ display: 'flex' }}>
                <span style={{ width: `${pct}%`, borderRadius: 0, background: 'var(--accent)' }} />
                <span style={{ width: `${pctAfter}%`, borderRadius: 0, background: impact.after > impact.cap ? 'var(--neg)' : 'var(--lilac-bar)' }} />
              </div>
            </div>
          )}
        </div>

        <div className="modal-foot" style={{ background: 'var(--sunk-2)', borderTop: 0 }}>
          <div className="row grow faint" style={{ fontSize: 13, gap: 8 }}>
            {parsing ? (
              'Analyse…'
            ) : parsed ? (
              parsed.usedAi ? (
                <>
                  <Sparkles size={14} color="var(--lilac)" /> Compris par l’IA locale
                </>
              ) : (
                <>
                  <Check size={14} color="var(--pos)" strokeWidth={2.4} /> Compris sans connexion internet
                </>
              )
            ) : addedCount > 0 ? (
              `${addedCount} ajout${addedCount > 1 ? 's' : ''} dans cette série`
            ) : (
              'Maj+Entrée pour ajouter et continuer'
            )}
          </div>
          <button className="btn btn-ghost" onClick={onClose}>Annuler</button>
          <button className="btn btn-primary" onClick={() => add(false)} disabled={!valid || busy}>
            Ajouter <kbd className="kbd" style={{ background: 'rgba(255,255,255,0.2)', color: 'inherit' }}>Entrée</kbd>
          </button>
        </div>
      </div>
    </div>
  );
}
