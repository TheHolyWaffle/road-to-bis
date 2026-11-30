import type { Slot } from '../engine/types';

export const SLOT_NAMES: Record<Slot, string> = {
  head: 'Head', cape: 'Cape', neck: 'Neck', ammo: 'Ammo', weapon: 'Weapon', body: 'Body',
  shield: 'Shield', legs: 'Legs', hands: 'Hands', feet: 'Feet', ring: 'Ring',
};

/** Formats gp like an in-game item stack, including its colour band. */
export const formatGp = (gp: number): { text: string; band: 'low' | 'k' | 'm' } => {
  if (gp >= 10_000_000) return { text: `${(gp / 1e6).toFixed(gp >= 1e9 ? 0 : 1).replace(/\.0$/, '')}M`, band: 'm' };
  if (gp >= 100_000) return { text: `${Math.round(gp / 1e3)}K`, band: 'k' };
  return { text: gp.toLocaleString('en-GB'), band: 'low' };
};

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const MINUTE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** e.g. 30 Nov 2026 */
export const formatDay = (date: Date | string | number) => DAY.format(new Date(date));
/** e.g. 30 Nov, 08:35 */
export const formatMinute = (date: Date | string | number) => MINUTE.format(new Date(date));

export const equipmentImage = (image: string) => `https://tools.runescape.wiki/osrs-dps/cdn/equipment/${encodeURIComponent(image)}`;
export const monsterImage = (image: string) => `https://tools.runescape.wiki/osrs-dps/cdn/monsters/${encodeURIComponent(image)}`;
const wikiTitle = (s: string) => encodeURIComponent(s.replaceAll(' ', '_'));
/** A wiki page, optionally at the anchor of one version's infobox tab (e.g. Vorkath#Post-quest). */
export const wikiLink = (name: string, version?: string) => `https://oldschool.runescape.wiki/w/${wikiTitle(name)}${version ? `#${encodeURI(version.replaceAll(' ', '_'))}` : ''}`;

export const plural = (count: number, word: string) => `${count.toLocaleString('en-GB')} ${word}${count === 1 ? '' : 's'}`;

export const formatDps = (dps: number) => dps.toFixed(2);


export const formatPercent = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;

/** A kill time, e.g. "48.2s" or "2m 05s". */
export const formatSeconds = (s: number) => {
  if (!Number.isFinite(s)) return '–';
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${String(Math.round(s - m * 60)).padStart(2, '0')}s`;
};
