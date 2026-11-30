<script lang="ts">
	import type { Rules } from '../engine/types';

	let { rules }: { rules: Rules } = $props();
</script>

<ol class="rules">
	<li><strong>Goal:</strong> finish with the lowest total. Cards run from −2 to 12.</li>
	<li><strong>Start:</strong> everyone flips two of their 12 cards. Highest pair goes first.</li>
	<li>
		<strong>Your turn:</strong> draw from the deck or take the top discard. Swap it into your grid, or
		(deck cards only) discard it and flip a face-down card.
	</li>
	{#if rules.clear_columns}
		<li><strong>Columns:</strong> three matching face-up cards in a column are cleared.</li>
	{/if}
	<li>
		<strong>Going out:</strong> when someone's cards are all face up, everyone else gets one last turn.
		{#if rules.finisher_penalty}If whoever went out doesn't have the lowest score, theirs doubles.{/if}
	</li>
	<li><strong>Match:</strong> rounds continue until someone reaches {rules.target_score}.</li>
</ol>

<style>
	.rules {
		margin: 0;
		padding-left: 20px;
		display: flex;
		flex-direction: column;
		gap: 10px;
		font-size: 15px;
		line-height: 1.45;
		color: var(--soft);
	}

	strong {
		color: var(--text);
	}
</style>
