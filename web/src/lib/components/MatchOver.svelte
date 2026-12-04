<script lang="ts">
	import { asset } from '$app/paths';
	import { onMount } from 'svelte';
	import { fly } from 'svelte/transition';
	import type { GameView, RoundResult } from '../engine/types';
	import ScoreChart from './ScoreChart.svelte';
	import { avatarColor, joinNames, ordinal, standings } from '../game/logic';
	import { shareFile, summaryFile, type ShareResult } from '../game/share';

	interface Props {
		view: GameView;
		/** The daily deal's date, when this was one. */
		daily?: string | null;
		/** Online guests can't restart; this names the host they're waiting for. */
		waitingFor?: string | null;
		online?: boolean;
		/** Win streaks by player name, shown under the standings. */
		streaks?: Record<string, number>;
		/** Every round's result, for the chart of how the totals grew. */
		history?: RoundResult[];
		/** Names of people still watching the replay (online). */
		watching?: string[];
		onagain: () => void;
		onhome: () => void;
		/** Absent when the game kept no move log. */
		onreplay?: () => void;
	}

	let {
		view,
		daily = null,
		waitingFor = null,
		online = false,
		streaks = {},
		history = [],
		watching = [],
		onagain,
		onhome,
		onreplay
	}: Props = $props();
	let shareState = $state<ShareResult | 'copied' | null>(null);
	/** undefined while it's drawn; null when this browser can't draw it. */
	let picture = $state<File | null>();

	const me = $derived(view.players.find((p) => p.bot === null) ?? null);
	// "2026-11-30" → "Nov 30"; parsed as local noon so no timezone shifts the day.
	const day = $derived(
		daily ? new Date(`${daily}T12:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''
	);

	onMount(() => {
		// Drawn now, so the tap can open the share sheet at once; a drawing that hangs gives up and shares words.
		const giveUp = new Promise<null>((done) => setTimeout(() => done(null), 4000));
		const drawn = summaryFile(
			{
				names: view.players.map((p) => p.name),
				totals: view.players.map((p) => p.total),
				winners: view.winners,
				history,
				endedEarly: view.ended_early,
				daily,
				at: Date.now()
			},
			asset('icons/icon-192.png'),
			location.host
		).catch(() => null);
		Promise.race([drawn, giveUp]).then((file) => (picture = file));
	});

	function shareText(): string {
		const link = `${location.origin}${location.pathname}`;
		if (daily && me) {
			const place = rows.findIndex((r) => r.id === me.id) + 1;
			return `Strato Daily · ${day}\nScore ${me.total} · ${ordinal(place)} of ${view.players.length}\n${link}`;
		}
		return `Strato · ${title}\n${link}`;
	}

	// Nothing is awaited before the share sheet opens: Safari only allows it straight from the tap.
	async function share() {
		const text = shareText();
		if (picture) {
			const result = await shareFile(picture, text);
			// Where only the picture could be saved, the daily's score line still goes on the clipboard, as it used to.
			if (result === 'saved' && daily) {
				await navigator.clipboard?.writeText(text).catch(() => {});
				shareState = 'copied';
			} else shareState = result;
			return;
		}
		try {
			if (typeof navigator.share === 'function') {
				await navigator.share({ text });
				shareState = 'shared';
			} else {
				await navigator.clipboard.writeText(text);
				shareState = 'copied';
			}
		} catch {
			shareState = 'cancelled';
		}
	}

	const shareLabel = $derived(
		shareState === 'shared'
			? 'Shared!'
			: shareState === 'saved'
				? 'Picture saved'
				: shareState === 'copied'
					? picture
						? 'Saved + copied'
						: 'Copied!'
					: 'Share results'
	);

	const winners = $derived(view.winners.map((id) => view.players[id]));
	const title = $derived(
		winners.length === view.players.length
			? 'Everyone ties!'
			: winners.length > 1
				? `${joinNames(winners.map((w) => w.name))} tie!`
				: `${winners[0]?.name ?? ''} wins!`
	);
	const rows = $derived(standings(view));
	let primary = $state<HTMLButtonElement>();
	$effect(() => primary?.focus());
	const colors = ['#FBBF24', '#7DD3FC', '#4ADE80', '#F87160', '#7C83F7', '#EAF0FA'];
	const confetti = Array.from({ length: 36 }, (_, i) => {
		const a = (i / 36) * Math.PI * 2 + (i % 3) * 0.2;
		const d = 140 + ((i * 37) % 110);
		return {
			color: colors[i % colors.length],
			w: 6 + (i % 3) * 2,
			h: 10 + (i % 2) * 4,
			dx: Math.round(Math.cos(a) * d),
			dy: Math.round(Math.sin(a) * d * 0.8 + 60),
			r: 220 + i * 23,
			delay: (i % 4) * 40
		};
	});
</script>

<div class="overlay" role="dialog" aria-modal="true" aria-labelledby="match-title">
	<div class="burst" data-motion="still" aria-hidden="true"></div>
	<div class="stage" aria-hidden="true">
		{#each confetti as c, i (i)}
			<span
				class="bit"
				style="background: {c.color}; width: {c.w}px; height: {c.h}px; --dx: {c.dx}px; --dy: {c.dy}px; --r: {c.r}deg; animation-delay: {c.delay}ms"
			></span>
		{/each}
	</div>
	<div class="panel">
		<svg class="trophy" width="88" height="88" viewBox="0 0 72 72" aria-hidden="true"
			><path d="M22 10h28v14a14 14 0 0 1-28 0z" fill="#FBBF24" /><path
				d="M22 14h-9a9 9 0 0 0 9 12M50 14h9a9 9 0 0 1-9 12"
				fill="none"
				stroke="#FBBF24"
				stroke-width="4"
			/><path d="M32 38h8v12h-8z" fill="#E0A21A" /><path d="M22 52h28v8H22z" fill="#FBBF24" /></svg
		>
		<h1 id="match-title">{title}</h1>
		<p class="sub">
			{daily
				? `Daily · ${day}`
				: view.ended_early
					? 'Game ended early'
					: `${view.round} ${view.round === 1 ? 'round' : 'rounds'}`}
		</p>
		<ol class="totals">
			{#each rows as row, i (row.id)}
				<li class:win={view.winners.includes(row.id)} in:fly|global={{ y: 14, delay: 350 + i * 90, duration: 280 }}>
					<span class="rank">{i + 1}</span>
					<span class="dot" style="background: {avatarColor(row.id)}"></span>
					<span class="nm">{row.name}{#if watching.includes(row.name)}<span class="watching">watching replay</span>{/if}</span>
					<strong>{row.total}</strong>
				</li>
				{#if (streaks[row.name] ?? 0) >= 2}
					<li class="streak-line">{row.name}: {streaks[row.name]} wins in a row</li>
				{/if}
			{/each}
		</ol>
		<section class="unfolded" aria-label="How it unfolded">
			{#if history.length >= 2}
				<div class="chart">
					<h2>How it unfolded</h2>
					<ScoreChart {history} names={view.players.map((p) => p.name)} />
				</div>
			{/if}
			<div class="links">
			{#if onreplay}<button type="button" class="replay" onclick={onreplay}>
				<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"
					><path
						d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 8v4l3 2"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
					/></svg
				>
				Watch replay
			</button>{/if}
			<button type="button" class="replay" onclick={share} disabled={picture === undefined} aria-live="polite">
				<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"
					><path
						d="M12 3v12M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
					/></svg
				>
				{shareLabel}
			</button>
			</div>
		</section>
		<div class="actions">
			{#if waitingFor}
				<p class="waiting">Waiting for {waitingFor} to start the next game</p>
			{:else}
				<button bind:this={primary} type="button" class="btn btn-amber" onclick={onagain}>Play again</button>
			{/if}
			<button type="button" class="btn btn-navy" onclick={onhome}>{online && !daily ? 'Leave' : 'Main menu'}</button>
		</div>
	</div>
</div>

<style>
	.overlay {
		position: fixed;
		inset: 0;
		z-index: 30;
		background: rgba(11, 20, 38, 0.95);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 16px;
		overflow: hidden;
		animation: fade 240ms ease both;
	}

	.burst {
		position: absolute;
		left: 50%;
		top: 32%;
		width: 1000px;
		height: 1000px;
		margin: -500px 0 0 -500px;
		border-radius: 50%;
		background: repeating-conic-gradient(rgba(251, 191, 36, 0.08) 0 10deg, transparent 10deg 20deg);
		animation: spin 30s linear infinite;
	}

	.stage {
		position: absolute;
		left: 50%;
		top: 28%;
		width: 0;
		height: 0;
	}

	.bit {
		position: absolute;
		border-radius: 2px;
		animation: confetti 1400ms cubic-bezier(0.15, 0.7, 0.35, 1) 450ms both;
	}

	.panel {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 10px;
		width: min(440px, 100%);
		text-align: center;
	}

	.trophy {
		animation: trophy 700ms cubic-bezier(0.3, 1.4, 0.5, 1) 450ms both;
	}

	h1 {
		margin: 0;
		font-family: var(--display);
		font-weight: 800;
		font-size: clamp(30px, 8vw, 44px);
	}

	.sub {
		margin: 0;
		color: var(--soft);
	}

	.totals {
		list-style: none;
		margin: 8px 0 0;
		padding: 12px 14px;
		width: 100%;
		border-radius: 16px;
		background: var(--surface);
		border: 1px solid var(--line);
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.totals li {
		display: grid;
		grid-template-columns: 18px 10px minmax(0, 1fr) auto;
		align-items: center;
		gap: 10px;
		font-size: 15px;
		text-align: left;
	}

	.totals li.win {
		color: var(--amber);
	}

	.totals li.streak-line {
		display: block;
		margin: -4px 0 2px 38px;
		font-size: 12px;
		font-weight: 700;
		color: var(--amber);
	}

	.unfolded {
		width: 100%;
		border-radius: 16px;
		background: var(--surface-2);
		border: 1px solid var(--line);
		overflow: hidden;
	}

	.chart {
		padding: 12px 12px 4px;
		text-align: left;
	}

	.chart h2 {
		margin: 0 0 6px 4px;
		font-size: 14px;
		font-weight: 600;
	}

	.replay {
		width: 100%;
		min-height: 48px;
		border: 0;
		background: var(--surface);
		font-weight: 600;
		font-size: 15px;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
	}

	.links {
		display: flex;
	}

	.links .replay {
		flex: 1 1 0;
		min-width: 0;
		padding: 0 8px;
	}

	.links .replay + .replay {
		border-left: 1px solid var(--line);
	}

	.chart + .links {
		border-top: 1px solid var(--line);
	}

	.replay:disabled {
		opacity: 0.6;
	}

	.replay:hover {
		background: var(--line);
	}

	/* Short screens keep the button and drop the chart, so nothing scrolls. */
	@media (max-height: 720px) {
		.chart {
			display: none;
		}
	}

	.watching {
		margin-left: 8px;
		font-size: 11px;
		font-weight: 700;
		color: var(--sky);
	}

	.waiting {
		flex-basis: 100%;
		margin: 0;
		color: var(--soft);
		font-size: 14px;
	}

	.rank {
		font-family: var(--display);
		font-weight: 800;
		color: var(--muted);
	}

	.dot {
		width: 10px;
		height: 10px;
		border-radius: 5px;
	}

	.nm {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 12px 10px;
		width: 100%;
		margin-top: 10px;
	}

	.actions .btn {
		flex: 1 1 auto;
		padding: 0 14px;
	}

	@keyframes fade {
		from {
			opacity: 0;
		}
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	@keyframes confetti {
		0% {
			transform: translate(0, 0) rotate(0);
			opacity: 1;
		}
		100% {
			transform: translate(var(--dx), var(--dy)) rotate(var(--r));
			opacity: 0;
		}
	}

	@keyframes trophy {
		0% {
			transform: scale(0) rotate(-25deg);
		}
		55% {
			transform: scale(1.25) rotate(10deg);
		}
		75% {
			transform: scale(0.92) rotate(-4deg);
		}
		100% {
			transform: scale(1) rotate(0);
		}
	}
</style>
