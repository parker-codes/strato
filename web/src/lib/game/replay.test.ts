import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_RULES, Engine, isEngineError, loadEngine } from '../engine';
import type { TalkLine } from '../net/protocol';
import { archiveEntry, isArchivedGame } from './archive';
import { recapHold, ReplayPlayer } from './replay.svelte';
import { buildFeed, mergeLines } from './talk';

beforeAll(async () => {
	const wasm = readFileSync(fileURLToPath(new URL('../engine/pkg/strato_bg.wasm', import.meta.url)));
	await loadEngine(wasm);
});

/** A two-round game between Ana (seat 0, this device) and Ben, with chat stamped as a host would. */
function chattyGame() {
	const engine = Engine.create({ names: ['Ana', 'Ben'], bots: [], rules: DEFAULT_RULES, seed: 3, shuffle_seats: false });
	if (isEngineError(engine)) throw new Error(engine.message);
	const lines: TalkLine[] = [];
	const say = (seat: number, text: string) =>
		lines.push({ id: lines.length + 1, seat, round: engine.view().round, at: 0, frame: engine.moveCount(), text });
	say(1, 'good luck');
	let n = 0;
	let seed = 7;
	const pick = (k: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % k);
	while (engine.view().phase.phase !== 'match_over') {
		if (n > 5000) throw new Error('the game never ended');
		if (engine.view().phase.phase === 'round_over') {
			say(0, 'nice round');
			engine.apply(0, engine.view().round >= 2 ? { type: 'end_match' } : { type: 'start_next_round' });
			continue;
		}
		const legal = engine.legalActions().filter(([, a]) => a.type !== 'end_match');
		const [player, action] = legal[pick(legal.length)];
		expect(engine.apply(player, action).ok).toBe(true);
		if (++n === 5) say(1, 'hmm');
	}
	lines.push({ id: 99, seat: 1, round: 1, at: 0, emoji: '😂' }); // From an older host: no frame.
	const entry = archiveEntry(engine.save(), engine.view(), [], [0], null, true, lines);
	if (!entry) throw new Error('not archived');
	return { entry, lines };
}

describe('chat in replays', () => {
	it('keeps only lines that say which move they came after', () => {
		const { entry, lines } = chattyGame();
		expect(entry.lines?.map((l) => l.id)).toEqual(lines.filter((l) => l.frame !== undefined).map((l) => l.id));
		expect(entry.lines?.[0].text).toBe('good luck');
		expect(entry.lines?.some((l) => l.emoji)).toBe(false);
		expect(isArchivedGame(entry)).toBe(true);
		// A line that no longer validates (say, a reaction since removed) is skipped, never the whole game.
		const damaged = { ...entry, lines: [...entry.lines!, { id: 500, seat: 0, round: 1, at: 0, frame: 0, emoji: '🦖' }] };
		expect(isArchivedGame(damaged)).toBe(true);
		const player = ReplayPlayer.open(damaged as typeof entry)!;
		player.seek(player.last);
		expect(player.lines).toHaveLength(entry.lines!.length);
		player.destroy();
	});

	it('shows each line from the move it came after, in the feed between the right moves', () => {
		const { entry } = chattyGame();
		const player = ReplayPlayer.open(entry)!;
		expect(player.lines.map((l) => l.text)).toEqual(['good luck']);
		player.seek(4);
		expect(player.lines.map((l) => l.text)).toEqual(['good luck']);
		player.seek(5);
		expect(player.lines.map((l) => l.text)).toEqual(['good luck', 'hmm']);
		const feed = buildFeed(player.log, player.lines, player.view.round);
		const kinds = feed.map((f) => (f.kind === 'chat' ? f.text : f.kind));
		expect(kinds).toEqual(['round', 'good luck', 'move', 'move', 'move', 'move', 'move', 'hmm']);
		player.seek(player.last);
		expect(player.lines).toHaveLength(entry.lines!.length);
		expect(player.lines.at(-1)?.text).toBe('nice round');
		player.destroy();
	});

	it("pops up others' chat as playback reaches it, and never twice on a seek", () => {
		const { entry } = chattyGame();
		const player = ReplayPlayer.open(entry)!;
		player.seek(4);
		expect(player.bubbles).toEqual([]);
		player.next();
		expect(player.bubbles.map((b) => b.text)).toEqual(['hmm']);
		expect(player.said).toBe('Ben says: hmm');
		player.seek(5);
		expect(player.bubbles).toEqual([]);
		player.destroy();
	});

	it('merges the chat a rejoining device had with what the host sends, each line once', () => {
		const line = (id: number): TalkLine => ({ id, seat: 0, round: 1, at: 0, text: `l${id}` });
		expect(mergeLines([line(1), line(2), line(3)], [line(3), line(4)]).map((l) => l.id)).toEqual([1, 2, 3, 4]);
		expect(mergeLines([], [line(2), line(1)]).map((l) => l.id)).toEqual([1, 2]);
	});
});

describe('round recaps in replays', () => {
	it('puts up the results when playback reaches the end of a round, until the next move or a seek', () => {
		const { entry } = chattyGame();
		const player = ReplayPlayer.open(entry)!;
		const end = player.rounds[1] - 1;
		player.seek(end - 1);
		expect(player.recap).toBe(false);
		player.next();
		expect(player.view.phase.phase).toBe('round_over');
		expect(player.recap).toBe(true);
		player.closeRecap();
		expect(player.recap).toBe(false);
		expect(player.frame).toBe(end + 1);
		player.seek(end - 1);
		player.next();
		player.seek(0);
		expect(player.recap).toBe(false);
		player.destroy();
	});

	it('keeps the results up for the whole hold while playing, even when the speed changes', () => {
		vi.useFakeTimers();
		try {
			const { entry } = chattyGame();
			const player = ReplayPlayer.open(entry)!;
			player.seek(player.rounds[1] - 2);
			player.play();
			vi.advanceTimersByTime(450);
			expect(player.recap).toBe(true);
			player.cycleSpeed();
			vi.advanceTimersByTime(recapHold(player.speed) - 100);
			expect(player.recap).toBe(true);
			vi.advanceTimersByTime(200);
			expect(player.frame).toBe(player.rounds[1]);
			player.destroy();
		} finally {
			vi.useRealTimers();
		}
	});

	it('holds the results on screen for a few seconds, even at top speed', () => {
		expect(recapHold(1)).toBe(4000);
		expect(recapHold(4)).toBeGreaterThanOrEqual(2500);
	});
});
