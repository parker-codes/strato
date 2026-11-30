<script lang="ts">
	import type { CellView } from '../engine/types';
	import { tone } from '../game/logic';

	interface Props {
		cell: CellView;
		/** CSS length for the card width; height follows at 1.4×. */
		width: string;
		target?: boolean;
		dim?: boolean;
		glow?: boolean;
		label?: string;
		/** Small corner numeral; turn off for thumbnail-sized cards. */
		corner?: boolean;
		onclick?: () => void;
	}

	let {
		cell,
		width,
		target = false,
		dim = false,
		glow = false,
		label,
		corner = true,
		onclick
	}: Props = $props();

	let previous: CellView | null = null;
	let anim = $state<'' | 'flip' | 'land'>('');

	$effect(() => {
		const now = cell;
		if (previous) {
			if (previous.kind === 'hidden' && now.kind === 'revealed') anim = 'flip';
			else if (
				previous.kind === 'revealed' &&
				now.kind === 'revealed' &&
				previous.value !== now.value
			)
				anim = 'land';
		}
		previous = now;
	});

	const value = $derived(cell.kind === 'revealed' ? cell.value : null);
	const toneClass = $derived(value === null ? '' : `tone-${tone(value)}`);
	const underline = $derived(value === 6 || value === 9);
	const aria = $derived(
		label ??
			(cell.kind === 'revealed'
				? `Card ${value}`
				: cell.kind === 'hidden'
					? 'Face-down card'
					: 'Empty spot')
	);
</script>

{#if onclick}
	<button
		type="button"
		class="card {cell.kind} {toneClass} {anim}"
		class:target
		class:dim
		class:glow
		style="--w: {width}"
		aria-label={aria}
		{onclick}
		onanimationend={() => (anim = '')}
	>
		{#if value !== null}
			{#if corner}<span class="corner" aria-hidden="true">{value}</span>{/if}
			<span class="num" class:underline aria-hidden="true">{value}</span>
		{/if}
	</button>
{:else}
	<div
		class="card {cell.kind} {toneClass} {anim}"
		class:target
		class:dim
		class:glow
		style="--w: {width}"
		role="img"
		aria-label={aria}
		onanimationend={() => (anim = '')}
	>
		{#if value !== null}
			{#if corner}<span class="corner" aria-hidden="true">{value}</span>{/if}
			<span class="num" class:underline aria-hidden="true">{value}</span>
		{/if}
	</div>
{/if}

<style>
	.card {
		position: relative;
		width: var(--w);
		height: calc(var(--w) * 1.4);
		border-radius: calc(var(--w) * 0.13);
		border: 0;
		padding: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		font-family: var(--display);
		font-weight: 800;
		line-height: 1;
		flex-shrink: 0;
		transition:
			transform 160ms ease,
			outline-color 160ms ease,
			opacity 160ms ease;
	}

	button.card {
		cursor: pointer;
	}

	.num {
		font-size: calc(var(--w) * 0.44);
	}

	.num.underline {
		text-decoration: underline;
		text-underline-offset: calc(var(--w) * 0.06);
	}

	.corner {
		position: absolute;
		top: calc(var(--w) * 0.07);
		left: calc(var(--w) * 0.1);
		font-size: max(9px, calc(var(--w) * 0.16));
		opacity: 0.85;
	}

	.hidden {
		background-color: #0e1a36;
		background-image: var(--stratosphere);
		border: max(1px, calc(var(--w) * 0.025)) solid var(--line-2);
	}

	.empty {
		background: rgba(19, 32, 58, 0.35);
		border: 2px dashed #24375e;
	}

	.revealed {
		box-shadow:
			inset 0 calc(var(--w) * -0.06) 0 rgba(0, 0, 0, 0.14),
			0 3px 0 rgba(0, 0, 0, 0.3);
	}

	.tone-neg {
		background: var(--indigo);
		color: #fff;
	}
	.tone-zero {
		background: var(--sky);
		color: var(--ink);
	}
	.tone-low {
		background: var(--green);
		color: var(--ink);
	}
	.tone-mid {
		background: var(--amber);
		color: var(--ink);
	}
	.tone-high {
		background: var(--coral);
		color: var(--ink);
	}

	.target {
		outline: 1.5px solid var(--amber);
		outline-offset: 2px;
	}

	button.target:hover {
		transform: translateY(-4px);
	}

	.dim {
		opacity: 0.5;
	}

	.glow {
		transform: rotate(-5deg);
		box-shadow:
			0 0 0 4px rgba(251, 191, 36, 0.35),
			0 16px 36px rgba(251, 191, 36, 0.3);
		animation: arrive 320ms cubic-bezier(0.3, 1.4, 0.5, 1) both;
	}

	.flip {
		animation: flip 420ms cubic-bezier(0.3, 1.3, 0.5, 1) both;
	}

	.land {
		animation: land 300ms cubic-bezier(0.3, 1.5, 0.5, 1) both;
	}

	@keyframes flip {
		0% {
			transform: perspective(600px) rotateY(180deg) scale(1);
		}
		55% {
			transform: perspective(600px) rotateY(-18deg) scale(1.14);
		}
		78% {
			transform: perspective(600px) rotateY(8deg) scale(0.96);
		}
		100% {
			transform: perspective(600px) rotateY(0) scale(1);
		}
	}

	@keyframes land {
		0% {
			transform: translateY(-14px) scale(1.12);
		}
		100% {
			transform: translateY(0) scale(1);
		}
	}

	@keyframes arrive {
		0% {
			transform: translateY(-20px) rotate(8deg) scale(0.8);
			opacity: 0;
		}
		100% {
			transform: rotate(-5deg);
			opacity: 1;
		}
	}
</style>
