<script lang="ts">
	import type { Rules } from '../engine/types';
	import type { Talk } from '../net/protocol';
	import Select from './Select.svelte';
	import Sheet from './Sheet.svelte';
	import Toggle from './Toggle.svelte';

	interface Props {
		shuffle: boolean;
		rules: Rules;
		/** Only online rooms have table talk; leave it out for pass-and-play. */
		talk?: Talk;
	}

	let { shuffle = $bindable(), rules = $bindable(), talk = $bindable() }: Props = $props();
	let open = $state(false);

	const summary = $derived(
		[`Play to ${rules.target_score}`, shuffle ? 'seats shuffled' : 'seats in order', talk && !talk.chat && 'no chat']
			.filter(Boolean)
			.join(' · ')
	);
</script>

<button type="button" class="settings-row" aria-haspopup="dialog" onclick={() => (open = true)}>
	<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"
		><path d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z" fill="none" stroke="currentColor" stroke-width="1.9" /><path
			d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4 1a7.4 7.4 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.5A7.4 7.4 0 0 0 7 6.5l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-1a7.4 7.4 0 0 0 2.6 1.5l.4 2.5h4l.4-2.5a7.4 7.4 0 0 0 2.6-1.5l2.4 1 2-3.4-2-1.6Z"
			fill="none"
			stroke="currentColor"
			stroke-width="1.9"
			stroke-linejoin="round"
		/></svg
	>
	<span class="title">Game settings</span>
	<span class="summary">{summary}</span>
</button>

{#if open}
	<Sheet title="Game settings" onclose={() => (open = false)}>
		<div class="house">
			<h3>Seats</h3>
			<Toggle bind:checked={shuffle}>Randomize seats</Toggle>

			<h3>Rules</h3>
			<div class="field">
				<span>Play to</span>
				<Select
					label="Play to"
					bind:value={rules.target_score}
					options={[50, 100, 150, 200].map((t) => ({ value: t, label: `${t} points` }))}
				/>
			</div>
			<Toggle bind:checked={rules.flip_every_round}>Flip two every round</Toggle>
			<Toggle bind:checked={rules.finisher_penalty}>Going-out penalty</Toggle>

			{#if talk}
				<h3>Table talk</h3>
				<Toggle bind:checked={talk.chat}>Chat</Toggle>
				<Toggle bind:checked={talk.reactions}>Emoji reactions</Toggle>
			{/if}
		</div>
	</Sheet>
{/if}

<style>
	.settings-row {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: 48px;
		padding: 0 14px;
		border-radius: 12px;
		border: 1px solid var(--line-2);
		background: var(--surface);
		color: var(--text);
		text-align: left;
	}

	.title {
		font-size: 15px;
		font-weight: 600;
		white-space: nowrap;
	}

	.summary {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		text-align: right;
		font-size: 13px;
		color: var(--muted);
	}

	.house {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	h3 {
		margin: 14px 0 2px;
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--muted);
	}

	h3:first-child {
		margin-top: 0;
	}

	h3::after {
		content: '';
		flex: 1;
		height: 1px;
		background: var(--line);
	}

	.field {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		min-height: 44px;
		font-size: 15px;
	}
</style>
