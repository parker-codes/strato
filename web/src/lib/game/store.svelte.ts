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
import { openRoom, type Room } from '../net/room';
import { newRoomCode, uniqueName, type LobbySeat, type Message } from '../net/protocol';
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
/** A guest's last online game, so they can rejoin after closing the app. */
const GUEST_KEY = 'strato:guest:v1';
const CLIENT_KEY = 'strato:client:v1';

/** Who this device is in an online game. */
export interface Online {
	role: 'host' | 'guest';
	code: string;
	/** connecting: guest looking for the host; away: guest lost the host mid-game. */
	status: 'connecting' | 'lobby' | 'playing' | 'away';
	seats: LobbySeat[];
	/** This device's seat in the game, once it has started. */
	me: PlayerId | null;
	/** Whether each game seat's device is connected (bots and the host always are). */
	connected: boolean[];
	hostName: string;
}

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
	/** Name used for online games. */
	myName: string;
}

interface Saved {
	/** Set when this device hosted the game online, so a reload can reopen the room. */
	online?: { code: string; seats: LobbySeat[] } | null;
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
	rules: DEFAULT_RULES,
	myName: ''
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
		rules: { ...DEFAULT_RULES, ...(s.rules && typeof s.rules === 'object' ? s.rules : {}) },
		myName: typeof s.myName === 'string' ? s.myName.slice(0, 14) : ''
	};
}

let nextId = 1;

export class GameStore {
	ready = $state(false);
	screen = $state<'home' | 'lobby' | 'game'>('home');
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
	/** Set while playing or setting up an online game. */
	online = $state<Online | null>(null);
	/** A guest's last online game, offered as "Rejoin" on the home screen. */
	rejoin = $state<{ code: string; name: string } | null>(null);
	/** A guest sent a move and is waiting for the host to apply it. */
	private pending = $state(false);
	private room: Room | null = null;
	private hostPeer: string | null = null;
	/** Host only: which guest device each connected peer is. */
	private peerClient = new Map<string, string>();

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

	/** Whether the person holding this device may act on the grid on screen right now. */
	get canAct(): boolean {
		if (this.busy || this.pending || this.focus === null) return false;
		if (this.online) return this.online.status === 'playing' && this.focus === this.online.me;
		return !this.isBot(this.focus);
	}

	/** The bot whose move it is, if any; humans are never waited on here. */
	get botToMove(): PlayerId | null {
		const phase = this.view?.phase;
		if (!phase || this.overlay !== 'none' || this.screen !== 'game') return null;
		if (this.online && phase.phase === 'flip_to_start' && this.view) {
			// Online, people flip at the same time on their own phones; bots shouldn't wait their turn.
			const bot = this.view.players.find((p) => p.bot !== null && faceUpCount(p.grid) < 2);
			return bot ? bot.id : null;
		}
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
		this.rejoin = read<{ code: string; name: string }>(GUEST_KEY);
		addEventListener('visibilitychange', () => {
			if (!document.hidden) document.title = 'Strato';
		});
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
		daily: string | null = null,
		remember = daily === null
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
		if (remember) this.saveSettings({ names, bots, rules, shuffleSeats });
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
			if (saved.online?.code) this.reopenHosting(saved.online.code, saved.online.seats ?? []);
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
		if (this.online) {
			if (this.online.role === 'host') this.startOnline();
			else this.showToast(`Waiting for ${this.online.hostName} to start a new game`, 'plain');
			return;
		}
		if (this.daily) {
			this.startDaily();
			return;
		}
		if (!this.setup) return;
		this.start(this.setup.names, this.setup.bots ?? [], this.setup.rules, this.setup.shuffle_seats);
	}

	home() {
		if (this.online) this.leaveOnline();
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

	// ---- online play: the host's device runs the game; guests send moves and show what it sends back ----

	private get client(): string {
		let id = read<string>(CLIENT_KEY);
		if (!id) {
			id = crypto.randomUUID();
			write(CLIENT_KEY, id);
		}
		return id;
	}

	/** Opens a room this device hosts and shows its lobby. */
	hostOnline(name: string) {
		const me = name.trim().slice(0, 14) || 'Host';
		this.saveSettings({ myName: me });
		this.leaveOnline();
		this.engine = null;
		write(SAVE_KEY, null);
		const code = newRoomCode();
		this.online = {
			role: 'host',
			code,
			status: 'lobby',
			seats: [{ name: me, bot: null, host: true, online: true }],
			me: null,
			connected: [],
			hostName: me
		};
		this.room = openRoom(code, {
			message: (m, peer) => this.onHostMessage(m, peer),
			join: () => {},
			leave: (peer) => this.onGuestGone(peer)
		});
		this.screen = 'lobby';
	}

	/** After a reload, the host reopens the same room so guests reconnect on their own. */
	private reopenHosting(code: string, seats: LobbySeat[]) {
		const host = seats.find((s) => s.host);
		this.online = {
			role: 'host',
			code,
			status: 'playing',
			seats: seats.map((s) => ({ ...s, online: s.host === true || s.bot !== null })),
			me: null,
			connected: [],
			hostName: host?.name ?? 'Host'
		};
		this.room = openRoom(code, {
			message: (m, peer) => this.onHostMessage(m, peer),
			join: () => {},
			leave: (peer) => this.onGuestGone(peer)
		});
		this.mapSeats();
	}

	addOnlineBot(level: Difficulty) {
		const online = this.online;
		if (online?.role !== 'host' || online.status !== 'lobby' || online.seats.length >= 8) return;
		const taken = online.seats.map((s) => s.name);
		const name = ['Nova', 'Kai', 'Mira', 'Orbit', 'Comet', 'Juno', 'Vega', 'Luna'].find((n) => !taken.includes(n)) ?? 'Bot';
		online.seats = [...online.seats, { name: uniqueName(name, taken), bot: level, online: true }];
		this.broadcastLobby();
	}

	/** Novice → Intermediate → Master → Novice for a bot seat in the lobby. */
	cycleOnlineBot(index: number) {
		const online = this.online;
		const seat = online?.seats[index];
		if (online?.role !== 'host' || online.status !== 'lobby' || !seat?.bot) return;
		const levels: Difficulty[] = ['novice', 'intermediate', 'master'];
		const bot = levels[(levels.indexOf(seat.bot) + 1) % levels.length];
		online.seats = online.seats.map((s, i) => (i === index ? { ...s, bot } : s));
		this.broadcastLobby();
	}

	removeOnlineSeat(index: number) {
		const online = this.online;
		const seat = online?.seats[index];
		if (!online || online.role !== 'host' || online.status !== 'lobby' || !seat || seat.host) return;
		online.seats = online.seats.filter((_, i) => i !== index);
		const peer = [...this.peerClient].find(([, c]) => c === seat.client)?.[0];
		if (peer) this.room?.send({ t: 'closed' }, peer);
		this.broadcastLobby();
	}

	/** Deals a new online game for everyone in the lobby (also used for "Play again"). */
	startOnline(): string | null {
		const online = this.online;
		if (online?.role !== 'host') return null;
		if (online.seats.length < 2) return 'Invite someone or add a bot first.';
		const error = this.start(
			online.seats.map((s) => s.name),
			online.seats.map((s) => s.bot),
			this.settings.rules,
			true,
			null,
			false
		);
		if (error) return error;
		online.status = 'playing';
		this.mapSeats();
		this.syncFocus(true);
		this.persist();
		for (const [peer] of this.peerClient) this.syncGuest(peer);
		return null;
	}

	/** Works out the host's seat and who's connected, from seat names (shuffling moves seats). */
	private mapSeats() {
		const online = this.online;
		const view = this.view ?? this.engine?.view() ?? null;
		if (!online || !view) return;
		const host = online.seats.find((s) => s.host);
		online.me = view.players.findIndex((p) => p.name === host?.name);
		online.connected = view.players.map((p) => online.seats.find((s) => s.name === p.name)?.online ?? false);
	}

	private seatFor(client: string): PlayerId | null {
		const seat = this.online?.seats.find((s) => s.client === client);
		const index = seat && this.view ? this.view.players.findIndex((p) => p.name === seat.name) : -1;
		return index >= 0 ? index : null;
	}

	private onHostMessage(m: Message, peer: string) {
		const online = this.online;
		if (!online || online.role !== 'host') return;
		if (m.t === 'hello') {
			const client = String(m.client).slice(0, 64);
			const name = String(m.name ?? '').trim().slice(0, 14) || 'Guest';
			let seat = online.seats.find((s) => s.client === client);
			if (!seat && online.status !== 'lobby') {
				// A guest whose app lost its id can take back their own empty seat by name.
				seat = online.seats.find((s) => !s.online && !s.host && s.bot === null && s.name === name);
				if (seat) seat.client = client;
			}
			if (!seat) {
				if (online.status !== 'lobby') {
					this.room?.send({ t: 'nope', message: 'That game has already started.' }, peer);
					return;
				}
				if (online.seats.length >= 8) {
					this.room?.send({ t: 'nope', message: 'That game is full.' }, peer);
					return;
				}
				seat = { name: uniqueName(name, online.seats.map((s) => s.name)), bot: null, online: true, client };
				online.seats = [...online.seats, seat];
			}
			seat.online = true;
			this.peerClient.set(peer, client);
			if (online.status === 'lobby') this.broadcastLobby();
			else {
				this.mapSeats();
				this.syncGuest(peer);
				this.sendConnected();
			}
			return;
		}
		if (m.t === 'act') {
			const client = this.peerClient.get(peer);
			const seat = client ? this.seatFor(client) : null;
			if (seat === null || online.status !== 'playing') return;
			if (m.action?.type === 'end_match') {
				this.room?.send({ t: 'nope', message: `Only ${online.hostName} can end the game.` }, peer);
				return;
			}
			if (m.action?.type === 'start_next_round') {
				clearTimeout(this.overlayTimer);
				this.overlay = 'none';
			}
			this.dispatch(seat, m.action, peer);
		}
	}

	private onGuestGone(peer: string) {
		const online = this.online;
		const client = this.peerClient.get(peer);
		this.peerClient.delete(peer);
		if (!online || !client) return;
		const seat = online.seats.find((s) => s.client === client);
		if (!seat) return;
		seat.online = false;
		if (online.status === 'lobby') this.broadcastLobby();
		else {
			this.mapSeats();
			this.sendConnected();
		}
	}

	private broadcastLobby() {
		if (this.online) this.room?.send({ t: 'lobby', seats: this.online.seats });
	}

	private sendConnected() {
		const online = this.online;
		if (online && this.view) this.room?.send({ t: 'update', view: this.view, events: [], connected: online.connected });
	}

	private syncGuest(peer: string) {
		const client = this.peerClient.get(peer);
		const seat = client ? this.seatFor(client) : null;
		if (seat === null || !this.view || !this.online) return;
		this.room?.send(
			{
				t: 'sync',
				seat,
				view: this.view,
				log: this.log,
				history: this.history,
				connected: this.online.connected,
				hostName: this.online.hostName
			},
			peer
		);
	}

	/** Joins someone else's game by its four-letter code. */
	joinOnline(code: string, name: string) {
		const me = name.trim().slice(0, 14) || 'Guest';
		this.saveSettings({ myName: me });
		this.leaveOnline();
		this.online = {
			role: 'guest',
			code,
			status: 'connecting',
			seats: [],
			me: null,
			connected: [],
			hostName: ''
		};
		this.rejoin = { code, name: me };
		write(GUEST_KEY, this.rejoin);
		const hello = (peer: string) => this.room?.send({ t: 'hello', client: this.client, name: me }, peer);
		this.room = openRoom(code, {
			message: (m, peer) => this.onGuestMessage(m, peer),
			join: hello,
			leave: (peer) => {
				if (peer !== this.hostPeer || !this.online) return;
				this.hostPeer = null;
				this.online.status = this.online.status === 'playing' ? 'away' : 'connecting';
			}
		});
		this.screen = 'lobby';
	}

	private onGuestMessage(m: Message, peer: string) {
		const online = this.online;
		if (!online || online.role !== 'guest') return;
		switch (m.t) {
			case 'lobby':
				this.hostPeer = peer;
				online.seats = m.seats;
				online.hostName = m.seats.find((s) => s.host)?.name ?? '';
				online.status = 'lobby';
				this.screen = 'lobby';
				break;
			case 'sync':
				this.hostPeer = peer;
				this.resetTransient();
				this.pending = false;
				online.me = m.seat;
				online.connected = m.connected;
				online.status = 'playing';
				online.hostName = m.hostName;
				this.view = m.view;
				this.log = m.log;
				this.history = m.history;
				this.syncFocus(true);
				{
					const phase = m.view.phase.phase;
					this.overlay = phase === 'match_over' ? 'match' : phase === 'round_over' ? 'round' : 'none';
				}
				this.screen = 'game';
				break;
			case 'update': {
				if (peer !== this.hostPeer) return;
				const before = this.view;
				this.pending = false;
				online.connected = m.connected;
				online.status = 'playing';
				this.view = m.view;
				if (m.events.length) {
					this.react(m.events, before);
					const cleared = m.events.some((e) => e.type === 'column_cleared');
					this.syncFocus(before?.phase.phase === 'round_over', cleared ? 1600 : 1100);
				}
				break;
			}
			case 'nope':
				this.pending = false;
				this.showToast(m.message, 'plain');
				if (online.status === 'connecting') this.leaveOnline(true);
				break;
			case 'closed':
				this.showToast(`${online.hostName || 'The host'} closed the game`, 'plain');
				this.leaveOnline(true);
				break;
		}
	}

	private sendToHost(action: { type: string } & Record<string, unknown>): boolean {
		if (!this.hostPeer) {
			this.showToast(`Waiting for ${this.online?.hostName || 'the host'} to reconnect`, 'plain');
			return false;
		}
		this.pending = true;
		this.room?.send({ t: 'act', action: action as never }, this.hostPeer);
		return true;
	}

	/** Leaves the online game. A host closes the room for everyone. `toHome` also shows the home screen. */
	leaveOnline(toHome = false) {
		const online = this.online;
		if (online?.role === 'host') {
			this.room?.send({ t: 'closed' });
			this.engine = null;
			write(SAVE_KEY, null);
			this.hasSave = false;
		}
		if (online?.role === 'guest') {
			write(GUEST_KEY, null);
			this.rejoin = null;
		}
		this.room?.leave();
		this.room = null;
		this.hostPeer = null;
		this.peerClient.clear();
		this.online = null;
		this.pending = false;
		if (toHome) {
			this.resetTransient();
			this.view = null;
			this.screen = 'home';
		}
	}

	// ---- player intents ----

	tapDeck() {
		if (!this.canAct) return;
		const phase = this.view?.phase;
		if (phase?.phase !== 'turn' || phase.held) return;
		this.dispatch(phase.player, { type: 'draw_from_deck' });
	}

	tapDiscard() {
		if (!this.canAct) return;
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
		if (!view || !this.canAct || player !== this.focus) return;
		const phase = view.phase;
		if (phase.phase === 'flip_to_start') {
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

	/** `from` is the guest peer that sent the move, when the host is applying it for them. */
	private dispatch(player: PlayerId, action: Action, from?: string): boolean {
		if (this.online?.role === 'guest') return this.sendToHost(action);
		if (!this.engine) return false;
		const before = this.view;
		const result = this.engine.apply(player, action);
		if (!result.ok) {
			if (from) this.room?.send({ t: 'nope', message: result.error.message }, from);
			else this.showToast(result.error.message, 'plain');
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
		if (this.online?.role === 'host' && this.view) {
			this.room?.send({ t: 'update', view: this.view, events: result.events, connected: this.online.connected });
		}
		return true;
	}

	private syncFocus(immediate: boolean, pause = 1100) {
		clearTimeout(this.focusTimer);
		const view = this.view;
		const next = view ? this.nextFocus(view) : null;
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

	private nextFocus(view: GameView): PlayerId | null {
		const me = this.online?.me ?? null;
		// Online, everyone flips their opening pair at once on their own device.
		if (me !== null && view.phase.phase === 'flip_to_start' && faceUpCount(view.players[me].grid) < 2) return me;
		return focusPlayer(view);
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
		const me = this.online?.me ?? null;
		// Online, only this device's own moves buzz it.
		const byHuman = this.online ? actor === me : !this.isBot(actor);
		const held = before?.phase.phase === 'turn' ? before.phase.held : null;
		for (const e of events) {
			switch (e.type) {
				case 'round_started':
					this.log = [];
					this.mode = 'swap';
					// Someone else may have dealt; their recap closes everywhere.
					clearTimeout(this.overlayTimer);
					this.overlay = 'none';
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
					if (this.online) {
						if (e.player === me && actor !== me) {
							haptics.yourTurn();
							if (document.hidden) document.title = 'Your turn · Strato';
						}
					} else if (!byHuman && !this.isBot(e.player)) {
						// After bots have played, nudge the human whose turn it now is.
						haptics.yourTurn();
					}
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
					if (this.view) this.saveStats(recordClear(this.stats, this.view, e.player, me));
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
					if (this.view) this.saveStats(recordRound(this.stats, this.view, e.result, me));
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
		let next = recordMatch(this.stats, view, this.online?.me ?? null);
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
			daily: this.daily,
			online:
				this.online?.role === 'host' ? { code: this.online.code, seats: this.online.seats } : null
		});
		this.hasSave = stored && this.view?.phase.phase !== 'match_over';
	}
}

export { faceUpCount };
export const game = new GameStore();
