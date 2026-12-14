import { itemById } from '../engine/items';
import { equipmentImage, wikiLink } from '../lib/format';
import { useHoverTip } from './hover-tip';

export const ItemIcon = ({ id, size = 28, tabIndex }: { id: number; size?: number; tabIndex?: number }) => {
  const item = itemById(id);
  const tip = useHoverTip(item?.name ?? '');
  if (!item) return null;
  return (
    <a className="item-icon" href={wikiLink(item.name)} target="_blank" rel="noreferrer" tabIndex={tabIndex} {...tip.bind}>
      <img src={equipmentImage(item.image)} alt={item.name} width={size} height={size} loading="lazy" />
      {tip.node}
    </a>
  );
};
