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
export const DEAL = { shuffle: 750, fly: 420 };

/** Gap between cards so a big table deals in about the same time as a small one. */
export function dealGap(players: number): number {
	return Math.min(45, 1500 / (12 * players));
}

export function dealDuration(players: number): number {
	return DEAL.shuffle + 12 * players * dealGap(players) + DEAL.fly + 100;
}
