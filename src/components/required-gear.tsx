import { Fragment } from 'react';
import { itemById } from '../engine/items';
import { type RequiredGear as Gear, SLOTS, type Slot } from '../engine/types';
import { SLOT_NAMES } from '../lib/format';
import { AddGear, GearChip } from './gear-list';

interface Props {
  required: Gear | undefined;
  onRequired: (required: Gear | undefined) => void;
  /** What the gear is for, to name the controls. */
  label: string;
}

/** The items a monster demands, one or more slots, each allowing any one of its items. */
export const RequiredGear = ({ required = {}, onRequired, label }: Props) => {
  const slots = SLOTS.flatMap((s) => (required[s]?.length ? [[s, required[s]] as const] : []));

  const set = (slot: Slot, ids: number[]) => {
    const next = { ...required, [slot]: ids };
    if (!ids.length) delete next[slot];
    onRequired(Object.keys(next).length ? next : undefined);
  };
  const add = (id: number) => {
    const slot = itemById(id)?.slot as Slot | undefined;
    if (slot) set(slot, [...new Set([...required[slot] ?? [], id])]);
  };

  return (
    <div className="gear-list">
      {slots.map(([slot, ids]) => (
        <span key={slot} className="gear-slot">
          <span className="gear-slot-name">{`${SLOT_NAMES[slot]}:`}</span>
          {ids.map((id, i) => (
            <Fragment key={id}>
              {i > 0 && <span className="muted">or</span>}
              <GearChip
                id={id}
                removeLabel={(name) => `Don't require ${name} for ${label}`}
                onRemove={() => set(slot, ids.filter((x) => x !== id))}
              />
            </Fragment>
          ))}
        </span>
      ))}
      <AddGear label={`Required gear for ${label}`} prompt={slots.length ? 'Require more gear' : 'Require gear'} onAdd={add} />
    </div>
  );
};
