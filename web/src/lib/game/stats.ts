// Per-device play history: lifetime stats for each human name, plus daily-deal results.
// Pure functions over plain data so they're easy to test; the store handles storage.

import type { Difficulty, GameView, PlayerId, RoundResult } from '../engine/types';

export interface PlayerStats {
	name: string;
	played: number;
	wins: number;
	streak: number;
	bestStreak: number;
	rounds: number;
	/** Lowest single-round score. */
	bestRound: number | null;
	columnsCleared: number;
	/** Matches won that included a bot of this level. */
	beat: Record<Difficulty, number>;
}

export interface DailyResult {
	score: number;
	won: boolean;
}

export interface StatsData {
	v: 1;
	players: Record<string, PlayerStats>;
	/** Keyed by local date, YYYY-MM-DD. Only the first finished attempt each day counts. */
	daily: Record<string, DailyResult>;
}

export const EMPTY_STATS: StatsData = { v: 1, players: {}, daily: {} };

const LEVELS: Difficulty[] = ['novice', 'intermediate', 'master'];

export function statsKey(name: string): string {
	return name.trim().toLowerCase();
}

function fresh(name: string): PlayerStats {
	return {
		name,
		played: 0,
		wins: 0,
		streak: 0,
		bestStreak: 0,
		rounds: 0,
		bestRound: null,
		columnsCleared: 0,
		beat: { novice: 0, intermediate: 0, master: 0 }
	};
}

function update(data: StatsData, name: string, change: (p: PlayerStats) => PlayerStats): StatsData {
	const key = statsKey(name);
	const current = data.players[key] ?? fresh(name);
	return { ...data, players: { ...data.players, [key]: change({ ...current, name }) } };
}

/** Humans whose stats this device keeps: everyone in pass-and-play, just `only` in an online game. */
function humans(view: GameView, only?: PlayerId | null): { id: PlayerId; name: string }[] {
	return view.players
		.filter((p) => p.bot === null && (only === undefined || only === null || p.id === only))
		.map((p) => ({ id: p.id, name: p.name }));
}

export function recordRound(
	data: StatsData,
	view: GameView,
	result: RoundResult,
	only?: PlayerId | null
): StatsData {
	return humans(view, only).reduce((acc, h) => {
		const score = result.scored[h.id];
		return update(acc, h.name, (p) => ({
			...p,
			rounds: p.rounds + 1,
			bestRound: p.bestRound === null ? score : Math.min(p.bestRound, score)
		}));
	}, data);
}

export function recordClear(
	data: StatsData,
	view: GameView,
	player: PlayerId,
	only?: PlayerId | null
): StatsData {
	const p = view.players[player];
	if (!p || p.bot !== null || (only !== undefined && only !== null && only !== player)) return data;
	return update(data, p.name, (s) => ({ ...s, columnsCleared: s.columnsCleared + 1 }));
}

export function recordMatch(data: StatsData, view: GameView, only?: PlayerId | null): StatsData {
	const levels = LEVELS.filter((l) => view.players.some((p) => p.bot === l));
	return humans(view, only).reduce((acc, h) => {
		const won = view.winners.includes(h.id);
		return update(acc, h.name, (p) => {
			const streak = won ? p.streak + 1 : 0;
			const beat = { ...p.beat };
			if (won) for (const l of levels) beat[l] += 1;
			return {
				...p,
				played: p.played + 1,
				wins: p.wins + (won ? 1 : 0),
				streak,
				bestStreak: Math.max(p.bestStreak, streak),
				beat
			};
		});
	}, data);
}

export function recordDaily(data: StatsData, date: string, result: DailyResult): StatsData {
	if (data.daily[date]) return data;
	return { ...data, daily: { ...data.daily, [date]: result } };
}

/** Days in a row with a daily deal played, counting back from today (or yesterday, if today isn't done yet). */
export function dailyStreak(data: StatsData, today: string): number {
	let day = new Date(`${today}T12:00:00`);
	if (!data.daily[dateKey(day)]) day = addDays(day, -1);
	let streak = 0;
	while (data.daily[dateKey(day)]) {
		streak += 1;
		day = addDays(day, -1);
	}
	return streak;
}

function addDays(d: Date, n: number): Date {
	const next = new Date(d);
	next.setDate(next.getDate() + n);
	return next;
}

/** Local calendar date as YYYY-MM-DD. */
export function dateKey(d: Date = new Date()): string {
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The same 32-bit seed for a date on every device (FNV-1a). */
export function dailySeed(date: string): number {
	let h = 0x811c9dc5;
	for (const ch of `strato-daily-${date}`) {
		h ^= ch.charCodeAt(0);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

/** Stored stats may be old, partial or hand-edited; keep what's usable. */
export function cleanStats(raw: unknown): StatsData {
	if (!raw || typeof raw !== 'object') return EMPTY_STATS;
	const r = raw as Partial<StatsData>;
	const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
	const players: Record<string, PlayerStats> = {};
	for (const [key, value] of Object.entries(r.players ?? {})) {
		if (!value || typeof value !== 'object') continue;
		const p = value as Partial<PlayerStats>;
		const base = fresh(typeof p.name === 'string' ? p.name : key);
		players[key] = {
			...base,
			played: num(p.played),
			wins: num(p.wins),
			streak: num(p.streak),
			bestStreak: num(p.bestStreak),
			rounds: num(p.rounds),
			bestRound: typeof p.bestRound === 'number' ? p.bestRound : null,
			columnsCleared: num(p.columnsCleared),
			beat: {
				novice: num(p.beat?.novice),
				intermediate: num(p.beat?.intermediate),
				master: num(p.beat?.master)
			}
		};
	}
	const daily: Record<string, DailyResult> = {};
	for (const [date, value] of Object.entries(r.daily ?? {})) {
		if (/^\d{4}-\d{2}-\d{2}$/.test(date) && value && typeof value === 'object') {
			const d = value as Partial<DailyResult>;
			daily[date] = { score: num(d.score), won: d.won === true };
		}
	}
	return { v: 1, players, daily };
}
