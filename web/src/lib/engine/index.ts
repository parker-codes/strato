import init, { WasmGame, WasmReplay } from './pkg/strato.js';
import type { Action, Difficulty, EngineError, GameEvent, GameView, PlayerId, ReplayStep, Setup } from './types';

export * from './types';

let ready: Promise<unknown> | null = null;

/** Loads the WebAssembly module once. Pass bytes when there is no `fetch` (tests). */
export function loadEngine(wasm?: BufferSource): Promise<unknown> {
	ready ??= init(wasm ? { module_or_path: wasm } : undefined).catch((e: unknown) => {
		ready = null; // let a later call retry, e.g. after the network comes back
		throw e;
	});
	return ready;
}

function parseError(thrown: unknown): EngineError {
	if (typeof thrown === 'string') {
		try {
			return JSON.parse(thrown) as EngineError;
		} catch {
			return { code: 'unknown', message: thrown };
		}
	}
	return { code: 'unknown', message: String(thrown) };
}

export type ApplyResult = { ok: true; events: GameEvent[] } | { ok: false; error: EngineError };

/** One match. Call [`loadEngine`] before constructing. */
export class Engine {
	private constructor(private game: WasmGame) {}

	/** Releases the game's WebAssembly memory; the engine can't be used after. */
	free() {
		this.game.free();
	}

	static create(setup: Setup): Engine | EngineError {
		try {
			return new Engine(new WasmGame(JSON.stringify(setup)));
		} catch (e) {
			return parseError(e);
		}
	}

	static load(saved: string): Engine | EngineError {
		try {
			return new Engine(WasmGame.load(saved));
		} catch (e) {
			return parseError(e);
		}
	}

	apply(player: PlayerId, action: Action): ApplyResult {
		try {
			return { ok: true, events: JSON.parse(this.game.apply(player, JSON.stringify(action))) };
		} catch (e) {
			return { ok: false, error: parseError(e) };
		}
	}

	view(): GameView {
		return JSON.parse(this.game.view());
	}

	/** What a bot seat would do now, or null for a human seat or when it has no move. */
	botAction(player: PlayerId, seed: number): Action | null {
		const json = this.game.bot_action(player, seed >>> 0);
		return json ? (JSON.parse(json) as Action) : null;
	}

	/** Hands a seat to a bot, or back to its person with `null`. */
	setBot(player: PlayerId, bot: Difficulty | null): { ok: true } | { ok: false; error: EngineError } {
		try {
			this.game.set_bot(player, JSON.stringify(bot));
			return { ok: true };
		} catch (e) {
			return { ok: false, error: parseError(e) };
		}
	}

	legalActions(): [PlayerId, Action][] {
		return JSON.parse(this.game.legal_actions());
	}

	save(): string {
		return this.game.save();
	}

	/** Moves applied so far: the replay frame showing the table now. */
	moveCount(): number {
		return this.game.move_count();
	}
}

/** A finished game that can be shown at any frame. Frame `k` is the table after `k` moves. */
export class Replay {
	/** The frame where each round's deal is on the table. */
	readonly rounds: number[];
	readonly length: number;

	private constructor(private replay: WasmReplay) {
		this.rounds = JSON.parse(replay.rounds());
		this.length = replay.len();
	}

	/** null when the save kept no move log (games from before replays existed). */
	static load(saved: string): Replay | null | EngineError {
		try {
			const replay = WasmReplay.load(saved);
			return replay ? new Replay(replay) : null;
		} catch (e) {
			return parseError(e);
		}
	}

	view(frame: number): GameView {
		return JSON.parse(this.replay.view_at(frame));
	}

	/** The move from `index` to `index + 1`. */
	step(index: number): ReplayStep | null {
		const json = this.replay.step(index);
		return json ? (JSON.parse(json) as ReplayStep) : null;
	}

	free() {
		this.replay.free();
	}
}

export function isEngineError(value: unknown): value is EngineError {
	return typeof value === 'object' && value !== null && 'code' in value && 'message' in value;
}
