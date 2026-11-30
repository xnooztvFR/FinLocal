import { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Edit3, Plus, Trash2 } from 'lucide-react';
import { callHost } from '../api';
import { evalSimpleAmount, formatMoney, MONTHS_SHORT, safeHexColor, toEditable, todayIso } from '../format';
import { useApp } from '../store';
import type { AccountRecord, AccountType, NetWorthPoint } from '../types';
import { Select } from './Select';
import { Modal } from './ui';

const ACCOUNT_TYPES: { value: AccountType; label: string; icon: string; defaultColor: string }[] = [
  { value: 'checking', label: 'Compte courant', icon: '🏦', defaultColor: '#4F46E5' },
  { value: 'joint', label: 'Compte commun', icon: '🤝', defaultColor: '#0284C7' },
  { value: 'savings', label: 'Livret / Épargne', icon: '🐷', defaultColor: '#059669' },
  { value: 'investment', label: 'PEA / CTO / Assurance-vie', icon: '📈', defaultColor: '#7C3AED' },
  { value: 'cash', label: 'Espèces / Portefeuille', icon: '💵', defaultColor: '#14B8A6' },
  { value: 'loan', label: 'Crédit / Emprunt', icon: '🏠', defaultColor: '#E11D48' },
];

const ACCOUNT_COLORS = ['#4F46E5', '#0284C7', '#059669', '#7C3AED', '#A855F7', '#14B8A6', '#E11D48', '#64748B'];

function typeMeta(type: AccountType) {
  return ACCOUNT_TYPES.find((t) => t.value === type) ?? ACCOUNT_TYPES[0];
}

function emptyAccount(): AccountRecord {
  return {
    id: 0,
    name: '',
    type: 'checking',
    initialBalance: 0,
    color: '#4F46E5',
    icon: '🏦',
    isArchived: false,
    sortOrder: 0,
    currentBalance: 0,
  };
}

export function AccountsPage() {
  const { accounts, refreshAccounts, year, currency, toast, confirm, run } = useApp();
  const [history, setHistory] = useState<NetWorthPoint[]>([]);
  const [editAcc, setEditAcc] = useState<AccountRecord | null>(null);
  const [showTransfer, setShowTransfer] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  useEffect(() => {
    refreshAccounts();
  }, [refreshAccounts]);

  useEffect(() => {
    let alive = true;
    callHost<NetWorthPoint[]>('accounts.netWorth', { year })
      .then((pts) => alive && setHistory(pts ?? []))
      .catch(() => alive && setHistory([]));
    return () => {
      alive = false;
    };
  }, [year, accounts]);

  const activeAccounts = useMemo(() => accounts.filter((a) => !a.isArchived), [accounts]);
  const archivedAccounts = useMemo(() => accounts.filter((a) => a.isArchived), [accounts]);

  const totals = useMemo(() => {
    let assets = 0;
    let liabilities = 0;
    for (const a of activeAccounts) {
      if (a.type === 'loan' || a.currentBalance < 0) {
        liabilities += Math.abs(a.currentBalance);
      } else {
        assets += a.currentBalance;
      }
    }
    return { assets, liabilities, net: assets - liabilities };
  }, [activeAccounts]);

  async function removeAccount(acc: AccountRecord) {
    const ok = await confirm({
      title: `Supprimer « ${acc.name} » ?`,
      message: 'Les opérations rattachées à ce compte seront conservées mais détachées du compte.',
      confirmLabel: 'Supprimer',
      danger: true,
    });
    if (!ok) return;
    const res = await run(() => callHost<AccountRecord[]>('accounts.delete', { id: acc.id }), 'Suppression');
    if (res) {
      await refreshAccounts();
      toast('Compte supprimé.');
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div className="grow">
          <h1 className="page-title">Comptes & Patrimoine</h1>
          <p className="muted" style={{ fontSize: 14, marginTop: 4 }}>
            Suivez tous vos comptes, livrets et crédits — les virements internes restent neutres dans votre budget.
          </p>
        </div>
        <button className="btn" onClick={() => setShowTransfer(true)} disabled={activeAccounts.length < 2} title={activeAccounts.length < 2 ? 'Ajoutez au moins 2 comptes' : 'Enregistrer un virement interne'}>
          <ArrowLeftRight size={16} /> Virement interne
        </button>
        <button className="btn btn-primary" onClick={() => setEditAcc(emptyAccount())}>
          <Plus size={16} /> Ajouter un compte
        </button>
      </header>

      <div className="kpis num">
        <div className="kpi feature">
          <div className="k">💎 Patrimoine net</div>
          <div className="v">{formatMoney(totals.net, currency, { decimals: 'auto' })}</div>
          <div className="d">{activeAccounts.length} compte{activeAccounts.length > 1 ? 's' : ''} actif{activeAccounts.length > 1 ? 's' : ''}</div>
        </div>
        <div className="kpi">
          <div className="k">📈 Actifs (comptes & épargne)</div>
          <div className="v" style={{ color: 'var(--pos)' }}>{formatMoney(totals.assets, currency, { decimals: 'auto' })}</div>
          <div className="d">Comptes positifs, livrets, placements</div>
        </div>
        <div className="kpi">
          <div className="k">🏠 Passifs (crédits & découverts)</div>
          <div className="v" style={{ color: totals.liabilities > 0 ? 'var(--neg)' : undefined }}>
            {totals.liabilities > 0 ? `−${formatMoney(totals.liabilities, currency, { decimals: 'auto' })}` : formatMoney(0, currency, { decimals: 'none' })}
          </div>
          <div className="d">Capital restant dû et soldes négatifs</div>
        </div>
      </div>

      {/* Courbe d'évolution du patrimoine net */}
      {history.length > 0 && (
        <section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">Évolution du patrimoine net en {year}</h2>
              <p className="muted" style={{ fontSize: 13 }}>Calculée mois par mois à partir des soldes de départ et opérations rattachées.</p>
            </div>
          </div>
          <NetWorthChart points={history} currency={currency} />
        </section>
      )}

      {/* Liste des comptes */}
      <section>
        <div className="row" style={{ marginBottom: 12 }}>
          <h2 className="section-title grow">Mes comptes</h2>
          {archivedAccounts.length > 0 && (
            <button className="link-btn" onClick={() => setShowArchived((v) => !v)}>
              {showArchived ? 'Masquer les comptes archivés' : `Voir ${archivedAccounts.length} compte(s) archivé(s)`}
            </button>
          )}
        </div>

        {activeAccounts.length === 0 ? (
          <div className="card empty">
            <strong>Aucun compte configuré</strong>
            Créez votre compte courant, votre Livret A, PEA ou crédit pour suivre votre patrimoine net.
            <button className="btn btn-primary" onClick={() => setEditAcc(emptyAccount())}>Créer mon premier compte</button>
          </div>
        ) : (
          <div className="accounts-grid">
            {activeAccounts.map((acc) => {
              const meta = typeMeta(acc.type);
              const color = safeHexColor(acc.color, meta.defaultColor);
              const neg = acc.currentBalance < 0 || acc.type === 'loan';
              return (
                <div key={acc.id} className="card account-card">
                  <div className="row" style={{ gap: 12 }}>
                    <span className="ico" style={{ background: `color-mix(in srgb, ${color} 16%, transparent)` }}>
                      {acc.icon || meta.icon}
                    </span>
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="ellipsis" style={{ fontWeight: 700, fontSize: 16 }}>{acc.name}</div>
                      <div className="faint" style={{ fontSize: 12 }}>{meta.label}</div>
                    </div>
                    <button className="icon-btn" onClick={() => setEditAcc(acc)} title="Modifier le compte" aria-label="Modifier">
                      <Edit3 size={15} />
                    </button>
                    <button className="icon-btn" onClick={() => removeAccount(acc)} title="Supprimer le compte" aria-label="Supprimer">
                      <Trash2 size={15} />
                    </button>
                  </div>
                  <div className="num" style={{ marginTop: 18 }}>
                    <div className="faint" style={{ fontSize: 12 }}>Solde actuel</div>
                    <div style={{ fontSize: 26, fontWeight: 750, letterSpacing: '-0.02em', color: neg && acc.currentBalance < 0 ? 'var(--neg)' : undefined }}>
                      {formatMoney(acc.currentBalance, currency)}
                    </div>
                    <div className="faint" style={{ fontSize: 12, marginTop: 4 }}>
                      Solde initial : {formatMoney(acc.initialBalance, currency)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {showArchived && archivedAccounts.length > 0 && (
          <div className="accounts-grid" style={{ marginTop: 14, opacity: 0.7 }}>
            {archivedAccounts.map((acc) => (
              <div key={acc.id} className="card account-card">
                <div className="row" style={{ gap: 10 }}>
                  <span className="ico sm">{acc.icon || typeMeta(acc.type).icon}</span>
                  <div className="grow">
                    <div style={{ fontWeight: 650 }}>{acc.name}</div>
                    <div className="faint" style={{ fontSize: 12 }}>Archivé</div>
                  </div>
                  <button className="btn btn-sm" onClick={() => setEditAcc(acc)}>Modifier</button>
                </div>
                <div className="num" style={{ marginTop: 12, fontSize: 18, fontWeight: 700 }}>
                  {formatMoney(acc.currentBalance, currency)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {editAcc && (
        <AccountModal
          initial={editAcc}
          onClose={() => setEditAcc(null)}
          onSaved={async () => {
            await refreshAccounts();
            setEditAcc(null);
          }}
        />
      )}

      {showTransfer && (
        <InternalTransferModal
          accounts={activeAccounts}
          onClose={() => setShowTransfer(false)}
          onSaved={async () => {
            await refreshAccounts();
            setShowTransfer(false);
          }}
        />
      )}
    </div>
  );
}

function NetWorthChart({ points, currency }: { points: NetWorthPoint[]; currency: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const vals = points.map((p) => p.netWorth);
  const min = Math.min(...vals, 0);
  const max = Math.max(...vals, 1);
  const span = Math.max(1, max - min);
  const W = 900;
  const H = 190;
  const xOf = (i: number) => 24 + (i / Math.max(1, points.length - 1)) * (W - 48);
  const yOf = (v: number) => H - 24 - ((v - min) / span) * (H - 48);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${xOf(i).toFixed(1)} ${yOf(p.netWorth).toFixed(1)}`).join(' ');
  const zeroY = yOf(0);

  return (
    <div style={{ position: 'relative' }} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 190, display: 'block' }} aria-label="Courbe du patrimoine net">
        {min < 0 && max > 0 && (
          <line x1={24} y1={zeroY} x2={W - 24} y2={zeroY} stroke="var(--line-strong)" strokeDasharray="4 4" strokeWidth="1" />
        )}
        <path d={`${line} L${xOf(points.length - 1)} ${H - 20} L${xOf(0)} ${H - 20} Z`} fill="var(--accent-soft)" />
        <path d={line} fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => (
          <g key={p.month} onMouseEnter={() => setHover(i)} style={{ cursor: 'pointer' }}>
            <circle cx={xOf(i)} cy={yOf(p.netWorth)} r={hover === i ? 6 : 4} fill="var(--accent)" stroke="var(--panel)" strokeWidth="2" />
            <text x={xOf(i)} y={H - 4} textAnchor="middle" fontSize="11" fill="var(--ink-3)">
              {MONTHS_SHORT[p.month - 1]}
            </text>
          </g>
        ))}
      </svg>
      {hover !== null && points[hover] && (
        <div className="well row num" style={{ marginTop: 8, gap: 20, fontSize: 13 }}>
          <strong>{MONTHS_SHORT[points[hover].month - 1]}</strong>
          <span>Net : <strong>{formatMoney(points[hover].netWorth, currency)}</strong></span>
          <span style={{ color: 'var(--pos)' }}>Actifs : {formatMoney(points[hover].totalAssets, currency)}</span>
          <span style={{ color: 'var(--neg)' }}>Passifs : {formatMoney(points[hover].totalLiabilities, currency)}</span>
        </div>
      )}
    </div>
  );
}

function AccountModal({ initial, onClose, onSaved }: { initial: AccountRecord; onClose: () => void; onSaved: () => Promise<void> }) {
  const { run, toast } = useApp();
  const [name, setName] = useState(initial.name);
  const [type, setType] = useState<AccountType>(initial.type);
  const [initialBalance, setInitialBalance] = useState(toEditable(initial.initialBalance));
  const [color, setColor] = useState(initial.color || '#4F46E5');
  const [icon, setIcon] = useState(initial.icon || typeMeta(initial.type).icon);
  const [isArchived, setIsArchived] = useState(initial.isArchived);

  async function save() {
    if (!name.trim()) return toast('Indiquez un nom de compte.', { kind: 'error' });
    const bal = initialBalance.trim() === '' ? 0 : evalSimpleAmount(initialBalance);
    if (bal === null) return toast('Solde de départ invalide.', { kind: 'error' });
    const res = await run(
      () =>
        callHost<AccountRecord[]>('accounts.upsert', {
          account: {
            ...initial,
            name: name.trim(),
            type,
            initialBalance: bal,
            color,
            icon: icon.trim() || typeMeta(type).icon,
            isArchived,
          },
        }),
      'Enregistrement'
    );
    if (!res) return;
    toast(initial.id ? 'Compte mis à jour.' : 'Compte créé.');
    await onSaved();
  }

  return (
    <Modal title={initial.id ? 'Modifier le compte' : 'Nouveau compte'} onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>Annuler</button>
        <button className="btn btn-primary" onClick={save}>Enregistrer</button>
      </>
    }>
      <div className="stack" style={{ gap: 14 }}>
        <div className="field">
          <label className="label">Nom du compte</label>
          <input className="input" autoFocus placeholder="Ex. Compte courant, Livret A, PEA…" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="row" style={{ gap: 12 }}>
          <div className="field grow">
            <label className="label">Type</label>
            <Select<AccountType>
              ariaLabel="Type de compte"
              value={type}
              onChange={(t) => {
                setType(t);
                const m = typeMeta(t);
                if (!initial.id) {
                  setIcon(m.icon);
                  setColor(m.defaultColor);
                }
              }}
              options={ACCOUNT_TYPES.map((t) => ({ value: t.value, label: t.label, icon: t.icon }))}
            />
          </div>
          <div className="field" style={{ width: 90 }}>
            <label className="label">Icône</label>
            <input className="input" value={icon} onChange={(e) => setIcon(e.target.value)} style={{ textAlign: 'center', fontSize: 18 }} />
          </div>
        </div>
        <div className="field">
          <label className="label">Solde de départ (négatif pour un crédit/emprunt)</label>
          <input className="input num" inputMode="decimal" placeholder="0,00" value={initialBalance} onChange={(e) => setInitialBalance(e.target.value)} />
        </div>
        <div className="field">
          <label className="label">Couleur</label>
          <div className="row" style={{ gap: 8 }}>
            {ACCOUNT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={c}
                onClick={() => setColor(c)}
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: '50%',
                  background: c,
                  border: color === c ? '3px solid var(--ink)' : '2px solid transparent',
                  cursor: 'pointer',
                }}
              />
            ))}
          </div>
        </div>
        {initial.id > 0 && (
          <label className="row" style={{ gap: 10, cursor: 'pointer', fontSize: 14 }}>
            <input type="checkbox" checked={isArchived} onChange={(e) => setIsArchived(e.target.checked)} />
            <span>Archiver ce compte (masqué du patrimoine actif)</span>
          </label>
        )}
      </div>
    </Modal>
  );
}

function InternalTransferModal({ accounts, onClose, onSaved }: { accounts: AccountRecord[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const { run, toast, currency } = useApp();
  const [fromId, setFromId] = useState(accounts[0]?.id ?? 0);
  const [toId, setToId] = useState(accounts[1]?.id ?? accounts[0]?.id ?? 0);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayIso());
  const [label, setLabel] = useState('Virement interne');

  async function save() {
    const val = evalSimpleAmount(amount);
    if (!val || val <= 0) return toast('Indiquez un montant positif.', { kind: 'error' });
    if (fromId === toId) return toast('Choisissez deux comptes différents.', { kind: 'error' });
    const res = await run(
      () => callHost<AccountRecord[]>('accounts.transfer', { fromAccountId: fromId, toAccountId: toId, amount: val, date, label: label.trim() || 'Virement interne' }),
      'Virement'
    );
    if (!res) return;
    toast(`Virement interne de ${formatMoney(val, currency)} enregistré (neutre dans le budget).`);
    await onSaved();
  }

  const opts = accounts.map((a) => ({ value: a.id, label: `${a.name} (${formatMoney(a.currentBalance, currency, { decimals: 'none' })})`, icon: a.icon || typeMeta(a.type).icon }));

  return (
    <Modal title="Virement interne entre comptes" onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>Annuler</button>
        <button className="btn btn-primary" onClick={save}>Enregistrer le virement</button>
      </>
    }>
      <div className="stack" style={{ gap: 14 }}>
        <p className="muted" style={{ fontSize: 13 }}>
          Un virement interne met à jour les soldes des deux comptes sans gonfler vos revenus ni vos dépenses mensuelles.
        </p>
        <div className="field">
          <label className="label">Compte source (débité)</label>
          <Select<number> ariaLabel="Compte source" value={fromId} onChange={setFromId} options={opts} />
        </div>
        <div className="field">
          <label className="label">Compte destination (crédité)</label>
          <Select<number> ariaLabel="Compte destination" value={toId} onChange={setToId} options={opts} />
        </div>
        <div className="row" style={{ gap: 12 }}>
          <div className="field grow">
            <label className="label">Montant</label>
            <input className="input num" autoFocus inputMode="decimal" placeholder="200,00" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div className="field">
            <label className="label">Date</label>
            <input className="input num" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label className="label">Libellé</label>
          <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}
