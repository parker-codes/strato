<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		checked: boolean;
		onchange?: (checked: boolean) => void;
		/** Small grey text after the label, such as "Host" or "This device". */
		tag?: string;
		children: Snippet;
	}

	let { checked = $bindable(), onchange, tag, children }: Props = $props();
</script>

<label class="toggle">
	<input type="checkbox" bind:checked onchange={() => onchange?.(checked)} />
	<span class="switch" aria-hidden="true"></span>
	<span class="label">{@render children()}</span>
	{#if tag}<span class="tag">{tag}</span>{/if}
</label>

<style>
	.toggle {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		font-size: 15px;
		cursor: pointer;
	}

	.label {
		flex: 1;
	}

	.tag {
		font-size: 12px;
		color: var(--muted);
	}

	input {
		position: absolute;
		opacity: 0;
		width: 1px;
		height: 1px;
	}

	.switch {
		position: relative;
		width: 44px;
		height: 26px;
		border-radius: 13px;
		background: var(--line-2);
		flex-shrink: 0;
		transition: background 160ms ease;
	}

	.switch::after {
		content: '';
		position: absolute;
		top: 3px;
		left: 3px;
		width: 20px;
		height: 20px;
		border-radius: 10px;
		background: var(--text);
		transition: transform 160ms cubic-bezier(0.3, 1.4, 0.5, 1);
	}

	input:checked + .switch {
		background: var(--sky);
	}

	input:checked + .switch::after {
		transform: translateX(18px);
	}

	input:focus-visible + .switch {
		outline: 3px solid var(--sky);
		outline-offset: 2px;
	}
</style>
