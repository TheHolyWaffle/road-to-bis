import { AddGear, GearChip } from './gear-list';

interface Props {
  blocked: number[] | undefined;
  onBlocked: (blocked: number[] | undefined) => void;
  /** What the gear is for, to name the controls. */
  label: string;
}

/** The items no setup at a monster may use. */
export const BlockedGear = ({ blocked = [], onBlocked, label }: Props) => {
  const set = (ids: number[]) => onBlocked(ids.length ? ids : undefined);
  return (
    <div className="gear-list">
      {blocked.length > 0 && (
        <span className="gear-slot">
          <span className="gear-slot-name">Blocked:</span>
          {blocked.map((id) => (
            <GearChip
              key={id}
              id={id}
              removeLabel={(name) => `Unblock ${name} for ${label}`}
              onRemove={() => set(blocked.filter((x) => x !== id))}
            />
          ))}
        </span>
      )}
      <AddGear
        label={`Blocked gear for ${label}`}
        prompt={blocked.length ? 'Block more gear' : 'Block gear'}
        onAdd={(id) => set([...new Set([...blocked, id])])}
      />
    </div>
  );
};
