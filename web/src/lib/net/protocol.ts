// Messages between the host (who runs the engine) and guests (who send moves and render views).

import type { Action, Difficulty, GameEvent, GameView, PlayerId, RoundResult } from '../engine/types';

export interface LobbySeat {
	name: string;
	bot: Difficulty | null;
	host?: boolean;
	online: boolean;
	/** The guest device that owns this seat; absent for the host and bots. */
	client?: string;
}

export type ToHost =
	| { t: 'hello'; client: string; name: string }
	| { t: 'act'; action: Action };

export type ToGuest =
	| { t: 'lobby'; seats: LobbySeat[] }
	| {
			t: 'sync';
			seat: PlayerId;
			view: GameView;
			log: string[];
			history: RoundResult[];
			/** Whether each seat's device is connected. */
			connected: boolean[];
			hostName: string;
	  }
	| { t: 'update'; view: GameView; events: GameEvent[]; connected: boolean[] }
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
