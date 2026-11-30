<script lang="ts">
	import { tick } from 'svelte';
	import { fly } from 'svelte/transition';
	import type { Difficulty } from '../engine/types';

	interface Props {
		/** A person on this phone. */
		onperson?: () => void;
		/** Someone joining from their own phone. */
		ononline?: () => void;
		onlineLabel?: string;
		onbot: (level: Difficulty) => void;
	}

	let { onperson, ononline, onlineLabel = 'Online', onbot }: Props = $props();
	/** closed: one Add player button; kinds: who to add; bot: which level. */
	let step = $state<'closed' | 'kinds' | 'bot'>('closed');
	let box = $state<HTMLDivElement>();

	async function go(next: typeof step) {
		step = next;
		await tick();
		box?.querySelector<HTMLElement>('.seg button:not(.back)')?.focus();
	}

	function pick(run: () => void) {
		step = 'closed';
		run();
	}

	const LEVELS: { level: Difficulty; label: string }[] = [
		{ level: 'novice', label: 'Novice' },
		{ level: 'intermediate', label: 'Intermediate' },
		{ level: 'master', label: 'Master' }
	];
</script>

<svelte:window
	onkeydown={(e) => {
		if (step !== 'closed' && e.key === 'Escape') step = 'closed';
	}}
	onpointerdown={(e) => {
		if (step !== 'closed' && box && !box.contains(e.target as Node)) step = 'closed';
	}}
/>

<div class="add" bind:this={box}>
	{#if step === 'closed'}
		<button type="button" class="open" onclick={() => go('kinds')}>
			<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"
				><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" /></svg
			>
			Add player
		</button>
	{:else if step === 'bot'}
		<div class="seg" role="group" aria-label="Bot level" in:fly={{ x: 24, duration: 160 }}>
			<button type="button" class="back" aria-label="Back" onclick={() => go('kinds')}>
				<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"
					><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg
				>
			</button>
			{#each LEVELS as l (l.level)}
				<button type="button" onclick={() => pick(() => onbot(l.level))}>{l.label}</button>
			{/each}
		</div>
	{:else}
		<div class="seg" role="group" aria-label="Add a player" in:fly={{ y: 8, duration: 160 }}>
			<button type="button" class="back" aria-label="Cancel" onclick={() => (step = 'closed')}>
				<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"
					><path d="M3 3l10 10M13 3 3 13" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg
				>
			</button>
			{#if onperson}
				<button type="button" onclick={() => pick(onperson)}>
					<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"
						><circle cx="8" cy="5" r="2.8" fill="none" stroke="currentColor" stroke-width="1.7" /><path
							d="M2.8 14c.6-2.8 2.7-4.3 5.2-4.3s4.6 1.5 5.2 4.3"
							fill="none"
							stroke="currentColor"
							stroke-width="1.7"
							stroke-linecap="round"
						/></svg
					>
					Person
				</button>
			{/if}
			{#if ononline}
				<button type="button" onclick={() => pick(ononline)}>
					<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"
						><path
							d="M2 6.2a8.5 8.5 0 0 1 12 0M4.2 8.6a5.3 5.3 0 0 1 7.6 0M6.4 11a2.2 2.2 0 0 1 3.2 0"
							fill="none"
							stroke="currentColor"
							stroke-width="1.7"
							stroke-linecap="round"
						/><circle cx="8" cy="13.2" r="1" fill="currentColor" /></svg
					>
					{onlineLabel}
				</button>
			{/if}
			<button type="button" onclick={() => go('bot')}>
				<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"
					><rect x="2.5" y="5" width="11" height="8" rx="2" fill="none" stroke="currentColor" stroke-width="1.7" /><path
						d="M8 2v3"
						stroke="currentColor"
						stroke-width="1.7"
						stroke-linecap="round"
					/><circle cx="6" cy="9" r="1.15" fill="currentColor" /><circle cx="10" cy="9" r="1.15" fill="currentColor" /></svg
				>
				Bot
			</button>
		</div>
	{/if}
</div>

<style>
	.add {
		display: grid;
		overflow: hidden;
	}

	.seg {
		grid-area: 1 / 1;
		display: flex;
		height: 46px;
		border-radius: 14px;
		border: 1px dashed #3b5285;
		overflow: hidden;
	}

	.open {
		grid-area: 1 / 1;
		height: 46px;
		border-radius: 14px;
		border: 1px dashed #3b5285;
		border-left: 1px dashed #3b5285;
	}

	.back {
		flex: 0 0 40px;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--muted);
	}

	button {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 7px;
		padding: 0 14px;
		border: 0;
		border-left: 1px solid #263a63;
		background: transparent;
		color: var(--soft);
		font: inherit;
		font-size: 14px;
		font-weight: 600;
		white-space: nowrap;
		transition: background 100ms ease;
	}

	.seg > button:first-of-type:not(.back) {
		border-left: 0;
	}

	.back {
		border-left: 0;
		padding: 0;
		flex: 0 0 40px;
	}

	button:hover,
	button:focus-visible {
		background: var(--surface);
		color: var(--text);
	}

	button:active {
		background: var(--line);
	}
</style>
