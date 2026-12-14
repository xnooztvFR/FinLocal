import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { GlassTabs } from '@/components/liquid-glass';

/* ───────────── Modal ───────────── */

interface ModalProps {
  title: string;
  onClose?: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /** Empêche la fermeture par Échap / clic extérieur (mise à jour obligatoire). */
  locked?: boolean;
  headExtra?: ReactNode;
  bodyClassName?: string;
}

export function Modal({ title, onClose, children, footer, wide, locked, headExtra, bodyClassName }: ModalProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('[autofocus], input, select, textarea, button:not(.icon-btn)');
    first?.focus();
    return () => prev?.focus?.();
  }, []);

  // #14 : Focus Trap complet (Tab / Maj+Tab reste piégé à l'intérieur de la modale)
  useEffect(() => {
    const onTab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !ref.current) return;
      const focusables = [
        ...ref.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        ),
      ].filter((el) => el.offsetParent !== null);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || !ref.current.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !ref.current.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onTab);
    return () => window.removeEventListener('keydown', onTab);
  }, []);

  useEffect(() => {
    if (locked || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Ne pas fermer la modale si un menu <Select> est ouvert ou si une autre modale est au-dessus
      if (document.querySelector('.sel-pop')) return;
      const overlays = document.querySelectorAll('.overlay');
      if (overlays.length > 0 && overlays[overlays.length - 1] !== overlayRef.current) return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [locked, onClose]);

  return (
    <div
      ref={overlayRef}
      className="overlay"
      onMouseDown={(e) => {
        if (!locked && onClose && e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={`modal ${wide ? 'modal-wide' : ''}`}>
        <div className="modal-head">
          <h2 className="modal-title">{title}</h2>
          {headExtra}
          {!locked && onClose && (
            <button className="icon-btn boxed" style={{ width: 40, height: 40 }} onClick={onClose} aria-label="Fermer">
              <X size={18} />
            </button>
          )}
        </div>
        <div className={`modal-body ${bodyClassName ?? ''}`}>{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/* ───────────── Switch ───────────── */

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <span className="switch">
      <input type="checkbox" role="switch" checked={checked} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" />
      <span className="knob" />
    </span>
  );
}

/* ───────────── Segmented ───────────── */

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  // Refonte « Verre » : la sélection voyage comme une lentille de verre (GlassTabs du kit).
  return <GlassTabs<T> aria-label={label} value={value} onValueChange={onChange} options={options} size="lg" className="flex-none" />;
}

/* ───────────── Logo ───────────── */

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" aria-hidden="true">
      <rect width="28" height="28" rx="8" fill="var(--ink)" />
      <rect x="7" y="15" width="3.5" height="6" rx="1.2" fill="var(--ink-inv)" />
      <rect x="12.25" y="10" width="3.5" height="11" rx="1.2" fill="var(--ink-inv)" />
      <rect x="17.5" y="7" width="3.5" height="14" rx="1.2" fill="#7D97FF" />
    </svg>
  );
}

/* ───────────── Helpers ───────────── */

export function initialOf(label: string): string {
  const m = label.trim().match(/[\p{L}\p{N}]/u);
  return m ? m[0].toUpperCase() : '·';
}

/** Vrai si l’élément actif est un champ de saisie (pour ne pas voler les raccourcis). */
export function isTyping(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

export function anyModalOpen(): boolean {
  return document.querySelector('.overlay, .tour-layer') !== null;
}

/* ───────────── Tuile d’icône colorée (style Réglages Apple) ───────────── */

export function IconTile({ icon: Icon, color, size = 28 }: { icon: React.ComponentType<{ size?: number; strokeWidth?: number }>; color: string; size?: number }) {
  return (
    <span className="icon-tile" aria-hidden="true" style={{ width: size, height: size, background: color }}>
      <Icon size={Math.round(size * 0.58)} strokeWidth={2.2} />
    </span>
  );
}

/** Rendu Markdown complet et 100 % sûr (sans HTML injecté) : titres, **gras**, *italique*, ~~barré~~, `code`, liens, citations et listes. */
export function MiniMarkdown({ text }: { text: string }) {
  const inline = (line: string) =>
    line
      .split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|~~[^~]+~~|`[^`]+`|\[[^\]]+\]\([^)]+\))/g)
      .map((part, i) => {
        if (!part) return null;
        if (part.startsWith('**') && part.endsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
        if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return <em key={i}>{part.slice(1, -1)}</em>;
        if (part.startsWith('~~') && part.endsWith('~~')) return <del key={i} style={{ opacity: 0.65 }}>{part.slice(2, -2)}</del>;
        if (part.startsWith('`') && part.endsWith('`'))
          return (
            <code
              key={i}
              style={{
                background: 'var(--panel)',
                border: '1px solid var(--line)',
                padding: '1px 5px',
                borderRadius: 6,
                fontSize: '0.88em',
                fontWeight: 600,
              }}
            >
              {part.slice(1, -1)}
            </code>
          );
        const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
        if (link) return <strong key={i} style={{ color: 'var(--accent-ink)' }}>{link[1]}</strong>;
        return <span key={i}>{part}</span>;
      });

  return (
    <div style={{ whiteSpace: 'normal', display: 'flex', flexDirection: 'column', gap: 5 }}>
      {text.split(/\r?\n/).map((raw, i) => {
        const line = raw.trimEnd();
        if (!line.trim()) return <div key={i} style={{ height: 4 }} />;
        if (/^-{3,}$/.test(line.trim())) return <hr key={i} style={{ border: 0, borderTop: '1px solid var(--line)', margin: '6px 0' }} />;
        const h = line.match(/^(#{1,6})\s+(.*)$/);
        if (h) {
          const level = h[1].length;
          return (
            <div
              key={i}
              style={{
                fontFamily: 'var(--display)',
                fontWeight: 750,
                fontSize: level <= 2 ? 17 : 15,
                margin: '6px 0 2px',
                color: 'var(--ink)',
              }}
            >
              {inline(h[2])}
            </div>
          );
        }
        const quote = line.match(/^>\s?(.*)$/);
        if (quote) {
          return (
            <div
              key={i}
              style={{
                borderLeft: '3px solid var(--accent)',
                paddingLeft: 10,
                color: 'var(--ink-2)',
                fontSize: '0.95em',
              }}
            >
              {inline(quote[1])}
            </div>
          );
        }
        const li = line.match(/^(\s*)(?:[-*•]|\d+[.)])\s+(.*)$/);
        if (li) {
          const indent = Math.min(24, Math.floor(li[1].length / 2) * 14);
          return (
            <div key={i} style={{ display: 'flex', gap: 8, paddingLeft: 4 + indent, lineHeight: 1.5 }}>
              <span style={{ color: 'var(--accent)', fontWeight: 800, flex: 'none' }}>•</span>
              <span>{inline(li[2])}</span>
            </div>
          );
        }
        return <div key={i} style={{ lineHeight: 1.5 }}>{inline(line)}</div>;
      })}
    </div>
  );
}
