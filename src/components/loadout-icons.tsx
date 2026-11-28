import { SLOTS, type LoadoutRef } from '../engine/types';
import { SLOT_NAMES } from '../lib/format';
import { ItemIcon } from './item-icon';

/** Laid out like the in-game equipment tab. */
export const LoadoutIcons = ({ loadout, highlight = [] }: { loadout: LoadoutRef | null; highlight?: number[] }) => {
  if (!loadout) return <span className="hint">No usable weapon for this style.</span>;
  const how = loadout.spell ? `${loadout.spell}` : `${loadout.styleName}${loadout.styleStance && loadout.styleStance !== loadout.styleName ? ` (${loadout.styleStance})` : ''}`;
  return (
    <div className="loadout">
      <div className="loadout-items">
        {SLOTS.map((slot) => {
          const id = loadout.equipment[slot];
          if (id === undefined) return <span key={slot} style={{ gridArea: slot }} title={`${SLOT_NAMES[slot]}: empty`} />;
          return (
            <span key={slot} className={highlight.includes(id) ? 'is-new' : undefined} style={{ gridArea: slot }}>
              <ItemIcon id={id} size={26} />
            </span>
          );
        })}
      </div>
      <span className="loadout-style">{how}</span>
    </div>
  );
};
