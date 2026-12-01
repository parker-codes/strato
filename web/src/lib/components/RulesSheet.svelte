<script lang="ts">
	import type { Rules } from '../engine/types';
	import Card from './Card.svelte';
	import Sheet from './Sheet.svelte';

	/** Without `rules` (a guest in the lobby) game options are described as optional. */
	let { rules, onclose }: { rules?: Rules; onclose: () => void } = $props();

	const LEGEND = [-2, 0, 3, 7, 12];
</script>

<Sheet title="How to play" {onclose}>
	<div class="rules">
		<section>
			<h3>Goal</h3>
			<p>
				Lowest total wins. The game ends when someone reaches {rules ? rules.target_score : 'the target score'}.
			</p>
		</section>

		<section>
			<h3>Cards</h3>
			<div class="legend" aria-label="Cards run from −2 to 12">
				{#each LEGEND as value (value)}
					<Card cell={{ kind: 'revealed', value }} width="34px" />
				{/each}
			</div>
			<p>Cards run from −2 to 12.</p>
		</section>

		<section>
			<h3>Setup</h3>
			{#if rules?.flip_every_round === false}
				<p>
					Everyone gets 12 cards face down in a 3 × 4 grid. In round one everyone flips two and the highest
					two-card total starts. Later rounds skip the flips: whoever went out last round starts.
				</p>
			{:else}
				<p>
					Every round, everyone gets 12 cards face down in a 3 × 4 grid and flips two. In round one the highest
					two-card total starts; after that, whoever went out last round starts.
				</p>
			{/if}
		</section>

		<section>
			<h3>Your turn</h3>
			<ul>
				<li><b>Draw</b> from the deck, then swap it into your grid or discard it and flip a face-down card.</li>
				<li><b>Take</b> the top discard. It must be swapped in.</li>
			</ul>
		</section>

		<section>
			<h3>Columns</h3>
			<p>Three matching face-up cards in a column are cleared and score nothing.</p>
		</section>

		<section>
			<h3>Ending a round</h3>
			<p>Flip your last card to go out. Everyone else gets one more turn, then all cards are turned up and scored.</p>
		</section>

		{#if rules?.finisher_penalty ?? true}
			<section>
				<h3>Going-out penalty{rules ? '' : ' (optional)'}</h3>
				<p>Go out without the lowest score (ties count against you) and your round score doubles, if it's above zero.</p>
			</section>
		{/if}
	</div>
</Sheet>

<style>
	.rules {
		display: flex;
		flex-direction: column;
		gap: 14px;
		font-size: 14px;
		line-height: 1.45;
		color: var(--soft);
	}

	section {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	h3 {
		margin: 0;
		font-family: var(--display);
		font-weight: 800;
		font-size: 13px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--amber);
	}

	p,
	ul {
		margin: 0;
	}

	ul {
		padding-left: 18px;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	b {
		color: var(--text);
	}

	.legend {
		display: flex;
		gap: 6px;
	}
</style>
