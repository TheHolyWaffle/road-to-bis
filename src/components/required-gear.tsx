import { Fragment, useState } from 'react';
import { itemById, representatives } from '../engine/items';
import { type RequiredGear as Gear, SLOTS, type Slot } from '../engine/types';
import { equipmentImage, SLOT_NAMES } from '../lib/format';
import { ItemIcon } from './item-icon';
import { type PickerOption, SearchPicker } from './search-picker';

const OPTIONS: PickerOption[] = representatives
  .map((e) => ({
    key: String(e.id), label: e.name, detail: SLOT_NAMES[e.slot as Slot], image: equipmentImage(e.image),
  }))
  .sort((a, b) => a.label.localeCompare(b.label));

interface Props {
  required: Gear | undefined;
  onRequired: (required: Gear | undefined) => void;
  /** What the gear is for, to name the controls. */
  label: string;
}

/** The items a monster demands, one or more slots, each allowing any one of its items. */
export const RequiredGear = ({ required = {}, onRequired, label }: Props) => {
  const [adding, setAdding] = useState(false);
  const slots = SLOTS.flatMap((s) => (required[s]?.length ? [[s, required[s]] as const] : []));

  const set = (slot: Slot, ids: number[]) => {
    const next = { ...required, [slot]: ids };
    if (!ids.length) delete next[slot];
    onRequired(Object.keys(next).length ? next : undefined);
  };
  const add = (id: number) => {
    const slot = itemById(id)?.slot as Slot | undefined;
    if (slot) set(slot, [...new Set([...required[slot] ?? [], id])]);
    setAdding(false);
  };

  return (
    <div className="required-gear">
      {slots.map(([slot, ids]) => (
        <span key={slot} className="required-slot">
          <span className="required-slot-name">{`${SLOT_NAMES[slot]}:`}</span>
          {ids.map((id, i) => {
            const name = itemById(id)?.name ?? id;
            return (
              <Fragment key={id}>
                {i > 0 && <span className="muted">or</span>}
                <span className="required-item">
                  <ItemIcon id={id} size={20} />
                  {name}
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Don't require ${name} for ${label}`}
                    onClick={() => set(slot, ids.filter((x) => x !== id))}
                  >
                    ×
                  </button>
                </span>
              </Fragment>
            );
          })}
        </span>
      ))}
      {adding ? (
        <span className="required-add">
          <SearchPicker
            label={`Required gear for ${label}`}
            placeholder="Search for an item"
            options={OPTIONS}
            onPick={(o) => add(Number(o.key))}
            autoFocus
            onEscape={() => setAdding(false)}
          />
          <button type="button" className="link" onClick={() => setAdding(false)}>Cancel</button>
        </span>
      ) : (
        <button type="button" className="link" onClick={() => setAdding(true)}>
          {slots.length ? 'Require more gear' : 'Require gear'}
        </button>
      )}
    </div>
  );
};
