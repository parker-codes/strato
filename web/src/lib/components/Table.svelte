<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { hapticsSupported } from '../audio/haptics';
	import { cubicIn, cubicOut } from 'svelte/easing';
	import { fade, fly as slide } from 'svelte/transition';
	import { sfx } from '../audio/sfx';
	import type { PlayerId } from '../engine/types';
	import { avatarColor, DEAL, dealGap, faceUpCount, focusPlayer, hiddenCount, shrinkLayout, tableLayout, tablePadding } from '../game/logic';
	import PlayerIcon from './PlayerIcon.svelte';
	import { game, type Motion, type TableSource } from '../game/store.svelte';
	import type { ReplayPlayer } from '../game/replay.svelte';
	import ReplayBar from './ReplayBar.svelte';
	import Card from './Card.svelte';
	import Grid from './Grid.svelte';
	import RulesSheet from './RulesSheet.svelte';
	import MatchOver from './MatchOver.svelte';
	import RoundOver from './RoundOver.svelte';
	import ReactionPicker from './ReactionPicker.svelte';
	import Scores from './Scores.svelte';
	import Sheet from './Sheet.svelte';
	import TableTalk from './TableTalk.svelte';
	import TalkLayer from './TalkLayer.svelte';
	import Toggle from './Toggle.svelte';

	/** Set to show a finished game instead of the live one: same table, nothing tappable. */
	let { replay = null }: { replay?: ReplayPlayer | null } = $props();
	// The source never changes while the table is mounted: the replay screen mounts its own table.
	// svelte-ignore state_referenced_locally
	const src: TableSource = replay ?? game;
	// Read once the results show; a save from before move logs can't be replayed.
	const replayable = $derived(!replay && game.overlay === 'match' && game.finishedGame() !== null);

	let panel = $state<'none' | 'scores' | 'talk' | 'menu' | 'rules' | 'end' | 'leave' | 'peek'>('none');
	let peekId = $state<PlayerId | null>(null);

	const view = $derived(src.view!);
	const phase = $derived(view.phase);
	const n = $derived(view.players.length);
	const focus = $derived(src.focus);
	/** Whose move it is (or whose opening flips are due). */
	const actor = $derived(focus !== null ? view.players[focus] : null);
	let vw = $state(typeof window !== 'undefined' ? innerWidth : 400);
	let vh = $state(typeof window !== 'undefined' ? innerHeight : 800);
	let tableEl = $state<HTMLDivElement>();
	let centerEl = $state<HTMLElement>();
	/** Padding beyond what tableLayout assumes: phone notches and home bars (safe-area insets). */
	let insets = $state(0);
	/** Height the draw area overflowed by at this screen size; it only grows, so cards never cover the prompt. */
	let squeeze = $state(0);
	/** Height a replay's seek bar takes from the bottom of the table. */
	let reserve = $state(0);
	/** Online on a wide screen, Table talk sits in a column at the side instead of a sheet. */
	const DOCK = 320;
	// A replay docks exactly when its game did, so the same grids fit.
	const canDock = $derived((replay ? replay.entry.online : game.online !== null) && vw >= 1180);
	const docked = $derived(canDock && game.dockOpen);
	/** Whether every grid fits on this screen with this many players, and how big the cards are. */
	const layout = $derived.by(() => {
		const w = docked ? vw - DOCK : vw;
		return shrinkLayout(tableLayout(w, vh - insets - squeeze, n), w, vh - insets - squeeze, reserve);
	});

	$effect(() => {
		void [vw, vh, n];
		if (!tableEl) return;
		const css = getComputedStyle(tableEl);
		reserve = replay ? parseFloat(css.getPropertyValue('--replay-bar')) || 0 : 0;
		insets = Math.max(0, parseFloat(css.paddingTop) + parseFloat(css.paddingBottom) - tablePadding(vw) - reserve);
		squeeze = 0;
	});

	$effect(() => {
		// Primitives only: once cards stop shrinking (at their minimum), nothing re-runs this.
		void [layout.cw, layout.all, phase.phase, src.mode, src.focus, src.busy, src.toast?.id];
		if (!centerEl) return;
		const el = centerEl;
		// Measure after card animations settle, so a flip's overshoot isn't taken for overflow.
		const timer = setTimeout(() => {
			const over = overflow(el);
			if (over > 2 && squeeze < vh / 3) squeeze += over;
		}, 700);
		return () => clearTimeout(timer);
	});

	/**
	 * How far the draw area's in-flow content overruns it. Not scrollHeight: that counts floating pieces (the
	 * reaction tray, toasts) and transforms, which squeezing can't fix, so the cards would shrink forever.
	 */
	function overflow(el: HTMLElement): number {
		const css = getComputedStyle(el);
		const kids = [...el.children].filter(
			(k): k is HTMLElement => k instanceof HTMLElement && k.offsetParent !== null && getComputedStyle(k).position !== 'absolute'
		);
		if (!kids.length) return 0;
		const heights = kids.map((k) => k.offsetHeight);
		const need = css.flexDirection.startsWith('row')
			? Math.max(...heights)
			: heights.reduce((a, b) => a + b, 0) + (parseFloat(css.rowGap) || 0) * (kids.length - 1);
		return need - el.clientHeight;
	}
	let lastPerson: PlayerId | null = null;
	const home = $derived.by(() => {
		// The big grid moves between the people holding this device, never to a bot or a remote player.
		const here = (id: PlayerId | null): id is PlayerId => id !== null && src.isHere(id);
		if (here(focus)) lastPerson = focus;
		if (here(lastPerson)) return lastPerson;
		return src.homeSeat ?? focus;
	});
	// With every grid on screen the big one stays with this device's person; otherwise it follows the turn.
	const mainId = $derived(layout.all ? home : focus);
	/** The player whose grid fills the bottom of the screen. */
	const me = $derived(mainId !== null ? view.players[mainId] : null);
	const current = $derived(phase.phase === 'turn' ? phase.player : null);
	/** The one seat marked as moving: the turn's player, or whoever's opening flips are on screen. */
	const ringId = $derived(current ?? focus);
	/** A bot is playing the grid on screen; nothing is tappable for it. */
	const botTurn = $derived(src.isBot(focus) && !src.busy);
	const online = $derived(src.online);
	/** This device's person can act on the grid on screen. */
	const myMove = $derived(src.canAct);
	const held = $derived(phase.phase === 'turn' && !src.busy ? phase.held : null);
	const awaitingDraw = $derived(phase.phase === 'turn' && !held && myMove);
	/** Everyone but the big grid, in seat order after it. */
	const others = $derived(
		mainId === null
			? view.players
			: Array.from({ length: n - 1 }, (_, i) => view.players[(mainId + 1 + i) % n])
	);
	const flipsLeft = $derived(actor ? 2 - faceUpCount(actor.grid) : 0);

	/** Someone who left and is holding the game up: their turn, or their opening flips. */
	const blocker = $derived.by(() => {
		if (!online || online.status !== 'playing') return null;
		const away = (id: PlayerId) => view.players[id].bot === null && !online.connected[id];
		if (phase.phase === 'turn') return away(phase.player) ? view.players[phase.player] : null;
		if (phase.phase === 'flip_to_start') {
			return view.players.find((p) => away(p.id) && faceUpCount(p.grid) < 2) ?? null;
		}
		return null;
	});

	const prompt = $derived.by(() => {
		if (replay) return replay.caption;
		if (!actor || game.dealing) return '';
		if (online?.status === 'away') return `Waiting for ${online.hostName}…`;
		if (botTurn) return `${actor.name} is thinking…`;
		if (game.busy) {
			const next = game.view && focusPlayer(game.view);
			return next !== null && next !== undefined ? `Next up: ${view.players[next].name}` : '';
		}
		if (blocker && online?.role !== 'host') return `Waiting for ${blocker.name}…`;
		if (online && !myMove) {
			if (phase.phase === 'flip_to_start') return 'Waiting for everyone to flip…';
			if (phase.phase === 'turn') return `${actor.name}'s turn`;
			return '';
		}
		// A shared phone needs the name so the right person picks it up.
		const shared = !online || online.mine.length > 1;
		const say = (text: string) => (shared ? `${actor.name}: ${text[0].toLowerCase()}${text.slice(1)}` : text);
		if (phase.phase === 'flip_to_start') return say(flipsLeft === 1 ? 'Flip one more' : 'Flip two cards');
		if (awaitingDraw) return say(view.discard_top !== null ? `Draw or take the ${view.discard_top}` : 'Draw a card');
		if (held) return src.mode === 'flip' ? 'Flip a face-down card' : `Swap the ${held.value} into your grid`;
		return '';
	});

	function isTarget(row: number, col: number): boolean {
		if (!me || !myMove || me.id !== focus) return false;
		const cell = me.grid[row][col];
		if (phase.phase === 'flip_to_start') return cell.kind === 'hidden' && flipsLeft > 0;
		if (!held) return false;
		if (src.mode === 'flip') return cell.kind === 'hidden';
		return cell.kind !== 'empty';
	}

	// The table turns to the next player: the old grid slides off left as the new one arrives from the right.
	const still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	const seatOut = { x: -120, duration: still ? 0 : 260, easing: cubicIn };
	const seatIn = { x: 120, duration: still ? 0 : 340, delay: still ? 0 : 140, easing: cubicOut };

	// ---- cards flying between deck, discard, hand and grid ----

	interface Flight {
		id: number;
		value: number;
		from: DOMRect;
		to: DOMRect;
		done: () => void;
	}

	let flights = $state<Flight[]>([]);
	let hideHand = $state(false);
	let hideDiscard = $state(false);
	/** A grid slot waiting for a card in flight: `player:row-col`. */
	let hideSlot = $state<string | null>(null);
	let deckEl = $state<HTMLElement>();
	let discardEl = $state<HTMLElement>();
	let handEl = $state<HTMLElement>();
	let mineEl = $state<HTMLElement>();
	let flightId = 0;

	function fly(value: number, from: DOMRect | undefined, to: DOMRect | undefined, done: () => void) {
		if (!from || !to) return done();
		flights = [...flights, { id: ++flightId, value, from, to, done }];
	}

	async function launch(m: Motion) {
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		if (m.kind === 'draw') hideHand = true;
		if (m.kind === 'swap') {
			hideSlot = `${m.player}:${m.row}-${m.col}`;
			hideDiscard = true;
		}
		if (m.kind === 'discard') hideDiscard = true;
		await tick();
		const hand = handEl?.getBoundingClientRect();
		const discard = discardEl?.getBoundingClientRect();
		if (m.kind === 'draw') {
			const from = m.from === 'deck' ? deckEl?.getBoundingClientRect() : discard;
			fly(m.value, from, hand, () => (hideHand = false));
		} else if (m.kind === 'swap') {
			// The card goes to the mover's own grid, wherever it is on screen.
			const grid = [...document.querySelectorAll<HTMLElement>('.table .grid[data-player]')].find(
				(g) => g.dataset.player === String(m.player) && g.getClientRects().length > 0
			);
			const slot = (grid ?? mineEl)
				?.querySelector<HTMLElement>(`[data-cell="${m.row}-${m.col}"]`)
				?.getBoundingClientRect();
			fly(m.placed, hand, slot, () => (hideSlot = null));
			fly(m.discarded, slot, discard, () => (hideDiscard = false));
		} else {
			fly(m.value, hand, discard, () => (hideDiscard = false));
		}
	}

	function flyTo(node: HTMLElement, f: Flight) {
		const scale = f.to.width / f.from.width;
		const dx = f.to.left - f.from.left;
		const dy = f.to.top - f.from.top;
		const animation = node.animate(
			[
				{ transform: 'translate(0, 0) rotate(-4deg) scale(1)' },
				{
					offset: 0.5,
					transform: `translate(${dx / 2}px, ${dy / 2 - 36}px) rotate(6deg) scale(${((1 + scale) / 2) * 1.08})`
				},
				{ transform: `translate(${dx}px, ${dy}px) rotate(0) scale(${scale})` }
			],
			{ duration: 440, easing: 'cubic-bezier(0.3, 0.9, 0.35, 1)', fill: 'forwards' }
		);
		let landed = false;
		const land = () => {
			if (landed) return;
			landed = true;
			f.done();
			flights = flights.filter((x) => x.id !== f.id);
		};
		animation.onfinish = land;
		// Backgrounded tabs can pause animations; never leave a card hidden waiting on one.
		const fallback = setTimeout(land, 900);
		return {
			destroy: () => {
				clearTimeout(fallback);
				animation.cancel();
			}
		};
	}

	onMount(() => {
		src.onMotion = (m) => void launch(m);
		return () => {
			src.onMotion = null;
			// Deal and riffle cards live on <body>; don't leave any behind on another screen.
			for (const el of document.querySelectorAll('.deal-ghost')) el.remove();
		};
	});

	/** The slot to keep empty in `id`'s grid while its card is still flying. */
	const hiddenFor = (id: PlayerId) => (hideSlot?.startsWith(`${id}:`) ? hideSlot.slice(hideSlot.indexOf(':') + 1) : null);

	let dealt = 0;
	$effect(() => {
		const token = src.deal;
		if (!src.dealing || token === dealt) return;
		dealt = token;
		void tick().then(playDeal);
	});

	const shown = (el: Element | null | undefined): el is HTMLElement => !!el && el.getClientRects().length > 0;

	/** Riffles the deck, then sends cards round the table one at a time, each landing in its slot. */
	function playDeal() {
		const deck = deckEl;
		if (!shown(deck) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		const from = deck.getBoundingClientRect();
		// Delays count from when the deal began, so cards land when the store expects.
		const late = performance.now() - src.dealAt;
		const cx = from.left + from.width / 2;
		const cy = from.top + from.height / 2;
		// A table that mounts late joins the riffle partway rather than skipping it.
		if (late < DEAL.shuffle - 300) {
			sfx.shuffle(Math.max(0, RIFFLE.start - late) / 1000);
			riffle(deck, from, late);
		}
		const gap = dealGap(n);
		const root = deck.closest('.table') ?? document;
		// Look each seat's grid and ring up once, by data attribute rather than a built selector.
		const gridOf = new Map<string, HTMLElement>();
		for (const el of root.querySelectorAll<HTMLElement>('.grid[data-player]')) {
			if (shown(el) && !gridOf.has(el.dataset.player!)) gridOf.set(el.dataset.player!, el);
		}
		const ringOf = new Map<string, HTMLElement>();
		for (const el of root.querySelectorAll<HTMLElement>('.seat[data-player]')) {
			const ring = el.querySelector('.ring');
			if (shown(ring)) ringOf.set(el.dataset.player!, ring);
		}
		const players = view.players.slice(0, 8);
		// The first discard turns up once everyone has their cards.
		discardEl?.animate(
			[{ transform: 'rotateY(90deg) scale(0.8)', opacity: 0 }, { transform: 'none', opacity: 1 }],
			{ duration: 260, delay: Math.max(0, DEAL.shuffle + 12 * n * gap + 120 - late), easing: 'ease-out', fill: 'backwards' }
		);
		let k = 0;
		for (let card = 0; card < 12; card++) {
			for (const p of players) {
				const delay = Math.max(0, DEAL.shuffle + k++ * gap - late);
				const grid = gridOf.get(String(p.id));
				if (grid) {
					const cell = grid.querySelectorAll<HTMLElement>('[data-cell]')[card];
					if (!cell) continue;
					const to = cell.getBoundingClientRect();
					const dx = cx - (to.left + to.width / 2);
					const dy = cy - (to.top + to.height / 2);
					const start = Math.min(1.6, from.width / Math.max(1, to.width));
					cell.animate(
						[
							{ transform: `translate(${dx}px, ${dy}px) rotate(${card % 2 ? 9 : -9}deg) scale(${start})`, opacity: 0 },
							{ opacity: 1, offset: 0.12 },
							{ transform: 'none', opacity: 1 }
						],
						{ duration: DEAL.fly, delay, easing: 'cubic-bezier(.2,.75,.25,1)', fill: 'backwards' }
					);
					if (p.id === focus) sfx.deal(delay / 1000);
				} else if (card % 3 === 0) {
					const ring = ringOf.get(String(p.id));
					if (ring) ghost(from, ring.getBoundingClientRect(), delay);
				}
			}
		}
	}

	// Riffle timing (ms) within DEAL.shuffle: split into two packets, then cards fall back in turn.
	const RIFFLE = { split: 260, start: 340, step: 48, fall: 80, cards: 12 };

	/** Two packets of card backs split off the deck and fall back together, alternating sides. */
	function riffle(deck: HTMLElement, from: DOMRect, late: number) {
		const total = DEAL.shuffle;
		const at = (ms: number) => Math.min(1, ms / total);
		deck.style.visibility = 'hidden';
		let left = RIFFLE.cards;
		for (let i = 0; i < RIFFLE.cards; i++) {
			const el = document.createElement('div');
			el.className = 'deal-ghost';
			Object.assign(el.style, {
				left: `${from.left}px`,
				top: `${from.top}px`,
				width: `${from.width}px`,
				height: `${from.height}px`
			});
			document.body.append(el);
			const side = i % 2 ? 1 : -1;
			const lift = -i * 0.7;
			const out = `translate(${side * from.width * 0.72}px, ${lift - 6}px) rotate(${side * 9}deg)`;
			const home = `translate(0, ${lift}px) rotate(${((i % 3) - 1) * 1.5}deg)`;
			const drop = RIFFLE.start + i * RIFFLE.step;
			const animation = el.animate(
				[
					{ offset: 0, transform: `translate(0, ${lift}px)`, zIndex: 30 + i },
					{ offset: at(RIFFLE.split), transform: out, zIndex: 30 + i },
					{ offset: at(drop), transform: out, zIndex: 30 + i },
					{ offset: at(drop + RIFFLE.fall), transform: home, zIndex: 60 + i },
					{ offset: 0.9, transform: home, zIndex: 60 + i },
					{ offset: 1, transform: `translate(0, ${lift}px) scale(1.03)`, zIndex: 60 + i }
				],
				{ duration: total, delay: -late, easing: 'ease-in-out', fill: 'both' }
			);
			const done = () => {
				el.remove();
				if (--left === 0) deck.style.visibility = '';
			};
			animation.onfinish = done;
			animation.oncancel = done;
		}
	}

	/** A loose card back flying from the deck to a seat that has no grid on screen. */
	function ghost(from: DOMRect, to: DOMRect, delay: number) {
		const el = document.createElement('div');
		el.className = 'deal-ghost';
		Object.assign(el.style, {
			left: `${from.left}px`,
			top: `${from.top}px`,
			width: `${from.width}px`,
			height: `${from.height}px`
		});
		document.body.append(el);
		const dx = to.left + to.width / 2 - (from.left + from.width / 2);
		const dy = to.top + to.height / 2 - (from.top + from.height / 2);
		const animation = el.animate(
			[
				{ transform: 'none', opacity: 0 },
				{ opacity: 1, offset: 0.1 },
				{ transform: `translate(${dx}px, ${dy}px) rotate(14deg) scale(0.35)`, opacity: 0.2 }
			],
			{ duration: DEAL.fly, delay, easing: 'cubic-bezier(.3,.6,.3,1)', fill: 'both' }
		);
		const done = () => el.remove();
		animation.onfinish = done;
		animation.oncancel = done;
	}

	$effect(() => {
		// A new player's grid takes over the bottom; nothing of the old one should stay hidden.
		void focus;
		hideSlot = null;
	});

	function peek(id: PlayerId) {
		peekId = id;
		panel = 'peek';
	}

	function close() {
		panel = 'none';
	}

	function openTalk() {
		if (canDock) game.dockOpen = !game.dockOpen;
		else panel = panel === 'talk' ? 'none' : 'talk';
	}

	// Widening the window with the sheet open would show the feed twice.
	$effect(() => {
		if (canDock && panel === 'talk') panel = 'none';
	});

	const talk = $derived(online?.talk ?? null);
	/** The game on the table was played online, so its feed has table talk. */
	const talkOnline = $derived(replay ? replay.entry.online : online !== null);
	const showPicker = $derived(online?.status === 'playing' && !!talk?.reactions && online.mine.length > 0);
</script>

<p class="visually-hidden" role="status" aria-live="polite">{src.toast?.text ?? ''}</p>
<p class="visually-hidden" role="status" aria-live="polite">{src.said}</p>

<svelte:window bind:innerWidth={vw} bind:innerHeight={vh} />

<div
	bind:this={tableEl}
	class="table"
	class:all={layout.all}
	class:replaying={replay !== null}
	class:docked
	style="--opp-n: {Math.max(1, others.length)}; --cw: {layout.cw}px; --ow: {layout.ow}px; --dock: {DOCK}px"
	inert={panel !== 'none' || (!replay && game.overlay !== 'none')}
>
	<header>
		<div class="brand">
			<div class="mark logo" aria-hidden="true"></div>
			<span class="round">Round {view.round}</span>
			{#if replay}
				<span class="replay-tag">Replay</span>
			{:else if view.finisher !== null}
				<span class="last">Last round</span>
			{/if}
		</div>
		<div class="chips" aria-label="Total scores">
			{#each view.players as p (p.id)}
				<span class="chip" class:active={p.id === current} title={p.name}>
					<span class="dot" style="background: {avatarColor(p.id)}"></span><span class="chip-name">{p.name}</span>
					<strong>{p.total}</strong>
				</span>
			{/each}
		</div>
		<div class="tools">
			<button
				type="button"
				class="icon-btn talk-btn"
				aria-label={talkOnline ? `Table talk${!replay && game.unread ? `, ${game.unread} unread` : ''}` : 'This round'}
				aria-pressed={canDock ? docked : panel === 'talk'}
				onclick={openTalk}
			>
				{#if talkOnline}
					<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"
						><path
							d="M4 4h12a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 16 14H9l-4 3v-3H4a1.5 1.5 0 0 1-1.5-1.5v-7A1.5 1.5 0 0 1 4 4Z"
							fill="none"
							stroke="currentColor"
							stroke-width="1.9"
							stroke-linejoin="round"
						/></svg
					>
				{:else}
					<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"
						><path d="M7 5h10M7 10h10M7 15h10" stroke="currentColor" stroke-width="2" stroke-linecap="round" /><circle
							cx="3.5"
							cy="5"
							r="1.2"
							fill="currentColor"
						/><circle cx="3.5" cy="10" r="1.2" fill="currentColor" /><circle cx="3.5" cy="15" r="1.2" fill="currentColor" /></svg
					>
				{/if}
				{#if !replay && game.unread && !docked}<span class="badge" aria-hidden="true">{Math.min(game.unread, 99)}</span>{/if}
			</button>
			{#if replay}
			<button type="button" class="icon-btn" aria-label="Close replay" onclick={() => game.closeReplay()}>
				<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"
					><path d="M3 3l10 10M13 3 3 13" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg
				>
			</button>
			{:else}
			<button
				type="button"
				class="icon-btn"
				aria-label="Scores"
				aria-pressed={panel === 'scores'}
				onclick={() => (panel = panel === 'scores' ? 'none' : 'scores')}
			>
				<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"
					><path d="M4 16V9M10 16V4M16 16v-5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" /></svg
				>
			</button>
			<button type="button" class="icon-btn" aria-label="Menu" onclick={() => (panel = 'menu')}>
				<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"
					><path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg
				>
			</button>
			{/if}
		</div>
	</header>

	<!-- Phones: every seat as an avatar; tap one to see that grid. -->
	<nav class="seats" aria-label="Players" style="--n: {n}">
		{#each view.players as p (p.id)}
			<button type="button" class="seat" data-player={p.id} onclick={() => peek(p.id)} aria-label="See {p.name}'s cards">
				<span class="ring" class:turn={p.id === ringId}>
					<span class="avatar" data-avatar={p.id} style="background: {avatarColor(p.id)}"><PlayerIcon bot={p.bot !== null} /></span>
				</span>
				<span class="seat-name">{p.name}</span>
				{#if p.bot}<span class="bot-tag">bot</span>
				{:else if online && online.mine.length === 1 && online.me === p.id}<span class="bot-tag you">you</span>
				{:else if online && !online.connected[p.id]}<span class="bot-tag away">away</span>
				{:else if online?.seats.find((s) => s.name === p.name)?.watching}<span class="bot-tag away">replay</span>{/if}
				<span class="seat-total" class:active={p.id === current}>{p.total}</span>
			</button>
		{/each}
	</nav>

	<!-- Wider screens: everyone else's grid, next player first. -->
	<section class="opponents" aria-label="Other players">
		{#each others as p (p.id)}
			<div class="opp" class:next={p.id === ringId}>
				<div class="opp-head">
					<span class="avatar sm" data-avatar={p.id} style="background: {avatarColor(p.id)}"><PlayerIcon bot={p.bot !== null} /></span>
					<span class="opp-name">{p.name}{#if p.bot}<span class="bot-tag inline">bot</span>{/if}</span>
					<span class="opp-score" aria-label="showing {p.visible_score}"><span class="word">showing</span><strong>{p.visible_score}</strong></span>
				</div>
				<Grid player={p} width="var(--ow)" gap="4px" clearing={src.clearing} hide={hiddenFor(p.id)} />
				{#if hiddenCount(p.grid) <= 2 && hiddenCount(p.grid) > 0 && phase.phase === 'turn'}
					<span class="warn">{hiddenCount(p.grid)} hidden left</span>
				{/if}
			</div>
		{/each}
	</section>

	<section class="center" bind:this={centerEl} aria-label="Draw area">
		{#if src.toast}
			{#key src.toast.id}
				<div class="toast {src.toast.tone}" data-motion="still" aria-hidden="true">{src.toast.text}</div>
			{/key}
		{/if}

		<div class="piles">
			<div class="pile">
				<button
					bind:this={deckEl}
					type="button"
					class="deck"
					class:target={awaitingDraw}
					disabled={!awaitingDraw}
					aria-label="Draw from the deck, {view.deck_size} cards"
					onclick={() => game.tapDeck()}
				></button>
				<span class="pile-label">Deck · {view.deck_size}</span>
			</div>
			<div class="pile">
				<div class="spot" bind:this={discardEl} style:visibility={hideDiscard ? 'hidden' : null}>
				{#if view.discard_top !== null}
					{#key view.discard_size}
						<div class="drop">
							<Card
								cell={{ kind: 'revealed', value: view.discard_top }}
								width="var(--pw)"
								target={awaitingDraw}
								label={awaitingDraw
									? `Take the ${view.discard_top} from the discard pile`
									: `Discard pile, ${view.discard_top} on top`}
								onclick={replay ? undefined : () => game.tapDiscard()}
							/>
						</div>
					{/key}
				{:else}
					<Card cell={{ kind: 'empty' }} width="var(--pw)" />
				{/if}
				</div>
				<span class="pile-label">Discard</span>
			</div>
			<div class="divider" aria-hidden="true"></div>
			<div class="pile">
				<div class="spot" bind:this={handEl} style:visibility={hideHand ? 'hidden' : null}>
				{#if held}
					{#key `${current}-${held.value}-${held.from}`}
						<Card
							cell={{ kind: 'revealed', value: held.value }}
							width="var(--hw)"
							glow
							label="In hand: {held.value}"
						/>
					{/key}
				{:else}
					<div class="hand-slot" aria-hidden="true"></div>
				{/if}
				</div>
				<span class="pile-label hand">In hand</span>
			</div>
			{#if showPicker}
				<div class="react-spot"><ReactionPicker onpick={(emoji) => game.sendReaction(emoji)} /></div>
			{/if}
		</div>

		<div class="actions">
			{#if held && myMove}
				<button
					type="button"
					class="btn {game.mode === 'swap' ? 'btn-amber' : 'btn-navy'}"
					aria-pressed={game.mode === 'swap'}
					onclick={() => game.setMode('swap')}>Keep + swap</button
				>
				<span class="or" aria-hidden="true">or</span>
				<button
					type="button"
					class="btn {game.mode === 'flip' ? 'btn-amber' : 'btn-navy'}"
					aria-pressed={game.mode === 'flip'}
					disabled={held.from === 'discard'}
					onclick={() => game.setMode('flip')}>Discard + flip</button
				>
			{/if}
			<p class="prompt" aria-live="polite">{prompt}</p>
			{#if blocker && online?.role === 'host'}
				<div class="away-banner" role="status">
					<span>{blocker.name} left</span>
					<button type="button" class="btn btn-sky" onclick={() => game.standInFor(blocker.id)}>
						Bot takes over
					</button>
				</div>
			{/if}
		</div>
	</section>

	<section class="mine" bind:this={mineEl} aria-label={me ? `${me.name}'s cards` : 'Cards'}>
		{#if me}
			{#key me.id}
				<div class="seat-view" in:slide={seatIn} out:slide={seatOut}>
					<Grid
						player={me}
						width="var(--cw)"
						gap="var(--g)"
						clearing={src.clearing}
						hide={hiddenFor(me.id)}
						{isTarget}
						oncell={replay ? undefined : (r, c) => game.tapCell(me.id, r, c)}
					/>
					<div class="me-foot">
						<span class="avatar xs" data-avatar={me.id} style="background: {avatarColor(me.id)}"><PlayerIcon bot={me.bot !== null} /></span>
						<strong>{me.name}</strong>
						{#if me.bot}<span class="bot-tag inline">{me.bot} bot</span>{/if}
						<span>showing {me.visible_score} · total {me.total}</span>
					</div>
				</div>
			{/key}
		{/if}
	</section>
</div>

<p class="rotate">Rotate to portrait</p>

{#if docked}
	<aside class="dock" aria-label="Table talk">
		<div class="dock-head">
			<h2>Table talk</h2>
			<button type="button" class="icon-btn" aria-label="Hide table talk" onclick={() => (game.dockOpen = false)}>
				<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"
					><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg
				>
			</button>
		</div>
		<TableTalk {replay} />
	</aside>
{/if}

{#if replay || game.overlay === 'none'}
	<TalkLayer bursts={src.bursts} bubbles={src.bubbles} name={(seat) => src.name(seat)} />
{/if}

{#each flights as f (f.id)}
	<div
		class="flight"
		aria-hidden="true"
		style="left: {f.from.left}px; top: {f.from.top}px"
		use:flyTo={f}
	>
		<Card cell={{ kind: 'revealed', value: f.value }} width="{f.from.width}px" />
	</div>
{/each}

{#if panel === 'scores'}
	<Sheet title="Scores" onclose={close}>
		<Scores {view} history={game.history} />
	</Sheet>
{:else if panel === 'talk'}
	<Sheet title={talkOnline ? 'Table talk' : 'This round'} onclose={close}>
		<div class="talk-sheet"><TableTalk {replay} /></div>
	</Sheet>
{:else if panel === 'menu'}
	<Sheet title="Menu" onclose={close}>
		<div class="menu">
			<section class="switches">
				<h3>This device</h3>
				<Toggle checked={!game.settings.muted} onchange={(on) => game.saveSettings({ muted: !on })}>Sound</Toggle>
				{#if hapticsSupported}
					<Toggle checked={game.settings.haptics} onchange={(haptics) => game.saveSettings({ haptics })}>Vibration</Toggle>
				{/if}
				{#if online && talk}
					<Toggle checked={game.settings.muteReactions} onchange={(mute) => game.setMuteReactions(mute)}
						>Mute others’ reactions</Toggle
					>
				{/if}
			</section>
			{#if online?.role === 'host' && talk}
				<section class="switches">
					<h3>Table talk</h3>
					<Toggle checked={talk.chat} onchange={(chat) => game.setTalk({ chat })}>Chat</Toggle>
					<Toggle checked={talk.reactions} onchange={(reactions) => game.setTalk({ reactions })}>Emoji reactions</Toggle>
				</section>
			{/if}
			<div class="menu-actions">
				<button type="button" class="btn btn-navy wide" onclick={() => (panel = 'rules')}>How to play</button>
				{#if online}
					<button
						type="button"
						class="btn btn-navy"
						onclick={() => {
							if (online.role === 'host') panel = 'leave';
							else {
								close();
								game.leaveOnline(true);
							}
						}}>Leave game</button
					>
				{:else}
					<button
						type="button"
						class="btn btn-navy"
						onclick={() => {
							close();
							game.home();
						}}>Main menu</button
					>
				{/if}
				{#if !online || online.role === 'host'}
					<button type="button" class="btn btn-coral" onclick={() => (panel = 'end')}>End game</button>
				{:else}
					<span></span>
				{/if}
			</div>
		</div>
	</Sheet>
{:else if panel === 'rules'}
	<RulesSheet rules={view.rules} onclose={close} />
{:else if panel === 'leave'}
	<Sheet title="Leave?" placement="center" onclose={close}>
		<p class="confirm">You're the host. Leaving ends the game for everyone.</p>
		<div class="confirm-actions">
			<button
				type="button"
				class="btn btn-coral"
				onclick={() => {
					close();
					game.leaveOnline(true);
				}}>Leave</button
			>
			<button type="button" class="btn btn-navy" onclick={close}>Stay</button>
		</div>
	</Sheet>
{:else if panel === 'end'}
	<Sheet title="End game?" placement="center" onclose={close}>
		<p class="confirm">
			This round is scored as it stands. Lowest total wins.
		</p>
		<div class="confirm-actions">
			<button
				type="button"
				class="btn btn-coral"
				onclick={() => {
					close();
					game.endNow();
				}}>End game</button
			>
			<button type="button" class="btn btn-navy" onclick={close}>Keep playing</button>
		</div>
	</Sheet>
{:else if panel === 'peek' && peekId !== null}
	{@const p = view.players[peekId]}
	<Sheet title="{p.name} · showing {p.visible_score}" onclose={close}>
		<div class="peek">
			<Grid player={p} width="min(64px, calc((100vw - 80px) / 4))" gap="6px" clearing={src.clearing} />
			<p>Total {p.total} · {hiddenCount(p.grid)} face down</p>
		</div>
	</Sheet>
{/if}

{#if src.banner}
	<div class="banner" role="status" aria-live="assertive" in:slide={{ x: -60, duration: 260 }} out:fade={{ duration: 300 }}>
		<strong>{src.banner.title}</strong>
		<span>{src.banner.sub}</span>
	</div>
{/if}

{#if replay}
	{#if replay.recap && view.last_round}
		<RoundOver {view} result={view.last_round} replay onnext={() => replay.closeRecap()} />
	{/if}
	<ReplayBar player={replay} dock={docked ? DOCK : 0} />
{:else if game.overlay === 'round' && view.last_round}
	<RoundOver
		{view}
		result={view.last_round}
		waitingFor={online && online.role === 'guest' ? online.hostName : null}
		onnext={() => game.nextRound()}
	/>
{:else if game.overlay === 'match'}
	<MatchOver
		{view}
		daily={game.daily}
		streaks={Object.fromEntries(Object.values(game.stats.players).map((p) => [p.name, p.streak]))}
		waitingFor={online && online.role === 'guest' ? online.hostName : null}
		online={online !== null}
		history={game.history}
		watching={online?.seats.flatMap((s) => (s.watching ? [s.name] : [])) ?? []}
		onreplay={replayable ? () => game.openReplay() : undefined}
		onagain={() => game.playAgain()}
		onhome={() => (online ? game.leaveOnline(true) : game.home())}
	/>
{/if}

<style>
	.table {
		/* --cw and --ow come from tableLayout(), which also decides whether opponents' grids fit. */
		--g: 8px;
		--pw: calc(var(--cw) * 0.8);
		--hw: var(--cw);
		position: relative;
		height: 100dvh;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		grid-template-rows: auto auto minmax(0, 1fr) auto;
		grid-template-areas: 'head' 'seats' 'center' 'mine';
		gap: 10px;
		padding: max(12px, env(safe-area-inset-top)) 16px max(14px, env(safe-area-inset-bottom));
		overflow: hidden;
		background:
			radial-gradient(1200px 520px at 50% 118%, #173563 0%, rgba(11, 20, 38, 0) 70%),
			var(--bg);
	}

	/* Equal side columns keep the score chips centred over the table whatever the brand and tools widths. */
	header {
		grid-area: head;
		display: grid;
		grid-template-columns: minmax(max-content, 1fr) minmax(0, auto) minmax(max-content, 1fr);
		align-items: center;
		gap: 12px;
		min-height: 44px;
	}

	.brand {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.logo {
		width: 30px;
		height: 30px;
		border-radius: 8px;
	}

	.round {
		font-family: var(--display);
		font-weight: 800;
		font-size: 15px;
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}

	.last {
		font-size: 12px;
		font-weight: 700;
		color: var(--ink);
		background: var(--amber);
		padding: 3px 8px;
		border-radius: 999px;
		animation: throb 1.6s ease-in-out infinite;
	}

	.replay-tag {
		font-size: 12px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--amber);
		background: var(--surface);
		border: 1px solid var(--line-2);
		padding: 2px 8px;
		border-radius: 999px;
	}

	/* Room under the table for the replay's seek bar; tableLayout sizes the cards around it. */
	.table.replaying {
		padding-bottom: calc(max(14px, env(safe-area-inset-bottom)) + var(--replay-bar));
	}

	.chips {
		grid-column: 2;
		display: none;
		gap: 6px;
		/* One row only: the card sizes assume a single-line header. */
		flex-wrap: nowrap;
		overflow: hidden;
		justify-content: safe center;
		min-width: 0;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 32px;
		padding: 0 10px;
		border-radius: 999px;
		font-size: 13px;
		background: var(--surface);
		border: 1px solid var(--line);
		white-space: nowrap;
		/* Crowded tables shrink names to an ellipsis; the dot and score always stay whole. */
		flex: 0 1 auto;
		min-width: 0;
	}

	.chip-name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.chip .dot,
	.chip strong {
		flex-shrink: 0;
	}

	.chip.active {
		background: var(--amber);
		color: var(--ink);
		border-color: var(--amber);
	}

	.dot {
		width: 8px;
		height: 8px;
		border-radius: 4px;
	}

	.tools {
		grid-column: 3;
		justify-self: end;
		display: flex;
		gap: 8px;
	}

	/* ---- seats (phones) ---- */
	.seats {
		grid-area: seats;
		display: flex;
		justify-content: space-around;
		gap: 4px;
	}

	.seat {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 3px;
		min-width: 0;
		flex: 1 1 0;
		max-width: 84px;
		padding: 0;
		background: none;
		border: 0;
	}

	.ring {
		--ring: min(46px, calc((100vw - 32px) / var(--n) - 6px));
		width: var(--ring);
		height: var(--ring);
		border-radius: 50%;
		display: flex;
		align-items: center;
		justify-content: center;
		background: var(--line);
	}

	.ring.turn {
		background: conic-gradient(var(--amber) 0 70%, var(--line) 70% 100%);
		animation: spin-ring 3s linear infinite;
	}

	.avatar {
		width: calc(var(--ring, 46px) - 8px);
		height: calc(var(--ring, 46px) - 8px);
		border-radius: 50%;
		border: 3px solid var(--bg);
		display: flex;
		align-items: center;
		justify-content: center;
		font-family: var(--display);
		font-weight: 800;
		font-size: min(16px, calc(var(--ring, 46px) * 0.4));
		color: var(--ink);
		flex-shrink: 0;
	}

	.ring.turn .avatar {
		animation: counter-spin 3s linear infinite;
	}

	.avatar.sm {
		width: 26px;
		height: 26px;
		font-size: 12px;
		border-width: 2px;
	}

	.avatar.xs {
		width: 22px;
		height: 22px;
		font-size: 11px;
		border-width: 0;
	}

	.seat-name {
		font-size: 12px;
		font-weight: 600;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.bot-tag {
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--violet);
		line-height: 1;
	}

	.bot-tag.you {
		color: var(--sky);
	}

	.bot-tag.away {
		color: var(--coral);
	}

	.bot-tag.inline {
		margin-left: 6px;
	}

	.seat-total {
		font-size: 12px;
		font-weight: 700;
		padding: 0 8px;
		border-radius: 999px;
		background: var(--surface);
		color: var(--soft);
	}

	.seat-total.active {
		background: var(--amber);
		color: var(--ink);
	}

	/* ---- opponents (wide) ---- */
	.opponents {
		grid-area: seats;
		display: none;
		justify-content: center;
		gap: 12px;
	}

	/* Sized by the row, not its name line: 200px when there's room, shrinking to fit (never under its grid or
	   150px), so long names can't push the row off screen. */
	.opp {
		container-type: inline-size;
		flex: 0 1 200px;
		min-width: max(calc(var(--ow) * 4 + 34px), 150px);
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 8px 10px;
		border-radius: 14px;
		background: var(--surface);
		border: 1px solid var(--line);
	}

	/* Whoever is moving right now. */
	.opp.next {
		border-color: var(--amber);
		box-shadow: 0 0 0 1px var(--amber);
	}

	.opp-head {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
	}

	.opp-name {
		min-width: 0;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		flex: 1;
	}

	.opp-score {
		color: var(--muted);
		white-space: nowrap;
	}

	.opp-score strong {
		color: var(--text);
	}

	.opp-score .word {
		margin-right: 4px;
	}

	/* Tight panels keep the name and number; the bot icon still says it's a bot. */
	@container (max-width: 170px) {
		.opp-score .word,
		.opp-name .bot-tag {
			display: none;
		}
	}

	.warn {
		align-self: center;
		font-size: 11px;
		font-weight: 700;
		color: var(--coral);
	}

	.table.all .seats {
		display: none;
	}

	.table.all .opponents {
		display: flex;
	}

	/* ---- center ---- */
	.center {
		grid-area: center;
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 12px;
		min-height: 0;
	}

	/* Unshrunk, so each child's height is its content's and the squeeze sees real overflow. */
	.center > :global(*) {
		flex-shrink: 0;
	}

	.toast {
		position: absolute;
		top: -4px;
		left: 50%;
		z-index: 5;
		max-width: calc(100% - 16px);
		padding: 8px 16px;
		border-radius: 999px;
		font-family: var(--display);
		font-weight: 800;
		font-size: 14px;
		letter-spacing: 0.02em;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--ink);
		transform: translate(-50%, 0) rotate(-2deg);
		animation: toast 2.4s cubic-bezier(0.3, 1.4, 0.5, 1) both;
	}

	.toast.coral {
		background: var(--coral);
		box-shadow: 0 5px 0 var(--coral-d);
	}
	.toast.sky {
		background: var(--sky);
		box-shadow: 0 5px 0 var(--sky-d);
	}
	.toast.amber {
		background: var(--amber);
		box-shadow: 0 5px 0 var(--amber-d);
	}
	.toast.plain {
		background: var(--text);
		box-shadow: 0 5px 0 #8796b3;
		font-family: var(--body);
		font-weight: 600;
	}

	.piles {
		position: relative;
		display: flex;
		align-items: center;
		gap: 12px;
	}

	/* Room for the deck's stacked edge, so every label sits clear of its pile. */
	.pile {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 12px;
	}

	.pile-label {
		font-size: 11px;
		color: var(--muted);
		white-space: nowrap;
	}

	.pile-label.hand {
		color: var(--amber);
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}

	.deck {
		width: var(--pw);
		height: calc(var(--pw) * 1.4);
		border-radius: calc(var(--pw) * 0.13);
		background-color: #0e1a36;
		background-image: var(--stratosphere);
		border: 2px solid var(--line-2);
		box-shadow:
			3px 3px 0 #13203a,
			4px 4px 0 var(--line-2),
			7px 7px 0 #13203a,
			8px 8px 0 var(--line-2);
		padding: 0;
		transition: transform 160ms ease;
	}

	.deck.target {
		outline: 1.5px solid var(--amber);
		outline-offset: 2px;
	}

	.deck.target:hover {
		transform: translateY(-4px);
	}

	.drop {
		display: flex;
		animation: drop 260ms cubic-bezier(0.3, 1.4, 0.5, 1) both;
	}

	.divider {
		width: 1px;
		align-self: stretch;
		margin: 0 clamp(10px, 4vw, 32px);
		background: #24375e;
	}

	.spot {
		display: flex;
	}

	.flight {
		position: fixed;
		z-index: 20;
		pointer-events: none;
		transform-origin: top left;
	}

	.hand-slot {
		width: var(--hw);
		height: calc(var(--hw) * 1.4);
		border-radius: calc(var(--hw) * 0.13);
		border: 2px dashed #24375e;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		align-items: center;
		gap: 10px;
		width: min(100%, 420px);
		min-height: 52px;
	}

	.actions .btn {
		flex: 1 1 0;
		padding: 0 10px;
		white-space: nowrap;
		font-size: clamp(13px, 4vw, 16px);
	}

	.actions .btn:disabled {
		opacity: 0.4;
	}

	/* A quiet hint that the two buttons are a choice, not two steps. */
	.or {
		flex: none;
		align-self: center;
		margin: 0 -2px;
		font-family: var(--display);
		font-size: 13px;
		font-style: italic;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--muted);
		opacity: 0.75;
		transform: rotate(-12deg);
	}

	.away-banner {
		/* Floats over the piles: they can't be used while the game waits, and the grid mustn't move. */
		position: absolute;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		z-index: 6;
		width: min(340px, calc(100vw - 32px));
		background: #2a1c2c;
		box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		padding: 12px;
		border-radius: 14px;
		border: 1px solid rgba(248, 113, 96, 0.6);
		font-size: 14px;
		text-align: center;
	}

	.away-banner .btn {
		height: 44px;
		font-size: 14px;
		white-space: normal;
	}


	.prompt {
		flex-basis: 100%;
		margin: 0;
		text-align: center;
		font-size: 15px;
		color: var(--soft);
	}

	/* ---- my grid ---- */
	.mine {
		grid-area: mine;
		/* Outgoing and incoming players share one cell while they slide past each other. */
		display: grid;
		justify-items: center;
	}

	.seat-view {
		grid-area: 1 / 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
	}

	.me-foot {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 13px;
		color: var(--muted);
	}

	.me-foot strong {
		color: var(--text);
	}

	/* ---- sheets ---- */
	.menu {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	/* Phones: beside the piles, clear of the move buttons. Wider screens: the draw area's empty corner. */
	.react-spot {
		position: absolute;
		top: 50%;
		right: -58px;
		width: 46px;
		height: 46px;
		margin-top: -23px;
		z-index: 6;
	}

	@media (min-width: 700px) {
		.piles {
			position: static;
		}

		.react-spot {
			top: auto;
			right: 0;
			bottom: 0;
			margin-top: 0;
		}
	}

	.switches {
		display: flex;
		flex-direction: column;
	}

	.switches h3 {
		margin: 0;
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--muted);
	}

	.talk-sheet {
		height: min(62dvh, 560px);
		display: flex;
		flex-direction: column;
	}

	.talk-btn {
		position: relative;
	}

	.badge {
		position: absolute;
		top: -5px;
		right: -5px;
		min-width: 18px;
		height: 18px;
		padding: 0 5px;
		box-sizing: border-box;
		border-radius: 9px;
		background: var(--amber);
		color: var(--ink);
		font-size: 11px;
		font-weight: 700;
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.table.docked {
		margin-right: var(--dock);
	}

	.dock {
		position: fixed;
		top: 0;
		right: 0;
		bottom: 0;
		width: var(--dock-w, 320px);
		z-index: 5;
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 14px 16px 16px;
		box-sizing: border-box;
		background: var(--surface);
		border-left: 1px solid var(--line);
	}

	.dock-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.dock-head h2 {
		margin: 0;
		font-family: var(--display);
		font-weight: 800;
		font-size: 18px;
	}

	.dock :global(.talk) {
		flex: 1;
		min-height: 0;
	}

	.menu-actions {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px 10px;
		margin-top: 6px;
		/* Room for the buttons' raised edge. */
		padding-bottom: 5px;
	}

	.menu-actions .wide {
		grid-column: 1 / -1;
	}

	.menu-actions .btn {
		padding: 0 10px;
		font-size: 15px;
	}

	.confirm {
		margin: 0 0 16px;
		color: var(--soft);
		line-height: 1.5;
	}

	.confirm-actions {
		display: flex;
		gap: 10px;
	}

	.confirm-actions .btn {
		flex: 1;
	}

	.peek {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 12px;
	}

	.peek p {
		margin: 0;
		color: var(--muted);
		font-size: 14px;
	}

	/* ---- wider screens: foldables, tablets, desktop ---- */
	@media (min-width: 700px) {
		.table {
			--g: 12px;
			--pw: calc(var(--cw) * 0.78);
			--hw: calc(var(--cw) * 0.95);
			padding: 16px 24px 16px;
			gap: 14px;
		}

		/* Only when the avatar row is gone: otherwise it already shows every name and total. */
		.table.all .chips {
			display: flex;
		}

		.center {
			flex-direction: row;
			gap: 28px;
		}

		.center > :global(*) {
			flex-shrink: 1;
		}

		.actions {
			flex-direction: column;
			width: 200px;
			align-items: stretch;
		}

		.actions .btn {
			flex: 0 0 auto;
		}

		/* Stacked buttons: keep the "or" tight between them so the column fits its row, and nudge it down
		   past the top button's 5px drop shadow so it sits visually centred. */
		.or {
			margin: -6px 0;
			translate: 0 3px;
		}

		.prompt {
			text-align: left;
			order: -1;
		}
	}

	.rotate {
		display: none;
	}

	/* Phones held sideways are too short for three rows of cards. */
	@media (max-height: 459px) and (orientation: landscape) {
		.rotate {
			position: fixed;
			inset: 0;
			z-index: 50;
			display: flex;
			align-items: center;
			justify-content: center;
			padding: 24px;
			text-align: center;
			background: var(--bg);
			font-family: var(--display);
			font-weight: 800;
			font-size: 20px;
		}
	}

	@keyframes toast {
		0% {
			opacity: 0;
			transform: translate(-50%, -10px) rotate(-2deg) scale(0.7);
		}
		12% {
			opacity: 1;
			transform: translate(-50%, 0) rotate(-2deg) scale(1);
		}
		85% {
			opacity: 1;
			transform: translate(-50%, 0) rotate(-2deg) scale(1);
		}
		100% {
			opacity: 0;
			transform: translate(-50%, -6px) rotate(-2deg) scale(0.95);
		}
	}

	@keyframes drop {
		from {
			transform: translateY(-16px) rotate(6deg);
			opacity: 0;
		}
	}

	@keyframes throb {
		50% {
			transform: scale(1.08);
		}
	}

	@keyframes spin-ring {
		to {
			transform: rotate(360deg);
		}
	}

	@keyframes counter-spin {
		to {
			transform: rotate(-360deg);
		}
	}

	.banner {
		position: fixed;
		left: 0;
		right: 0;
		top: 50%;
		z-index: 35;
		translate: 0 -50%;
		padding: 14px 16px 12px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		pointer-events: none;
		color: var(--ink);
		background: linear-gradient(90deg, transparent, var(--amber) 14%, var(--amber) 86%, transparent);
	}

	.banner strong {
		font-family: var(--display);
		font-weight: 800;
		font-size: clamp(28px, 9vw, 44px);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		line-height: 1;
	}

	.banner span {
		font-size: 14px;
		font-weight: 700;
	}

	:global(.deal-ghost) {
		position: fixed;
		z-index: 30;
		pointer-events: none;
		border-radius: 8px;
		background-color: #0e1a36;
		background-image: var(--stratosphere);
		border: 2px solid var(--line-2);
	}
</style>
