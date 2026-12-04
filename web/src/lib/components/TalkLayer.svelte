<script lang="ts">
	// Reactions rising from avatars and chat bubbles pointing at their sender, drawn over the table.
	import type { PlayerId } from '../engine/types';
	import { avatarColor } from '../game/logic';
	import type { Bubble } from '../game/store.svelte';
	import type { Burst } from '../game/talk';

	interface Props {
		bursts: Burst[];
		bubbles: Bubble[];
		name: (seat: PlayerId) => string;
	}

	let { bursts, bubbles, name }: Props = $props();

	/** The sender's avatar on screen right now: the seat row on phones, a grid header on wider screens. */
	function avatar(seat: PlayerId): DOMRect | null {
		for (const el of document.querySelectorAll<HTMLElement>('.table [data-avatar]')) {
			if (el.dataset.avatar === String(seat) && el.getClientRects().length > 0) return el.getBoundingClientRect();
		}
		return null;
	}

	function rise(node: HTMLElement, seat: PlayerId) {
		const at = avatar(seat);
		if (!at) {
			node.style.display = 'none';
			return;
		}
		node.style.left = `${at.left + at.width / 2}px`;
		node.style.top = `${at.top + at.height / 2}px`;
	}

	/** Puts the bubble beside the avatar, its point on the avatar even when the bubble slides in from a screen edge. */
	function point(node: HTMLElement, seat: PlayerId) {
		const at = avatar(seat);
		if (!at) {
			node.style.display = 'none';
			return;
		}
		const margin = 8;
		const width = node.offsetWidth;
		const centre = at.left + at.width / 2;
		const left = Math.min(Math.max(margin, centre - width / 2), innerWidth - margin - width);
		const below = at.top + at.height / 2 < innerHeight / 2;
		node.style.left = `${left}px`;
		node.style.setProperty('--tail', `${centre - left}px`);
		if (below) node.style.top = `${at.bottom + 10}px`;
		else node.style.bottom = `${innerHeight - at.top + 10}px`;
		node.classList.add(below ? 'below' : 'above');
	}
</script>

<div class="layer" aria-hidden="true">
	{#each bursts as b (b.id)}
		<span class="burst" data-motion="still" use:rise={b.seat}
			>{b.emoji}{#if b.count > 1}<small>×{b.count}</small>{/if}</span
		>
	{/each}
	{#each bubbles as b (b.id)}
		<div class="bubble" data-motion="still" style="--who: {avatarColor(b.seat)}" use:point={b.seat}>
			<strong>{name(b.seat)}</strong>
			{b.text}
		</div>
	{/each}
</div>

<style>
	.layer {
		position: fixed;
		inset: 0;
		z-index: 34;
		pointer-events: none;
		overflow: hidden;
	}

	.burst {
		position: absolute;
		font-size: 32px;
		line-height: 1;
		white-space: nowrap;
		translate: -50% -50%;
		animation: rise 1.8s cubic-bezier(0.3, 1.4, 0.5, 1) both;
		filter: drop-shadow(0 4px 8px rgba(0, 0, 0, 0.4));
	}

	.burst small {
		font-family: var(--display);
		font-weight: 800;
		font-size: 14px;
		color: var(--amber);
		margin-left: 2px;
	}

	.bubble {
		position: absolute;
		max-width: min(240px, calc(100vw - 16px));
		box-sizing: border-box;
		padding: 7px 11px 8px;
		border-radius: 14px;
		border: 2px solid var(--who);
		background: var(--surface);
		color: var(--text);
		font-size: 14px;
		line-height: 1.3;
		overflow-wrap: anywhere;
		box-shadow: 0 8px 22px rgba(0, 0, 0, 0.5);
		animation: peek 3.5s ease both;
	}

	.bubble strong {
		display: block;
		font-size: 11px;
		color: var(--who);
	}

	/* The point: a rotated square sharing the bubble's border, aimed at the sender's avatar. */
	.bubble::before {
		content: '';
		position: absolute;
		left: calc(var(--tail, 50%) - 7px);
		width: 12px;
		height: 12px;
		background: var(--surface);
		border: 2px solid var(--who);
		rotate: 45deg;
	}

	.bubble:global(.below)::before {
		top: -8px;
		border-right: 0;
		border-bottom: 0;
	}

	.bubble:global(.above)::before {
		bottom: -8px;
		border-left: 0;
		border-top: 0;
	}

	@keyframes rise {
		0% {
			transform: translateY(8px) scale(0.3);
			opacity: 0;
		}
		14% {
			transform: translateY(-14px) scale(1.25);
			opacity: 1;
		}
		30% {
			transform: translateY(-20px) scale(1) rotate(-8deg);
		}
		70% {
			opacity: 1;
		}
		100% {
			transform: translateY(-72px) scale(0.9) rotate(8deg);
			opacity: 0;
		}
	}

	@keyframes peek {
		0% {
			opacity: 0;
			transform: translateY(-4px) scale(0.96);
		}
		6%,
		90% {
			opacity: 1;
			transform: none;
		}
		100% {
			opacity: 0;
		}
	}
</style>
