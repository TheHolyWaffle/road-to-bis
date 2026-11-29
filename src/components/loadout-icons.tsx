import { itemById } from '../engine/items';
import { type LoadoutRef, SLOTS, type Slot } from '../engine/types';
import { SLOT_NAMES } from '../lib/format';
import { ItemIcon } from './item-icon';

interface Props {
  loadout: LoadoutRef | null;
  /** Items to mark as new. */
  highlight?: number[];
  /** Required items you don't own yet. */
  missing?: number[];
  /** The slot being compared: every other slot is dimmed. */
  focus?: Slot | null;
  onFocus?: (slot: Slot | null) => void;
}

/** Laid out like the in-game equipment tab. */
export const LoadoutIcons = ({
  loadout, highlight = [], missing = [], focus = null, onFocus,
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
          return (
            <span
              key={slot}
              className={className}
              style={{ gridArea: slot }}
              title={id === undefined ? `${SLOT_NAMES[slot]}: empty` : undefined}
              onMouseEnter={onFocus && (() => onFocus(slot))}
            >
              {id !== undefined && <ItemIcon id={id} size={26} />}
            </span>
          );
        })}
      </div>
      <span className="loadout-style">
        {how}
        {lacking.length > 0 && (
          <small className="missing-note">
            {`Required here, and you don't own ${lacking.map((id) => itemById(id)?.name ?? id).join(' and ')} yet. This is your setup once you do; the path gets ${lacking.length > 1 ? 'them' : 'it'} first.`}
          </small>
        )}
      </span>
    </div>
  );
};
