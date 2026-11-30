<script lang="ts">
	import type { PlayerView } from '../engine/types';
	import type { Clearing } from '../game/store.svelte';
	import Card from './Card.svelte';

	interface Props {
		player: PlayerView;
		width: string;
		gap?: string;
		clearing?: Clearing[];
		corners?: boolean;
		/** `"row-col"` of a slot to keep invisible while a card flies into it. */
		hide?: string | null;
		isTarget?: (row: number, col: number) => boolean;
		oncell?: (row: number, col: number) => void;
	}

	let {
		player,
		width,
		gap = '8px',
		clearing = [],
		corners = true,
		hide = null,
		isTarget,
		oncell
	}: Props = $props();
	const mine = $derived(clearing.filter((c) => c.player === player.id));
</script>

<div class="grid" data-player={player.id} style="--gap: {gap}; --w: {width}">
	{#each player.grid as row, r (r)}
		{#each row as cell, c (c)}
			<div
				class="cell"
				data-cell="{r}-{c}"
				style="grid-row: {r + 1}; grid-column: {c + 1}"
				style:visibility={hide === `${r}-${c}` ? 'hidden' : null}
			>
			<Card
				{cell}
				{width}
				corner={corners}
				target={isTarget?.(r, c) ?? false}
				label={cell.kind === 'revealed'
					? `${player.name}'s ${cell.value}, row ${r + 1} column ${c + 1}`
					: cell.kind === 'hidden'
						? `${player.name}'s face-down card, row ${r + 1} column ${c + 1}`
						: undefined}
				onclick={oncell && cell.kind !== 'empty' ? () => oncell(r, c) : undefined}
			/>
			</div>
		{/each}
	{/each}

	{#each mine as clear (clear.id)}
		{#each [0, 1, 2] as r (r)}
			<div
				class="ghost"
				aria-hidden="true"
				style="grid-row: {r + 1}; grid-column: {clear.col + 1}; --i: {r}"
			>
				<Card cell={{ kind: 'revealed', value: clear.value }} {width} corner={corners} />
			</div>
		{/each}
	{/each}
</div>

<style>
	.grid {
		display: grid;
		grid-template-columns: repeat(4, var(--w));
		grid-template-rows: repeat(3, calc(var(--w) * 1.4));
		gap: var(--gap);
		justify-content: center;
	}

	.cell {
		display: flex;
	}

	.ghost {
		pointer-events: none;
		z-index: 2;
		animation:
			pulse 300ms ease-in-out 0ms 2,
			pop 520ms cubic-bezier(0.5, -0.4, 0.7, 1) calc(620ms + var(--i) * 130ms) forwards;
	}

	@keyframes pulse {
		0%,
		100% {
			transform: scale(1);
			filter: drop-shadow(0 0 0 rgba(125, 211, 252, 0));
		}
		50% {
			transform: scale(1.08);
			filter: drop-shadow(0 0 8px rgba(125, 211, 252, 0.8));
		}
	}

	@keyframes pop {
		0% {
			transform: scale(1) rotate(0);
		}
		25% {
			transform: scale(1.2) rotate(-6deg);
		}
		100% {
			transform: translateY(-140px) scale(0.1) rotate(40deg);
			opacity: 0;
		}
	}
</style>
