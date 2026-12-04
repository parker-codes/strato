// The last few finished games, kept on this device so they can be replayed later.

import type { Difficulty, GameView, PlayerId, RoundResult } from '../engine/types';
import { checksum, type TalkLine } from '../net/protocol';

/** How many finished games to keep, daily deals included. */
export const KEEP = 10;

export interface ArchivedGame {
	/** The same for a game on every device and every save: a hash of its first deal. */
	id: string;
	/** When it finished (ms since 1970). */
	at: number;
	/** The engine's save of the finished game, move log included. */
	save: string;
	history: RoundResult[];
	names: string[];
	bots: (Difficulty | null)[];
	totals: number[];
	winners: PlayerId[];
	rounds: number;
	/** Seats played on this device; their view is the one the replay shows. */
	mine: PlayerId[];
	daily: string | null;
	online: boolean;
	/** Chat and reactions, each stamped with the move it came after. Missing from games kept before chat. */
	lines?: TalkLine[];
}

/** The same for a game on every device and every save (a hash of its first deal), or null without a move log. */
export function gameId(save: string): string | null {
	try {
		const start = (JSON.parse(save) as { record?: { start?: unknown } }).record?.start;
		return start ? checksum(JSON.stringify(start)) : null;
	} catch {
		return null;
	}
}

/** The archive entry for a finished game, or null when its save kept no move log. */
export function archiveEntry(
	save: string,
	view: GameView,
	history: RoundResult[],
	mine: PlayerId[],
	daily: string | null,
	online: boolean,
	lines: TalkLine[] = [],
	at = Date.now()
): ArchivedGame | null {
	const id = gameId(save);
	if (!id) return null;
	// Plain copies: IndexedDB can't store the live (proxied) state these may come from.
	const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));
	return {
		id,
		at,
		save,
		history: plain(history),
		names: view.players.map((p) => p.name),
		bots: view.players.map((p) => p.bot),
		totals: view.players.map((p) => p.total),
		winners: [...view.winners],
		rounds: view.round,
		mine: [...mine],
		daily,
		online,
		// Only lines stamped with their move can be placed in a replay.
		lines: plain(lines.filter((l) => l.frame !== undefined))
	};
}

/** Newest first, at most `keep`; a game saved twice keeps its newest copy. */
export function newest(games: ArchivedGame[], keep = KEEP): ArchivedGame[] {
	const seen = new Set<string>();
	return [...games]
		.sort((a, b) => b.at - a.at)
		.filter((g) => !seen.has(g.id) && seen.add(g.id))
		.slice(0, keep);
}

/** Entries from storage may be old or damaged; keep the usable ones. */
export function isArchivedGame(g: unknown): g is ArchivedGame {
	const x = g as Partial<ArchivedGame> | null;
	return (
		!!x &&
		typeof x === 'object' &&
		typeof x.id === 'string' &&
		typeof x.at === 'number' &&
		typeof x.save === 'string' &&
		Array.isArray(x.names) &&
		Array.isArray(x.bots) &&
		Array.isArray(x.totals) &&
		Array.isArray(x.winners) &&
		Array.isArray(x.mine) &&
		Array.isArray(x.history) &&
		// Bad lines are skipped when played, never a reason to drop the game.
		(x.lines === undefined || Array.isArray(x.lines))
	);
}

// ---- IndexedDB; every call quietly does nothing where storage isn't available (private mode, tests) ----

const DB = 'strato';
const STORE = 'games';

function open(name: string): Promise<IDBDatabase | null> {
	return new Promise((resolve) => {
		if (typeof indexedDB === 'undefined') return resolve(null);
		try {
			const req = indexedDB.open(name, 1);
			req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
			req.onsuccess = () => resolve(req.result);
			req.onerror = () => resolve(null);
			req.onblocked = () => resolve(null);
		} catch {
			resolve(null);
		}
	});
}

function done(tx: IDBTransaction): Promise<boolean> {
	return new Promise((resolve) => {
		tx.oncomplete = () => resolve(true);
		tx.onerror = () => resolve(false);
		tx.onabort = () => resolve(false);
	});
}

/** `profile` keeps development tabs that act as separate devices apart. */
export async function listGames(profile = ''): Promise<ArchivedGame[]> {
	const db = await open(DB + profile);
	if (!db) return [];
	try {
		const tx = db.transaction(STORE, 'readonly');
		const req = tx.objectStore(STORE).getAll();
		const ok = await done(tx);
		return ok ? newest((req.result as unknown[]).filter(isArchivedGame)) : [];
	} catch {
		return [];
	} finally {
		db.close();
	}
}

/** Saves a finished game and drops all but the newest `KEEP`. Returns what's kept. */
export async function archiveGame(entry: ArchivedGame, profile = ''): Promise<ArchivedGame[]> {
	const db = await open(DB + profile);
	if (!db) return [];
	try {
		const tx = db.transaction(STORE, 'readwrite');
		const store = tx.objectStore(STORE);
		store.put(entry);
		const all = store.getAll();
		all.onsuccess = () => {
			const keep = new Set(newest((all.result as unknown[]).filter(isArchivedGame)).map((g) => g.id));
			for (const g of all.result as { id?: unknown }[]) {
				if (typeof g?.id !== 'string' || !keep.has(g.id)) store.delete(g?.id as IDBValidKey);
			}
		};
		if (!(await done(tx))) console.warn("Couldn't keep this game for replays", tx.error);
	} catch (e) {
		// Storage full or refused: the game just isn't kept.
		console.warn("Couldn't keep this game for replays", e);
	} finally {
		db.close();
	}
	return listGames(profile);
}
