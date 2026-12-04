import { describe, expect, it } from 'vitest';
import type { TalkLine } from '../net/protocol';
import { addBurst, buildFeed, chatRoom, cleanChat, MAX_CHAT_UNITS, RateLimit, speaker, type Burst } from './talk';

describe('cleanChat', () => {
	it('keeps ordinary text and emoji', () => {
		expect(cleanChat('nice one 😂🔥')).toBe('nice one 😂🔥');
	});

	it('makes one trimmed line', () => {
		expect(cleanChat('  a\n\n b\t c  ')).toBe('a b c');
		expect(cleanChat(' \n\t ')).toBe('');
	});

	it('strips direction overrides and invisible characters', () => {
		expect(cleanChat('ab\u202edc\u2066e\u200bf\u0007')).toBe('abdcef');
	});

	it('keeps emoji built with joiners whole', () => {
		const family = '👨\u200d👩\u200d👧';
		expect(cleanChat(family)).toBe(family);
	});

	it('caps stacked accents', () => {
		expect(cleanChat('q\u0301\u0302\u0303\u0304x')).toBe('q\u0301\u0302x');
	});

	it('cuts long messages at 140 visible characters without splitting an emoji', () => {
		expect(Array.from(cleanChat('a'.repeat(300)))).toHaveLength(140);
		const out = cleanChat('👍🏽'.repeat(200));
		expect(out).toBe('👍🏽'.repeat(140));
	});

	it('keeps the joiners and marks real scripts need', () => {
		const persian = 'می\u200cخواهم';
		expect(cleanChat(persian)).toBe(persian);
		expect(cleanChat('a\u200fb\u200ec')).toBe('a\u200fb\u200ec');
	});

	it('stays short enough for guests to accept, cutting only between emoji', () => {
		const family = '👨\u200d👩\u200d👧\u200d👦';
		const out = cleanChat(family.repeat(140));
		expect(out.length).toBeLessThanOrEqual(MAX_CHAT_UNITS);
		expect(out).toBe(family.repeat(Math.floor(MAX_CHAT_UNITS / family.length)));
	});
});

describe('chatRoom', () => {
	it('says how much room is left, or how far over the limit a message is', () => {
		expect(chatRoom('hi')).toBe(138);
		expect(chatRoom('a'.repeat(140))).toBe(0);
		expect(chatRoom(`  ${'a'.repeat(150)}  `)).toBe(-10);
	});

	it('counts long emoji sequences against the size cap too', () => {
		const family = '👨\u200d👩\u200d👧\u200d👦';
		expect(chatRoom(family.repeat(60))).toBe(Math.floor(MAX_CHAT_UNITS / family.length) - 60);
	});
});

describe('RateLimit', () => {
	it('allows a burst, then one per interval, per seat', () => {
		const limit = new RateLimit(3, 1000);
		expect([0, 0, 0, 0].map(() => limit.take(1, 0))).toEqual([true, true, true, false]);
		expect(limit.take(2, 0)).toBe(true);
		expect(limit.take(1, 500)).toBe(false);
		expect(limit.take(1, 1001)).toBe(true);
		expect(limit.take(1, 1002)).toBe(false);
	});
});

describe('addBurst', () => {
	it('keeps up to three per person in the air, then counts', () => {
		let b: Burst[] = [];
		for (let i = 1; i <= 5; i++) b = addBurst(b, 0, '😂', i, i * 10);
		expect(b).toHaveLength(3);
		expect(b[2]).toMatchObject({ id: 5, count: 3 });
		b = addBurst(b, 1, '😭', 6, 60);
		expect(b).toHaveLength(4);
	});

	it('drops finished ones', () => {
		const b = addBurst(addBurst([], 0, '😂', 1, 0), 0, '😁', 2, 5000);
		expect(b.map((x) => x.id)).toEqual([2]);
	});
});

describe('buildFeed', () => {
	const line = (id: number, round: number, at: number, extra: Partial<TalkLine>): TalkLine => ({
		id,
		seat: 0,
		round,
		at,
		...extra
	});

	it('slots talk between the moves it came after', () => {
		const feed = buildFeed(['m0', 'm1'], [line(1, 2, 1, { text: 'hi' }), line(2, 2, 5, { text: 'late' })], 2);
		expect(feed.map((f) => (f.kind === 'move' || f.kind === 'chat' ? f.text : f.kind))).toEqual([
			'round',
			'm0',
			'hi',
			'm1',
			'late'
		]);
	});

	it('shows earlier rounds’ talk under their own headings', () => {
		const feed = buildFeed([], [line(1, 1, 0, { text: 'old' }), line(2, 2, 0, { text: 'new' })], 2);
		expect(feed.map((f) => (f.kind === 'round' ? `R${f.round}` : f.kind === 'chat' ? f.text : f.kind))).toEqual([
			'R1',
			'old',
			'R2',
			'new'
		]);
	});

	it('folds a run of reactions into one row of chips', () => {
		const feed = buildFeed(
			['m0'],
			[
				line(1, 1, 1, { emoji: '😂' }),
				line(2, 1, 1, { emoji: '😂' }),
				line(3, 1, 1, { seat: 1, emoji: '😱' })
			],
			1
		);
		const row = feed.find((f) => f.kind === 'reacts');
		expect(row?.kind === 'reacts' && row.reacts).toEqual([
			{ seat: 0, emoji: '😂', count: 2 },
			{ seat: 1, emoji: '😱', count: 1 }
		]);
	});
});

describe('speaker', () => {
	it('is whoever on this device has the turn, else its first person', () => {
		expect(speaker([0, 2], 2, 0)).toBe(2);
		expect(speaker([0, 2], 1, 0)).toBe(0);
		expect(speaker([3], null, 3)).toBe(3);
		expect(speaker([], 1, null)).toBe(null);
	});
});
