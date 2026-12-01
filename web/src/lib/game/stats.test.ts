import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, type GameView, type RoundResult } from '../engine/types';
import {
	EMPTY_STATS,
	cleanStats,
	dailySeed,
	dailyStreak,
	recordClear,
	recordDaily,
	recordMatch,
	recordRound
} from './stats';

function view(winners: number[], bots: (null | 'novice' | 'master')[] = [null, 'master']): GameView {
	return {
		round: 1,
		phase: { phase: 'match_over' },
		players: bots.map((bot, id) => ({
			id,
			name: id === 0 ? 'Parker' : `Bot ${id}`,
			grid: [],
			visible_score: 0,
			total: 0,
			bot
		})),
		deck_size: 0,
		discard_top: null,
		discard_size: 0,
		finisher: null,
		last_round: null,
		winners,
		ended_early: false,
		rules: DEFAULT_RULES
	};
}

const round = (scored: number[]): RoundResult => ({
	round: 1,
	raw: scored,
	scored,
	finisher: 0,
	doubled: false,
	totals: scored
});

describe('stats', () => {
	it('counts wins, streaks and bots beaten for humans only', () => {
		let s = recordMatch(EMPTY_STATS, view([0]));
		s = recordMatch(s, view([0]));
		s = recordMatch(s, view([1]));
		s = recordMatch(s, view([0], [null, 'novice']));
		const p = s.players['parker'];
		expect(p).toMatchObject({ played: 4, wins: 3, streak: 1, bestStreak: 2 });
		expect(p.beat).toEqual({ novice: 1, intermediate: 0, master: 2 });
		expect(Object.keys(s.players)).toEqual(['parker']);
	});

	it('tracks rounds, the best round and column clears', () => {
		let s = recordRound(EMPTY_STATS, view([]), round([14, 30]));
		s = recordRound(s, view([]), round([-3, 20]));
		s = recordClear(s, view([]), 0);
		s = recordClear(s, view([]), 1);
		expect(s.players['parker']).toMatchObject({ rounds: 2, bestRound: -3, columnsCleared: 1 });
	});

	it('online, keeps only the seats played on this device', () => {
		const two = view([], [null, null]);
		let s = recordRound(EMPTY_STATS, two, round([14, 30]), [1]);
		s = recordClear(s, two, 0, [1]);
		s = recordClear(s, two, 1, [1]);
		expect(Object.keys(s.players)).toEqual(['bot 1']);
		expect(recordRound(EMPTY_STATS, two, round([14, 30]), [])).toEqual(EMPTY_STATS);
	});

	it('keeps only the first daily result and counts consecutive days', () => {
		let s = recordDaily(EMPTY_STATS, '2026-11-28', { score: 20, won: false });
		s = recordDaily(s, '2026-11-29', { score: 9, won: true });
		s = recordDaily(s, '2026-11-29', { score: 1, won: true });
		expect(s.daily['2026-11-29'].score).toBe(9);
		expect(dailyStreak(s, '2026-11-29')).toBe(2);
		expect(dailyStreak(s, '2026-11-30')).toBe(2); // today not played yet: streak still alive
		expect(dailyStreak(s, '2026-12-01')).toBe(0);
	});

	it('gives every device the same seed for a date', () => {
		expect(dailySeed('2026-11-30')).toBe(dailySeed('2026-11-30'));
		expect(dailySeed('2026-11-30')).not.toBe(dailySeed('2026-12-01'));
		expect(dailySeed('2026-11-30')).toBeLessThan(2 ** 32);
	});

	it('survives damaged storage', () => {
		expect(cleanStats(null)).toEqual(EMPTY_STATS);
		const s = cleanStats({ players: { x: { played: 'lots', wins: 2 } }, daily: { nope: {}, '2026-01-02': { score: 5 } } });
		expect(s.players['x']).toMatchObject({ played: 0, wins: 2, beat: { novice: 0, intermediate: 0, master: 0 } });
		expect(s.daily).toEqual({ '2026-01-02': { score: 5, won: false } });
	});
});
