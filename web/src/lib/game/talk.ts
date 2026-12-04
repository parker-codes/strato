// Table talk: chat messages and quick reactions in online games. Pure helpers, so the store stays about plumbing.

import type { PlayerId } from '../engine/types';
import { MAX_CHAT, type Reaction, type TalkLine } from '../net/protocol';

/** How many recent lines the host sends to someone rejoining. */
export const KEEP_LINES = 120;
/** How many lines a device keeps for the whole game, so its replay has the chat. */
export const KEEP_ALL = 2000;

/** Lines this device already had for a game merged with those just received, oldest first, each once. */
export function mergeLines(had: TalkLine[], got: TalkLine[]): TalkLine[] {
	const ids = new Set(got.map((l) => l.id));
	return [...had.filter((l) => !ids.has(l.id)), ...got].sort((a, b) => a.id - b.id).slice(-KEEP_ALL);
}

// Direction overrides and isolates can flip the rest of a line around. ZWNJ and LRM/RLM stay: real scripts need them.
const INVISIBLE = /[\p{Cc}\u200B\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/gu;
/** Guests reject longer lines, so long emoji sequences can't make the host show what others never see. */
export const MAX_CHAT_UNITS = 600;
// More than two stacked accents on one letter is "zalgo" text that spills over the lines around it.
const STACKED = /(\p{M}{2})\p{M}+/gu;

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter() : null;

/** Characters as people see them: an emoji built from several code points counts once. */
function graphemes(text: string): string[] {
	return segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text);
}

function tidy(raw: string): string {
	return raw
		.slice(0, 2000)
		.normalize('NFC')
		.replace(/\s+/gu, ' ')
		.replace(INVISIBLE, '')
		.replace(STACKED, '$1')
		.trim();
}

/** How many of these characters fit in one message. */
function fitting(chars: string[]): number {
	let units = 0;
	for (let i = 0; i < chars.length; i++) {
		if (i === MAX_CHAT || units + chars[i].length > MAX_CHAT_UNITS) return i;
		units += chars[i].length;
	}
	return chars.length;
}

/** A chat message made safe to show: one line, no invisible tricks, at most MAX_CHAT characters. Empty means drop it. */
export function cleanChat(raw: string): string {
	const chars = graphemes(tidy(raw));
	return chars.slice(0, fitting(chars)).join('').trimEnd();
}

/** Characters a message can still take (positive) or has beyond what fits (negative). */
export function chatRoom(raw: string): number {
	const chars = graphemes(tidy(raw));
	const fits = fitting(chars);
	return fits < chars.length ? fits - chars.length : MAX_CHAT - chars.length;
}

/**
 * Per-seat token buckets: each seat may send `burst` at once, then one more every `every` ms.
 * The host uses these so one player can't flood everyone else.
 */
export class RateLimit {
	private buckets = new Map<PlayerId, { tokens: number; at: number }>();

	constructor(
		private burst: number,
		private every: number
	) {}

	take(seat: PlayerId, now: number): boolean {
		const b = this.buckets.get(seat) ?? { tokens: this.burst, at: now };
		const tokens = Math.min(this.burst, b.tokens + (now - b.at) / this.every);
		if (tokens < 1) {
			this.buckets.set(seat, { tokens, at: now });
			return false;
		}
		this.buckets.set(seat, { tokens: tokens - 1, at: now });
		return true;
	}
}

/** A reaction floating up from someone's avatar. */
export interface Burst {
	id: number;
	seat: PlayerId;
	emoji: Reaction;
	/** Shown as "×3" when the same person keeps tapping. */
	count: number;
	born: number;
}

export const BURST_MS = 1800;
/** Reactions one person can have in the air at once; more fold into the newest as a count. */
export const BURSTS_PER_SEAT = 3;

/** Adds a reaction to those on screen, dropping finished ones and folding a fast fourth into a count. */
export function addBurst(bursts: Burst[], seat: PlayerId, emoji: Reaction, id: number, now: number): Burst[] {
	const live = bursts.filter((b) => now - b.born < BURST_MS);
	const theirs = live.filter((b) => b.seat === seat);
	if (theirs.length >= BURSTS_PER_SEAT) {
		const newest = theirs[theirs.length - 1];
		// A new id restarts its animation so the bigger count pops.
		const bumped = { ...newest, id, emoji, count: newest.count + 1, born: now };
		return [...live.filter((b) => b !== newest), bumped];
	}
	return [...live, { id, seat, emoji, count: 1, born: now }];
}

export type FeedItem =
	| { kind: 'round'; key: string; round: number }
	| { kind: 'move'; key: string; text: string }
	| { kind: 'chat'; key: string; seat: PlayerId; text: string }
	| { kind: 'reacts'; key: string; reacts: { seat: PlayerId; emoji: Reaction; count: number }[] };

/**
 * The Table talk feed: this round's moves with chat and reactions slotted in where they happened,
 * after any talk from earlier rounds. Runs of reactions become one row of chips.
 */
export function buildFeed(log: string[], lines: TalkLine[], round: number): FeedItem[] {
	const items: FeedItem[] = [];
	const push = (item: FeedItem) => {
		const last = items[items.length - 1];
		if (item.kind === 'reacts' && last?.kind === 'reacts') {
			for (const r of item.reacts) {
				const same = last.reacts.find((x) => x.seat === r.seat && x.emoji === r.emoji);
				if (same) same.count += r.count;
				else last.reacts.push(r);
			}
			return;
		}
		items.push(item);
	};
	const talk = (l: TalkLine): FeedItem =>
		l.emoji
			? { kind: 'reacts', key: `r${l.id}`, reacts: [{ seat: l.seat, emoji: l.emoji, count: 1 }] }
			: { kind: 'chat', key: `c${l.id}`, seat: l.seat, text: l.text ?? '' };

	const earlier = lines.filter((l) => l.round < round);
	let shownRound = -1;
	for (const l of earlier) {
		if (l.round !== shownRound) {
			shownRound = l.round;
			items.push({ kind: 'round', key: `round${l.round}`, round: l.round });
		}
		push(talk(l));
	}
	items.push({ kind: 'round', key: `round${round}`, round });
	const now = lines.filter((l) => l.round === round);
	let next = 0;
	for (let i = 0; i <= log.length; i++) {
		while (next < now.length && now[next].at <= i) push(talk(now[next++]));
		if (i < log.length) push({ kind: 'move', key: `m${round}-${i}`, text: log[i] });
	}
	while (next < now.length) push(talk(now[next++]));
	return items;
}

/** Who a device with several people on it speaks as: whoever's turn it is, since they're holding it. */
export function speaker(mine: PlayerId[], turn: PlayerId | null, me: PlayerId | null): PlayerId | null {
	if (turn !== null && mine.includes(turn)) return turn;
	return me !== null && mine.includes(me) ? me : (mine[0] ?? null);
}
