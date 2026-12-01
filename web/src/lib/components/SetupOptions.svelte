<script lang="ts">
	import type { Rules } from '../engine/types';
	import Select from './Select.svelte';
	import Sheet from './Sheet.svelte';

	interface Props {
		shuffle: boolean;
		rules: Rules;
	}

	let { shuffle = $bindable(), rules = $bindable() }: Props = $props();
	let open = $state(false);
</script>

<div class="settings-row">
	<label class="toggle">
		<input type="checkbox" bind:checked={shuffle} />
		<span class="switch" aria-hidden="true"></span>
		<span>Randomize seats</span>
	</label>
	<button type="button" class="icon-btn" aria-label="Game options" title="Game options" onclick={() => (open = true)}>
		<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"
			><path d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z" fill="none" stroke="currentColor" stroke-width="1.9" /><path
				d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4 1a7.4 7.4 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.5A7.4 7.4 0 0 0 7 6.5l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-1a7.4 7.4 0 0 0 2.6 1.5l.4 2.5h4l.4-2.5a7.4 7.4 0 0 0 2.6-1.5l2.4 1 2-3.4-2-1.6Z"
				fill="none"
				stroke="currentColor"
				stroke-width="1.9"
				stroke-linejoin="round"
			/></svg
		>
	</button>
</div>

{#if open}
	<Sheet title="Game options" onclose={() => (open = false)}>
		<div class="house">
			<div class="field">
				<span>Play to</span>
				<Select
					label="Play to"
					bind:value={rules.target_score}
					options={[50, 100, 150, 200].map((t) => ({ value: t, label: `${t} points` }))}
				/>
			</div>
			<label class="toggle">
				<input type="checkbox" bind:checked={rules.flip_every_round} />
				<span class="switch" aria-hidden="true"></span>
				<span>Flip two every round</span>
			</label>
			<label class="toggle">
				<input type="checkbox" bind:checked={rules.finisher_penalty} />
				<span class="switch" aria-hidden="true"></span>
				<span>Going-out penalty</span>
			</label>
		</div>
	</Sheet>
{/if}

<style>
	.settings-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}

	.house {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.field {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		font-size: 15px;
	}

	.toggle {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		font-size: 15px;
		cursor: pointer;
	}

	.toggle input {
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

	.toggle input:checked + .switch {
		background: var(--sky);
	}

	.toggle input:checked + .switch::after {
		transform: translateX(18px);
	}

	.toggle input:focus-visible + .switch {
		outline: 3px solid var(--sky);
		outline-offset: 2px;
	}
</style>
