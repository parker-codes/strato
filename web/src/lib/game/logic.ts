import type { CellView, GameEvent, GameView, PlayerId, ReplayStep, RoundResult } from '../engine/types';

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

/**
 * The verb form to follow `names`: plural for several people, and for "You" (the daily deal's name
 * for someone who hasn't saved one), so it reads "You win!" rather than "You wins!".
 */
export function verbFor(names: string[], singular: string, plural: string): string {
	const you = names.length === 1 && names[0].trim().toLowerCase() === 'you';
	return names.length > 1 || you ? plural : singular;
}

/** "Parker wins", "You win", "Parker and Mira win". */
export function namesWith(names: string[], singular: string, plural: string): string {
	return `${joinNames(names)} ${verbFor(names, singular, plural)}`;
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

/**
 * The same layout with `reserve` px less height, as a replay's seek bar takes. Keeps the game's choice
 * of showing every grid, so a replay looks as the game did, and shrinks the cards to make room.
 */
export function shrinkLayout(layout: TableLayout, vw: number, vh: number, reserve: number): TableLayout {
	if (reserve <= 0) return layout;
	const chrome = (vw >= 700 ? WIDE_CHROME : NARROW_CHROME) + (layout.all ? OPP_ROW_EXTRA : AVATAR_ROW);
	const scale = Math.min(1, Math.max(0.5, (vh - reserve - chrome) / Math.max(1, vh - chrome)));
	return { all: layout.all, cw: layout.cw * scale, ow: layout.ow * scale };
}

/** One line saying what a replayed move did. `before` is the table just before it. */
export function narrate(step: ReplayStep, before: GameView): string {
	const name = (id: PlayerId) => before.players[id]?.name ?? `Player ${id + 1}`;
	const find = <T extends GameEvent['type']>(type: T) =>
		step.events.find((e): e is Extract<GameEvent, { type: T }> => e.type === type);
	const who = name(step.player);
	let line = '';
	switch (step.action.type) {
		case 'flip_to_start':
			line = `${who} flipped a ${find('card_flipped')?.value ?? '?'}`;
			break;
		case 'draw_from_deck':
			line = `${who} drew a ${find('drew_from_deck')?.value ?? '?'}`;
			break;
		case 'take_discard':
			line = `${who} took the ${find('took_discard')?.value ?? '?'}`;
			break;
		case 'swap': {
			const e = find('swapped');
			const wasHidden = e && before.players[e.player]?.grid[e.row]?.[e.col]?.kind === 'hidden';
			line = e ? `${who} swapped the ${e.placed} for ${wasHidden ? 'a hidden' : 'a'} ${e.discarded}` : `${who} swapped`;
			break;
		}
		case 'discard_and_flip':
			line = `${who} discarded the ${find('discarded_held')?.value ?? '?'}, flipped a ${find('card_flipped')?.value ?? '?'}`;
			break;
		case 'start_next_round':
			line = `Round ${find('round_started')?.round ?? before.round + 1} dealt`;
			break;
		case 'end_match':
			line = before.phase.phase === 'round_over' ? 'Final scores' : 'Game ended early';
			break;
	}
	const cleared = find('column_cleared');
	if (cleared) line += ` · cleared ${cleared.value}s`;
	const first = find('first_player_chosen');
	if (first) line += ` · ${namesWith([name(first.player)], 'goes', 'go')} first`;
	if (find('last_round_started')) line += ' · last round';
	const ended = find('round_ended');
	if (ended && step.action.type !== 'end_match') line += ` · round ${ended.result.round} over`;
	const won = find('match_ended');
	if (won && won.winners.length) line += ` · ${namesWith(won.winners.map(name), 'wins', 'win')}`;
	return line;
}
