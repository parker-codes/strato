<script lang="ts">
	import { tick } from 'svelte';
	import { scale } from 'svelte/transition';
	import type { Difficulty } from '../engine/types';
	import PlayerIcon from './PlayerIcon.svelte';

	type Kind = Difficulty | null;

	interface Props {
		color: string;
		bot: Kind;
		name: string;
		/** Editable seats show a text field; others show the name as text. */
		editable?: boolean;
		placeholder?: string;
		/** Online rooms: the host's badge, or whether a guest's device is connected. */
		status?: 'host' | 'online' | 'away';
		/** What the avatar can switch to; omit to make it plain. */
		kinds?: Kind[];
		label: string;
		onkind?: (kind: Kind) => void;
		oninput?: () => void;
		/** The finished name, once the field loses focus. */
		onrename?: (name: string) => void;
		onremove?: () => void;
	}

	let {
		color,
		bot,
		name = $bindable(),
		editable = false,
		placeholder = '',
		status,
		kinds,
		label,
		onkind,
		oninput,
		onrename,
		onremove
	}: Props = $props();

	function rename() {
		if (!onrename) return;
		onrename(name);
		// A blank name falls back to the seat's current one, which may not change the prop; show it anyway.
		if (!name.trim()) name = label;
	}

	const KIND_LABEL: Record<string, string> = {
		person: 'Person',
		novice: 'Novice bot',
		intermediate: 'Intermediate bot',
		master: 'Master bot'
	};

	let open = $state(false);
	let row = $state<HTMLDivElement>();
	let menu = $state<HTMLDivElement>();
	/** Fixed to the viewport so a scrolling seat list can't clip it; opens upward near the bottom. */
	let pos = $state('');
	const kindName = $derived(KIND_LABEL[bot ?? 'person']);

	async function toggle(e: MouseEvent) {
		open = !open;
		if (!open) return;
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const below = innerHeight - r.bottom > 200;
		pos = `left:${r.left}px;${below ? `top:${r.bottom + 6}px` : `bottom:${innerHeight - r.top + 6}px`}`;
		await tick();
		(menu?.querySelector<HTMLElement>('[aria-checked="true"]') ?? menu?.querySelector<HTMLElement>('button'))?.focus();
	}

	function choose(kind: Kind) {
		open = false;
		if (kind !== bot) onkind?.(kind);
	}
</script>

<svelte:window
	onpointerdown={(e) => {
		if (open && row && !row.contains(e.target as Node)) open = false;
	}}
	onkeydown={(e) => {
		if (open && e.key === 'Escape') open = false;
	}}
	onresize={() => (open = false)}
	onscrollcapture={() => (open = false)}
/>

<div class="row" class:bot={bot !== null} bind:this={row}>
	{#if kinds?.length}
		<button
			type="button"
			class="avatar pick"
			style:background={color}
			aria-haspopup="menu"
			aria-expanded={open}
			aria-label="{label}: {kindName}. Change"
			onclick={toggle}
		>
			<PlayerIcon bot={bot !== null} />
			{#if bot}<span class="level">{bot[0].toUpperCase()}</span>{/if}
		</button>
	{:else}
		<span class="avatar" style:background={color} title={kindName}>
			<PlayerIcon bot={bot !== null} />
			{#if bot}<span class="level">{bot[0].toUpperCase()}</span>{/if}
		</span>
	{/if}

	{#if editable}
		<input type="text" maxlength="14" autocomplete="off" aria-label="{label} name" {placeholder} bind:value={name} {oninput} onchange={rename} />
	{:else}
		<span class="name">{name}</span>
	{/if}

	{#if status === 'host'}
		<span class="badge">Host</span>
	{:else if status}
		<span class="net" class:away={status === 'away'} role="img" aria-label={status === 'away' ? 'Away' : 'Connected'} title={status === 'away' ? 'Away' : 'Connected'}>
			<svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true"
				><circle cx="10" cy="10" r="7.2" fill="none" stroke="currentColor" stroke-width="1.7" /><path
					d="M2.8 10h14.4M10 2.8c2 2 3 4.4 3 7.2s-1 5.2-3 7.2c-2-2-3-4.4-3-7.2s1-5.2 3-7.2Z"
					fill="none"
					stroke="currentColor"
					stroke-width="1.7"
					stroke-linejoin="round"
				/>{#if status === 'away'}<path d="M3.5 3.5l13 13" stroke="var(--surface-2)" stroke-width="4" /><path
						d="M3.5 3.5l13 13"
						stroke="currentColor"
						stroke-width="1.7"
						stroke-linecap="round"
					/>{/if}</svg
			>
		</span>
	{/if}

	{#if onremove}
		<button type="button" class="remove" aria-label="Remove {name || label}" onclick={onremove}>
			<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"
				><path d="M3 3l10 10M13 3 3 13" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg
			>
		</button>
	{/if}

	{#if open && kinds}
		<div
			class="menu"
			role="menu"
			aria-label="{label} plays as"
			style={pos}
			bind:this={menu}
			transition:scale={{ start: 0.92, duration: 120 }}
		>
			{#each kinds as kind (kind ?? 'person')}
				<button
					type="button"
					role="menuitemradio"
					aria-checked={kind === bot}
					class:on={kind === bot}
					onclick={() => choose(kind)}
				>
					<span class="mini" style:background={color}><PlayerIcon bot={kind !== null} /></span>
					{KIND_LABEL[kind ?? 'person']}
				</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.row {
		position: relative;
		display: flex;
		align-items: center;
		gap: 10px;
		height: 48px;
		padding: 0 6px 0 4px;
		border-radius: 14px;
		background: var(--surface-2);
		border: 1px solid var(--line);
	}

	.row.bot {
		border-color: color-mix(in srgb, var(--violet) 45%, var(--line));
	}

	.avatar {
		position: relative;
		width: 38px;
		height: 38px;
		flex-shrink: 0;
		border-radius: 50%;
		border: 0;
		padding: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--ink);
	}

	.pick {
		cursor: pointer;
		box-shadow: 0 3px 0 rgba(0, 0, 0, 0.35);
		transition: transform 80ms ease;
	}

	.pick:active {
		transform: translateY(2px);
		box-shadow: 0 1px 0 rgba(0, 0, 0, 0.35);
	}

	.level {
		position: absolute;
		right: -3px;
		bottom: -3px;
		min-width: 16px;
		height: 16px;
		padding: 0 3px;
		border-radius: 8px;
		background: var(--ink);
		color: var(--text);
		font-family: var(--display);
		font-size: 10px;
		font-weight: 800;
		line-height: 16px;
		text-align: center;
	}

	input,
	.name {
		flex: 1;
		min-width: 0;
		height: 100%;
		border: 0;
		background: transparent;
		color: var(--text);
		font: inherit;
		font-size: 16px;
		font-weight: 600;
		display: flex;
		align-items: center;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	input::placeholder {
		color: var(--muted);
		font-weight: 500;
	}

	input:focus-visible {
		outline: none;
	}

	.row:focus-within:not(:has(.menu)) {
		border-color: var(--sky);
	}

	/* Same pill as the table's "Last round" marker. */
	.badge {
		flex-shrink: 0;
		padding: 3px 8px;
		border-radius: 999px;
		background: var(--amber);
		color: var(--ink);
		font-size: 11px;
		font-weight: 800;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		line-height: 1.2;
	}

	.net {
		flex-shrink: 0;
		display: flex;
		color: var(--sky);
	}

	.net.away {
		color: var(--muted);
	}

	.remove {
		flex-shrink: 0;
		width: 36px;
		height: 36px;
		border: 0;
		border-radius: 10px;
		background: transparent;
		color: var(--muted);
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.menu {
		position: fixed;
		z-index: 30;
		min-width: 210px;
		padding: 6px;
		border-radius: 16px;
		background: var(--surface);
		border: 1px solid var(--line-2);
		box-shadow: 0 16px 32px rgba(0, 0, 0, 0.45);
		display: flex;
		flex-direction: column;
		transform-origin: top left;
	}

	.menu button {
		display: flex;
		align-items: center;
		gap: 10px;
		height: 42px;
		padding: 0 10px 0 6px;
		border: 0;
		border-radius: 10px;
		background: transparent;
		color: var(--text);
		font: inherit;
		font-size: 15px;
		font-weight: 600;
		text-align: left;
	}

	.menu button.on {
		background: var(--line);
	}

	.mini {
		width: 28px;
		height: 28px;
		border-radius: 50%;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--ink);
	}
</style>
