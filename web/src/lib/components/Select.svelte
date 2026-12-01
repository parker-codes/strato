<script lang="ts" generics="T">
	import { tick } from 'svelte';
	import { scale } from 'svelte/transition';

	interface Props {
		value: T;
		options: { value: T; label: string }[];
		label: string;
	}

	let { value = $bindable(), options, label }: Props = $props();
	let open = $state(false);
	let active = $state(0);
	let root = $state<HTMLDivElement>();
	let list = $state<HTMLDivElement>();
	let button = $state<HTMLButtonElement>();
	/** Fixed to the viewport (and moved to <body>) so a sheet's transform or scrolling can't trap it; opens upward near the bottom. */
	let pos = $state('');
	const id = `select-${Math.random().toString(36).slice(2, 8)}`;
	const current = $derived(options.find((o) => o.value === value));

	async function show() {
		const r = button!.getBoundingClientRect();
		const below = innerHeight - r.bottom > options.length * 44 + 16;
		pos = `left:${r.left}px;min-width:${r.width}px;${below ? `top:${r.bottom + 6}px` : `bottom:${innerHeight - r.top + 6}px`}`;
		active = Math.max(0, options.findIndex((o) => o.value === value));
		open = true;
		await tick();
		list?.querySelector<HTMLElement>(`#${id}-${active}`)?.focus();
	}

	/** Moves the list to <body>; inside a transformed sheet, position: fixed would be relative to the sheet. */
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}

	function choose(i: number) {
		value = options[i].value;
		open = false;
		button?.focus();
	}

	function onkey(e: KeyboardEvent) {
		if (!open) {
			if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				e.preventDefault();
				void show();
			}
			return;
		}
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			open = false;
			button?.focus();
		} else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			active = (active + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length;
			list?.querySelector<HTMLElement>(`#${id}-${active}`)?.focus();
		}
	}
</script>

<svelte:window
	onpointerdown={(e) => {
		const target = e.target as Node;
		if (open && !root?.contains(target) && !list?.contains(target)) open = false;
	}}
	onresize={() => (open = false)}
/>

<div class="select" bind:this={root}>
	<button
		bind:this={button}
		type="button"
		class="trigger"
		aria-haspopup="listbox"
		aria-expanded={open}
		aria-label="{label}: {current?.label}"
		onclick={() => (open ? (open = false) : show())}
		onkeydown={onkey}
	>
		<span>{current?.label}</span>
		<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" class:flipped={open}
			><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg
		>
	</button>
	{#if open}
		<div
			bind:this={list}
			use:portal
			class="list"
			role="listbox"
			aria-label={label}
			style={pos}
			transition:scale={{ start: 0.94, duration: 120 }}
		>
			{#each options as o, i (o.label)}
				<button
					id="{id}-{i}"
					type="button"
					role="option"
					aria-selected={o.value === value}
					class:on={o.value === value}
					onclick={() => choose(i)}
					onkeydown={onkey}
				>
					{o.label}
				</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.select {
		position: relative;
	}

	.trigger {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		height: 44px;
		min-width: 140px;
		padding: 0 14px 0 14px;
		border-radius: 12px;
		border: 1px solid var(--line-2);
		background: var(--bg);
		color: var(--text);
		font: inherit;
		font-size: 15px;
		font-weight: 600;
	}

	.trigger[aria-expanded='true'] {
		border-color: var(--sky);
	}

	svg {
		flex-shrink: 0;
		color: var(--muted);
		transition: transform 140ms ease;
	}

	svg.flipped {
		transform: rotate(180deg);
	}

	.list {
		position: fixed;
		z-index: 60;
		padding: 6px;
		border-radius: 14px;
		background: var(--surface);
		border: 1px solid var(--line-2);
		box-shadow: 0 16px 32px rgba(0, 0, 0, 0.45);
		display: flex;
		flex-direction: column;
		transform-origin: top;
	}

	.list button {
		height: 40px;
		padding: 0 12px;
		border: 0;
		border-radius: 10px;
		background: transparent;
		color: var(--text);
		font: inherit;
		font-size: 15px;
		text-align: left;
		white-space: nowrap;
	}

	.list button:hover,
	.list button:focus-visible {
		background: var(--line);
		outline: none;
	}

	.list button.on {
		color: var(--amber);
		font-weight: 700;
	}
</style>
