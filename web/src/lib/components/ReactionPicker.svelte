<script lang="ts">
	import { REACTIONS, type Reaction } from '../net/protocol';

	interface Props {
		onpick: (emoji: Reaction) => void;
	}

	let { onpick }: Props = $props();
	let open = $state(false);
	let root = $state<HTMLDivElement>();
	let idle: ReturnType<typeof setTimeout> | undefined;

	const LABELS: Record<Reaction, string> = {
		'😂': 'Laughing',
		'😭': 'Crying',
		'😁': 'Big smile',
		'😢': 'Sad',
		'😱': 'Shocked'
	};

	/** The tray stays open for a quick run of taps, then tucks itself away. */
	function linger() {
		clearTimeout(idle);
		idle = setTimeout(() => (open = false), 2500);
	}

	function toggle() {
		open = !open;
		if (open) linger();
		else clearTimeout(idle);
	}

	function pick(emoji: Reaction) {
		onpick(emoji);
		linger();
	}

	$effect(() => {
		if (!open) return;
		const away = (e: PointerEvent) => {
			if (root && !root.contains(e.target as Node)) open = false;
		};
		const esc = (e: KeyboardEvent) => {
			if (e.key === 'Escape') open = false;
		};
		addEventListener('pointerdown', away, true);
		addEventListener('keydown', esc);
		return () => {
			removeEventListener('pointerdown', away, true);
			removeEventListener('keydown', esc);
		};
	});

	$effect(() => () => clearTimeout(idle));
</script>

<div class="picker" bind:this={root}>
	{#if open}
		<div class="tray" role="group" aria-label="Send a reaction">
			{#each REACTIONS as emoji, i (emoji)}
				<button
					type="button"
					class="emo"
					aria-label={LABELS[emoji]}
					style="--x: {(REACTIONS.length - 1 - i) * 46}px; animation-delay: {30 + (REACTIONS.length - 1 - i) * 22}ms"
					onclick={() => pick(emoji)}>{emoji}</button
				>
			{/each}
		</div>
	{/if}
	<button type="button" class="face" class:open aria-label="Reactions" aria-expanded={open} onclick={toggle}>
		<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"
			><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2" /><circle
				cx="9"
				cy="10"
				r="1.3"
				fill="currentColor"
			/><circle cx="15" cy="10" r="1.3" fill="currentColor" /><path
				d="M8 14.2c1 1.4 2.4 2.1 4 2.1s3-.7 4-2.1"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				stroke-linecap="round"
			/></svg
		>
	</button>
</div>

<style>
	/* The tray floats over the table so opening it never moves a card. */
	.picker {
		position: relative;
		width: 46px;
		height: 46px;
	}

	.face {
		position: absolute;
		inset: 0;
		padding: 0;
		border-radius: 50%;
		border: 1px solid var(--line-2);
		background: var(--surface);
		color: var(--amber);
		display: flex;
		align-items: center;
		justify-content: center;
		transition:
			transform 220ms cubic-bezier(0.3, 1.6, 0.5, 1),
			background 160ms ease;
	}

	.face.open {
		background: var(--line);
		transform: rotate(-20deg) scale(1.08);
	}

	.tray {
		position: absolute;
		right: 54px;
		top: -2px;
		display: flex;
		gap: 0;
		padding: 3px;
		border-radius: 16px;
		border: 1px solid var(--line-2);
		background: var(--surface);
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
		/* Emoji springing in stay inside the tray. */
		overflow: hidden;
		transform-origin: right center;
		animation: unroll 160ms cubic-bezier(0.25, 1.25, 0.5, 1) both;
	}

	.emo {
		width: 44px;
		height: 44px;
		padding: 0;
		border: 0;
		border-radius: 12px;
		background: transparent;
		font-size: 26px;
		line-height: 1;
		transition: transform 120ms ease;
		animation: pop 260ms cubic-bezier(0.25, 1.35, 0.5, 1) backwards;
	}

	.emo:hover {
		background: var(--line);
		transform: translateY(-2px) scale(1.08);
	}

	.emo:active {
		transform: scale(0.9);
	}

	@keyframes unroll {
		from {
			transform: scaleX(0.08) scaleY(0.6);
			opacity: 0;
		}
	}

	@keyframes pop {
		from {
			transform: translateX(var(--x)) scale(0.2) rotate(-120deg);
			opacity: 0;
		}
	}
</style>
