import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { focusPlayer } from '../game/logic';
import { DEFAULT_RULES, Engine, isEngineError, loadEngine, type GameView } from './index';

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
});
