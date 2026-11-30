import { sfx, setMuted } from '../audio/sfx';
import {
	DEFAULT_RULES,
	Engine,
	isEngineError,
	loadEngine,
	type Action,
	type GameEvent,
	type GameView,
	type PlayerId,
	type RoundResult,
	type Rules,
	type Setup
} from '../engine';
import { focusPlayer, faceUpCount } from './logic';

const SAVE_KEY = 'strato:game:v1';
const SETTINGS_KEY = 'strato:settings:v1';

export interface Toast {
	id: number;
	text: string;
	tone: 'coral' | 'sky' | 'amber' | 'plain';
}

export interface Clearing {
	id: number;
	player: PlayerId;
	col: number;
	value: number;
}

/** A card moving between piles, hand and grid, for the table to animate. */
export type Motion =
	| { kind: 'draw'; from: 'deck' | 'discard'; value: number }
	| { kind: 'swap'; row: number; col: number; placed: number; discarded: number }
	| { kind: 'discard'; value: number };

export interface Settings {
	muted: boolean;
	names: string[];
	shuffleSeats: boolean;
	rules: Rules;
}

interface Saved {
	game: string;
	history: RoundResult[];
	log: string[];
	setup: Setup;
}

const DEFAULT_SETTINGS: Settings = {
	muted: false,
	names: ['', ''],
	shuffleSeats: true,
	rules: DEFAULT_RULES
};

function read<T>(key: string): T | null {
	try {
		const raw = localStorage.getItem(key);
		return raw ? (JSON.parse(raw) as T) : null;
	} catch {
		return null;
	}
}

function write(key: string, value: unknown) {
	try {
		if (value === null) localStorage.removeItem(key);
		else localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// Storage can be unavailable (private mode); the game still works, it just won't resume.
	}
}

let nextId = 1;

export class GameStore {
	ready = $state(false);
	screen = $state<'home' | 'game'>('home');
	view = $state<GameView | null>(null);
	mode = $state<'swap' | 'flip'>('swap');
	toast = $state<Toast | null>(null);
	clearing = $state<Clearing[]>([]);
	log = $state<string[]>([]);
	history = $state<RoundResult[]>([]);
	overlay = $state<'none' | 'round' | 'match'>('none');
	settings = $state<Settings>(DEFAULT_SETTINGS);
	hasSave = $state(false);

	/** Set by the table so it can animate cards; the store works without it. */
	onMotion: ((motion: Motion) => void) | null = null;

	private engine: Engine | null = null;
	private setup: Setup | null = null;
	private toastTimer: ReturnType<typeof setTimeout> | undefined;
	private overlayTimer: ReturnType<typeof setTimeout> | undefined;

	/** Whose grid is on screen. Lags the engine briefly so a finished move can be seen before hand-off. */
	focus = $state<PlayerId | null>(null);
	/** True during that hand-off pause; taps are ignored. */
	busy = $state(false);
	private focusTimer: ReturnType<typeof setTimeout> | undefined;

	async init() {
		await loadEngine();
		this.settings = { ...DEFAULT_SETTINGS, ...(read<Settings>(SETTINGS_KEY) ?? {}) };
		setMuted(this.settings.muted);
		this.hasSave = read<Saved>(SAVE_KEY) !== null;
		this.ready = true;
	}

	saveSettings(patch: Partial<Settings>) {
		this.settings = { ...this.settings, ...patch };
		setMuted(this.settings.muted);
		write(SETTINGS_KEY, this.settings);
	}

	start(names: string[], rules: Rules, shuffleSeats: boolean): string | null {
		const setup: Setup = {
			names,
			rules,
			shuffle_seats: shuffleSeats,
			seed: Math.floor(Math.random() * 2 ** 32)
		};
		const engine = Engine.create(setup);
		if (isEngineError(engine)) return engine.message;
		this.saveSettings({ names, rules, shuffleSeats });
		this.engine = engine;
		this.setup = setup;
		this.history = [];
		this.log = [];
		this.overlay = 'none';
		this.mode = 'swap';
		this.view = engine.view();
		this.syncFocus(true);
		this.screen = 'game';
		this.persist();
		return null;
	}

	resume(): boolean {
		const saved = read<Saved>(SAVE_KEY);
		if (!saved) return false;
		const engine = Engine.load(saved.game);
		if (isEngineError(engine)) {
			write(SAVE_KEY, null);
			this.hasSave = false;
			return false;
		}
		this.engine = engine;
		this.setup = saved.setup;
		this.history = saved.history;
		this.log = saved.log;
		this.view = engine.view();
		this.syncFocus(true);
		const phase = this.view.phase.phase;
		this.overlay = phase === 'match_over' ? 'match' : phase === 'round_over' ? 'round' : 'none';
		this.screen = 'game';
		return true;
	}

	playAgain() {
		if (!this.setup) return;
		this.start(this.setup.names, this.setup.rules, this.setup.shuffle_seats);
	}

	home() {
		this.screen = 'home';
		this.hasSave = this.view?.phase.phase !== 'match_over' && this.engine !== null;
	}

	name(player: PlayerId): string {
		return this.view?.players[player]?.name ?? `Player ${player + 1}`;
	}

	// ---- player intents ----

	tapDeck() {
		if (this.busy) return;
		const phase = this.view?.phase;
		if (phase?.phase !== 'turn' || phase.held) return;
		this.dispatch(phase.player, { type: 'draw_from_deck' });
	}

	tapDiscard() {
		if (this.busy) return;
		const phase = this.view?.phase;
		if (phase?.phase !== 'turn') return;
		if (!phase.held) {
			this.dispatch(phase.player, { type: 'take_discard' });
		} else if (phase.held.from === 'deck') {
			this.mode = 'flip';
		}
	}

	setMode(mode: 'swap' | 'flip') {
		const phase = this.view?.phase;
		if (mode === 'flip' && phase?.phase === 'turn' && phase.held?.from === 'discard') {
			this.showToast('A card from the discard pile has to be swapped in.', 'plain');
			return;
		}
		this.mode = mode;
	}

	tapCell(player: PlayerId, row: number, col: number) {
		const view = this.view;
		if (!view || this.busy) return;
		const phase = view.phase;
		if (phase.phase === 'flip_to_start') {
			if (player !== this.focus) return;
			this.dispatch(player, { type: 'flip_to_start', row, col });
			return;
		}
		if (phase.phase !== 'turn' || phase.player !== player) return;
		if (!phase.held) {
			this.showToast('Draw from the deck or take the discard first.', 'plain');
			return;
		}
		const cell = view.players[player].grid[row][col];
		if (cell.kind === 'empty') return;
		if (this.mode === 'flip') {
			if (cell.kind !== 'hidden') {
				this.showToast('Pick a face-down card to flip.', 'plain');
				return;
			}
			this.dispatch(player, { type: 'discard_and_flip', row, col });
		} else {
			this.dispatch(player, { type: 'swap', row, col });
		}
	}

	/** From the round recap: deal the next round, or reveal the winner if the match is over. */
	nextRound() {
		if (this.view?.phase.phase === 'match_over') {
			this.showResults();
			return;
		}
		this.overlay = 'none';
		this.dispatch(0, { type: 'start_next_round' });
	}

	showResults() {
		this.overlay = 'match';
		sfx.fanfare();
	}

	endNow() {
		this.dispatch(0, { type: 'end_match' });
	}

	// ---- plumbing ----

	private dispatch(player: PlayerId, action: Action) {
		if (!this.engine) return;
		const before = this.view;
		const result = this.engine.apply(player, action);
		if (!result.ok) {
			this.showToast(result.error.message, 'plain');
			return;
		}
		this.view = this.engine.view();
		this.react(result.events, before);
		this.syncFocus(false);
		this.persist();
	}

	private syncFocus(immediate: boolean) {
		clearTimeout(this.focusTimer);
		const next = this.view ? focusPlayer(this.view) : null;
		if (immediate || this.focus === null || next === null || next === this.focus) {
			this.focus = next;
			this.busy = false;
			return;
		}
		this.busy = true;
		this.focusTimer = setTimeout(() => {
			this.focus = next;
			this.busy = false;
		}, 1100);
	}

	private react(events: GameEvent[], before: GameView | null) {
		let revealedSound = false;
		const held = before?.phase.phase === 'turn' ? before.phase.held : null;
		for (const e of events) {
			switch (e.type) {
				case 'round_started':
					this.log = [];
					this.mode = 'swap';
					break;
				case 'card_flipped':
					sfx.flip();
					if (before?.phase.phase === 'flip_to_start') {
						this.note(`${this.name(e.player)} turned up a ${e.value} to start`);
					}
					break;
				case 'first_player_chosen':
					this.showToast(`${this.name(e.player)} goes first`, 'sky');
					this.note(`${this.name(e.player)} goes first with the highest pair`);
					break;
				case 'turn_started':
					this.mode = 'swap';
					sfx.turn();
					break;
				case 'drew_from_deck':
					sfx.slide();
					this.emit({ kind: 'draw', from: 'deck', value: e.value });
					break;
				case 'took_discard':
					sfx.slide();
					this.emit({ kind: 'draw', from: 'discard', value: e.value });
					break;
				case 'swapped': {
					sfx.place();
					this.emit({
						kind: 'swap',
						row: e.row,
						col: e.col,
						placed: e.placed,
						discarded: e.discarded
					});
					const wasHidden = before?.players[e.player]?.grid[e.row]?.[e.col]?.kind === 'hidden';
					const got =
						held?.from === 'discard' ? `took the ${e.placed} from the discard` : `drew a ${e.placed}`;
					const gave = wasHidden ? `a face-down ${e.discarded}` : `their ${e.discarded}`;
					this.note(`${this.name(e.player)} ${got} and swapped out ${gave}`);
					break;
				}
				case 'discarded_held': {
					sfx.slide();
					this.emit({ kind: 'discard', value: e.value });
					const flipped = events.find(
						(f): f is Extract<GameEvent, { type: 'card_flipped' }> => f.type === 'card_flipped'
					);
					this.note(
						`${this.name(e.player)} drew a ${e.value}, threw it away and turned up a ${flipped?.value ?? '?'}`
					);
					break;
				}
				case 'column_cleared': {
					const id = nextId++;
					this.clearing = [...this.clearing, { id, player: e.player, col: e.col, value: e.value }];
					setTimeout(() => (this.clearing = this.clearing.filter((c) => c.id !== id)), 1700);
					sfx.columnClear();
					this.showToast(`${this.name(e.player)} cleared ${e.value}s`, 'coral');
					this.note(`${this.name(e.player)} cleared a column of ${e.value}s`);
					break;
				}
				case 'deck_reshuffled':
					this.showToast('Deck reshuffled', 'sky');
					this.note(`The discard pile was shuffled into a new deck of ${e.size}`);
					break;
				case 'last_round_started':
					sfx.lastRound();
					this.showToast(`${this.name(e.finisher)} went out. Last round!`, 'amber');
					this.note(`${this.name(e.finisher)} turned up their last card. Everyone else gets one more turn`);
					break;
				case 'cards_revealed':
					if (!revealedSound) {
						revealedSound = true;
						sfx.flip(0.2);
					}
					break;
				case 'round_ended': {
					this.history = [...this.history, e.result];
					const r = e.result;
					if (r.doubled && r.finisher !== null) {
						this.note(
							`${this.name(r.finisher)} went out without the lowest score: ${r.raw[r.finisher]} doubled to ${r.scored[r.finisher]}`
						);
					}
					break;
				}
				case 'match_ended':
					if (this.view?.ended_early) this.note('The game was ended early');
					break;
			}
		}

		const ended = events.some((e) => e.type === 'match_ended');
		const roundEnded = events.some((e) => e.type === 'round_ended');
		if (ended || roundEnded) {
			// Let the reveal and column-clear animations play before covering the table.
			const reveal = before?.phase.phase === 'turn' ? 1600 : 200;
			const straightToResults = ended && (!roundEnded || this.view?.ended_early);
			clearTimeout(this.overlayTimer);
			this.overlayTimer = setTimeout(() => {
				if (straightToResults) this.showResults();
				else {
					this.overlay = 'round';
					sfx.roundWin();
				}
			}, reveal);
		}
	}

	private emit(motion: Motion) {
		this.onMotion?.(motion);
	}

	private note(text: string) {
		this.log = [...this.log.slice(-199), text];
	}

	showToast(text: string, tone: Toast['tone']) {
		clearTimeout(this.toastTimer);
		this.toast = { id: nextId++, text, tone };
		this.toastTimer = setTimeout(() => (this.toast = null), 2400);
	}

	private persist() {
		if (!this.engine || !this.setup) return;
		const over = this.view?.phase.phase === 'match_over';
		write(
			SAVE_KEY,
			over
				? null
				: { game: this.engine.save(), history: this.history, log: this.log, setup: this.setup }
		);
		this.hasSave = !over;
	}
}

export { faceUpCount };
export const game = new GameStore();
