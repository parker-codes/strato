// Plays a finished game back on the real table, like a video: seek anywhere, or play move by move.

import { sfx } from '../audio/sfx';
import { Replay, type GameView, type PlayerId, type ReplayStep } from '../engine';
import { isTalkLine, type TalkLine } from '../net/protocol';
import type { ArchivedGame } from './archive';
import { focusPlayer, narrate } from './logic';
import type { Bubble, Clearing, Motion, TableSource, Toast } from './store.svelte';
import { addBurst, BURST_MS, type Burst } from './talk';

export const SPEEDS = [1, 2, 4] as const;

/** How long a round's results stay up while playing: long enough to read, even at 4×. */
export function recapHold(speed: number): number {
	return Math.max(2500, 4000 / speed);
}

let nextId = 1;

/** How long a step stays on screen at 1×, so the table reads like the game did. */
function pause(step: ReplayStep | null): number {
	if (!step) return 900;
	if (step.events.some((e) => e.type === 'round_ended' || e.type === 'match_ended')) return 2400;
	if (step.events.some((e) => e.type === 'column_cleared')) return 1700;
	if (step.action.type === 'draw_from_deck' || step.action.type === 'take_discard') return 800;
	if (step.action.type === 'start_next_round') return 1400;
	return 1100;
}

export class ReplayPlayer implements TableSource {
	readonly entry: ArchivedGame;
	readonly rounds: number[];
	/** The last frame; frame k is the table after k moves. */
	readonly last: number;

	frame = $state(0);
	playing = $state(false);
	speed = $state<(typeof SPEEDS)[number]>(1);
	view = $state<GameView>() as GameView;
	focus = $state<PlayerId | null>(null);
	/** What the move that led to this frame did. */
	caption = $state('');
	toast = $state<Toast | null>(null);
	clearing = $state<Clearing[]>([]);
	banner = $state<{ title: string; sub: string } | null>(null);
	/** Chat and reactions up to this frame, placed for the feed by this replay's own rounds and moves. */
	lines = $state.raw<TalkLine[]>([]);
	bursts = $state<Burst[]>([]);
	bubbles = $state<Bubble[]>([]);
	said = $state('');
	/** The round's results are up, as they were at the table, until the next move or a tap. */
	recap = $state(false);

	// The table's live-game state, fixed for a replay: nothing is dealt, held up or tappable.
	readonly busy = false;
	readonly dealing = false;
	readonly mode = 'swap' as const;
	readonly canAct = false;
	readonly online = null;
	readonly deal = 0;
	readonly dealAt = 0;
	onMotion: ((motion: Motion) => void) | null = null;

	private replay: Replay;
	private muteReactions: boolean;
	/** Every stamped line, oldest first, with `round` and `at` counted in replay frames. */
	private placed: (TalkLine & { frame: number })[];
	/** What each step did, worked out once: index i is the move from frame i to i + 1. */
	private narrations: string[] = [];
	private talkTimers = new Set<ReturnType<typeof setTimeout>>();
	private timer: ReturnType<typeof setTimeout> | undefined;
	private toastTimer: ReturnType<typeof setTimeout> | undefined;
	private bannerTimer: ReturnType<typeof setTimeout> | undefined;

	/** Throws when the game can't be replayed; `ReplayPlayer.open` checks first. */
	private constructor(entry: ArchivedGame, replay: Replay, muteReactions: boolean) {
		this.entry = entry;
		this.replay = replay;
		this.muteReactions = muteReactions;
		this.rounds = replay.rounds;
		this.last = replay.length;
		this.placed = (entry.lines ?? [])
			.flatMap((l) => (!isTalkLine(l) || l.frame === undefined ? [] : [{ ...l, frame: Math.min(l.frame, this.last) }]))
			.sort((a, b) => a.frame - b.frame || a.id - b.id)
			.map((l) => {
				const r = this.roundOf(l.frame);
				return { ...l, round: r + 1, at: l.frame - this.rounds[r] };
			});
		this.show(0);
	}

	/** null when this game kept no move log or its save is damaged. */
	static open(entry: ArchivedGame, { muteReactions = false } = {}): ReplayPlayer | null {
		const replay = Replay.load(entry.save);
		if (!replay || !(replay instanceof Replay)) return null;
		return new ReplayPlayer(entry, replay, muteReactions);
	}

	name(player: PlayerId): string {
		return this.view.players[player]?.name ?? '';
	}

	/** This round's moves up to this frame, one line each, for the Table talk feed. */
	get log(): string[] {
		const out: string[] = [];
		for (let i = this.rounds[this.roundOf(this.frame)]; i < this.frame; i++) {
			this.narrations[i] ??= ((step) => (step ? narrate(step, this.replay.view(i)) : ''))(this.replay.step(i));
			out.push(this.narrations[i]);
		}
		return out;
	}

	isBot(player: PlayerId | null | undefined): boolean {
		return player !== null && player !== undefined && !!this.view.players[player]?.bot;
	}

	/** The seats this device played are the ones the table kept its big grid on. */
	isHere(player: PlayerId): boolean {
		return this.entry.mine.includes(player);
	}

	get homeSeat(): PlayerId | null {
		return this.entry.mine[0] ?? null;
	}

	/** The round a frame belongs to, 0-based. */
	roundOf(frame: number): number {
		let r = 0;
		while (r + 1 < this.rounds.length && this.rounds[r + 1] <= frame) r++;
		return r;
	}

	/** Jumps to a frame with no animation, as dragging the seek bar does. */
	seek(frame: number) {
		this.stopTimer();
		this.playing = false;
		clearTimeout(this.toastTimer);
		clearTimeout(this.bannerTimer);
		this.toast = null;
		this.banner = null;
		this.recap = false;
		this.clearTalk();
		this.show(Math.max(0, Math.min(this.last, Math.round(frame))));
	}

	/** One move forward, animated as it was played. Returns false at the end. */
	next(): boolean {
		if (this.frame >= this.last) return false;
		const step = this.replay.step(this.frame);
		const before = this.view;
		this.show(this.frame + 1, step, before);
		this.recap = !!step?.events.some((e) => e.type === 'round_ended');
		if (step) this.animate(step, before);
		this.talk(this.frame);
		return true;
	}

	prev() {
		this.seek(this.frame - 1);
	}

	play() {
		if (this.frame >= this.last) this.seek(0);
		this.playing = true;
		this.schedule(450 / this.speed);
	}

	pause() {
		this.playing = false;
		this.stopTimer();
	}

	/** Puts the results away and carries on: the next deal, or the next step when paused. */
	closeRecap() {
		if (!this.recap) return;
		this.recap = false;
		if (this.playing) this.schedule(250);
		else this.next();
	}

	toggle() {
		if (this.playing) this.pause();
		else this.play();
	}

	cycleSpeed() {
		this.speed = SPEEDS[(SPEEDS.indexOf(this.speed) + 1) % SPEEDS.length];
		if (this.playing) this.schedule(this.recap ? recapHold(this.speed) : 200 / this.speed);
	}

	destroy() {
		this.pause();
		clearTimeout(this.toastTimer);
		clearTimeout(this.bannerTimer);
		this.clearTalk();
		this.replay.free();
	}

	private schedule(delay: number) {
		this.stopTimer();
		this.timer = setTimeout(() => {
			if (!this.playing) return;
			if (!this.next()) {
				this.playing = false;
				return;
			}
			// Leave time to read chat sent at this point.
			const chat = this.placed.some((l) => l.frame === this.frame && l.text !== undefined);
			const wait = (pause(this.replay.step(this.frame - 1)) + (chat ? 1500 : 0)) / this.speed;
			this.schedule(this.recap ? Math.max(wait, recapHold(this.speed)) : wait);
		}, delay);
	}

	private stopTimer() {
		clearTimeout(this.timer);
	}

	/** Puts a frame on the table. `step` and `before` save looking them up again when known. */
	private show(frame: number, step?: ReplayStep | null, before?: GameView) {
		const prevFocus = this.focus;
		this.frame = frame;
		this.view = this.replay.view(frame);
		this.clearing = [];
		if (this.placed.length) this.lines = this.placed.filter((l) => l.frame <= frame);
		if (frame === 0) {
			this.caption = '';
			this.focus = focusPlayer(this.view);
			return;
		}
		step ??= this.replay.step(frame - 1);
		before ??= this.replay.view(frame - 1);
		this.caption = step ? narrate(step, before) : '';
		// The grid stays with whoever just moved, as it did in the game before it changed hands.
		const dealt = step?.action.type === 'start_next_round' || step?.action.type === 'end_match';
		this.focus = dealt || !step ? (focusPlayer(this.view) ?? prevFocus) : step.player;
	}

	/** Cards fly, columns pop and sounds play as they did at the table. */
	private animate(step: ReplayStep, before: GameView) {
		const held = before.phase.phase === 'turn' ? before.phase.held : null;
		for (const e of step.events) {
			switch (e.type) {
				case 'card_flipped':
					sfx.flip();
					break;
				case 'drew_from_deck':
				case 'took_discard':
					sfx.slide();
					this.motion({ kind: 'draw', from: e.type === 'drew_from_deck' ? 'deck' : 'discard', value: e.value });
					break;
				case 'swapped':
					sfx.place();
					this.motion({ kind: 'swap', player: e.player, row: e.row, col: e.col, placed: e.placed, discarded: e.discarded });
					break;
				case 'discarded_held':
					sfx.slide();
					this.motion({ kind: 'discard', value: held?.value ?? e.value });
					break;
				case 'column_cleared': {
					const id = nextId++;
					this.clearing = [...this.clearing, { id, player: e.player, col: e.col, value: e.value }];
					sfx.columnClear();
					this.showToast(`${before.players[e.player]?.name} cleared ${e.value}s`, 'coral');
					break;
				}
				case 'first_player_chosen':
					this.showToast(`${before.players[e.player]?.name} goes first`, 'sky');
					break;
				case 'deck_reshuffled':
					this.showToast('Deck reshuffled', 'sky');
					break;
				case 'last_round_started':
					sfx.lastRound();
					clearTimeout(this.bannerTimer);
					this.banner = { title: 'Last round', sub: `${before.players[e.finisher]?.name} went out` };
					this.bannerTimer = setTimeout(() => (this.banner = null), 2000 / this.speed);
					break;
			}
		}
	}

	/** A card flight takes 440ms; at 4× steps come faster than that, so cards just appear. */
	private motion(m: Motion) {
		if (this.speed < 4) this.onMotion?.(m);
	}

	/** Bubbles and rising reactions for what was said while the table showed `frame`, as they appeared live. */
	private talk(frame: number) {
		for (const line of this.placed) {
			if (line.frame !== frame) continue;
			const fromHere = this.entry.mine.includes(line.seat);
			const name = this.name(line.seat);
			if (line.emoji) {
				if (fromHere || !this.muteReactions) {
					this.said = `${name} reacted ${line.emoji}`;
					this.bursts = addBurst(this.bursts, line.seat, line.emoji, nextId++, performance.now());
					this.later(BURST_MS + 50, () => (this.bursts = this.bursts.filter((b) => performance.now() - b.born < BURST_MS)));
					if (!fromHere) sfx.pop();
				}
				continue;
			}
			this.said = `${name} says: ${line.text}`;
			if (fromHere) continue;
			sfx.chat();
			const id = nextId++;
			this.bubbles = [...this.bubbles.filter((b) => b.seat !== line.seat), { id, seat: line.seat, text: line.text ?? '' }];
			// Matches the bubble's own animation, which doesn't speed up.
			this.later(3500, () => (this.bubbles = this.bubbles.filter((b) => b.id !== id)));
		}
	}

	private later(ms: number, run: () => void) {
		const timer = setTimeout(() => {
			this.talkTimers.delete(timer);
			run();
		}, ms);
		this.talkTimers.add(timer);
	}

	private clearTalk() {
		for (const t of this.talkTimers) clearTimeout(t);
		this.talkTimers.clear();
		this.bursts = [];
		this.bubbles = [];
	}

	private showToast(text: string, tone: Toast['tone']) {
		clearTimeout(this.toastTimer);
		this.toast = { id: nextId++, text, tone };
		this.toastTimer = setTimeout(() => (this.toast = null), 2000 / this.speed);
	}
}
