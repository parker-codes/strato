// Messages between the host (who runs the engine) and guests (who send moves and render views).
// Any device can become the host if the current one disappears; `epoch` counts those handovers.

import type { Action, Difficulty, GameView, PlayerId, RoundResult } from '../engine/types';

export interface LobbySeat {
	name: string;
	/** The seat's own bot level, or null for a person. */
	bot: Difficulty | null;
	host?: boolean;
	online: boolean;
	/** Fingerprint of the owning device's public key. Safe to share; only that device can sign for it. */
	key?: string;
	/** A bot is playing for this person while they're away. */
	standIn?: boolean;
	/** A person playing on the host's own device, passing it round like pass-and-play. */
	local?: boolean;
	/** Watching the last game's replay rather than at the table. */
	watching?: boolean;
}

/** The quick reactions, in picker order. Anything else is dropped. */
export const REACTIONS = ['😂', '😭', '😁', '😢', '😱'] as const;
export type Reaction = (typeof REACTIONS)[number];

/** The host's table-talk switches. */
export interface Talk {
	chat: boolean;
	reactions: boolean;
}

export const TALK_ON: Talk = { chat: true, reactions: true };

/** Longest chat message, in characters as people see them. */
export const MAX_CHAT = 140;

/** A chat message or reaction, stamped by the host with who sent it and where it falls among the moves. */
export interface TalkLine {
	id: number;
	seat: PlayerId;
	/** The round it was sent in, and how many move-log lines that round had by then. */
	round: number;
	at: number;
	/** Moves applied when it was sent, so a replay shows it at the right moment. Missing from older hosts. */
	frame?: number;
	text?: string;
	emoji?: Reaction;
}

export type ToHost =
	/** Signs the host's one-time challenge, proving the device holds the key for its seat. */
	| { t: 'hello'; pub: JsonWebKey; sig: string; name: string }
	| { t: 'act'; action: Action }
	/** The guest opened or closed a replay, so the table can show they're not ready yet. */
	| { t: 'watching'; on: boolean }
	/** The guest missed a step or its copy of the game drifted; it wants the whole game again. */
	| { t: 'resync' }
	| { t: 'say'; text: string }
	| { t: 'react'; emoji: Reaction };

/** One change to the game, which every device applies to its own copy. */
export type Op =
	| { t: 'act'; player: PlayerId; action: Action }
	/** A bot takes a seat while its person is away, or hands it back (`bot: null`). */
	| { t: 'bot'; player: PlayerId; bot: Difficulty | null };

/** The whole game, sent when a guest joins or rejoins, so it could take over as host. */
interface Shared {
	epoch: number;
	seats: LobbySeat[];
	/** The full engine save. It includes the deck order, the price of letting any device take over. */
	backup: string;
	connected: boolean[];
	/** Missing from hosts running an older version, which means both are on. */
	talk?: Talk;
}

export type ToGuest =
	| {
			t: 'host';
			epoch: number;
			seat: number;
			name: string;
			pub: JsonWebKey;
			/** The host's signature of the room and epoch. */
			sig: string;
			/** A one-time value the guest signs in its hello; sent only to that guest. */
			challenge: string;
	  }
	| { t: 'lobby'; epoch: number; seats: LobbySeat[] }
	| (Shared & {
			t: 'sync';
			/** The number of the last step in `backup`; the next step is `seq + 1`. */
			seq: number;
			seat: PlayerId;
			view: GameView;
			log: string[];
			history: RoundResult[];
			hostName: string;
			/** Recent table talk, so someone rejoining sees what they missed. */
			lines?: TalkLine[];
	  })
	/** `check` is `checksum` of the host's save after the step, so a guest can tell its copy drifted. */
	| { t: 'step'; seq: number; op: Op; check: string }
	/** Seats, connections or the host's table-talk switches changed, but not the game. */
	| { t: 'seats'; seats: LobbySeat[]; connected: boolean[]; talk?: Talk }
	| { t: 'talk'; line: TalkLine }
	| { t: 'nope'; message: string }
	| { t: 'closed' };

export type Message = ToHost | ToGuest;

// No look-alike characters (0/O, 1/I/L), so codes survive being read aloud.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function newRoomCode(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(4));
	return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

export function cleanCode(input: string): string {
	return input
		.toUpperCase()
		.replace(/[^A-Z0-9]/g, '')
		.slice(0, 4);
}

export function isCode(code: string): boolean {
	return code.length === 4 && [...code].every((c) => ALPHABET.includes(c));
}

/** The link that opens the app straight into joining `code`. */
export function inviteLink(code: string): string {
	const url = new URL(location.href);
	url.search = `?join=${code}`;
	url.hash = '';
	return url.toString();
}

/** A seat name not already taken: "Kai", then "Kai 2", "Kai 3", … */
export function uniqueName(name: string, taken: string[]): string {
	const base = name.trim().slice(0, 14) || 'Player';
	if (!taken.includes(base)) return base;
	for (let n = 2; ; n++) if (!taken.includes(`${base} ${n}`)) return `${base} ${n}`;
}

/** Why a guest may not send this move (only the host moves the match along), or null if they may. */
export function hostOnlyReason(action: Action, hostName: string): string | null {
	if (action.type === 'end_match') return `Only ${hostName} can end the game`;
	if (action.type === 'start_next_round') return `Only ${hostName} can deal the next round`;
	return null;
}

/**
 * Who takes over when the host disappears: connected people in seat order, skipping the old host.
 * Each device waits a little longer the further down the list it is, so normally only one steps up.
 */
export function successionRank(seats: LobbySeat[], connected: boolean[], gameSeats: string[], me: string): number {
	const order = gameSeats.length ? gameSeats : seats.map((s) => s.name);
	const candidates = order.filter((name, i) => {
		const seat = seats.find((s) => s.name === name);
		const isOnline = gameSeats.length ? connected[i] : seat?.online;
		// People on the host's device left with it, so they can't take over.
		return seat && !seat.host && !seat.local && seat.bot === null && !seat.standIn && (isOnline || name === me);
	});
	return candidates.indexOf(me);
}

function isKey(k: unknown): k is JsonWebKey {
	const j = k as Record<string, unknown> | null;
	return !!j && typeof j === 'object' && typeof j.x === 'string' && typeof j.y === 'string';
}

const TYPES = new Set(['hello', 'act', 'watching', 'resync', 'say', 'react', 'host', 'lobby', 'sync', 'step', 'seats', 'talk', 'nope', 'closed']);
const LEVELS = new Set(['novice', 'intermediate', 'master']);
const MAX_SEATS = 8;

/** At most 8 seats, each with a unique key, so keyed lists can't be broken by a bad host. */
function okSeats(seats: unknown): boolean {
	if (!Array.isArray(seats) || seats.length > MAX_SEATS) return false;
	const ids = seats.map((s) => (s && typeof s === 'object' ? ((s as LobbySeat).key ?? (s as LobbySeat).name) : null));
	return ids.every((id) => typeof id === 'string') && new Set(ids).size === ids.length;
}

function okPlayers(players: unknown): boolean {
	if (!Array.isArray(players) || players.length > MAX_SEATS) return false;
	return players.every((p, i) => p && typeof p === 'object' && (p as { id?: unknown }).id === i);
}

function isCount(n: unknown): n is number {
	return typeof n === 'number' && Number.isInteger(n) && n >= 0;
}

function isOp(op: unknown): op is Op {
	const o = op as Record<string, unknown> | null;
	if (!o || typeof o !== 'object' || !isCount(o.player) || o.player >= MAX_SEATS) return false;
	if (o.t === 'act') return !!o.action && typeof o.action === 'object';
	return o.t === 'bot' && (o.bot === null || LEVELS.has(o.bot as string));
}

/** FNV-1a of a save, as text: cheap enough to run on every step. */
export function checksum(text: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(36);
}

function okTalk(talk: unknown): boolean {
	if (talk === undefined) return true;
	const t = talk as Record<string, unknown> | null;
	return !!t && typeof t === 'object' && typeof t.chat === 'boolean' && typeof t.reactions === 'boolean';
}

const isReaction = (e: unknown): e is Reaction => typeof e === 'string' && (REACTIONS as readonly string[]).includes(e);

export function isTalkLine(l: unknown): l is TalkLine {
	const x = l as Record<string, unknown> | null;
	if (!x || typeof x !== 'object') return false;
	const ints = [x.id, x.seat, x.round, x.at].every((n) => Number.isInteger(n) && (n as number) >= 0);
	if (!ints || (x.seat as number) >= MAX_SEATS) return false;
	if (x.frame !== undefined && !isCount(x.frame)) return false;
	// Exactly one of a message (already cleaned by the host, so short) or a reaction.
	if (x.text !== undefined) return x.emoji === undefined && typeof x.text === 'string' && x.text.length > 0 && x.text.length <= 1000;
	return isReaction(x.emoji);
}

/** Peers can send anything; only well-formed messages get through to the game. */
export function isMessage(m: unknown): m is Message {
	if (!m || typeof m !== 'object') return false;
	const x = m as Record<string, unknown>;
	if (typeof x.t !== 'string' || !TYPES.has(x.t)) return false;
	switch (x.t) {
		case 'hello':
			return isKey(x.pub) && typeof x.sig === 'string' && typeof x.name === 'string';
		case 'act':
			return !!x.action && typeof x.action === 'object';
		case 'watching':
			return typeof x.on === 'boolean';
		case 'say':
			return typeof x.text === 'string' && x.text.length <= 2000;
		case 'react':
			return isReaction(x.emoji);
		case 'talk':
			return isTalkLine(x.line);
		case 'host':
			return (
				typeof x.epoch === 'number' &&
				typeof x.seat === 'number' &&
				typeof x.name === 'string' &&
				isKey(x.pub) &&
				typeof x.sig === 'string' &&
				typeof x.challenge === 'string'
			);
		case 'lobby':
			return typeof x.epoch === 'number' && okSeats(x.seats);
		case 'sync': {
			const view = x.view as { players?: unknown } | undefined;
			return (
				typeof x.epoch === 'number' &&
				isCount(x.seq) &&
				okSeats(x.seats) &&
				Array.isArray(x.connected) &&
				typeof x.backup === 'string' &&
				!!view &&
				okPlayers(view.players) &&
				isCount(x.seat) &&
				x.seat < (view.players as unknown[]).length &&
				typeof x.hostName === 'string' &&
				okTalk(x.talk) &&
				Array.isArray(x.log) &&
				Array.isArray(x.history) &&
				(x.lines === undefined || (Array.isArray(x.lines) && x.lines.length <= 200))
			);
		}
		case 'step':
			return isCount(x.seq) && typeof x.check === 'string' && isOp(x.op);
		case 'seats':
			return okSeats(x.seats) && Array.isArray(x.connected) && okTalk(x.talk);
		case 'nope':
			return typeof x.message === 'string';
		default:
			return true;
	}
}
