import { useState } from 'react';
import { itemById, representatives } from '../engine/items';
import type { Slot } from '../engine/types';
import { equipmentImage, SLOT_NAMES } from '../lib/format';
import { ItemIcon } from './item-icon';
import { type PickerOption, SearchPicker } from './search-picker';

const OPTIONS: PickerOption[] = representatives
  .map((e) => ({
    key: String(e.id), label: e.name, detail: SLOT_NAMES[e.slot as Slot], image: equipmentImage(e.image),
  }))
  .sort((a, b) => a.label.localeCompare(b.label));

export const GearChip = ({ id, removeLabel, onRemove }: { id: number; removeLabel: (name: string) => string; onRemove: () => void }) => {
  const name = itemById(id)?.name ?? String(id);
  return (
    <span className="gear-chip">
      <ItemIcon id={id} size={20} />
      {name}
      <button type="button" className="icon-button" aria-label={removeLabel(name)} onClick={onRemove}>×</button>
    </span>
  );
};

/** A link that turns into an item search, for adding one item to a list. */
export const AddGear = ({
  label, prompt, onAdd,
}: { label: string; prompt: string; onAdd: (id: number) => void }) => {
  const [adding, setAdding] = useState(false);
  if (!adding) return <button type="button" className="link" onClick={() => setAdding(true)}>{prompt}</button>;
  return (
    <span className="gear-add">
      <SearchPicker
        label={label}
        placeholder="Search for an item"
        options={OPTIONS}
        onPick={(o) => {
          onAdd(Number(o.key));
          setAdding(false);
        }}
        autoFocus
        onEscape={() => setAdding(false)}
      />
      <button type="button" className="link" onClick={() => setAdding(false)}>Cancel</button>
    </span>
  );
};
