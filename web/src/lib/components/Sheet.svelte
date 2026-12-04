<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		title: string;
		onclose: () => void;
		/** 'side' docks top-right on wide screens; on phones every sheet rises from the bottom. */
		placement?: 'side' | 'center';
		children: Snippet;
	}

	let { title, onclose, placement = 'side', children }: Props = $props();
	let closeButton = $state<HTMLButtonElement>();

	$effect(() => {
		const opener = document.activeElement as HTMLElement | null;
		closeButton?.focus();
		return () => opener?.focus?.();
	});

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') onclose();
	}

	/** A blurred or animated ancestor would pin a fixed sheet to itself and clip it, so sheets live on the body. */
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}
</script>

<svelte:window {onkeydown} />

<div class="layer" use:portal>
<div class="scrim" role="presentation" onclick={onclose}></div>
<div class="sheet {placement}" role="dialog" aria-modal="true" aria-label={title}>
	<header>
		<h2>{title}</h2>
		<button bind:this={closeButton} type="button" class="icon-btn" aria-label="Close" onclick={onclose}>
			<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"
				><path d="M3 3l10 10M13 3 3 13" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg
			>
		</button>
	</header>
	<div class="body">
		{@render children()}
	</div>
</div>
</div>

<style>
	.scrim {
		position: fixed;
		inset: 0;
		background: rgba(5, 10, 22, 0.6);
		z-index: 40;
		animation: fade 160ms ease both;
	}

	.sheet {
		position: fixed;
		z-index: 41;
		background: var(--surface);
		border: 1px solid var(--line-2);
		box-shadow: 0 24px 48px rgba(0, 0, 0, 0.5);
		display: flex;
		flex-direction: column;
		max-height: calc(100dvh - 32px);
	}

	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 16px 16px 8px 20px;
	}

	h2 {
		margin: 0;
		font-family: var(--display);
		font-weight: 800;
		font-size: 20px;
	}

	.body {
		padding: 4px 20px 20px;
		overflow-y: auto;
		scrollbar-width: none;
	}

	.side {
		top: 72px;
		right: 16px;
		width: 360px;
		border-radius: 20px;
		max-height: calc(100dvh - 88px);
		animation: drop 200ms cubic-bezier(0.3, 1.2, 0.5, 1) both;
	}

	.center {
		top: 50%;
		left: 50%;
		width: min(440px, calc(100vw - 32px));
		transform: translate(-50%, -50%);
		border-radius: 20px;
	}

	@media (max-width: 699px) {
		.side,
		.center {
			top: auto;
			left: 0;
			right: 0;
			bottom: 0;
			width: auto;
			transform: none;
			border-radius: 24px 24px 0 0;
			max-height: 85dvh;
			padding-bottom: env(safe-area-inset-bottom);
			animation: rise 220ms cubic-bezier(0.3, 1.1, 0.5, 1) both;
		}
	}

	@keyframes fade {
		from {
			opacity: 0;
		}
	}

	@keyframes drop {
		from {
			opacity: 0;
			transform: translateY(-12px);
		}
	}

	@keyframes rise {
		from {
			transform: translateY(100%);
		}
	}
</style>
