// Mirrors the JSON shapes produced by the Rust engine (strato/src/{game,view,error,spread}.rs).

export type PlayerId = number;

export type Difficulty = 'novice' | 'intermediate' | 'master';

export type CellView = { kind: 'empty' } | { kind: 'hidden' } | { kind: 'revealed'; value: number };

export type Source = 'deck' | 'discard';

export type PhaseView =
	| { phase: 'flip_to_start' }
	| { phase: 'turn'; player: PlayerId; held: { value: number; from: Source } | null }
	| { phase: 'round_over' }
	| { phase: 'match_over' };

export interface Rules {
	deck: 'classic' | 'uniform';
	clear_columns: boolean;
	finisher_penalty: boolean;
	target_score: number;
	/** Off: only round one opens with two flips; later rounds start with whoever went out. */
	flip_every_round: boolean;
}

export interface PlayerView {
	id: PlayerId;
	name: string;
	grid: CellView[][];
	visible_score: number;
	total: number;
	/** Set when a computer plays this seat. */
	bot: Difficulty | null;
}

export interface RoundResult {
	round: number;
	raw: number[];
	scored: number[];
	finisher: PlayerId | null;
	doubled: boolean;
	totals: number[];
}

export interface GameView {
	round: number;
	phase: PhaseView;
	players: PlayerView[];
	deck_size: number;
	discard_top: number | null;
	discard_size: number;
	finisher: PlayerId | null;
	last_round: RoundResult | null;
	winners: PlayerId[];
	ended_early: boolean;
	rules: Rules;
}

export type Action =
	| { type: 'flip_to_start'; row: number; col: number }
	| { type: 'draw_from_deck' }
	| { type: 'take_discard' }
	| { type: 'swap'; row: number; col: number }
	| { type: 'discard_and_flip'; row: number; col: number }
	| { type: 'start_next_round' }
	| { type: 'end_match' };

export type GameEvent =
	| { type: 'round_started'; round: number }
	| { type: 'card_flipped'; player: PlayerId; row: number; col: number; value: number }
	| { type: 'first_player_chosen'; player: PlayerId }
	| { type: 'turn_started'; player: PlayerId }
	| { type: 'drew_from_deck'; player: PlayerId; value: number }
	| { type: 'took_discard'; player: PlayerId; value: number }
	| { type: 'swapped'; player: PlayerId; row: number; col: number; placed: number; discarded: number }
	| { type: 'discarded_held'; player: PlayerId; value: number }
	| { type: 'column_cleared'; player: PlayerId; col: number; value: number }
	| { type: 'deck_reshuffled'; size: number }
	| { type: 'last_round_started'; finisher: PlayerId }
	| { type: 'cards_revealed'; player: PlayerId }
	| { type: 'round_ended'; result: RoundResult }
	| { type: 'match_ended'; winners: PlayerId[] };

/** One move of a replay: who made it, what it was, and what happened. */
export interface ReplayStep {
	player: PlayerId;
	action: Action;
	events: GameEvent[];
}

export interface EngineError {
	code: string;
	message: string;
}

export interface Setup {
	names: string[];
	/** Lines up with `names`; null means a human. */
	bots: (Difficulty | null)[];
	rules: Rules;
	seed: number;
	shuffle_seats: boolean;
}

export const DEFAULT_RULES: Rules = {
	deck: 'classic',
	clear_columns: true,
	finisher_penalty: true,
	target_score: 100,
	flip_every_round: true
};
