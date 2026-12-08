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
import { openRoom, type Problem, type Room } from '../net/room';
import {
	fingerprint,
	helloText,
	hostText,
	loadIdentity,
	nonce,
	verify,
	type Identity
} from '../net/identity';
import {
	checksum,
	hostOnlyReason,
	isMessage,
	isTalkLine,
	newRoomCode,
	successionRank,
	TALK_ON,
	uniqueName,
	type LobbySeat,
	type Message,
	type Op,
	type Reaction,
	type Talk,
	type TalkLine
} from '../net/protocol';
import { archiveEntry, archiveGame, gameId, listGames, type ArchivedGame } from './archive';
import { dealDuration, focusPlayer, faceUpCount } from './logic';
import { ReplayPlayer } from './replay.svelte';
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
import { addBurst, BURST_MS, chatRoom, cleanChat, KEEP_ALL, KEEP_LINES, mergeLines, RateLimit, speaker, type Burst } from './talk';

// In development `?profile=b` makes a tab a separate device (its own key and storage), so tabs can play each other.
const PROFILE =
	import.meta.env.DEV && typeof location !== 'undefined'
		? (new URLSearchParams(location.search).get('profile') ?? '')
		: '';
const SAVE_KEY = 'strato:game:v1' + PROFILE;
const SETTINGS_KEY = 'strato:settings:v1' + PROFILE;
const STATS_KEY = 'strato:stats:v1' + PROFILE;
/** A guest's last online game, so they can rejoin after closing the app. */
const GUEST_KEY = 'strato:guest:v1' + PROFILE;
/** The current online game's table talk, so a reload doesn't lose it from the replay. */
const TALK_KEY = 'strato:talk:v1' + PROFILE;
const CLIENT_KEY = 'strato:client:v1' + PROFILE;

/**
 * In development, true only for the first open tab, so another tab plays as a second person.
 * Real players always use the device's identity: a fresh tab must get back into its seat.
 */
function claimDevice(): Promise<boolean> {
	if (!import.meta.env.DEV || typeof navigator === 'undefined' || !navigator.locks) return Promise.resolve(true);
	return new Promise((resolve) => {
		navigator.locks
			.request(CLIENT_KEY, { ifAvailable: true }, (lock) => {
				resolve(lock !== null);
				return lock ? new Promise<void>(() => {}) : undefined;
			})
			.catch(() => resolve(true));
	});
}

/** Who this device is in an online game. */
export interface Online {
	role: 'host' | 'guest';
	code: string;
	/** connecting: guest looking for the host; away: guest lost the host mid-game. */
	status: 'connecting' | 'lobby' | 'playing' | 'away';
	seats: LobbySeat[];
	/** This device's seat in the game, once it has started. */
	me: PlayerId | null;
	/** Every seat played on this device: `me`, plus the host's local people. */
	mine: PlayerId[];
	/** Whether each game seat's device is connected (bots and the host always are). */
	connected: boolean[];
	hostName: string;
	/** How many times the host has changed hands; the newest host wins. */
	epoch: number;
	/** The host's switches for chat and reactions. */
	talk: Talk;
	/** Guest only: why joining is stuck, once Trystero says so. */
	problem?: Problem;
}

/** A chat message shown for a moment next to its sender's avatar. */
export interface Bubble {
	id: number;
	seat: PlayerId;
	text: string;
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
	| { kind: 'swap'; player: PlayerId; row: number; col: number; placed: number; discarded: number }
	| { kind: 'discard'; value: number };

/** What the table reads to draw itself: the live game (the store) or a replay of a finished one. */
export interface TableSource {
	readonly view: GameView | null;
	/** Whose grid is on screen. */
	readonly focus: PlayerId | null;
	readonly busy: boolean;
	readonly dealing: boolean;
	readonly deal: number;
	readonly dealAt: number;
	readonly mode: 'swap' | 'flip';
	readonly toast: Toast | null;
	readonly clearing: Clearing[];
	readonly banner: { title: string; sub: string } | null;
	readonly canAct: boolean;
	readonly online: Online | null;
	onMotion: ((motion: Motion) => void) | null;
	isBot(player: PlayerId | null | undefined): boolean;
	/** Someone holding this device plays this seat. */
	isHere(player: PlayerId): boolean;
	/** The seat the big grid rests on when every grid is on screen. */
	readonly homeSeat: PlayerId | null;
	/** Read aloud by screen readers when someone chats or reacts. */
	readonly said: string;
	readonly bursts: Burst[];
	readonly bubbles: Bubble[];
	name(player: PlayerId): string;
}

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
	/** Chat and reactions for games this device hosts. */
	talk: Talk;
	/** Hide other people's floating reactions on this device. */
	muteReactions: boolean;
}

interface Saved {
	/** Set when this device hosted the game online, so a reload can reopen the room. */
	online?: { code: string; seats: LobbySeat[]; epoch?: number; talk?: Talk } | null;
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
	myName: '',
	talk: TALK_ON,
	muteReactions: false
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
		// Classic deck and column clears are no longer options; older saved settings may still say otherwise.
		rules: {
			...DEFAULT_RULES,
			...(s.rules && typeof s.rules === 'object' ? s.rules : {}),
			deck: 'classic',
			clear_columns: true
		},
		myName: typeof s.myName === 'string' ? s.myName.slice(0, 14) : '',
		talk: cleanTalk(s.talk),
		muteReactions: s.muteReactions === true
	};
}

function cleanTalk(raw: unknown): Talk {
	const t = (raw && typeof raw === 'object' ? raw : {}) as Partial<Talk>;
	return { chat: t.chat !== false, reactions: t.reactions !== false };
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
	/** A finished game being watched back, shown over whatever screen is underneath. */
	replay = $state<ReplayPlayer | null>(null);
	/** The last few finished games on this device, newest first. */
	recent = $state<ArchivedGame[]>([]);
	/** Chat and reactions in this online game, oldest first. */
	lines = $state<TalkLine[]>([]);
	/** Reactions floating up from avatars right now. */
	bursts = $state<Burst[]>([]);
	/** Chat messages showing next to their senders' avatars right now. */
	bubbles = $state<Bubble[]>([]);
	/** Whether the Table talk column is open on wide screens, kept between the game and its replay. */
	dockOpen = $state(true);
	/** Chat messages from others since the Table talk feed was last open. */
	unread = $state(0);
	/** Read aloud by screen readers when someone chats or reacts. */
	said = $state('');
	/** How many Table talk feeds are on screen; unread only counts while there are none. */
	feedViews = 0;
	/** Host only: the id for the next chat line. */
	private lineId = 1;
	// The host allows the same rate with a bigger burst, since jitter can bunch messages; never a faster sustained rate.
	private sendChat = new RateLimit(5, 1000);
	private sendReact = new RateLimit(6, 300);
	private chatLimit = new RateLimit(7, 1000);
	private reactLimit = new RateLimit(8, 300);
	/** A guest sent a move and is waiting for the host to apply it. */
	private pending = $state(false);
	private room: Room | null = null;
	private hostPeer: string | null = null;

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
	/** Counts fresh deals; the table plays the shuffle-and-deal animation when it changes. */
	deal = $state(0);
	/** True while that animation plays; nobody moves until the cards are down. */
	dealing = $state(false);
	/** When the current deal began (performance.now()), so a late-mounting table stays in step. */
	dealAt = 0;
	private dealTimer: ReturnType<typeof setTimeout> | undefined;
	/** A full-width announcement such as the last round, shown for a moment. */
	banner = $state<{ title: string; sub: string } | null>(null);
	private bannerTimer: ReturnType<typeof setTimeout> | undefined;

	/** True when a computer plays this seat. */
	isBot(player: PlayerId | null | undefined): boolean {
		return player !== null && player !== undefined && !!this.view?.players[player]?.bot;
	}

	isHere(player: PlayerId): boolean {
		return this.online ? this.online.mine.includes(player) : !this.isBot(player);
	}

	get homeSeat(): PlayerId | null {
		if (this.online) return this.online.me;
		return this.view?.players.find((p) => p.bot === null)?.id ?? null;
	}

	/** Whether the person holding this device may act on the grid on screen right now. */
	get canAct(): boolean {
		if (this.busy || this.dealing || this.pending || this.focus === null) return false;
		if (this.online) return this.online.status === 'playing' && this.online.mine.includes(this.focus);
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
		void listGames(PROFILE).then((games) => (this.recent = games));
		const title = document.title;
		addEventListener('visibilitychange', () => {
			if (!document.hidden) document.title = title;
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
		if (bots.length && bots.every((b) => b !== null)) return 'At least one seat needs a person';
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
		this.clearTalk();
		this.mode = 'swap';
		this.view = engine.view();
		this.screen = 'game';
		this.beginDeal();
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
			if (saved.online?.code) {
				this.lines = this.storedTalk(gameId(saved.game as string));
				this.reopenHosting(saved.online.code, saved.online.seats ?? [], saved.online.epoch ?? 0, cleanTalk(saved.online.talk));
			}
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
		clearTimeout(this.dealTimer);
		clearTimeout(this.bannerTimer);
		this.overlay = 'none';
		this.toast = null;
		this.banner = null;
		this.clearing = [];
		this.busy = false;
		this.dealing = false;
	}

	private beginDeal() {
		const players = this.view?.players.length ?? 2;
		clearTimeout(this.dealTimer);
		this.deal += 1;
		this.dealAt = performance.now();
		this.dealing = true;
		this.dealTimer = setTimeout(() => {
			this.dealing = false;
			this.scheduleBot();
		}, dealDuration(players));
	}

	private showBanner(title: string, sub: string) {
		clearTimeout(this.bannerTimer);
		this.banner = { title, sub };
		this.bannerTimer = setTimeout(() => (this.banner = null), 2400);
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
			else this.showToast(`Waiting for ${this.online.hostName}`, 'plain');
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

	// ---- replays ----

	/** The finished game on the table, ready to archive or replay; null if it kept no move log. */
	finishedGame(): ArchivedGame | null {
		const save = (this.online?.role === 'guest' ? this.mirror : this.engine)?.save() ?? null;
		if (!save || !this.view) return null;
		const mine = this.online
			? this.online.mine
			: this.view.players.flatMap((p) => (p.bot === null ? [p.id] : []));
		return archiveEntry(save, this.view, this.history, mine, this.daily, this.online !== null, this.lines);
	}

	/** Watches a finished game back: one from Recent games, or the one just played. */
	openReplay(entry: ArchivedGame | null = null): boolean {
		const game = entry ?? this.finishedGame();
		const player = game ? ReplayPlayer.open(game, { muteReactions: this.settings.muteReactions }) : null;
		if (!player) {
			this.showToast("This game can't be replayed", 'plain');
			return false;
		}
		this.replay?.destroy();
		this.replay = player;
		this.setWatching(true);
		return true;
	}

	closeReplay() {
		this.replay?.destroy();
		this.replay = null;
		this.setWatching(false);
	}

	private async archive() {
		const entry = this.finishedGame();
		if (entry) this.recent = await archiveGame(entry, PROFILE);
	}

	/** Online, lets the others see who's still watching the replay rather than ready to play. */
	private setWatching(on: boolean) {
		const online = this.online;
		if (!online) return;
		if (online.role === 'guest') {
			if (this.hostPeer) this.room?.send({ t: 'watching', on }, this.hostPeer);
			return;
		}
		online.seats = online.seats.map((s) => (s.host ? { ...s, watching: on } : s));
		this.broadcastSeats();
	}

	/** Host: seats changed outside a move; tell everyone. */
	private broadcastSeats() {
		if (this.online?.status === 'lobby') this.broadcastLobby();
		else this.sendSeats();
	}

	// ---- online play: one device hosts and runs the engine; the others send moves and show what it sends ----
	//
	// Joining: the host announces itself to each new peer ('host'), signed for that peer alone; the guest
	// answers with 'hello', signing the host's one-time challenge with its device key. Guests accept game
	// messages only from the announced host. Every update carries a backup of the whole game, so if the host disappears
	// the next connected person in seat order takes over, and a host that comes back steps down.

	private identity: Identity | null = null;
	/** Host only: which seat key each connected peer has proven it holds. */
	private peerKey = new Map<string, string>();
	/** Host only: the one-time challenge sent to each peer, consumed by its hello. */
	private challenges = new Map<string, string>();
	/** Guest only: its own copy of the game, kept in step with the host's, for taking over if it disappears. */
	private mirror: Engine | null = null;
	/** The last step this device applied (guest) or sent (host). */
	private seq = 0;
	/** Guest only: asked the host for the whole game and waiting for it. */
	private resyncing = false;
	/** The online game the talk belongs to, so a rejoin or reload keeps its earlier chat. */
	private gameId: string | null = null;
	/** Guest only: when it last asked for the whole game. */
	private resyncAt = 0;
	/** Host only: when each peer was last sent the whole game on request, so asking can't flood the host. */
	private resynced = new Map<string, number>();
	/** Guest only: the current host's game seat (-1 in the lobby), for settling two hosts at once. */
	private hostSeat = -1;
	/** Guest only: when we started following the current host. */
	private hostSince = 0;
	private migrateTimer: ReturnType<typeof setTimeout> | undefined;
	private pendingTimer: ReturnType<typeof setTimeout> | undefined;
	private connectTimer: ReturnType<typeof setTimeout> | undefined;
	/** Guest only: whether this attempt ever reached the host, so a wrong code can time out. */
	private reachedHost = false;

	private get myKey(): string {
		return this.identity?.key ?? '';
	}

	private async ensureKey() {
		if (this.identity) return;
		let storage: Storage | null = null;
		let stored: string | null = null;
		try {
			storage = sessionStorage.getItem(CLIENT_KEY) !== null || !(await claimDevice()) ? sessionStorage : localStorage;
			stored = storage.getItem(CLIENT_KEY);
		} catch {
			stored = null;
		}
		this.identity = await loadIdentity(stored, (jwks) => {
			try {
				storage?.setItem(CLIENT_KEY, jwks);
			} catch {
				// Without storage the device gets a new identity next time, like a new phone.
			}
		});
	}

	/** Opens a room with this device as host; `others` fill seats straight away (bot null: a person sharing this device). */
	async hostOnline(name: string, others: { name: string; bot: Difficulty | null }[] = []) {
		const me = name.trim().slice(0, 14) || 'Host';
		this.saveSettings({ myName: me });
		this.leaveOnline();
		await this.ensureKey();
		this.engine = null;
		write(SAVE_KEY, null);
		const code = newRoomCode();
		const seats: LobbySeat[] = [{ name: me, bot: null, host: true, online: true, key: this.myKey }];
		for (const o of others.slice(0, 7)) {
			const name = uniqueName(o.name, seats.map((s) => s.name));
			seats.push({ name, bot: o.bot, online: true, ...(o.bot === null && { local: true }) });
		}
		this.online = {
			role: 'host',
			code,
			status: 'lobby',
			seats,
			me: null,
			mine: [],
			connected: [],
			hostName: me,
			epoch: 0,
			talk: { ...this.settings.talk }
		};
		this.freshLineIds();
		this.openRoomAs(code);
		this.screen = 'lobby';
	}

	/** After a reload, the host reopens the same room so guests reconnect on their own. */
	private reopenHosting(code: string, seats: LobbySeat[], epoch: number, talk: Talk) {
		const host = seats.find((s) => s.host);
		this.online = {
			role: 'host',
			code,
			status: 'playing',
			seats: seats.map((s) => ({ ...s, online: s.host === true || s.local === true || s.bot !== null || s.standIn === true })),
			me: null,
			mine: [],
			connected: [],
			hostName: host?.name ?? 'Host',
			epoch,
			talk
		};
		void this.ensureKey();
		this.freshLineIds();
		this.openRoomAs(code);
		this.mapSeats();
	}

	private openRoomAs(code: string) {
		this.room = openRoom(code, {
			message: (m, peer) => {
				if (!isMessage(m)) return;
				if (this.online?.role === 'host') void this.onHostMessage(m, peer);
				else this.onGuestMessage(m, peer);
			},
			join: (peer) => {
				if (this.online?.role === 'host') void this.announce(peer);
			},
			leave: (peer) => this.onPeerGone(peer),
			problem: (problem) => this.onRoomProblem(problem)
		});
	}

	/** Tells one peer (or every connected peer) that this device hosts, with a fresh challenge each. */
	private async announce(peer?: string) {
		const online = this.online;
		await this.ensureKey();
		if (online?.role !== 'host' || !this.identity || !this.room) return;
		const identity = this.identity;
		const room = this.room;
		const seat = online.me ?? -1;
		for (const target of peer ? [peer] : room.peers()) {
			// Challenges are per peer and sent only to that peer, so nobody can borrow another's.
			// An unanswered one is reused, so a reply to an earlier announcement still verifies.
			const challenge = this.challenges.get(target) ?? nonce();
			this.challenges.set(target, challenge);
			const claim = { code: online.code, epoch: online.epoch, seat, name: online.hostName, challenge, to: target };
			const sig = await identity.sign(hostText(claim));
			room.send({ t: 'host', epoch: claim.epoch, seat, name: claim.name, pub: identity.pub, sig, challenge }, target);
		}
	}

	/**
	 * Checks a host announcement was signed for this device (so it can't be relayed), and that its key
	 * owns the seat and name it claims when we know the seats.
	 */
	private async trustedHost(m: Extract<Message, { t: 'host' }>, seats: LobbySeat[]): Promise<boolean> {
		const online = this.online;
		const room = this.room;
		if (!online || !room) return false;
		const claim = { code: online.code, epoch: m.epoch, seat: m.seat, name: m.name, challenge: m.challenge, to: await room.self() };
		if (!(await verify(m.pub, hostText(claim), m.sig))) return false;
		if (m.seat >= 0 && this.view && this.view.players[m.seat]?.name !== m.name) return false;
		if (seats.length === 0) return true;
		const key = await fingerprint(m.pub);
		return seats.some((s) => s.key === key && s.name === m.name);
	}

	private async sayHello(peer: string, challenge: string, name: string) {
		const online = this.online;
		await this.ensureKey();
		if (!online || !this.identity) return;
		const sig = await this.identity.sign(helloText(online.code, challenge));
		this.room?.send({ t: 'hello', pub: this.identity.pub, sig, name }, peer);
	}

	/** The whole game, as a joining guest gets it. */
	private shared() {
		const online = this.online!;
		return {
			epoch: online.epoch,
			seats: online.seats,
			backup: this.engine?.save() ?? '',
			connected: online.connected,
			talk: online.talk
		};
	}

	addOnlineBot(level: Difficulty) {
		const online = this.online;
		if (online?.role !== 'host' || online.status !== 'lobby' || online.seats.length >= 8) return;
		const taken = online.seats.map((s) => s.name);
		const name = ['Nova', 'Kai', 'Mira', 'Orbit', 'Comet', 'Juno', 'Vega', 'Luna'].find((n) => !taken.includes(n)) ?? 'Bot';
		online.seats = [...online.seats, { name: uniqueName(name, taken), bot: level, online: true }];
		this.broadcastLobby();
	}

	/** Changes a bot seat's level in the lobby. */
	/** Host: another person who'll play on this device. */
	addOnlineLocal() {
		const online = this.online;
		if (online?.role !== 'host' || online.status !== 'lobby' || online.seats.length >= 8) return;
		const name = uniqueName(`Player ${online.seats.length + 1}`, online.seats.map((s) => s.name));
		online.seats = [...online.seats, { name, bot: null, online: true, local: true }];
		this.broadcastLobby();
	}

	/** Host: renames a local person. Seats are matched by name, so names stay unique. */
	renameOnlineLocal(index: number, name: string) {
		const online = this.online;
		const seat = online?.seats[index];
		if (online?.role !== 'host' || online.status !== 'lobby' || !seat?.local) return;
		const others = online.seats.filter((_, i) => i !== index).map((s) => s.name);
		const next = uniqueName(name.trim().slice(0, 14) || `Player ${index + 1}`, others);
		online.seats = online.seats.map((s, i) => (i === index ? { ...s, name: next } : s));
		this.broadcastLobby();
	}

	setOnlineBot(index: number, bot: Difficulty) {
		const online = this.online;
		const seat = online?.seats[index];
		if (online?.role !== 'host' || online.status !== 'lobby' || !seat?.bot) return;
		online.seats = online.seats.map((s, i) => (i === index ? { ...s, bot } : s));
		this.broadcastLobby();
	}

	removeOnlineSeat(index: number) {
		const online = this.online;
		const seat = online?.seats[index];
		if (!online || online.role !== 'host' || online.status !== 'lobby' || !seat || seat.host) return;
		online.seats = online.seats.filter((_, i) => i !== index);
		for (const [peer, key] of this.peerKey) {
			if (key === seat.key) {
				this.room?.send({ t: 'closed' }, peer);
				this.peerKey.delete(peer);
			}
		}
		this.broadcastLobby();
	}

	/** Deals a new online game for everyone in the lobby (also "Play again"). People who left get a stand-in bot. */
	startOnline(): string | null {
		const online = this.online;
		if (online?.role !== 'host') return null;
		if (online.seats.length < 2) return 'Invite someone or add a bot';
		online.seats = online.seats.map((s) => ({
			...s,
			standIn: s.bot === null && !s.host && !s.online
		}));
		const error = this.start(
			online.seats.map((s) => s.name),
			online.seats.map((s) => s.bot ?? (s.standIn ? 'intermediate' : null)),
			this.settings.rules,
			this.settings.shuffleSeats,
			null,
			false
		);
		if (error) return error;
		online.status = 'playing';
		this.mapSeats();
		this.syncFocus(true);
		this.persist();
		for (const [peer] of this.peerKey) this.syncGuest(peer);
		return null;
	}

	/** Host: a bot plays for someone who left, keeping their seat, cards and total until they're back. */
	standInFor(player: PlayerId) {
		const online = this.online;
		const name = this.view?.players[player]?.name;
		const seat = online?.seats.find((s) => s.name === name);
		if (!online || online.role !== 'host' || !this.engine || !seat || seat.bot !== null || seat.online) return;
		const result = this.engine.setBot(player, 'intermediate');
		if (!result.ok) return;
		online.seats = online.seats.map((s) => (s === seat ? { ...s, standIn: true } : s));
		this.view = this.engine.view();
		this.note(`A bot is playing for ${name}`);
		this.persist();
		this.sendStep({ t: 'bot', player, bot: 'intermediate' });
		this.mapSeats();
		this.sendSeats();
		this.scheduleBot();
	}

	/** Works out the host's seat and who's connected, from seat names (shuffling moves seats). */
	private mapSeats() {
		const online = this.online;
		const view = this.view ?? this.engine?.view() ?? null;
		if (!online || !view) return;
		const host = online.seats.find((s) => s.host);
		online.me = view.players.findIndex((p) => p.name === host?.name);
		online.mine = view.players.flatMap((p) =>
			online.seats.some((s) => s.name === p.name && (s.host || s.local) && s.bot === null && !s.standIn) ? [p.id] : []
		);
		online.connected = view.players.map((p) => {
			const seat = online.seats.find((s) => s.name === p.name);
			return !!seat && (seat.online || seat.bot !== null || seat.standIn === true);
		});
	}

	private seatFor(key: string): PlayerId | null {
		const seat = this.online?.seats.find((s) => s.key === key);
		const index = seat && this.view ? this.view.players.findIndex((p) => p.name === seat.name) : -1;
		return index >= 0 ? index : null;
	}

	private async onHostMessage(m: Message, peer: string) {
		const online = this.online;
		if (!online || online.role !== 'host') return;
		if (m.t === 'host') {
			// Another device claims to host: real only if someone took over while we were gone. It must hold
			// a seat, have a newer handover (a tie goes to the lower seat), and not be our guest right now.
			const newer = m.epoch > online.epoch || (m.epoch === online.epoch && m.seat < (online.me ?? -1));
			const others = online.seats.filter((s) => !s.host);
			const ourGuest = this.peerKey.has(peer) || [...this.peerKey.values()].includes(await fingerprint(m.pub));
			if (newer && !ourGuest && (await this.trustedHost(m, others))) this.stepDown(peer, m);
			else void this.announce(peer);
			return;
		}
		if (m.t === 'hello') {
			const challenge = this.challenges.get(peer);
			this.challenges.delete(peer);
			if (!challenge || !(await verify(m.pub, helloText(online.code, challenge), m.sig))) {
				this.room?.send({ t: 'nope', message: "Couldn't join. Try again" }, peer);
				return;
			}
			const key = await fingerprint(m.pub);
			for (const [p, k] of this.peerKey) if (k === key && p !== peer) this.peerKey.delete(p);
			let seat = online.seats.find((s) => s.key === key);
			if (!seat) {
				if (online.status !== 'lobby') {
					this.room?.send({ t: 'nope', message: 'That game already started' }, peer);
					return;
				}
				if (online.seats.length >= 8) {
					this.room?.send({ t: 'nope', message: 'That game is full' }, peer);
					return;
				}
				seat = {
					name: uniqueName(m.name, online.seats.map((s) => s.name)),
					bot: null,
					online: true,
					key
				};
				online.seats = [...online.seats, seat];
			}
			this.peerKey.set(peer, key);
			const returning = seat.standIn === true;
			online.seats = online.seats.map((s) => (s.key === key ? { ...s, online: true, standIn: false } : s));
			if (online.status === 'lobby') {
				this.broadcastLobby();
				return;
			}
			const index = this.seatFor(key);
			if (returning && index !== null && this.engine) {
				this.engine.setBot(index, null);
				this.view = this.engine.view();
				this.note(`${seat.name} is back`);
				this.sendStep({ t: 'bot', player: index, bot: null });
			}
			this.mapSeats();
			this.syncGuest(peer);
			this.sendSeats();
			this.persist();
			return;
		}
		if (m.t === 'resync') {
			const now = performance.now();
			if (!this.peerKey.has(peer) || now - (this.resynced.get(peer) ?? -Infinity) < 2000) return;
			this.resynced.set(peer, now);
			this.syncGuest(peer);
			return;
		}
		if (m.t === 'watching') {
			const key = this.peerKey.get(peer);
			if (!key) return;
			online.seats = online.seats.map((s) => (s.key === key ? { ...s, watching: m.on } : s));
			this.broadcastSeats();
			return;
		}
		if (m.t === 'act') {
			const key = this.peerKey.get(peer);
			const seat = key ? this.seatFor(key) : null;
			if (seat === null || online.status !== 'playing') {
				this.room?.send({ t: 'nope', message: "You're not in this game" }, peer);
				return;
			}
			const refused = hostOnlyReason(m.action, online.hostName);
			if (refused) {
				this.room?.send({ t: 'nope', message: refused }, peer);
				return;
			}
			this.dispatch(seat, m.action, peer);
			return;
		}
		if (m.t === 'say' || m.t === 'react') {
			const key = this.peerKey.get(peer);
			const seat = key ? this.seatFor(key) : null;
			if (seat !== null) this.hostTalk(seat, m.t === 'say' ? { text: m.text } : { emoji: m.emoji });
		}
	}

	/** Host: checks a chat message or reaction from `seat` against the switches and limits, then sends it to everyone. */
	private hostTalk(seat: PlayerId, said: { text: string } | { emoji: Reaction }): boolean {
		const online = this.online;
		if (online?.role !== 'host' || online.status !== 'playing' || !this.view) return false;
		const now = performance.now();
		let line: TalkLine;
		const base = { id: this.lineId, seat, round: this.view.round, at: this.log.length, frame: this.engine?.moveCount() ?? 0 };
		if ('text' in said) {
			const text = cleanChat(said.text);
			if (!online.talk.chat || !text || !this.chatLimit.take(seat, now)) return false;
			line = { ...base, text };
		} else {
			if (!online.talk.reactions || !this.reactLimit.take(seat, now)) return false;
			line = { ...base, emoji: said.emoji };
		}
		this.lineId += 1;
		this.addLine(line);
		this.room?.send({ t: 'talk', line });
		return true;
	}

	private onPeerGone(peer: string) {
		const online = this.online;
		if (!online) return;
		if (online.role === 'guest') {
			if (peer !== this.hostPeer) return;
			this.hostPeer = null;
			online.status = online.status === 'lobby' ? 'connecting' : 'away';
			this.scheduleTakeover();
			return;
		}
		const key = this.peerKey.get(peer);
		this.peerKey.delete(peer);
		this.challenges.delete(peer);
		// A guest who reloaded is already back on a new connection; the old one closing changes nothing.
		if (!key || [...this.peerKey.values()].includes(key)) return;
		online.seats = online.seats.map((s) => (s.key === key ? { ...s, online: false, watching: false } : s));
		if (online.status === 'lobby') this.broadcastLobby();
		else {
			this.mapSeats();
			this.sendSeats();
		}
	}

	private broadcastLobby() {
		if (this.online) this.room?.send({ t: 'lobby', epoch: this.online.epoch, seats: this.online.seats });
	}

	/** Host: who's sitting where and who's connected changed, but not the game. */
	private sendSeats() {
		const online = this.online;
		if (online) this.room?.send({ t: 'seats', seats: online.seats, connected: online.connected, talk: online.talk });
	}

	/** Host: every guest applies the same change to its own copy, so no one needs the whole game again. */
	private sendStep(op: Op) {
		if (this.online?.role !== 'host' || !this.engine) return;
		this.seq += 1;
		this.room?.send({ t: 'step', seq: this.seq, op, check: checksum(this.engine.save()) });
	}

	private syncGuest(peer: string) {
		const key = this.peerKey.get(peer);
		const seat = key ? this.seatFor(key) : null;
		if (seat === null || !this.view || !this.online) return;
		this.room?.send(
			{
				t: 'sync',
				seq: this.seq,
				seat,
				view: this.view,
				log: this.log,
				history: this.history,
				hostName: this.online.hostName,
				lines: this.lines.slice(-KEEP_LINES),
				...this.shared()
			},
			peer
		);
	}

	/** Joins someone else's game by its four-letter code. */
	async joinOnline(code: string, name: string) {
		const me = name.trim().slice(0, 14) || 'Guest';
		this.saveSettings({ myName: me });
		this.leaveOnline();
		await this.ensureKey();
		this.online = {
			role: 'guest',
			code,
			status: 'connecting',
			seats: [],
			me: null,
			mine: [],
			connected: [],
			hostName: '',
			epoch: 0,
			talk: TALK_ON
		};
		this.rejoin = { code, name: me };
		write(GUEST_KEY, this.rejoin);
		this.reachedHost = false;
		clearTimeout(this.connectTimer);
		// Long enough for Trystero to report a failed connection (up to ~25s) before we give up on the code.
		this.connectTimer = setTimeout(() => {
			if (this.online?.role !== 'guest' || this.reachedHost) return;
			this.showToast(`Couldn't find room ${code}`, 'plain');
			this.leaveOnline(true);
		}, 30000);
		this.openRoomAs(code);
		this.screen = 'lobby';
	}

	/** A guest still looking for the host learns why it's stuck: say so and stay, in case a retry gets through. */
	private onRoomProblem(problem: Problem) {
		const online = this.online;
		if (online?.role !== 'guest' || online.status !== 'connecting' || this.reachedHost) return;
		clearTimeout(this.connectTimer);
		online.problem = problem;
	}

	/** A guest hears from a host: follow it if we have none (or two claimed at once), and it proves itself. */
	private async onHostAnnounced(m: Extract<Message, { t: 'host' }>, peer: string) {
		const online = this.online;
		if (!online || online.role !== 'guest') return;
		// Two hosts at once only happens right after a handover, so a lower seat wins only then.
		const tieBreak =
			m.epoch === online.epoch &&
			online.epoch > 0 &&
			Date.now() - this.hostSince < 30000 &&
			m.seat < this.hostSeat &&
			peer !== this.hostPeer;
		if (!((this.hostPeer === null && m.epoch >= online.epoch) || tieBreak)) return;
		if (!(await this.trustedHost(m, online.seats))) return;
		clearTimeout(this.migrateTimer);
		this.hostPeer = peer;
		this.hostSeat = m.seat;
		this.hostSince = Date.now();
		online.epoch = m.epoch;
		online.hostName = m.name;
		await this.sayHello(peer, m.challenge, this.rejoin?.name ?? this.myName());
	}

	private myName(): string {
		const online = this.online;
		if (!online) return '';
		if (online.me !== null && this.view) return this.view.players[online.me]?.name ?? '';
		return online.seats.find((s) => s.key === this.myKey)?.name ?? '';
	}

	private onGuestMessage(m: Message, peer: string) {
		const online = this.online;
		if (!online || online.role !== 'guest') return;
		if (m.t === 'host') {
			void this.onHostAnnounced(m, peer);
			return;
		}
		// Game messages count only from the announced host, so other guests can't pose as it.
		if (peer !== this.hostPeer) return;
		this.reachedHost = true;
		online.problem = undefined;
		switch (m.t) {
			case 'lobby':
				online.seats = m.seats;
				online.hostName = m.seats.find((s) => s.host)?.name ?? online.hostName;
				online.status = 'lobby';
				this.screen = 'lobby';
				break;
			case 'sync': {
				this.resetTransient();
				this.setPending(false);
				this.mirror?.free();
				const mirror = Engine.load(m.backup);
				if (isEngineError(mirror)) {
					this.mirror = null;
					this.showToast("This game needs a newer Strato. Reload to update", 'plain');
					this.leaveOnline(true);
					return;
				}
				this.mirror = mirror;
				this.seq = m.seq;
				this.resyncing = false;
				online.seats = m.seats;
				online.me = m.seat;
				online.mine = [m.seat];
				online.connected = m.connected;
				online.status = 'playing';
				online.hostName = m.hostName;
				this.view = m.view;
				this.log = m.log;
				this.history = m.history;
				// Correct the host's copy, e.g. a `false` lost while it was away.
				const mine = m.seats.find((s) => s.name === m.view.players[m.seat]?.name);
				if (!!mine?.watching !== !!this.replay) this.room?.send({ t: 'watching', on: !!this.replay }, peer);
				online.talk = m.talk ?? TALK_ON;
				{
					// Back in the same game: keep the chat from before, which the host only sends the end of.
					const id = gameId(m.backup);
					const had = id !== null && id === this.gameId ? this.lines : this.storedTalk(id);
					this.clearTalk();
					this.gameId = id;
					this.lines = mergeLines(
						had,
						(m.lines ?? [])
							.filter(isTalkLine)
							.map((l) => (l.text === undefined ? l : { ...l, text: cleanChat(l.text) }))
							.filter((l) => l.text !== '')
					);
					this.saveTalk();
				}
				if (m.view.phase.phase === 'flip_to_start' && m.view.players.every((p) => faceUpCount(p.grid) === 0)) {
					this.beginDeal();
				}
				this.syncFocus(true);
				{
					const phase = m.view.phase.phase;
					this.overlay = phase === 'match_over' ? 'match' : phase === 'round_over' ? 'round' : 'none';
					// Missed the end while away: keep it for replays now (the same game is only kept once).
					if (phase === 'match_over') void this.archive();
				}
				this.screen = 'game';
				break;
			}
			case 'step':
				this.applyStep(m);
				break;
			case 'seats':
				online.seats = m.seats;
				online.connected = m.connected;
				if (m.talk) {
					this.noteTalk(online.talk, m.talk, online.hostName);
					online.talk = m.talk;
				}
				break;
			case 'talk':
				if (online.status === 'playing') this.addLine(m.line);
				break;
			case 'nope':
				this.setPending(false);
				this.showToast(m.message, 'plain');
				if (online.status === 'connecting') this.leaveOnline(true);
				break;
			case 'closed':
				this.showToast(`${online.hostName || 'The host'} ended the game`, 'plain');
				this.leaveOnline(true);
				break;
		}
	}

	private askResync() {
		this.resyncing = true;
		this.resyncAt = performance.now();
		if (this.hostPeer) this.room?.send({ t: 'resync' }, this.hostPeer);
	}

	/** Guest: applies the host's change to this device's copy; a gap or a mismatch asks for the whole game. */
	private applyStep(m: { seq: number; op: Op; check: string }) {
		const mirror = this.mirror;
		// Before the first sync (joining, or back from away) steps mean nothing yet.
		if (this.online?.status !== 'playing' || !mirror || m.seq <= this.seq) return;
		if (this.resyncing) {
			// The host may have missed the ask (it was busy reconnecting, say): ask again now and then.
			if (performance.now() - this.resyncAt > 3000) this.askResync();
			return;
		}
		const before = this.view;
		let events: GameEvent[] = [];
		let ok = m.seq === this.seq + 1;
		if (ok && m.op.t === 'act') {
			const result = mirror.apply(m.op.player, m.op.action);
			ok = result.ok;
			if (result.ok) events = result.events;
		} else if (ok && m.op.t === 'bot') ok = mirror.setBot(m.op.player, m.op.bot).ok;
		if (!ok || checksum(mirror.save()) !== m.check) {
			this.askResync();
			return;
		}
		this.seq = m.seq;
		this.setPending(false);
		this.view = mirror.view();
		if (m.op.t === 'bot') {
			const name = this.view.players[m.op.player]?.name;
			this.note(m.op.bot ? `A bot is playing for ${name}` : `${name} is back`);
		} else if (events.length) {
			this.react(events, before);
			const cleared = events.some((e) => e.type === 'column_cleared');
			this.syncFocus(before?.phase.phase === 'round_over', cleared ? 1600 : 1100);
		}
	}

	/**
	 * The host has gone. Give it time to come back (a reload takes a few seconds), then the first
	 * connected person in seat order takes over, the next one a little later in case they're gone too.
	 */
	private scheduleTakeover() {
		clearTimeout(this.migrateTimer);
		const online = this.online;
		if (!online || online.role !== 'guest') return;
		const names = this.view?.players.map((p) => p.name) ?? [];
		const rank = successionRank(online.seats, online.connected, online.status === 'connecting' ? [] : names, this.myName());
		if (rank < 0) return;
		this.migrateTimer = setTimeout(() => {
			if (this.online?.role === 'guest' && this.hostPeer === null) this.becomeHost();
		}, 10000 + rank * 6000);
	}

	private becomeHost() {
		const online = this.online;
		if (!online) return;
		const me = this.myName();
		if (!me) return;
		const engine = online.status === 'away' ? this.mirror : null;
		const playing = engine !== null;
		if (engine) {
			this.engine = engine;
			this.mirror = null;
			this.setup = {
				names: online.seats.map((s) => s.name),
				bots: online.seats.map((s) => s.bot),
				rules: engine.view().rules,
				seed: 0,
				shuffle_seats: true
			};
		}
		// In the lobby the old host's local people simply leave with it; mid-game they keep their seats.
		if (!playing) online.seats = online.seats.filter((s) => !s.local);
		online.seats = online.seats.map((s) => ({
			...s,
			online: s.name === me ? true : s.host || s.local ? false : s.online,
			host: s.name === me,
			watching: s.name === me ? !!this.replay : false,
			// They were on the old host's device; a stand-in bot can play for them from here.
			local: false
		}));
		online.role = 'host';
		online.epoch += 1;
		online.hostName = me;
		this.freshLineIds();
		this.hostPeer = null;
		this.peerKey.clear();
		this.challenges.clear();
		write(GUEST_KEY, null);
		this.rejoin = null;
		if (playing && this.engine) {
			online.status = 'playing';
			this.view = this.engine.view();
			this.mapSeats();
			this.persist();
			this.syncFocus(true);
		} else {
			online.status = 'lobby';
			this.screen = 'lobby';
		}
		void this.announce();
		this.showToast("You're the host now", 'sky');
	}

	/** A host that hears from a newer host becomes a guest of it. */
	private stepDown(peer: string, m: Extract<Message, { t: 'host' }>) {
		const online = this.online;
		if (!online) return;
		const name = this.myName() || online.hostName;
		clearTimeout(this.botTimer);
		this.engine = null;
		write(SAVE_KEY, null);
		this.hasSave = false;
		this.peerKey.clear();
		this.challenges.clear();
		online.role = 'guest';
		online.status = 'away';
		// Until the new host's sync, this device plays no seat (its local people now have none at all).
		online.me = null;
		online.mine = [];
		online.epoch = m.epoch;
		online.hostName = m.name;
		this.hostPeer = peer;
		this.hostSeat = m.seat;
		this.hostSince = Date.now();
		this.rejoin = { code: online.code, name };
		write(GUEST_KEY, this.rejoin);
		void this.sayHello(peer, m.challenge, name);
	}

	private setPending(value: boolean) {
		clearTimeout(this.pendingTimer);
		this.pending = value;
		// A move that never got an answer (dropped message) mustn't freeze the table.
		if (value) this.pendingTimer = setTimeout(() => (this.pending = false), 6000);
	}

	private sendToHost(action: Action): boolean {
		if (!this.hostPeer) {
			this.showToast(`Waiting for ${this.online?.hostName || 'the host'}`, 'plain');
			return false;
		}
		this.setPending(true);
		this.room?.send({ t: 'act', action }, this.hostPeer);
		return true;
	}

	/** Leaves the online game. A host closes the room for everyone. `toHome` also shows the home screen. */
	leaveOnline(toHome = false) {
		const online = this.online;
		const room = this.room;
		if (online?.role === 'host') {
			room?.send({ t: 'closed' });
			this.engine = null;
			write(SAVE_KEY, null);
			this.hasSave = false;
		}
		if (online?.role === 'guest') {
			write(GUEST_KEY, null);
			this.rejoin = null;
		}
		// Give the goodbye a moment to go out before the connections close.
		if (room) setTimeout(() => room.leave(), online?.role === 'host' ? 400 : 0);
		clearTimeout(this.migrateTimer);
		clearTimeout(this.connectTimer);
		this.room = null;
		this.hostPeer = null;
		this.hostSeat = -1;
		this.mirror?.free();
		this.mirror = null;
		this.seq = 0;
		this.resyncing = false;
		this.peerKey.clear();
		this.challenges.clear();
		this.online = null;
		this.clearTalk();
		this.setPending(false);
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
			this.showToast('Discard-pile cards must be swapped in', 'plain');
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
			this.showToast('Draw a card first', 'plain');
			return;
		}
		const cell = view.players[player].grid[row][col];
		if (cell.kind === 'empty') return;
		if (this.mode === 'flip') {
			if (cell.kind !== 'hidden') {
				this.showToast('Pick a face-down card', 'plain');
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
		if (this.online?.role === 'guest') return;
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

	// ---- table talk ----

	/** Sends a chat message from whoever is holding this device. */
	say(text: string): boolean {
		const online = this.online;
		if (!online || online.status !== 'playing' || !online.talk.chat || !cleanChat(text) || chatRoom(text) < 0) return false;
		return this.talk({ text });
	}

	/** Sends a quick reaction from whoever is holding this device. */
	sendReaction(emoji: Reaction) {
		const online = this.online;
		if (!online || online.status !== 'playing' || !online.talk.reactions) return;
		if (this.talk({ emoji })) haptics.tap();
	}

	/** False when the message wasn't sent, so the chat box keeps the text. */
	private talk(said: { text: string } | { emoji: Reaction }): boolean {
		const online = this.online!;
		const phase = this.view?.phase;
		const seat = speaker(online.mine, phase?.phase === 'turn' ? phase.player : this.focus, online.me);
		if (seat === null) return false;
		if (online.role === 'guest' && !this.hostPeer) {
			this.showToast(`Waiting for ${online.hostName || 'the host'}`, 'plain');
			return false;
		}
		const now = performance.now();
		if ('text' in said ? !this.sendChat.take(seat, now) : !this.sendReact.take(seat, now)) {
			if ('text' in said) this.showToast('Slow down a little', 'plain');
			return false;
		}
		if (online.role === 'host') return this.hostTalk(seat, said);
		this.room?.send('text' in said ? { t: 'say', text: said.text } : { t: 'react', emoji: said.emoji }, this.hostPeer!);
		return true;
	}

	/** Host: turns chat or reactions on or off for everyone, mid-game too. */
	setTalk(patch: Partial<Talk>) {
		const online = this.online;
		const talk = { ...(online?.talk ?? this.settings.talk), ...patch };
		this.saveSettings({ talk });
		if (online?.role !== 'host') return;
		if (online.status === 'playing') this.noteTalk(online.talk, talk, online.hostName);
		online.talk = talk;
		this.persist();
		if (online.status === 'playing') this.sendSeats();
	}

	setMuteReactions(muteReactions: boolean) {
		this.saveSettings({ muteReactions });
		if (muteReactions) this.bursts = this.bursts.filter((b) => this.online?.mine.includes(b.seat));
	}

	/** Records the host flipping a switch in the move log, in the same words on every device. */
	private noteTalk(before: Talk, after: Talk, host: string) {
		if (before.chat !== after.chat) this.note(`${host} turned chat ${after.chat ? 'on' : 'off'}`);
		if (before.reactions !== after.reactions) this.note(`${host} turned reactions ${after.reactions ? 'on' : 'off'}`);
	}

	private talkTimers = new Set<ReturnType<typeof setTimeout>>();

	private later(ms: number, run: () => void) {
		const timer = setTimeout(() => {
			this.talkTimers.delete(timer);
			run();
		}, ms);
		this.talkTimers.add(timer);
	}

	/** Shows a chat line or reaction that the host has accepted. */
	private addLine(received: TalkLine) {
		const online = this.online;
		// Cleaned again on arrival: a host that took over may run code that never cleaned it.
		const line = received.text === undefined ? received : { ...received, text: cleanChat(received.text) };
		if (line.text === '' || !online || !this.view?.players[line.seat] || this.lines.some((l) => l.id === line.id)) return;
		this.lines = [...this.lines.slice(-(KEEP_ALL - 1)), line];
		this.saveTalk();
		const fromHere = online.mine.includes(line.seat);
		const name = this.name(line.seat);
		if (line.emoji) {
			if (fromHere || !this.settings.muteReactions) {
				this.said = `${name} reacted ${line.emoji}`;
				this.bursts = addBurst(this.bursts, line.seat, line.emoji, nextId++, performance.now());
				this.later(BURST_MS + 50, () => (this.bursts = this.bursts.filter((b) => performance.now() - b.born < BURST_MS)));
				if (!fromHere) sfx.pop();
			}
			return;
		}
		this.said = `${name} says: ${line.text}`;
		if (fromHere) return;
		if (this.feedViews === 0) this.unread += 1;
		sfx.chat();
		const id = nextId++;
		this.bubbles = [...this.bubbles.filter((b) => b.seat !== line.seat), { id, seat: line.seat, text: line.text ?? '' }];
		this.later(3500, () => (this.bubbles = this.bubbles.filter((b) => b.id !== id)));
	}

	/** Host: ids past any already used, by this device or an earlier host, even across a reload. */
	private freshLineIds() {
		this.lineId = Math.max(this.lineId, Date.now(), ...this.lines.map((l) => l.id + 1));
	}

	/** This device's earlier talk for game `id`, kept through a reload. */
	private storedTalk(id: string | null): TalkLine[] {
		const stored = read<{ game?: unknown; lines?: unknown }>(TALK_KEY);
		return id !== null && stored?.game === id && Array.isArray(stored.lines) ? stored.lines.filter(isTalkLine) : [];
	}

	private saveTalk() {
		this.gameId ??= gameId((this.mirror ?? this.engine)?.save() ?? '');
		if (this.gameId) write(TALK_KEY, { game: this.gameId, lines: this.lines });
	}

	private clearTalk() {
		for (const t of this.talkTimers) clearTimeout(t);
		this.talkTimers.clear();
		this.lines = [];
		this.bursts = [];
		this.bubbles = [];
		this.unread = 0;
		this.said = '';
		// A new game; the next talk saved looks its id up again.
		this.gameId = null;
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
		this.sendStep({ t: 'act', player, action });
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
		// Online, every device flips its own opening pairs at once, one person at a time on a shared device.
		const waiting = this.online?.mine.find((id) => faceUpCount(view.players[id].grid) < 2);
		if (view.phase.phase === 'flip_to_start' && waiting !== undefined) return waiting;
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
				if (this.busy || this.dealing || this.botToMove !== bot || !this.engine) return;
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
		// Online, only this device's own moves buzz it.
		const byHuman = this.online ? actor !== null && this.online.mine.includes(actor) : !this.isBot(actor);
		const held = before?.phase.phase === 'turn' ? before.phase.held : null;
		for (const e of events) {
			switch (e.type) {
				case 'round_started':
					this.log = [];
					this.mode = 'swap';
					this.beginDeal();
					// Someone else may have dealt; their recap closes everywhere.
					clearTimeout(this.overlayTimer);
					this.overlay = 'none';
					break;
				case 'card_flipped': {
					// In the opening flips, only cards turned by people on this device are loud or buzz.
					const opening = before?.phase.phase === 'flip_to_start';
					const own = this.online ? this.online.mine.includes(e.player) : !this.isBot(e.player);
					sfx.flip(0, opening && !own ? 0.3 : 1);
					if (own && (opening || byHuman)) haptics.flip();
					if (opening) {
						this.note(`${this.name(e.player)} flipped a ${e.value}`);
					}
					break;
				}
				case 'first_player_chosen':
					this.showToast(`${this.name(e.player)} goes first`, 'sky');
					this.note(`${this.name(e.player)} goes first`);
					break;
				case 'turn_started':
					this.mode = 'swap';
					// Only a turn for someone holding this device chimes; bots' and remote players' turns stay quiet.
					if (this.online ? this.online.mine.includes(e.player) : !this.isBot(e.player)) {
						sfx.yourTurn();
						haptics.yourTurn();
						if (this.online && document.hidden) document.title = 'Your turn · Strato';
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
						player: e.player,
						row: e.row,
						col: e.col,
						placed: e.placed,
						discarded: e.discarded
					});
					const wasHidden = before?.players[e.player]?.grid[e.row]?.[e.col]?.kind === 'hidden';
					const got =
						held?.from === 'discard' ? `took the ${e.placed}` : `drew a ${e.placed}`;
					const gave = wasHidden ? `a hidden ${e.discarded}` : `a ${e.discarded}`;
					this.note(`${this.name(e.player)} ${got}, swapped out ${gave}`);
					break;
				}
				case 'discarded_held': {
					sfx.slide();
					this.emit({ kind: 'discard', value: e.value });
					const flipped = events.find(
						(f): f is Extract<GameEvent, { type: 'card_flipped' }> => f.type === 'card_flipped'
					);
					this.note(
						`${this.name(e.player)} drew a ${e.value}, discarded it, flipped a ${flipped?.value ?? '?'}`
					);
					break;
				}
				case 'column_cleared': {
					const id = nextId++;
					this.clearing = [...this.clearing, { id, player: e.player, col: e.col, value: e.value }];
					setTimeout(() => (this.clearing = this.clearing.filter((c) => c.id !== id)), 1700);
					sfx.columnClear();
					haptics.columnClear();
					if (this.view) this.saveStats(recordClear(this.stats, this.view, e.player, this.online?.mine ?? null));
					this.showToast(`${this.name(e.player)} cleared ${e.value}s`, 'coral');
					this.note(`${this.name(e.player)} cleared a column of ${e.value}s`);
					break;
				}
				case 'deck_reshuffled':
					this.showToast('Deck reshuffled', 'sky');
					this.note('Discard pile reshuffled into the deck');
					break;
				case 'last_round_started':
					sfx.lastRound();
					haptics.lastRound();
					this.showBanner('Last round', `${this.name(e.finisher)} went out`);
					this.note(`${this.name(e.finisher)} went out. Last round`);
					break;
				case 'cards_revealed':
					if (!revealedSound) {
						revealedSound = true;
						sfx.flip(0.2);
					}
					break;
				case 'round_ended': {
					this.history = [...this.history, e.result];
					if (this.view) this.saveStats(recordRound(this.stats, this.view, e.result, this.online?.mine ?? null));
					const r = e.result;
					if (r.doubled && r.finisher !== null) {
						this.note(
							`${this.name(r.finisher)} went out but wasn't lowest: ${r.raw[r.finisher]} doubled to ${r.scored[r.finisher]}`
						);
					}
					break;
				}
				case 'match_ended':
					if (this.view?.ended_early) this.note('Game ended early');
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
		let next = recordMatch(this.stats, view, this.online?.mine ?? null);
		if (this.daily) {
			const me = view.players.find((p) => p.bot === null);
			if (me) next = recordDaily(next, this.daily, { score: me.total, won: view.winners.includes(me.id) });
		}
		this.saveStats(next);
		void this.archive();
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
				this.online?.role === 'host'
					? { code: this.online.code, seats: this.online.seats.map((s) => ({ ...s, watching: false })), epoch: this.online.epoch, talk: this.online.talk }
					: null
		});
		this.hasSave = stored && this.view?.phase.phase !== 'match_over';
	}
}

export { faceUpCount };
export const game = new GameStore();
