import { describe, expect, it } from 'vitest';
import type { RoundResult } from '../engine/types';
import { summaryRows, summarySubtitle, summaryTitle, type Summary } from './share';

const round = (n: number, scored: number[], extra: Partial<RoundResult> = {}): RoundResult => ({
	round: n,
	raw: scored,
	scored,
	finisher: null,
	doubled: false,
	totals: scored,
	...extra
});

const game = (over: Partial<Summary> = {}): Summary => ({
	names: ['Ana', 'Ben', 'Cy'],
	totals: [40, 22, 40],
	winners: [1],
	history: [round(1, [10, 12, 20]), round(2, [30, 10, 20], { finisher: 0, doubled: true, raw: [15, 10, 20] })],
	endedEarly: false,
	daily: null,
	at: new Date('2026-12-04T12:00').getTime(),
	...over
});

describe('share picture', () => {
	it('lists players best total first, ties in seat order, marking a doubled round', () => {
		const rows = summaryRows(game());
		expect(rows.map((r) => r.name)).toEqual(['Ben', 'Ana', 'Cy']);
		expect(rows[0].win).toBe(true);
		expect(rows[1].rounds).toEqual([
			{ scored: 10, raw: null },
			{ scored: 30, raw: 15 }
		]);
	});

	it('names the winner, a tie, or everyone', () => {
		expect(summaryTitle(game())).toBe('Ben wins!');
		expect(summaryTitle(game({ winners: [0, 2] }))).toBe('Ana and Cy tie!');
		expect(summaryTitle(game({ winners: [0, 1, 2] }))).toBe('Everyone ties!');
	});

	it('says how many rounds, and whether it ended early', () => {
		expect(summarySubtitle(game())).toMatch(/2 rounds$/);
		expect(summarySubtitle(game({ endedEarly: true, history: [round(1, [1, 2, 3])] }))).toMatch(/1 round · ended early$/);
		expect(summarySubtitle(game({ daily: '2026-11-30' }))).toMatch(/^Daily · /);
	});
});
