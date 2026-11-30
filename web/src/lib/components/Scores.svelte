<script lang="ts">
	import { flip } from 'svelte/animate';
	import { slide } from 'svelte/transition';
	import type { GameView, RoundResult } from '../engine/types';
	import { avatarColor, standings } from '../game/logic';

	interface Props {
		view: GameView;
		history: RoundResult[];
		log: string[];
	}

	let { view, history, log }: Props = $props();
	const rows = $derived(standings(view));
	const target = $derived(view.rules.target_score);
	const max = $derived(Math.max(target, ...rows.map((r) => r.total)));
</script>

<p class="note">Play to {target} · lowest wins</p>

<ol class="standings">
	{#each rows as row (row.id)}
		<li animate:flip={{ duration: 250 }}>
			<span class="dot" style="background: {avatarColor(row.id)}"></span>
			<span class="name">{row.name}</span>
			<span class="bar"
				><span
					style="width: {Math.max(0, (row.total / max) * 100)}%; background: {row.total >=
					target * 0.75
						? 'var(--coral)'
						: 'var(--sky)'}"
				></span></span
			>
			<span class="total">{row.total}</span>
		</li>
	{/each}
</ol>

{#if history.length}
	<h3>Rounds</h3>
	<div class="table" style="--cols: {view.players.length}">
		<span class="head">#</span>
		{#each view.players as p (p.id)}<span class="head" title={p.name}>{Array.from(p.name).slice(0, 3).join('')}</span>{/each}
		{#each history as round (round.round)}
			<span class="muted">{round.round}</span>
			{#each round.scored as score, i (i)}
				<span class:doubled={round.doubled && round.finisher === i}>{score}</span>
			{/each}
		{/each}
	</div>
{/if}

{#if log.length}
	<h3>This round</h3>
	<ol class="log" reversed>
		{#each [...log].reverse() as line, i (log.length - i)}<li in:slide={{ duration: 180 }}>{line}</li>{/each}
	</ol>
{/if}

<style>
	.note {
		margin: 0 0 14px;
		font-size: 13px;
		color: var(--muted);
	}

	.standings {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.standings li {
		display: grid;
		grid-template-columns: 10px 72px minmax(0, 1fr) 36px;
		align-items: center;
		gap: 10px;
		font-size: 14px;
	}

	.dot {
		width: 10px;
		height: 10px;
		border-radius: 5px;
	}

	.name {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.bar {
		height: 8px;
		border-radius: 4px;
		background: var(--line);
		overflow: hidden;
	}

	.bar span {
		display: block;
		height: 100%;
		border-radius: 4px;
	}

	.total {
		text-align: right;
		font-weight: 700;
	}

	h3 {
		margin: 20px 0 8px;
		font-size: 12px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--muted);
	}

	.table {
		display: grid;
		grid-template-columns: 24px repeat(var(--cols), minmax(0, 1fr));
		gap: 6px 8px;
		font-size: 13px;
		text-align: right;
	}

	.head {
		color: var(--muted);
		font-weight: 600;
	}

	.muted {
		color: var(--muted);
	}

	.doubled {
		color: var(--coral);
		font-weight: 700;
	}

	.log li:first-child {
		color: var(--text);
	}

	.log {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: 14px;
		color: var(--soft);
	}
</style>
