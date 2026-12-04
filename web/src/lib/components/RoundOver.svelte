<script lang="ts">
	import { fly } from 'svelte/transition';
	import type { GameView, RoundResult } from '../engine/types';
	import { avatarColor, joinNames, roundLeaders } from '../game/logic';
	import Grid from './Grid.svelte';

	interface Props {
		view: GameView;
		result: RoundResult;
		/** Online guests wait for this host to deal; null when this device can deal. */
		waitingFor?: string | null;
		onnext: () => void;
		/** Shown in a replay: the button just carries on, and the seek bar stays usable below. */
		replay?: boolean;
	}

	let { view, result, waitingFor = null, onnext, replay = false }: Props = $props();

	const leaders = $derived(roundLeaders(result));
	const leaderNames = $derived(joinNames(leaders.map((id) => view.players[id].name)));
	const best = $derived(result.scored[leaders[0]]);
	const finisher = $derived(result.finisher !== null ? view.players[result.finisher] : null);
	const ordered = $derived(
		view.players
			.map((p) => ({ ...p, round: result.scored[p.id] }))
			.sort((a, b) => a.total - b.total || a.id - b.id)
	);
	const target = $derived(view.rules.target_score);
	const max = $derived(Math.max(target, ...view.players.map((p) => p.total)));
	const n = $derived(view.players.length);
	const matchOver = $derived(view.phase.phase === 'match_over');
	let primary = $state<HTMLButtonElement>();
	// A replay keeps focus where it was, so its keyboard controls carry on working.
	$effect(() => {
		if (!replay) primary?.focus();
	});
</script>

<div class="overlay" class:replay role="dialog" aria-modal={!replay} aria-labelledby="round-title">
	<div class="burst" data-motion="still" aria-hidden="true"></div>
	<div class="panel">
		<span class="eyebrow">Round {result.round} results</span>
		<h1 id="round-title">
			{leaders.length > 1 ? `${leaderNames} tie the round` : `${leaderNames} wins the round`}
		</h1>
		<p class="sub">Lowest score: {best}</p>

		<div class="grids" class:many={n > 4} style="--n: {n}">
			{#each view.players as p (p.id)}
				<div class="mini" class:best={leaders.includes(p.id)}>
					<div class="who">
						<span class="dot" style="background: {avatarColor(p.id)}"></span>
						<span class="nm">{p.name}</span>
						<strong>
							{#if result.doubled && result.finisher === p.id}
								{result.raw[p.id]} → {result.scored[p.id]}
							{:else}
								{result.scored[p.id]}
							{/if}
						</strong>
					</div>
					<Grid player={p} width="var(--mw)" gap="3px" />
				</div>
			{/each}
		</div>

		{#if result.doubled && finisher}
			<p class="callout">
				<strong>{finisher.name}</strong> went out but wasn't lowest: {result.raw[finisher.id]} → {result.scored[
					finisher.id
				]}
			</p>
		{/if}

		<ol class="totals">
			{#each ordered as p, i (p.id)}
				<li in:fly|global={{ y: 14, delay: 250 + i * 70, duration: 260 }}>
					<span class="rank">{i + 1}</span>
					<span class="nm">{p.name}</span>
					<span class="bar"
						><span
							style="width: {Math.max(0, (p.total / max) * 100)}%; background: {p.total >=
							target * 0.75
								? 'var(--coral)'
								: p.total >= target * 0.55
									? 'var(--amber)'
									: 'var(--sky)'}"
						></span></span
					>
					<span class="tt"
						><strong>{p.total}</strong>
						{#if result.round > 1}<small>{p.round < 0 ? '−' : '+'}{Math.abs(p.round)}</small>{/if}</span
					>
				</li>
			{/each}
		</ol>

		{#if waitingFor && !matchOver}
			<p class="waiting" role="status">Waiting for {waitingFor} to deal round {result.round + 1}</p>
		{:else}
			<button bind:this={primary} type="button" class="btn {matchOver ? 'btn-amber' : 'btn-sky'} next" onclick={onnext}>
				{replay ? (matchOver ? 'Close' : 'Continue') : matchOver ? 'Final results' : `Deal round ${result.round + 1}`}
			</button>
		{/if}
	</div>
</div>

<style>
	.overlay {
		position: fixed;
		inset: 0;
		z-index: 30;
		background: rgba(11, 20, 38, 0.94);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 16px;
		animation: fade 240ms ease both;
		overflow: hidden;
	}

	.overlay.replay {
		bottom: calc(max(0px, env(safe-area-inset-bottom)) + var(--replay-bar));
	}

	.burst {
		position: absolute;
		left: 50%;
		top: 30%;
		width: 900px;
		height: 900px;
		margin: -450px 0 0 -450px;
		border-radius: 50%;
		background: repeating-conic-gradient(rgba(56, 189, 248, 0.07) 0 10deg, transparent 10deg 20deg);
		animation: spin 40s linear infinite;
	}

	.panel {
		position: relative;
		width: min(760px, 100%);
		max-height: 100%;
		overflow-y: auto;
		scrollbar-width: none;
		/* Room for the button's drop shadow, which overflow would otherwise clip square. */
		padding-bottom: 8px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 10px;
		text-align: center;
	}

	.eyebrow {
		font-family: var(--display);
		font-weight: 800;
		font-size: 13px;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--muted);
	}

	h1 {
		margin: 0;
		font-family: var(--display);
		font-weight: 800;
		font-size: clamp(24px, 6vw, 36px);
		animation: pop 420ms cubic-bezier(0.3, 1.5, 0.5, 1) both;
	}

	.sub {
		margin: 0;
		color: var(--soft);
	}

	.grids {
		--mw: clamp(9px, calc(min(100vw - 48px, 740px) / var(--n) / 5.2), 24px);
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 8px;
		margin-top: 6px;
	}

	@media (max-width: 699px) {
		.grids {
			--mw: clamp(9px, calc((100vw - 48px) / min(var(--n), 4) / 5.2), 28px);
		}
	}

	/* Short phones can't fit eight thumbnails and eight totals; the totals carry the round score. */
	@media (max-width: 699px) and (max-height: 880px) {
		.grids.many {
			display: none;
		}

		/* A replay gives up the seek bar's height, and its table behind already shows every grid. */
		.replay .grids {
			display: none;
		}
	}

	.mini {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 8px;
		border-radius: 14px;
		background: var(--surface);
		border: 1px solid var(--line);
	}

	.mini.best {
		border: 2px solid var(--green);
	}

	.who {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 12px;
	}

	.who .nm {
		flex: 1;
		text-align: left;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		max-width: calc(var(--mw) * 3);
	}

	.dot {
		width: 8px;
		height: 8px;
		border-radius: 4px;
		flex-shrink: 0;
	}

	.callout {
		margin: 4px 0 0;
		padding: 10px 12px;
		border-radius: 12px;
		background: rgba(248, 113, 96, 0.14);
		border: 1px solid rgba(248, 113, 96, 0.5);
		font-size: 13px;
		text-align: left;
	}

	.totals {
		list-style: none;
		margin: 6px 0 0;
		padding: 12px 14px;
		width: min(520px, 100%);
		border-radius: 16px;
		background: var(--surface);
		border: 1px solid var(--line);
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.totals li {
		display: grid;
		grid-template-columns: 18px 76px minmax(0, 1fr) 72px;
		align-items: center;
		gap: 8px;
		font-size: 14px;
		text-align: left;
	}

	.rank {
		font-family: var(--display);
		font-weight: 800;
		color: var(--muted);
	}

	.nm {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.bar {
		height: 10px;
		border-radius: 5px;
		background: var(--line);
		overflow: hidden;
	}

	.bar span {
		display: block;
		height: 100%;
		border-radius: 5px;
		animation: grow 700ms cubic-bezier(0.3, 1.1, 0.5, 1) 200ms both;
		transform-origin: left;
	}

	.tt {
		text-align: right;
	}

	.tt small {
		color: var(--muted);
	}

	.next {
		margin-top: 8px;
		min-width: 220px;
	}

	.waiting {
		margin: 8px 0 0;
		color: var(--soft);
		font-size: 14px;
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

	@keyframes pop {
		from {
			transform: scale(0.6);
			opacity: 0;
		}
	}

	@keyframes grow {
		from {
			transform: scaleX(0);
		}
	}
</style>
