import { haptics, setHaptics } from '../audio/haptics';
import { sfx, setMuted } from '../audio/sfx';
import {
	DEFAULT_RULES,
	Engine,
	isEngineError,
	loadEngine,
	type Action,
	type Difficulty,
	type GameEvent,
	type GameView,
	type PlayerId,
	type RoundResult,
	type Rules,
	type Setup
} from '../engine';
import { focusPlayer, faceUpCount } from './logic';
import {
	EMPTY_STATS,
	cleanStats,
	dailySeed,
	dateKey,
	recordClear,
	recordDaily,
	recordMatch,
	recordRound,
	type StatsData
} from './stats';

const SAVE_KEY = 'strato:game:v1';
const SETTINGS_KEY = 'strato:settings:v1';
const STATS_KEY = 'strato:stats:v1';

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
	haptics: boolean;
	names: string[];
	/** Lines up with `names`; null means a human. */
	bots: (Difficulty | null)[];
	shuffleSeats: boolean;
	rules: Rules;
}

interface Saved {
	game: string;
	/** The daily deal's date, when this game is one. */
	daily?: string | null;
	history: RoundResult[];
	log: string[];
	setup: Setup;
}

const DEFAULT_SETTINGS: Settings = {
	muted: false,
	haptics: true,
	names: ['', ''],
	bots: [null, null],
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

/** Returns false when storage is unavailable (private mode, full); the game still works in memory. */
function write(key: string, value: unknown): boolean {
	try {
		if (value === null) localStorage.removeItem(key);
		else localStorage.setItem(key, JSON.stringify(value));
		return true;
	} catch {
		return false;
	}
}

/** Settings from storage may be old, partial or hand-edited; keep only what's usable. */
function cleanSettings(raw: unknown): Settings {
	const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<Settings>;
	const names = Array.isArray(s.names)
		? s.names.filter((n): n is string => typeof n === 'string').slice(0, 8)
		: [];
	const levels: (Difficulty | null)[] = ['novice', 'intermediate', 'master'];
	const kept = names.length >= 2 ? names : DEFAULT_SETTINGS.names;
	const bots = kept.map((_, i) => {
		const b = Array.isArray(s.bots) ? s.bots[i] : null;
		return levels.includes(b ?? null) ? (b ?? null) : null;
	});
	return {
		muted: s.muted === true,
		haptics: s.haptics !== false,
		names: kept,
		bots,
		shuffleSeats: s.shuffleSeats !== false,
		rules: { ...DEFAULT_RULES, ...(s.rules && typeof s.rules === 'object' ? s.rules : {}) }
	};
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
	stats = $state<StatsData>(EMPTY_STATS);
	/** Date of the daily deal being played, or null for a regular game. */
	daily = $state<string | null>(null);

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
	private botTimer: ReturnType<typeof setTimeout> | undefined;

	/** True when a computer plays this seat. */
	isBot(player: PlayerId | null | undefined): boolean {
		return player !== null && player !== undefined && !!this.view?.players[player]?.bot;
	}

	/** The bot whose move it is, if any; humans are never waited on here. */
	get botToMove(): PlayerId | null {
		const phase = this.view?.phase;
		if (!phase || this.overlay !== 'none' || this.screen !== 'game') return null;
		const actor = phase.phase === 'turn' ? phase.player : phase.phase === 'flip_to_start' ? this.focus : null;
		return this.isBot(actor) ? actor : null;
	}

	async init() {
		await loadEngine();
		this.settings = cleanSettings(read<unknown>(SETTINGS_KEY));
		setMuted(this.settings.muted);
		setHaptics(this.settings.haptics);
		this.stats = cleanStats(read<unknown>(STATS_KEY));
		this.watchInstall();
		this.hasSave = read<Saved>(SAVE_KEY) !== null;
		this.ready = true;
	}

	// ---- installing as an app ----

	/** Chrome/Edge/Android hand us this event when the app can be installed. */
	private installEvent = $state<(Event & { prompt: () => Promise<void> }) | null>(null);
	installed = $state(false);
	canInstall = $derived(this.installEvent !== null && !this.installed);

	private watchInstall() {
		this.installed =
			matchMedia('(display-mode: standalone)').matches ||
			(navigator as Navigator & { standalone?: boolean }).standalone === true;
		addEventListener('beforeinstallprompt', (e) => {
			e.preventDefault();
			this.installEvent = e as Event & { prompt: () => Promise<void> };
		});
		addEventListener('appinstalled', () => {
			this.installed = true;
			this.installEvent = null;
		});
	}

	async install() {
		const event = this.installEvent;
		if (!event) return;
		this.installEvent = null; // the browser only lets a prompt be used once
		await event.prompt();
	}

	saveSettings(patch: Partial<Settings>) {
		this.settings = { ...this.settings, ...patch };
		setMuted(this.settings.muted);
		setHaptics(this.settings.haptics);
		write(SETTINGS_KEY, this.settings);
	}

	start(
		names: string[],
		bots: (Difficulty | null)[],
		rules: Rules,
		shuffleSeats: boolean,
		daily: string | null = null
	): string | null {
		if (bots.length && bots.every((b) => b !== null)) return 'Add at least one human player.';
		const setup: Setup = {
			names,
			bots,
			rules,
			shuffle_seats: shuffleSeats,
			seed: daily ? dailySeed(daily) : Math.floor(Math.random() * 2 ** 32)
		};
		const engine = Engine.create(setup);
		if (isEngineError(engine)) return engine.message;
		if (!daily) this.saveSettings({ names, bots, rules, shuffleSeats });
		this.daily = daily;
		this.resetTransient();
		this.engine = engine;
		this.setup = setup;
		this.history = [];
		this.log = [];
		this.mode = 'swap';
		this.view = engine.view();
		this.screen = 'game';
		this.syncFocus(true);
		this.persist();
		return null;
	}

	/** Back to the game in memory, or the saved one after a reload. */
	resume(): boolean {
		if (!this.engine) {
			const saved = read<Partial<Saved>>(SAVE_KEY);
			const engine = typeof saved?.game === 'string' ? Engine.load(saved.game) : null;
			if (!saved?.setup || !engine || isEngineError(engine)) {
				write(SAVE_KEY, null);
				this.hasSave = false;
				return false;
			}
			this.engine = engine;
			this.setup = saved.setup;
			this.history = Array.isArray(saved.history) ? saved.history : [];
			this.daily = typeof saved.daily === 'string' ? saved.daily : null;
			this.log = Array.isArray(saved.log) ? saved.log : [];
		}
		this.resetTransient();
		this.view = this.engine.view();
		this.syncFocus(true);
		const phase = this.view.phase.phase;
		this.overlay = phase === 'match_over' ? 'match' : phase === 'round_over' ? 'round' : 'none';
		this.screen = 'game';
		this.scheduleBot();
		return true;
	}

	/** Cancels pending timers and visual leftovers so they can't leak into another game or screen. */
	private resetTransient() {
		clearTimeout(this.botTimer);
		clearTimeout(this.overlayTimer);
		clearTimeout(this.toastTimer);
		clearTimeout(this.focusTimer);
		this.overlay = 'none';
		this.toast = null;
		this.clearing = [];
		this.busy = false;
	}

	/** Today's deal: the same cards for everyone, one round against a Master and an Intermediate bot. */
	startDaily(): string | null {
		const me = this.settings.names.find((n) => n.trim())?.trim() || 'You';
		const [master, intermediate] = ['Nova', 'Kai', 'Mira'].filter((n) => n !== me);
		return this.start(
			[me, master, intermediate],
			[null, 'master', 'intermediate'],
			DEFAULT_RULES,
			false,
			dateKey()
		);
	}

	/** Today's finished daily result, if any. */
	get todaysDaily() {
		return this.stats.daily[dateKey()] ?? null;
	}

	playAgain() {
		if (this.daily) {
			this.startDaily();
			return;
		}
		if (!this.setup) return;
		this.start(this.setup.names, this.setup.bots ?? [], this.setup.rules, this.setup.shuffle_seats);
	}

	home() {
		this.resetTransient();
		this.screen = 'home';
		this.hasSave = this.engine !== null && this.view?.phase.phase !== 'match_over';
		if (!this.hasSave) {
			this.engine = null;
			write(SAVE_KEY, null);
		}
	}

	name(player: PlayerId): string {
		return this.view?.players[player]?.name ?? `Player ${player + 1}`;
	}

	// ---- player intents ----

	tapDeck() {
		if (this.busy || this.botToMove !== null) return;
		const phase = this.view?.phase;
		if (phase?.phase !== 'turn' || phase.held) return;
		this.dispatch(phase.player, { type: 'draw_from_deck' });
	}

	tapDiscard() {
		if (this.busy || this.botToMove !== null) return;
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
		if (!view || this.busy || this.isBot(player)) return;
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
		clearTimeout(this.overlayTimer);
		this.overlay = 'none';
		this.dispatch(0, { type: 'start_next_round' });
	}

	showResults() {
		this.overlay = 'match';
		sfx.fanfare();
		haptics.victory();
	}

	endNow() {
		this.dispatch(0, { type: 'end_match' });
	}

	// ---- plumbing ----

	private dispatch(player: PlayerId, action: Action): boolean {
		if (!this.engine) return false;
		const before = this.view;
		const result = this.engine.apply(player, action);
		if (!result.ok) {
			this.showToast(result.error.message, 'plain');
			return false;
		}
		this.view = this.engine.view();
		this.react(result.events, before);
		if (this.daily && this.view.phase.phase === 'round_over') {
			// The daily deal is a single round: close the match quietly so the recap leads to results.
			const ended = this.engine.apply(0, { type: 'end_match' });
			if (ended.ok) {
				this.view = this.engine.view();
				this.finishMatch();
			}
		}
		// A column clear's pop runs about 1.4s; let it finish before the grid changes hands.
		const cleared = result.events.some((e) => e.type === 'column_cleared');
		// A fresh deal has nothing to watch land, so hand over straight away.
		const fresh = before?.phase.phase === 'round_over';
		this.syncFocus(fresh, cleared ? 1600 : 1100);
		this.persist();
		return true;
	}

	private syncFocus(immediate: boolean, pause = 1100) {
		clearTimeout(this.focusTimer);
		const view = this.view;
		const next = view ? focusPlayer(view) : null;
		const between = view?.phase.phase === 'round_over' || view?.phase.phase === 'match_over';
		if (!immediate && next === null && between) {
			// Keep the last player's grid up so the final reveal plays before the recap covers it.
			this.busy = false;
			return;
		}
		if (immediate || this.focus === null || next === null || next === this.focus) {
			this.focus = next;
			this.busy = false;
			this.scheduleBot();
			return;
		}
		this.busy = true;
		this.focusTimer = setTimeout(() => {
			this.focus = next;
			this.busy = false;
			this.scheduleBot();
		}, pause);
	}

	/** If a bot is up, let it "think" for a moment, then play its move. */
	private scheduleBot() {
		clearTimeout(this.botTimer);
		const bot = this.botToMove;
		if (bot === null || !this.engine) return;
		const holding = this.view?.phase.phase === 'turn' && this.view.phase.held !== null;
		this.botTimer = setTimeout(
			() => {
				if (this.busy || this.botToMove !== bot || !this.engine) return;
				const seed = this.daily
					? (dailySeed(this.daily) + this.log.length * 7919) >>> 0
					: Math.floor(Math.random() * 2 ** 32);
				const action = this.engine.botAction(bot, seed);
				// Never leave the table waiting on a bot that couldn't move; try again shortly.
				if (!action || !this.dispatch(bot, action)) this.scheduleBot();
			},
			holding ? 950 : 700
		);
	}

	private react(events: GameEvent[], before: GameView | null) {
		let revealedSound = false;
		// Buzz for the people holding the device, not for every bot move.
		const actor =
			before?.phase.phase === 'turn' ? before.phase.player : before?.phase.phase === 'flip_to_start' ? this.focus : null;
		const byHuman = !this.isBot(actor);
		const held = before?.phase.phase === 'turn' ? before.phase.held : null;
		for (const e of events) {
			switch (e.type) {
				case 'round_started':
					this.log = [];
					this.mode = 'swap';
					break;
				case 'card_flipped':
					sfx.flip();
					if (byHuman) haptics.flip();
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
					// After bots have played, nudge the human whose turn it now is.
					if (!byHuman && !this.isBot(e.player)) haptics.yourTurn();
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
					if (byHuman) haptics.place();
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
					haptics.columnClear();
					if (this.view) this.saveStats(recordClear(this.stats, this.view, e.player));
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
					haptics.lastRound();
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
					if (this.view) this.saveStats(recordRound(this.stats, this.view, e.result));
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
					this.finishMatch();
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
					haptics.roundWin();
				}
			}, reveal);
		}
	}

	private saveStats(next: StatsData) {
		this.stats = next;
		write(STATS_KEY, next);
	}

	private finishMatch() {
		const view = this.view;
		if (!view) return;
		let next = recordMatch(this.stats, view);
		if (this.daily) {
			const me = view.players.find((p) => p.bot === null);
			if (me) next = recordDaily(next, this.daily, { score: me.total, won: view.winners.includes(me.id) });
		}
		this.saveStats(next);
	}

	private emit(motion: Motion) {
		this.onMotion?.(motion);
	}

	private note(text: string) {
		this.log = [...this.log.slice(-199), text];
	}

	showToast(text: string, tone: Toast['tone']) {
		if (tone === 'plain') haptics.nope();
		clearTimeout(this.toastTimer);
		this.toast = { id: nextId++, text, tone };
		this.toastTimer = setTimeout(() => (this.toast = null), 2400);
	}

	private persist() {
		if (!this.engine || !this.setup) return;
		const stored = write(SAVE_KEY, {
			game: this.engine.save(),
			history: this.history,
			log: this.log,
			setup: this.setup,
			daily: this.daily
		});
		this.hasSave = stored && this.view?.phase.phase !== 'match_over';
	}
}

export { faceUpCount };
export const game = new GameStore();
