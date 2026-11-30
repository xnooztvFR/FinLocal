import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Command, Eye, EyeOff, Lock, Sparkles } from 'lucide-react';
import { callHost } from '../api';
import { defaultDateFor, evalSimpleAmount, formatMoney, MONTHS_LONG, toEditable } from '../format';
import { Select } from './Select';
import { categoryOptions } from '../categories';
import { useApp, type QuickAddPrefill } from '../store';
import type { ParsedQuickEntry, TransactionRecord, YearSnapshot } from '../types';

interface Overrides {
  amount?: string;
  categoryId?: number;
  date?: string;
  label?: string;
  accountId?: number;
  tagsText?: string;
}

interface PaletteCmd {
  id: string;
  label: string;
  hint: string;
  run: () => void;
}

export function QuickAddModal({ prefill, onClose }: { prefill: QuickAddPrefill; onClose: () => void }) {
  const {
    snapshot, year, month, currency, settings, ollama, accounts, vault, privacy,
    run, setSnapshot, toast, navigate, saveSettings, togglePrivacy, lockVault, startTour, openWhatsNew,
  } = useApp();
  const [text, setText] = useState(prefill.text ?? '');
  const [parsed, setParsed] = useState<ParsedQuickEntry | null>(null);
  const [parsing, setParsing] = useState(false);
  const [ov, setOv] = useState<Overrides>(prefill.categoryId ? { categoryId: prefill.categoryId } : {});
  const [busy, setBusy] = useState(false);
  const [addedCount, setAddedCount] = useState(0);
  const [cmdIdx, setCmdIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  const isCommandMode = text.trimStart().startsWith('>');
  const cmdQuery = isCommandMode ? text.trimStart().slice(1).trim().toLowerCase() : '';

  const commands = useMemo<PaletteCmd[]>(() => {
    const list: PaletteCmd[] = [
      { id: 'nav-dash', label: 'Aller à Synthèse', hint: 'Alt+1', run: () => { navigate('dashboard'); onClose(); } },
      { id: 'nav-year', label: 'Aller à Année (tableau 12 mois)', hint: 'Alt+2', run: () => { navigate('year'); onClose(); } },
      { id: 'nav-ops', label: 'Aller à Opérations', hint: 'Alt+3', run: () => { navigate('operations'); onClose(); } },
      { id: 'nav-acc', label: 'Aller à Comptes & Patrimoine', hint: 'Alt+4', run: () => { navigate('accounts'); onClose(); } },
      { id: 'nav-goals', label: 'Aller à Objectifs & Récurrences', hint: 'Alt+5', run: () => { navigate('goals'); onClose(); } },
      { id: 'nav-rules', label: 'Aller à Règles, Smart Rules & Radar', hint: 'Alt+6', run: () => { navigate('rules'); onClose(); } },
      { id: 'nav-analysis', label: 'Aller à Analyse (Sankey, Heatmap, IA)', hint: 'Alt+7', run: () => { navigate('analysis'); onClose(); } },
      { id: 'nav-settings', label: 'Aller aux Réglages', hint: 'Alt+8', run: () => { navigate('settings'); onClose(); } },
      { id: 'import', label: 'Importer un relevé bancaire (CSV / OFX / QIF)', hint: 'Import', run: () => { navigate('operations', { openImport: true }); onClose(); } },
      { id: 'export-xlsx', label: `Exporter le budget ${year} vers Excel`, hint: 'Excel', run: () => { onClose(); run(() => callHost('excel.export', { year }), 'Export Excel'); } },
      { id: 'export-pdf', label: `Exporter la vue actuelle en PDF`, hint: 'PDF', run: () => { onClose(); run(() => callHost('analysis.exportPdf', { year }), 'Export PDF'); } },
      { id: 'backup', label: 'Sauvegarder la base locale (.db)', hint: 'Backup', run: () => { onClose(); run(() => callHost('backup.exportDb'), 'Sauvegarde'); } },
      { id: 'privacy', label: privacy ? 'Désactiver le mode Discrétion' : 'Activer le mode Discrétion (flouter les montants)', hint: 'Ctrl+H', run: () => { togglePrivacy(); onClose(); } },
      { id: 'theme', label: settings.theme === 'dark' ? 'Passer en thème clair' : 'Passer en thème sombre', hint: 'Ctrl+Maj+L', run: () => { saveSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' }); onClose(); } },
      { id: 'tour', label: 'Relancer le tutoriel (visite guidée 10 étapes)', hint: 'Aide', run: () => { onClose(); startTour(); } },
      { id: 'whatsnew', label: 'Voir les nouveautés de cette version', hint: 'Notes', run: () => { onClose(); openWhatsNew(); } },
    ];
    if (vault.isEncrypted) {
      list.push({ id: 'lock', label: 'Verrouiller le coffre-fort maintenant', hint: 'Sécurité', run: () => { onClose(); lockVault(); } });
    }
    return list;
  }, [navigate, onClose, year, run, privacy, togglePrivacy, settings.theme, saveSettings, startTour, openWhatsNew, vault.isEncrypted, lockVault]);

  const matchedCmds = useMemo(
    () => commands.filter((c) => !cmdQuery || `${c.label} ${c.hint}`.toLowerCase().includes(cmdQuery)),
    [commands, cmdQuery]
  );

  useEffect(() => {
    setCmdIdx(0);
  }, [cmdQuery, isCommandMode]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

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

  const aiAvailable = Boolean(settings.aiEnabled && ollama?.available && ollama.installedModels.length > 0);
  useEffect(() => {
    const t = text.trim();
    if (!t || t.startsWith('>')) {
      setParsed(null);
      setParsing(false);
      return;
    }
    const id = ++seq.current;
    const offlineTimer = window.setTimeout(async () => {
      try {
        const res = await callHost<ParsedQuickEntry>('ai.parseQuick', { text: t, useAi: false });
        if (id === seq.current) setParsed(res);
      } catch {
        if (id === seq.current) setParsed(null);
      }
    }, 70);

    let aiTimer: number | undefined;
    if (aiAvailable) {
      setParsing(true);
      aiTimer = window.setTimeout(async () => {
        try {
          const res = await callHost<ParsedQuickEntry>('ai.parseQuick', { text: t, useAi: true });
          if (id === seq.current) setParsed(res);
        } catch {
          /* conserve le résultat hors-ligne */
        } finally {
          if (id === seq.current) setParsing(false);
        }
      }, 550);
    } else {
      setParsing(false);
    }

    return () => {
      window.clearTimeout(offlineTimer);
      if (aiTimer !== undefined) window.clearTimeout(aiTimer);
    };
  }, [text, aiAvailable]);

  const fallbackDate = defaultDateFor(year, month);
  const amountStr = ov.amount ?? (parsed && parsed.amount ? toEditable(Math.abs(parsed.amount)) : '');
  const amount = evalSimpleAmount(amountStr);
  const categoryId = ov.categoryId ?? parsed?.categoryId ?? 0;
  const date = ov.date ?? (parsed?.date && /^\d{4}-\d{2}-\d{2}/.test(parsed.date) ? parsed.date.slice(0, 10) : fallbackDate);
  const label = ov.label ?? (parsed?.label || '');
  const tagsStr = ov.tagsText ?? (parsed?.tags?.map((t) => `#${t}`).join(' ') ?? '');
  const parsedTags = tagsStr
    .split(/[\s,]+/)
    .map((s) => s.replace(/^#/, '').trim().toLowerCase())
    .filter(Boolean);
  const accountId = ov.accountId ?? 0;
  const cat = snapshot.categories.find((c) => c.id === categoryId);
  const income = cat?.section === 'income';
  const valid = amount !== null && amount > 0 && categoryId > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date);

  const impact = useMemo(() => {
    if (!cat || income || amount === null || cat.monthlyBudget <= 0) return null;
    const [y, m] = date.split('-').map(Number);
    if (y !== year) return null;
    const row = snapshot.rows.find((r) => r.category.id === cat.id);
    const cell = row?.months[m - 1];
    const before = cell ? cell.total : 0;
    const effectiveCap = cat.monthlyBudget + (cat.rolloverEnabled ? cell?.rolloverCarry ?? 0 : 0);
    return { before, after: before + amount, cap: Math.max(1, effectiveCap), monthName: MONTHS_LONG[m - 1] };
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
            accountId: accountId > 0 ? accountId : null,
            tags: parsedTags.length > 0 ? parsedTags : null,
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

  const onInputKey = (e: React.KeyboardEvent) => {
    if (isCommandMode) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setCmdIdx((i) => Math.min(matchedCmds.length - 1, i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setCmdIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && matchedCmds[cmdIdx]) {
        e.preventDefault();
        matchedCmds[cmdIdx].run();
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      add(e.shiftKey || e.ctrlKey);
    }
  };

  const activeAccounts = useMemo(() => accounts.filter((a) => !a.isArchived), [accounts]);
  const pct = impact ? Math.min(100, (impact.before / impact.cap) * 100) : 0;
  const pctAfter = impact ? Math.min(100 - pct, ((impact.after - impact.before) / impact.cap) * 100) : 0;

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Ajouter ou lancer une commande" style={{ width: 680 }}>
        <div style={{ padding: '24px 28px 8px' }}>
          <div className="row" style={{ marginBottom: 8 }}>
            <label htmlFor="qa-text" className="muted grow" style={{ fontSize: 14 }}>
              {isCommandMode ? 'Palette de commandes' : 'Écrivez comme vous parlez (ou tapez « > » pour une commande)'}
            </label>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                setText(isCommandMode ? '' : '> ');
                inputRef.current?.focus();
              }}
            >
              <Command size={13} /> {isCommandMode ? 'Mode saisie' : 'Commandes'}
            </button>
          </div>
          <input
            id="qa-text"
            ref={inputRef}
            className="qa-input"
            value={text}
            placeholder={isCommandMode ? '> exporter, sauvegarder, discrétion, tutoriel…' : 'Ex. : courses 42,50 hier #vacances'}
            autoComplete="off"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onInputKey}
          />
        </div>

        {isCommandMode ? (
          <div style={{ padding: '10px 20px 20px', maxHeight: 340, overflowY: 'auto' }}>
            {matchedCmds.length === 0 ? (
              <div className="empty" style={{ padding: '28px 10px' }}>Aucune commande ne correspond.</div>
            ) : (
              matchedCmds.map((c, i) => (
                <button
                  key={c.id}
                  className={`cmd-row ${i === cmdIdx ? 'active' : ''}`}
                  onMouseEnter={() => setCmdIdx(i)}
                  onClick={c.run}
                >
                  {c.id === 'privacy' ? (privacy ? <EyeOff size={16} /> : <Eye size={16} />) : c.id === 'lock' ? <Lock size={16} /> : <Command size={15} />}
                  <span className="grow" style={{ textAlign: 'left', fontWeight: 550 }}>{c.label}</span>
                  <kbd className="kbd">{c.hint}</kbd>
                </button>
              ))
            )}
          </div>
        ) : (
          <>
            <div style={{ padding: '18px 28px 22px' }}>
              <div className="qa-fields">
                <label className="field">
                  Montant
                  <input
                    className="input num"
                    style={{ fontFamily: 'var(--display)', fontSize: 20, fontWeight: 700 }}
                    inputMode="decimal"
                    value={amountStr}
                    placeholder="0,00"
                    onChange={(e) => setOv({ ...ov, amount: e.target.value })}
                    onKeyDown={onInputKey}
                  />
                </label>
                <div className="field">
                  Catégorie
                  <Select<number>
                    ariaLabel="Catégorie"
                    value={categoryId}
                    placeholder="À choisir"
                    attention={!categoryId && !!text.trim()}
                    searchable
                    onChange={(v) => setOv({ ...ov, categoryId: v })}
                    options={categoryOptions(snapshot.categories)}
                  />
                </div>
                <label className="field">
                  Date
                  <input className="input num" type="date" value={date} onChange={(e) => setOv({ ...ov, date: e.target.value })} onKeyDown={onInputKey} />
                </label>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: activeAccounts.length > 0 ? '1.3fr 1fr 1fr' : '1.4fr 1fr', gap: 12, marginTop: 12 }}>
                <label className="field">
                  Libellé
                  <input className="input" value={label} placeholder={cat?.name ?? 'Facultatif'} onChange={(e) => setOv({ ...ov, label: e.target.value })} onKeyDown={onInputKey} />
                </label>
                <label className="field">
                  Tags (#projet)
                  <input className="input" value={tagsStr} placeholder="#vacances #pro" onChange={(e) => setOv({ ...ov, tagsText: e.target.value })} onKeyDown={onInputKey} />
                </label>
                {activeAccounts.length > 0 && (
                  <div className="field">
                    Compte
                    <Select<number>
                      ariaLabel="Compte"
                      value={accountId}
                      onChange={(v) => setOv({ ...ov, accountId: v })}
                      options={[{ value: 0, label: 'Aucun compte', icon: '—' }, ...activeAccounts.map((a) => ({ value: a.id, label: a.name, icon: a.icon }))]}
                    />
                  </div>
                )}
              </div>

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

            <div className="modal-foot">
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
                  'Maj+Entrée pour enchaîner · « > » pour les commandes'
                )}
              </div>
              <button className="btn btn-ghost" onClick={onClose}>Annuler</button>
              <button className="btn btn-primary" onClick={() => add(false)} disabled={!valid || busy}>
                Ajouter <kbd className="kbd" style={{ background: 'rgba(255,255,255,0.2)', color: 'inherit' }}>Entrée</kbd>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
