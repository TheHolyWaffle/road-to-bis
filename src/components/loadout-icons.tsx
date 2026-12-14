import { useEffect, useRef, useState } from 'react';
import { itemById } from '../engine/items';
import { type LoadoutRef, SLOTS, type Slot } from '../engine/types';
import { equipmentImage, SLOT_NAMES, wikiLink } from '../lib/format';
import { useHoverTip } from './hover-tip';
import { ItemIcon } from './item-icon';

export interface ItemAction {
  label: string;
  onSelect: () => void;
}

interface Props {
  loadout: LoadoutRef | null;
  /** Items to mark as new. */
  highlight?: number[];
  /** Required items you don't own yet. */
  missing?: number[];
  /** The slot being compared: every other slot is dimmed. */
  focus?: Slot | null;
  onFocus?: (slot: Slot | null) => void;
  /** What an item's menu offers besides its wiki page. Without it, an item links to the wiki. */
  actions?: (id: number) => ItemAction[];
}

/** Opens on click or right-click, and closes on Escape or a click or focus elsewhere. */
const ItemMenu = ({ id, slot, actions }: { id: number; slot: Slot; actions: ItemAction[] }) => {
  const item = itemById(id)!;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const tip = useHoverTip(item.name);
  useEffect(() => {
    if (!open) return undefined;
    ref.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
    const close = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      ref.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <span className="item-menu" ref={ref}>
      <button
        type="button"
        className="item-icon"
        aria-haspopup="menu"
        aria-expanded={open}
        {...tip.bind}
        onClick={() => setOpen(!open)}
        onContextMenu={(e) => {
          e.preventDefault();
          setOpen(true);
        }}
      >
        <img src={equipmentImage(item.image)} alt={item.name} width={26} height={26} loading="lazy" />
      </button>
      {tip.node}
      {open && (
        <span role="menu" className={`menu${['ammo', 'shield', 'ring'].includes(slot) ? ' is-left' : ''}`} aria-label={item.name}>
          <span className="menu-title">{item.name}</span>
          <a role="menuitem" href={wikiLink(item.name)} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}>
            Open in the wiki
          </a>
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                a.onSelect();
              }}
            >
              {a.label}
            </button>
          ))}
        </span>
      )}
    </span>
  );
};

/** Laid out like the in-game equipment tab. */
export const LoadoutIcons = ({
  loadout, highlight = [], missing = [], focus = null, onFocus, actions,
}: Props) => {
  if (!loadout) return <span className="hint">No usable weapon for this style.</span>;
  const lacking = SLOTS.map((s) => loadout.equipment[s]).filter((id): id is number => id !== undefined && missing.includes(id));
  const how = loadout.spell ? `${loadout.spell}` : `${loadout.styleName}${loadout.styleStance && loadout.styleStance !== loadout.styleName ? ` (${loadout.styleStance})` : ''}`;
  return (
    <div className="loadout">
      <div className="loadout-items">
        {SLOTS.map((slot) => {
          const id = loadout.equipment[slot];
          const mark = id !== undefined && ((missing.includes(id) && 'is-missing') || (highlight.includes(id) && 'is-new'));
          const className = [mark, focus && focus !== slot && 'is-dim'].filter(Boolean).join(' ') || undefined;
          const menu = id !== undefined && actions && itemById(id) ? actions(id) : [];
          return (
            <span
              key={slot}
              className={className}
              style={{ gridArea: slot }}
              title={id === undefined ? `${SLOT_NAMES[slot]}: empty` : undefined}
              onMouseEnter={onFocus && (() => onFocus(slot))}
            >
              {id !== undefined && (menu.length
                ? <ItemMenu id={id} slot={slot} actions={menu} />
                : <ItemIcon id={id} size={26} />)}
            </span>
          );
        })}
      </div>
      <span className="loadout-style">
        {how}
        {lacking.length > 0 && (
          <small className="missing-note">
            {`Dashed: required here and not owned yet. The path gets ${lacking.length > 1 ? 'them' : 'it'} first.`}
          </small>
        )}
      </span>
    </div>
  );
};
