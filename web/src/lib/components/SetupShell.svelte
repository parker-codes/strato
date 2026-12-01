<script lang="ts">
	import type { Snippet } from 'svelte';
	import { fly } from 'svelte/transition';

	interface Props {
		title: string;
		backLabel?: string;
		onback: () => void;
		onsubmit?: () => void;
		/** Off when this page replaces another setup page in place, like New game going online. */
		slideIn?: boolean;
		children: Snippet;
		/** Pinned to the bottom of the screen: Start game and anything said about it. */
		footer: Snippet;
	}

	let { title, backLabel = 'Back', onback, onsubmit, slideIn = true, children, footer }: Props = $props();
</script>

<!-- The page behind both a local New game and an online room, so the two never drift apart. -->
<main class="setup-page" in:fly={{ x: 40, duration: slideIn ? 220 : 0 }}>
	<header class="bar">
		<button type="button" class="icon-btn" aria-label={backLabel} onclick={onback}>
			<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"
				><path d="M12.5 4 6.5 10l6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg
			>
		</button>
		<h1>{title}</h1>
	</header>

	<form
		class="setup"
		onsubmit={(e) => {
			e.preventDefault();
			onsubmit?.();
		}}
	>
		{@render children()}
		<div class="start-bar">
			{@render footer()}
		</div>
	</form>
</main>

<style>
	/* Scrolls as a page when the list is long; the start bar stays in reach at the bottom. */
	.setup-page {
		height: 100dvh;
		overflow-y: auto;
		scrollbar-width: none;
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: max(12px, env(safe-area-inset-top)) 16px 0;
		background:
			radial-gradient(1200px 520px at 50% 118%, #173563 0%, rgba(11, 20, 38, 0) 70%),
			var(--bg);
	}

	.bar {
		width: min(100%, 420px);
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 52px;
	}

	h1 {
		margin: 0;
		min-width: 0;
		font-family: var(--display);
		font-weight: 800;
		font-size: 24px;
		letter-spacing: 0.02em;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.setup {
		flex: 1;
		width: min(100%, 420px);
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding-top: 8px;
	}

	.start-bar {
		position: sticky;
		bottom: 0;
		margin-top: auto;
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 16px 0 max(16px, env(safe-area-inset-bottom));
		/* Blurs rows scrolling beneath it; no fill, so it matches the page's gradient background. */
		backdrop-filter: blur(10px);
		-webkit-backdrop-filter: blur(10px);
		mask-image: linear-gradient(to top, #000 calc(100% - 16px), transparent);
	}

	@media (max-height: 680px) {
		.setup {
			gap: 9px;
		}
	}
</style>
