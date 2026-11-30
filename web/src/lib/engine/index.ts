import init, { WasmGame } from './pkg/strato.js';
import type { Action, Difficulty, EngineError, GameEvent, GameView, PlayerId, Setup } from './types';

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
}

export function isEngineError(value: unknown): value is EngineError {
	return typeof value === 'object' && value !== null && 'code' in value && 'message' in value;
}
