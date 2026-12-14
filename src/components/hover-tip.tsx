import { type MouseEvent, useEffect, useState } from 'react';

/** `hide` must only reset state, since the listener keeps the one from when `open` turned true. */
export const useHideOnScroll = (open: boolean, hide: () => void) => {
  useEffect(() => {
    if (!open) return undefined;
    window.addEventListener('scroll', hide, true);
    return () => window.removeEventListener('scroll', hide, true);
  }, [open]);
};

/** A label above the hovered element that shows at once, unlike the delayed native title. */
export const useHoverTip = (text: string) => {
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const hide = () => setPos(null);
  useHideOnScroll(pos !== null, hide);

  const bind = {
    onMouseEnter: (e: MouseEvent<HTMLElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      setPos({ left: r.left + r.width / 2, top: r.top });
    },
    onMouseLeave: hide,
    onPointerDown: hide,
  };
  const node = pos && <span role="tooltip" className="hover-tip" style={pos}>{text}</span>;
  return { bind, node };
};
