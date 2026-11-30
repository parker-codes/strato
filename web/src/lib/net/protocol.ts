// Messages between the host (who runs the engine) and guests (who send moves and render views).
// Any device can become the host if the current one disappears; `epoch` counts those handovers.

import type { Action, Difficulty, GameEvent, GameView, PlayerId, RoundResult } from '../engine/types';

export interface LobbySeat {
	name: string;
	/** The seat's own bot level, or null for a person. */
	bot: Difficulty | null;
	host?: boolean;
	online: boolean;
	/** SHA-256 of the owning device's secret id. Safe to share; the secret itself never leaves that device. */
	key?: string;
	/** A bot is playing for this person while they're away. */
	standIn?: boolean;
}

export type ToHost =
	| { t: 'hello'; client: string; name: string }
	| { t: 'act'; action: Action };

/** Everything a guest needs to take over as host if this one disappears. */
interface Shared {
	epoch: number;
	seats: LobbySeat[];
	/** The full engine save. It includes the deck order, the price of letting any device take over. */
	backup: string;
	connected: boolean[];
}

export type ToGuest =
	| { t: 'host'; epoch: number; seat: number; name: string }
	| { t: 'lobby'; epoch: number; seats: LobbySeat[] }
	| (Shared & {
			t: 'sync';
			seat: PlayerId;
			view: GameView;
			log: string[];
			history: RoundResult[];
			hostName: string;
	  })
	| (Shared & { t: 'update'; view: GameView; events: GameEvent[] })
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

export async function hashKey(secret: string): Promise<string> {
	const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
	return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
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
		return seat && !seat.host && seat.bot === null && !seat.standIn && (isOnline || name === me);
	});
	return candidates.indexOf(me);
}

const TYPES = new Set(['hello', 'act', 'host', 'lobby', 'sync', 'update', 'nope', 'closed']);

/** Peers can send anything; only well-formed messages get through to the game. */
export function isMessage(m: unknown): m is Message {
	if (!m || typeof m !== 'object') return false;
	const x = m as Record<string, unknown>;
	if (typeof x.t !== 'string' || !TYPES.has(x.t)) return false;
	switch (x.t) {
		case 'hello':
			return typeof x.client === 'string' && typeof x.name === 'string';
		case 'act':
			return !!x.action && typeof x.action === 'object';
		case 'host':
			return typeof x.epoch === 'number' && typeof x.seat === 'number' && typeof x.name === 'string';
		case 'lobby':
			return typeof x.epoch === 'number' && Array.isArray(x.seats);
		case 'sync':
		case 'update': {
			const view = x.view as { players?: unknown } | undefined;
			return (
				typeof x.epoch === 'number' &&
				Array.isArray(x.seats) &&
				Array.isArray(x.connected) &&
				typeof x.backup === 'string' &&
				!!view &&
				Array.isArray(view.players) &&
				(x.t === 'update' ? Array.isArray(x.events) : Array.isArray(x.log) && Array.isArray(x.history))
			);
		}
		case 'nope':
			return typeof x.message === 'string';
		default:
			return true;
	}
}
