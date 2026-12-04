import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { archiveEntry, newest } from '../game/archive';
import { focusPlayer, narrate } from '../game/logic';
import { checksum } from '../net/protocol';
import { DEFAULT_RULES, Engine, isEngineError, loadEngine, Replay, type GameView } from './index';

beforeAll(async () => {
	const wasm = readFileSync(fileURLToPath(new URL('./pkg/strato_bg.wasm', import.meta.url)));
	await loadEngine(wasm);
});

function create(names: string[], seed = 1, shuffle = false): Engine {
	const engine = Engine.create({ names, bots: [], rules: DEFAULT_RULES, seed, shuffle_seats: shuffle });
	if (isEngineError(engine)) throw new Error(engine.message);
	return engine;
}

/** Small seeded PRNG so the bot's choices vary but replay exactly. */
function rng(seed: number) {
	let a = seed + 0x9e3779b9;
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function cardsInPlay(view: GameView): number {
	const inGrids = view.players.flatMap((p) => p.grid.flat()).filter((c) => c.kind !== 'empty').length;
	const held = view.phase.phase === 'turn' && view.phase.held ? 1 : 0;
	return view.deck_size + view.discard_size + inGrids + held;
}

describe('engine through WebAssembly', () => {
	it('plays whole matches to the end with the moves it offers', () => {
		for (let seed = 0; seed < 12; seed++) {
			const engine = create(['Ana', 'Ben', 'Cy'].slice(0, 2 + (seed % 2)), seed);
			const random = rng(seed);
			let steps = 0;
			while (engine.view().phase.phase !== 'match_over') {
				const view = engine.view();
				expect(cardsInPlay(view)).toBe(150);
				const legal = engine.legalActions();
				expect(legal.length).toBeGreaterThan(0);
				if (view.phase.phase === 'flip_to_start') {
					// The UI only lets the focus player flip.
					expect(legal.some(([p]) => p === focusPlayer(view))).toBe(true);
				}
				const [player, action] = legal[Math.floor(random() * legal.length)];
				const result = engine.apply(player, action);
				expect(result.ok).toBe(true);
				steps++;
				expect(steps).toBeLessThan(50_000);
			}
			const view = engine.view();
			const lowest = Math.min(...view.players.map((p) => p.total));
			expect(view.winners.every((w) => view.players[w].total === lowest)).toBe(true);
			expect(view.ended_early).toBe(false);
		}
	});

	it('reports rule errors with a code and message, and changes nothing', () => {
		const engine = create(['Ana', 'Ben']);
		const before = engine.save();
		const result = engine.apply(0, { type: 'draw_from_deck' });
		expect(result).toEqual({
			ok: false,
			error: { code: 'wrong_phase', message: "That action isn't possible right now." }
		});
		expect(engine.save()).toBe(before);
	});

	it('ends a match early and survives save and load', () => {
		const engine = create(['Ana', 'Ben', 'Cy'], 4);
		for (const [player, action] of engine.legalActions().slice(0, 1)) engine.apply(player, action);
		const restored = Engine.load(engine.save());
		if (isEngineError(restored)) throw new Error(restored.message);
		expect(restored.view()).toEqual(engine.view());
		const result = restored.apply(2, { type: 'end_match' });
		expect(result.ok).toBe(true);
		const view = restored.view();
		expect(view.phase.phase).toBe('match_over');
		expect(view.ended_early).toBe(true);
	});

	it('shuffles seats when asked, keeping everyone', () => {
		const names = ['Ana', 'Ben', 'Cy', 'Dee', 'Eli'];
		const seated = Array.from({ length: 10 }, (_, seed) =>
			create(names, seed, true)
				.view()
				.players.map((p) => p.name)
		);
		for (const order of seated) expect([...order].sort()).toEqual(names);
		expect(seated.some((order) => order.join() !== names.join())).toBe(true);
	});

	it('rejects bad setups with the engine message', () => {
		const engine = Engine.create({
			names: ['Solo'],
			bots: [],
			rules: DEFAULT_RULES,
			seed: 1,
			shuffle_seats: false
		});
		expect(isEngineError(engine) && engine.code).toBe('player_count');
	});

	it('lets bot seats play themselves alongside a human', () => {
		const engine = Engine.create({
			names: ['Ana', 'Nova', 'Kai'],
			bots: [null, 'novice', 'master'],
			rules: DEFAULT_RULES,
			seed: 3,
			shuffle_seats: true
		});
		if (isEngineError(engine)) throw new Error(engine.message);
		const human = engine.view().players.find((p) => p.bot === null)!.id;
		expect(engine.botAction(human, 1)).toBeNull();
		const random = rng(9);
		let steps = 0;
		while (engine.view().phase.phase !== 'match_over' && steps++ < 20_000) {
			if (engine.view().phase.phase === 'round_over') {
				// Dealing the next round is always a human's tap.
				expect(engine.botAction(1, steps)).toBeNull();
				expect(engine.apply(human, { type: 'start_next_round' }).ok).toBe(true);
				continue;
			}
			const legal = engine.legalActions();
			const [actor] = legal[0];
			const action =
				engine.view().players[actor].bot !== null
					? engine.botAction(actor, steps)
					: legal.filter(([p]) => p === actor)[Math.floor(random() * legal.length) % legal.filter(([p]) => p === actor).length][1];
			expect(action).not.toBeNull();
			expect(legal.some(([p, a]) => p === actor && JSON.stringify(a) === JSON.stringify(action))).toBe(true);
			expect(engine.apply(actor, action!).ok).toBe(true);
		}
		expect(engine.view().phase.phase).toBe('match_over');
	});

	it('replays a finished match frame by frame, small enough to keep ten', () => {
		const engine = create(['Ana', 'Ben', 'Cy'], 9);
		const random = rng(9);
		const frames: GameView[] = [engine.view()];
		while (engine.view().phase.phase !== 'match_over') {
			const legal = engine.legalActions();
			const [player, action] = legal[Math.floor(random() * legal.length)];
			expect(engine.apply(player, action).ok).toBe(true);
			frames.push(engine.view());
		}
		const save = engine.save();
		const replay = Replay.load(save);
		if (!(replay instanceof Replay)) throw new Error('no replay');
		expect(replay.length).toBe(frames.length - 1);
		for (const frame of [0, 1, 37, frames.length - 1]) expect(replay.view(frame)).toEqual(frames[frame]);
		expect(replay.rounds.map((f) => replay.view(f).round)).toEqual(
			Array.from({ length: engine.view().round }, (_, i) => i + 1)
		);
		for (let i = 0; i < replay.length; i++) expect(narrate(replay.step(i)!, frames[i])).not.toBe('');
		expect(replay.step(replay.length)).toBeNull();
		// The whole match, log included, stays small: ten fit easily on a phone.
		expect(save.length).toBeLessThan(40_000);
		replay.free();
	});

	it("keeps a guest's copy identical to the host's from moves and bot hand-offs alone", () => {
		const host = create(['Ana', 'Ben', 'Cy'], 4);
		const guest = Engine.load(host.save());
		if (isEngineError(guest)) throw new Error(guest.message);
		const random = rng(4);
		let steps = 0;
		while (host.view().phase.phase !== 'match_over') {
			steps++;
			// Now and then someone drops and a bot stands in, then hands back.
			if (steps % 25 === 0) {
				const bot = steps % 50 === 0 ? null : 'intermediate';
				expect(host.setBot(1, bot).ok).toBe(true);
				expect(guest.setBot(1, bot).ok).toBe(true);
			} else {
				const legal = host.legalActions();
				const [player, action] = legal[Math.floor(random() * legal.length)];
				expect(host.apply(player, action).ok).toBe(true);
				expect(guest.apply(player, action).ok).toBe(true);
			}
			expect(checksum(guest.save())).toBe(checksum(host.save()));
		}
		expect(guest.view()).toEqual(host.view());
		host.free();
		guest.free();
	});

	it('keeps a replay of a game ended early, mid-turn', () => {
		const engine = create(['Ana', 'Ben'], 6);
		const random = rng(6);
		for (let i = 0; i < 30; i++) {
			const legal = engine.legalActions().filter(([, a]) => a.type !== 'end_match');
			const [player, action] = legal[Math.floor(random() * legal.length)];
			expect(engine.apply(player, action).ok).toBe(true);
		}
		const before = engine.view();
		expect(engine.apply(0, { type: 'end_match' }).ok).toBe(true);
		const view = engine.view();
		expect(view.ended_early).toBe(true);
		const entry = archiveEntry(engine.save(), view, [], [0], null, false);
		expect(entry).not.toBeNull();
		const replay = Replay.load(entry!.save);
		if (!(replay instanceof Replay)) throw new Error('no replay');
		expect(replay.length).toBe(31);
		expect(replay.view(replay.length)).toEqual(view);
		expect(narrate(replay.step(30)!, before)).toMatch(/ended early/i);
		replay.free();
	});

	it('says no replay for an old save and refuses a damaged log', () => {
		const engine = create(['Ana', 'Ben']);
		engine.apply(0, { type: 'flip_to_start', row: 0, col: 0 });
		const old = JSON.parse(engine.save());
		delete old.record;
		expect(Replay.load(JSON.stringify(old))).toBeNull();
		const bad = JSON.parse(engine.save());
		bad.record.moves[0] = '1s00';
		expect(isEngineError(Replay.load(JSON.stringify(bad)))).toBe(true);
	});

	it('narrates moves the way the table saw them', () => {
		const engine = create(['Ana', 'Ben']);
		engine.apply(0, { type: 'flip_to_start', row: 0, col: 0 });
		const replay = Replay.load(engine.save()) as Replay;
		expect(narrate(replay.step(0)!, replay.view(0))).toMatch(/^Ana flipped a -?\d+$/);
		replay.free();
	});

	it('archives a finished game once, newest first, keeping ten', () => {
		const engine = create(['Ana', 'Ben'], 2);
		engine.apply(0, { type: 'end_match' });
		const entry = archiveEntry(engine.save(), engine.view(), [], [0, 1], null, false, [], 5);
		expect(entry?.id).toBeTruthy();
		const again = archiveEntry(engine.save(), engine.view(), [], [0, 1], null, false, [], 6);
		expect(again?.id).toBe(entry?.id);
		const others = Array.from({ length: 12 }, (_, i) => ({ ...entry!, id: `g${i}`, at: -i }));
		const kept = newest([entry!, again!, ...others]);
		expect(kept).toHaveLength(10);
		expect(kept.filter((g) => g.id === entry!.id)).toEqual([again]);
		expect(kept[0]).toBe(again);
		const old = JSON.parse(engine.save());
		delete old.record;
		expect(archiveEntry(JSON.stringify(old), engine.view(), [], [0], null, false)).toBeNull();
	});
});
