import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Check, ChevronDown, ChevronUp, Command, Eye, EyeOff, Lock, Sparkles } from 'lucide-react';
import { callHost } from '../api';
import { defaultDateFor, evalSimpleAmount, formatMoney, MONTHS_LONG, toEditable, todayIso } from '../format';
import { Select } from './Select';
import { catIcon, categoryOptions } from '../categories';
import { useApp, type QuickAddPrefill } from '../store';
import type { AccountRecord, ParsedQuickEntry, TransactionRecord, YearSnapshot } from '../types';

const LAST_ACC_KEY = 'fl.lastAccountId';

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

type QaMode = 'entry' | 'transfer' | 'cmd';

function shiftDaysIso(daysDelta: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysDelta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function QuickAddModal({ prefill, onClose }: { prefill: QuickAddPrefill; onClose: () => void }) {
  const {
    snapshot, year, month, currency, settings, ollama, accounts, refreshAccounts, vault, privacy,
    run, setSnapshot, toast, navigate, saveSettings, togglePrivacy, lockVault, startTour, openWhatsNew,
  } = useApp();

  const activeAccounts = useMemo(() => accounts.filter((a) => !a.isArchived), [accounts]);

  const savedAccId = useMemo(() => {
    try {
      const raw = Number(localStorage.getItem(LAST_ACC_KEY) || 0);
      return activeAccounts.some((a) => a.id === raw) ? raw : 0;
    } catch {
      return 0;
    }
  }, [activeAccounts]);

  const [mode, setMode] = useState<QaMode>(() => ((prefill.text ?? '').trimStart().startsWith('>') ? 'cmd' : 'entry'));
  const [text, setText] = useState(prefill.text ?? '');
  const [parsed, setParsed] = useState<ParsedQuickEntry | null>(null);
  const [parsing, setParsing] = useState(false);
  const [ov, setOv] = useState<Overrides>(() => ({
    ...(prefill.categoryId ? { categoryId: prefill.categoryId } : {}),
    ...(savedAccId > 0 ? { accountId: savedAccId } : {}),
  }));
  const [showMore, setShowMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [addedCount, setAddedCount] = useState(0);
  const [cmdIdx, setCmdIdx] = useState(0);

  // État pour le mode Virement interne intégré
  const [trFrom, setTrFrom] = useState<number>(() => activeAccounts[0]?.id ?? 0);
  const [trTo, setTrTo] = useState<number>(() => activeAccounts[1]?.id ?? activeAccounts[0]?.id ?? 0);
  const [trAmount, setTrAmount] = useState('');
  const [trDate, setTrDate] = useState(todayIso());
  const [trLabel, setTrLabel] = useState('Virement interne');

  const modalRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);

  const isCommandMode = mode === 'cmd' || text.trimStart().startsWith('>');
  const cmdQuery = (text.trimStart().startsWith('>') ? text.trimStart().slice(1) : text).trim().toLowerCase();

  // Top 6 catégories les plus actives pour sélection 1 clic
  const quickCats = useMemo(() => {
    return [...snapshot.rows]
      .filter((r) => !r.category.isArchived)
      .sort((a, b) => {
        const scoreA = a.months[month - 1].transactionCount * 3 + (a.annualTotal > 0 ? 1 : 0);
        const scoreB = b.months[month - 1].transactionCount * 3 + (b.annualTotal > 0 ? 1 : 0);
        return scoreB - scoreA || a.category.sortOrder - b.category.sortOrder;
      })
      .slice(0, 6)
      .map((r) => r.category);
  }, [snapshot.rows, month]);

  const commands = useMemo<PaletteCmd[]>(() => {
    const list: PaletteCmd[] = [
      { id: 'nav-dash', label: 'Aller à Synthèse', hint: 'Alt+1', run: () => { navigate('dashboard'); onClose(); } },
      { id: 'nav-year', label: 'Aller à Année (tableau 12 mois)', hint: 'Alt+2', run: () => { navigate('year'); onClose(); } },
      { id: 'nav-ops', label: 'Aller à Opérations', hint: 'Alt+3', run: () => { navigate('operations'); onClose(); } },
      { id: 'nav-acc', label: 'Aller à Comptes & Patrimoine', hint: 'Alt+4', run: () => { navigate('accounts'); onClose(); } },
      { id: 'nav-goals', label: 'Aller à Objectifs & Récurrences', hint: 'Alt+5', run: () => { navigate('goals'); onClose(); } },
      { id: 'nav-rules', label: 'Aller à Règles, Radar & Smart Rules', hint: 'Alt+6', run: () => { navigate('rules'); onClose(); } },
      { id: 'nav-analysis', label: 'Aller à Analyse (Sankey, Heatmap, IA)', hint: 'Alt+7', run: () => { navigate('analysis'); onClose(); } },
      { id: 'nav-settings', label: 'Aller aux Réglages', hint: 'Alt+8', run: () => { navigate('settings'); onClose(); } },
      { id: 'import', label: 'Importer un relevé bancaire (CSV / OFX / QIF)', hint: 'Import', run: () => { navigate('operations', { openImport: true }); onClose(); } },
      { id: 'export-xlsx', label: `Exporter le budget ${year} vers Excel`, hint: 'Excel', run: () => { onClose(); run(() => callHost('excel.export', { year }), 'Export Excel'); } },
      { id: 'export-pdf', label: 'Exporter la vue actuelle en PDF', hint: 'PDF', run: () => { onClose(); run(() => callHost('analysis.exportPdf', { year }), 'Export PDF'); } },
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
  }, [mode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('.sel-pop')) return;
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab' && modalRef.current) {
        const focusables = [
          ...modalRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
          ),
        ].filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !modalRef.current.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last || !modalRef.current.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const aiAvailable = Boolean(settings.aiEnabled && ollama?.available && ollama.installedModels.length > 0);
  useEffect(() => {
    const t = text.trim();
    if (!t || isCommandMode || mode !== 'entry') {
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
    }, 60);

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
      }, 500);
    } else {
      setParsing(false);
    }

    return () => {
      window.clearTimeout(offlineTimer);
      if (aiTimer !== undefined) window.clearTimeout(aiTimer);
    };
  }, [text, aiAvailable, isCommandMode, mode]);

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

  const todayStr = todayIso();
  const yesterdayStr = shiftDaysIso(-1);
  const twoDaysAgoStr = shiftDaysIso(-2);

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

  function selectAccount(id: number) {
    setOv((prev) => ({ ...prev, accountId: id }));
    try {
      localStorage.setItem(LAST_ACC_KEY, String(id));
    } catch {}
  }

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
    await refreshAccounts();
    const added = res.transaction;
    const msg = `${label.trim() || cat?.name} : ${formatMoney(income ? amount! : -amount!, currency, { sign: 'always' })} ajouté.`;
    toast(msg, {
      action: {
        label: 'Annuler',
        run: async () => {
          const snap = await run(() => callHost<YearSnapshot>('transactions.delete', { id: added.id, year }));
          if (snap) {
            setSnapshot(snap);
            await refreshAccounts();
          }
        },
      },
    });
    if (keepOpen) {
      setText('');
      setParsed(null);
      setOv(accountId > 0 ? { accountId } : {});
      setAddedCount((c) => c + 1);
      inputRef.current?.focus();
    } else onClose();
  }

  async function submitTransfer() {
    const val = evalSimpleAmount(trAmount);
    if (!val || val <= 0) return toast('Indiquez un montant positif.', { kind: 'error' });
    if (trFrom === trTo || !trFrom || !trTo) return toast('Choisissez deux comptes différents.', { kind: 'error' });
    setBusy(true);
    const res = await run(
      () => callHost<AccountRecord[]>('accounts.transfer', { fromAccountId: trFrom, toAccountId: trTo, amount: val, date: trDate, label: trLabel.trim() || 'Virement interne' }),
      'Virement'
    );
    setBusy(false);
    if (!res) return;
    await refreshAccounts();
    toast(`Virement interne de ${formatMoney(val, currency)} enregistré.`);
    onClose();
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

  const pct = impact ? Math.min(100, (impact.before / impact.cap) * 100) : 0;
  const pctAfter = impact ? Math.min(100 - pct, ((impact.after - impact.before) / impact.cap) * 100) : 0;
  const moreOpen = showMore || parsedTags.length > 0 || Boolean(ov.label);

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={modalRef} className="modal" role="dialog" aria-modal="true" aria-label="Ajouter ou lancer une commande" style={{ width: 620 }}>
        {/* Barre d'onglets ultra rapide */}
        <div className="qa-tabs">
          <button
            type="button"
            className={`qa-tab ${!isCommandMode && mode === 'entry' ? 'active' : ''}`}
            onClick={() => {
              setMode('entry');
              if (text.trimStart().startsWith('>')) setText('');
            }}
          >
            Opération
          </button>
          {activeAccounts.length >= 2 && (
            <button
              type="button"
              className={`qa-tab ${mode === 'transfer' ? 'active' : ''}`}
              onClick={() => {
                setMode('transfer');
                if (text.trimStart().startsWith('>')) setText('');
              }}
            >
              <ArrowLeftRight size={13} /> Virement interne
            </button>
          )}
          <button
            type="button"
            className={`qa-tab ${isCommandMode ? 'active' : ''}`}
            onClick={() => {
              setMode('cmd');
              if (!text.trimStart().startsWith('>')) setText('> ');
            }}
          >
            <Command size={13} /> Commandes
          </button>
          <div className="grow" />
          <kbd className="kbd">Échap</kbd>
        </div>

        {mode === 'transfer' ? (
          <>
            <div style={{ padding: '16px 22px 18px' }} className="stack">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="field">
                  Compte source
                  <Select<number>
                    ariaLabel="Compte source"
                    value={trFrom}
                    onChange={setTrFrom}
                    options={activeAccounts.map((a) => ({ value: a.id, label: a.name, icon: a.icon || '🏦' }))}
                  />
                </div>
                <div className="field">
                  Compte destination
                  <Select<number>
                    ariaLabel="Compte destination"
                    value={trTo}
                    onChange={setTrTo}
                    options={activeAccounts.map((a) => ({ value: a.id, label: a.name, icon: a.icon || '🏦' }))}
                  />
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.4fr', gap: 10, marginTop: 10 }}>
                <label className="field">
                  Montant
                  <input
                    ref={inputRef}
                    className="input num"
                    inputMode="decimal"
                    placeholder="200,00"
                    value={trAmount}
                    onChange={(e) => setTrAmount(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && submitTransfer()}
                  />
                </label>
                <label className="field">
                  Date
                  <input className="input num" type="date" value={trDate} onChange={(e) => setTrDate(e.target.value)} />
                </label>
                <label className="field">
                  Libellé
                  <input className="input" value={trLabel} onChange={(e) => setTrLabel(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submitTransfer()} />
                </label>
              </div>
              <p className="faint" style={{ fontSize: 12, marginTop: 10 }}>
                Neutre dans votre budget mensuel : met uniquement à jour les soldes des deux comptes.
              </p>
            </div>
            <div className="modal-foot">
              <div className="grow" />
              <button className="btn btn-ghost" onClick={onClose}>Annuler</button>
              <button className="btn btn-primary" onClick={submitTransfer} disabled={busy || !evalSimpleAmount(trAmount) || trFrom === trTo}>
                Enregistrer le virement
              </button>
            </div>
          </>
        ) : isCommandMode ? (
          <>
            <div style={{ padding: '12px 22px 6px' }}>
              <input
                id="qa-text"
                ref={inputRef}
                className="qa-input"
                value={text}
                placeholder="> exporter, sauvegarder, discrétion, tutoriel…"
                autoComplete="off"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={onInputKey}
              />
            </div>
            <div style={{ padding: '6px 16px 16px', maxHeight: 340, overflowY: 'auto' }}>
              {matchedCmds.length === 0 ? (
                <div className="empty" style={{ padding: '24px 10px' }}>Aucune commande ne correspond.</div>
              ) : (
                matchedCmds.map((c, i) => (
                  <button
                    key={c.id}
                    className={`cmd-row ${i === cmdIdx ? 'active' : ''}`}
                    onMouseEnter={() => setCmdIdx(i)}
                    onClick={c.run}
                  >
                    {c.id === 'privacy' ? (privacy ? <EyeOff size={15} /> : <Eye size={15} />) : c.id === 'lock' ? <Lock size={15} /> : <Command size={14} />}
                    <span className="grow" style={{ textAlign: 'left', fontWeight: 550, fontSize: 14 }}>{c.label}</span>
                    <kbd className="kbd">{c.hint}</kbd>
                  </button>
                ))
              )}
            </div>
          </>
        ) : (
          <>
            <div style={{ padding: '12px 22px 6px' }}>
              <input
                id="qa-text"
                ref={inputRef}
                className="qa-input"
                value={text}
                placeholder="Ex. : courses 42,50 hier #vacances  ou  +2100 salaire"
                autoComplete="off"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={onInputKey}
              />
            </div>

            <div style={{ padding: '10px 22px 16px' }}>
              {/* Puces de dates + catégories rapides en 1 clic */}
              <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
                {[
                  { label: 'Aujourd’hui', val: todayStr },
                  { label: 'Hier', val: yesterdayStr },
                  { label: 'Avant-hier', val: twoDaysAgoStr },
                ].map((d) => (
                  <button
                    key={d.label}
                    type="button"
                    className={`tag-chip ${date === d.val ? 'active' : ''}`}
                    onClick={() => setOv((p) => ({ ...p, date: d.val }))}
                  >
                    {d.label}
                  </button>
                ))}
                <span style={{ width: 1, height: 16, background: 'var(--line-strong)', margin: '0 2px' }} />
                {quickCats.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`tag-chip ${categoryId === c.id ? 'active' : ''}`}
                    onClick={() => setOv((p) => ({ ...p, categoryId: c.id }))}
                  >
                    <span>{catIcon(c)}</span> {c.name}
                  </button>
                ))}
              </div>

              <div className="qa-fields">
                <label className="field">
                  Montant
                  <input
                    className="input num"
                    style={{ fontFamily: 'var(--display)', fontSize: 18, fontWeight: 700 }}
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

              {/* Compte actif rapide + bascule Plus d'options */}
              <div className="row" style={{ marginTop: 10, gap: 10 }}>
                {activeAccounts.length > 0 && (
                  <div style={{ width: 210 }}>
                    <Select<number>
                      ariaLabel="Compte"
                      size="sm"
                      value={accountId}
                      onChange={selectAccount}
                      options={[{ value: 0, label: 'Compte (aucun)', icon: '🏦' }, ...activeAccounts.map((a) => ({ value: a.id, label: a.name, icon: a.icon || '🏦' }))]}
                    />
                  </div>
                )}
                <button
                  type="button"
                  className="link-btn row"
                  style={{ gap: 4, fontSize: 12.5 }}
                  onClick={() => setShowMore((v) => !v)}
                >
                  {moreOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  {moreOpen ? 'Masquer libellé & tags' : 'Libellé & #tags'}
                </button>
              </div>

              {moreOpen && (
                <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: 10, marginTop: 10 }}>
                  <label className="field">
                    Libellé
                    <input className="input" value={label} placeholder={cat?.name ?? 'Facultatif'} onChange={(e) => setOv({ ...ov, label: e.target.value })} onKeyDown={onInputKey} />
                  </label>
                  <label className="field">
                    Tags (#projet)
                    <input className="input" value={tagsStr} placeholder="#vacances #pro" onChange={(e) => setOv({ ...ov, tagsText: e.target.value })} onKeyDown={onInputKey} />
                  </label>
                </div>
              )}

              {impact && (
                <div className="stack" style={{ marginTop: 12, gap: 6 }}>
                  <div className="row num" style={{ fontSize: 13 }}>
                    <span className="grow muted">
                      Enveloppe {cat!.name} en {impact.monthName} après l’ajout
                    </span>
                    <strong style={{ fontWeight: 650, color: impact.after > impact.cap ? 'var(--neg)' : undefined }}>
                      {formatMoney(impact.after, currency)}
                    </strong>
                    <span className="faint">&nbsp;/ {formatMoney(impact.cap, currency, { decimals: 'auto' })}</span>
                  </div>
                  <div className="progress" style={{ display: 'flex' }}>
                    <span style={{ width: `${pct}%`, borderRadius: 0, background: 'var(--accent)' }} />
                    <span style={{ width: `${pctAfter}%`, borderRadius: 0, background: impact.after > impact.cap ? 'var(--neg)' : 'var(--sec-variable)' }} />
                  </div>
                </div>
              )}
            </div>

            <div className="modal-foot">
              <div className="row grow faint" style={{ fontSize: 12.5, gap: 6 }}>
                {parsing ? (
                  'Analyse…'
                ) : parsed ? (
                  parsed.usedAi ? (
                    <>
                      <Sparkles size={13} color="var(--sec-variable)" /> Compris par l’IA locale
                    </>
                  ) : (
                    <>
                      <Check size={13} color="var(--pos)" strokeWidth={2.4} /> Compris hors-ligne
                    </>
                  )
                ) : addedCount > 0 ? (
                  `${addedCount} ajout${addedCount > 1 ? 's' : ''} dans cette série`
                ) : (
                  'Maj+Entrée pour enchaîner plusieurs saisies'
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
