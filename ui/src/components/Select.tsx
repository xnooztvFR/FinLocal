import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';

export interface SelectOption<V extends string | number> {
  value: V;
  label: string;
  icon?: string;
  group?: string;
  hint?: string;
}

interface SelectProps<V extends string | number> {
  value: V;
  options: SelectOption<V>[];
  onChange: (value: V) => void;
  ariaLabel: string;
  placeholder?: string;
  /** Recherche affichée automatiquement au-delà de 8 options. */
  searchable?: boolean;
  size?: 'md' | 'sm';
  variant?: 'field' | 'ghost';
  /** Met le déclencheur en évidence (ex. catégorie manquante). */
  attention?: boolean;
  footer?: { label: string; onClick: () => void };
  minPopWidth?: number;
  className?: string;
  leading?: ReactNode;
}

/**
 * Menu déroulant maison : déclencheur stylé, liste flottante avec recherche, groupes et emojis.
 * Clavier : ↑ ↓ pour parcourir, Entrée pour choisir, Échap pour fermer, frappe directe pour filtrer.
 */
export function Select<V extends string | number>({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = 'Choisir',
  searchable,
  size = 'md',
  variant = 'field',
  attention,
  footer,
  minPopWidth = 260,
  className,
  leading,
}: SelectProps<V>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [hl, setHl] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const showSearch = searchable ?? options.length > 8;

  const selected = options.find((o) => o.value === value);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q) || (o.group ?? '').toLowerCase().includes(q));
  }, [options, query]);

  function place() {
    const r = triggerRef.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.max(r.width, minPopWidth);
    const spaceBelow = window.innerHeight - r.bottom;
    const up = spaceBelow < 320 && r.top > spaceBelow;
    const left = Math.min(Math.max(8, r.left), window.innerWidth - width - 8);
    setPos({ left, top: up ? r.top - 8 : r.bottom + 8, width, up });
  }

  function openMenu() {
    place();
    setQuery('');
    const idx = Math.max(0, options.findIndex((o) => o.value === value));
    setHl(idx);
    setOpen(true);
  }

  function close(focusTrigger = true) {
    setOpen(false);
    if (focusTrigger) triggerRef.current?.focus();
  }

  function pick(o: SelectOption<V>) {
    onChange(o.value);
    close();
  }

  useLayoutEffect(() => {
    if (!open) return;
    if (showSearch) searchRef.current?.focus();
    else popRef.current?.focus();
  }, [open, showSearch]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (popRef.current?.contains(t) || triggerRef.current?.contains(t)) return;
      close(false);
    };
    const onScroll = (e: Event) => {
      if (popRef.current?.contains(e.target as Node)) return;
      close(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', place);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-i="${hl}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [hl, open]);

  useEffect(() => {
    setHl(0);
  }, [query]);

  function onKey(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHl((h) => Math.min(filtered.length - 1, h + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHl((h) => Math.max(0, h - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const o = filtered[hl];
      if (o) pick(o);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      close(false);
    } else if (!showSearch && e.key.length === 1 && /\S/.test(e.key)) {
      const i = filtered.findIndex((o) => o.label.toLowerCase().startsWith(e.key.toLowerCase()));
      if (i >= 0) setHl(i);
    }
  }

  let lastGroup: string | undefined;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`sel-trigger ${size === 'sm' ? 'sm' : ''} ${variant === 'ghost' ? 'ghost' : ''} ${attention ? 'todo' : ''} ${open ? 'open' : ''} ${className ?? ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${ariaLabel} : ${selected?.label ?? placeholder}`}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            openMenu();
          }
        }}
      >
        {leading}
        {selected?.icon && <span className="sel-emoji">{selected.icon}</span>}
        <span className={`grow ellipsis ${selected ? '' : 'ph'}`}>{selected?.label ?? placeholder}</span>
        <ChevronDown size={16} className="chev" />
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={popRef}
            className="sel-pop"
            tabIndex={-1}
            onKeyDown={onKey}
            style={{
              left: pos.left,
              width: pos.width,
              ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }),
            }}
          >
            {showSearch && (
              <label className="sel-search">
                <Search size={15} />
                <input ref={searchRef} value={query} placeholder="Rechercher" aria-label="Rechercher" onChange={(e) => setQuery(e.target.value)} />
              </label>
            )}
            <div className="sel-list" role="listbox" aria-label={ariaLabel} ref={listRef}>
              {filtered.length === 0 && <div className="sel-empty">Aucun résultat</div>}
              {filtered.map((o, i) => {
                const showGroup = o.group && o.group !== lastGroup;
                lastGroup = o.group;
                const isSel = o.value === value;
                return (
                  <div key={String(o.value)} style={{ display: 'contents' }}>
                    {showGroup && <div className="sel-group">{o.group}</div>}
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSel}
                      data-i={i}
                      className={`sel-opt ${i === hl ? 'hl' : ''} ${isSel ? 'selected' : ''}`}
                      onMouseEnter={() => setHl(i)}
                      onClick={() => pick(o)}
                      tabIndex={-1}
                    >
                      {o.icon && <span className="sel-emoji">{o.icon}</span>}
                      <span className="grow ellipsis">{o.label}</span>
                      {o.hint && !isSel && <span className="hint">{o.hint}</span>}
                      {isSel && <Check size={16} strokeWidth={2.6} className="check" />}
                    </button>
                  </div>
                );
              })}
            </div>
            {footer && (
              <div className="sel-foot">
                <button
                  type="button"
                  className="sel-opt"
                  onClick={() => {
                    close(false);
                    footer.onClick();
                  }}
                >
                  <span className="sel-emoji">＋</span>
                  {footer.label}
                </button>
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  );
}
