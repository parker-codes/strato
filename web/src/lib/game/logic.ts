import type { CellView, GameView, PlayerId, RoundResult } from '../engine/types';

export function faceUpCount(grid: CellView[][]): number {
	return grid.flat().filter((c) => c.kind === 'revealed').length;
}

export function hiddenCount(grid: CellView[][]): number {
	return grid.flat().filter((c) => c.kind === 'hidden').length;
}

/** Whose grid fills the bottom of the screen: the player acting now, in pass-and-play. */
export function focusPlayer(view: GameView): PlayerId | null {
	switch (view.phase.phase) {
		case 'turn':
			return view.phase.player;
		case 'flip_to_start': {
			const waiting = view.players.find((p) => faceUpCount(p.grid) < 2);
			return waiting ? waiting.id : null;
		}
		default:
			return null;
	}
}

/** Seats ordered by total, lowest (best) first; ties keep seat order. */
export function standings(view: GameView): { id: PlayerId; name: string; total: number }[] {
	return view.players
		.map((p) => ({ id: p.id, name: p.name, total: p.total }))
		.sort((a, b) => a.total - b.total || a.id - b.id);
}

/** Everyone with the lowest score this round. */
export function roundLeaders(result: RoundResult): PlayerId[] {
	const best = Math.min(...result.scored);
	return result.scored.flatMap((s, i) => (s === best ? [i] : []));
}

export function joinNames(names: string[]): string {
	if (names.length <= 1) return names[0] ?? '';
	return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export const AVATAR_COLORS = [
	'#38BDF8',
	'#7C83F7',
	'#F87160',
	'#4ADE80',
	'#FBBF24',
	'#F472B6',
	'#A3E635',
	'#C4B5FD'
];

export function avatarColor(id: PlayerId): string {
	return AVATAR_COLORS[id % AVATAR_COLORS.length];
}

export type Tone = 'neg' | 'zero' | 'low' | 'mid' | 'high';

export function tone(value: number): Tone {
	if (value < 0) return 'neg';
	if (value === 0) return 'zero';
	if (value <= 4) return 'low';
	if (value <= 8) return 'mid';
	return 'high';
}


/** 1 → "1st", 2 → "2nd", 11 → "11th". */
export function ordinal(n: number): string {
	const tens = n % 100;
	const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
	return `${n}${suffix}`;
}

/** Deal animation timing, shared by the table (which plays it) and the store (which waits for it). */
export const DEAL = { shuffle: 1300, fly: 420 };

/** Gap between cards so a big table deals in about the same time as a small one. */
export function dealGap(players: number): number {
	return Math.min(45, 1500 / (12 * players));
}

export function dealDuration(players: number): number {
	return DEAL.shuffle + 12 * players * dealGap(players) + DEAL.fly + 100;
}

export interface TableLayout {
	/** Every opponent's grid is on screen; otherwise opponents are avatars and the big grid follows the turn. */
	all: boolean;
	/** Card width in the big grid. */
	cw: number;
	/** Card width in opponents' grids (0 when they're avatars). */
	ow: number;
}

// Heights (px) the table spends on everything but cards; measured from the layout in Table.svelte.
// Safe-area insets come on top of these: Table.svelte subtracts them from the height it passes in.
const NARROW_CHROME = 272; // header, pile labels, buttons, prompt, grid gaps and footer (measures 265)
const WIDE_CHROME = 225; // the same with piles and buttons side by side (measures 201)
const AVATAR_ROW = 88;
/** The table's own top + bottom padding without safe areas, as set in Table.svelte (narrow, wide). */
export const tablePadding = (vw: number) => (vw >= 700 ? 32 : 26);
const OPP_ROW_EXTRA = 60; // an opponent grid's name line, padding and gaps
const MIN_OW = 22; // smallest opponent card whose number still reads
const MIN_OW_PHONE = 28; // a phone row of several small grids needs bigger cards to read
const OPP_MIN_WIDTH = 150; // an opponent panel narrower than this can't show a name and score
const KEEP = 0.85; // showing everyone may shrink your own cards by at most this much

/**
 * Whether every grid fits, and the card sizes either way. Opponent grids only appear when they
 * can be read and your own cards stay close to the size they'd be with avatars.
 */
export function tableLayout(vw: number, vh: number, players: number): TableLayout {
	const wide = vw >= 700;
	const chrome = wide ? WIDE_CHROME : NARROW_CHROME;
	// Rows of card height the big grid and the hand take up, in units of card width.
	const rows = wide ? 5.5 : 5.6;
	const widthCap = wide ? Math.min((vw - 64) / 5, 120) : Math.min((vw - 56) / 4, 112);
	const size = (row: number) => Math.max(28, Math.min((vh - chrome - row) / rows, widthCap));

	const single = size(AVATAR_ROW);
	const opponents = players - 1;
	const byWidth = Math.min(36, (vw - 64 - (opponents - 1) * 12) / opponents / 4.9);
	const byHeight = (vh - chrome - KEEP * single * rows - OPP_ROW_EXTRA) / 4.2;
	const ow = Math.min(byWidth, byHeight);
	const rowWidth = opponents * Math.max(ow * 4 + 34, OPP_MIN_WIDTH) + (opponents - 1) * 12;
	const minOw = wide || opponents === 1 ? MIN_OW : MIN_OW_PHONE;
	if (opponents < 1 || ow < minOw || rowWidth > vw - 48) return { all: false, cw: single, ow: 0 };
	return { all: true, cw: size(ow * 4.2 + OPP_ROW_EXTRA), ow };
}
