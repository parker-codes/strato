<script lang="ts">
	import type { ArchivedGame } from '../game/archive';
	import { KEEP } from '../game/archive';
	import { avatarColor, joinNames } from '../game/logic';
	import PlayerIcon from './PlayerIcon.svelte';

	let { games, onopen }: { games: ArchivedGame[]; onopen: (game: ArchivedGame) => void } = $props();

	function when(at: number): string {
		const d = new Date(at);
		const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 864e5);
		const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
		if (days === 0) return `Today, ${time}`;
		if (days === 1) return `Yesterday, ${time}`;
		return d.toLocaleDateString(undefined, { weekday: days < 7 ? 'short' : undefined, month: 'short', day: 'numeric' });
	}

	function title(g: ArchivedGame): string {
		if (g.daily) {
			const day = new Date(`${g.daily}T12:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
			return `Daily deal · ${day}`;
		}
		const names = g.winners.map((w) => g.names[w] ?? '?');
		const score = g.totals[g.winners[0]];
		return `${joinNames(names)} ${names.length > 1 ? 'tied' : 'won'}${score !== undefined ? ` · ${score}` : ''}`;
	}

	const won = (g: ArchivedGame) => g.mine.some((id) => g.winners.includes(id));
</script>

{#if games.length === 0}
	<p class="empty">Finished games show up here.</p>
{:else}
	<ul>
		{#each games as g (g.id)}
			<li>
				<button type="button" class="game" onclick={() => onopen(g)}>
					<span class="faces" aria-hidden="true">
						{#each g.names.slice(0, 4) as _, id (id)}
							<span class="face" style="background: {avatarColor(id)}"><PlayerIcon bot={g.bots[id] != null} /></span>
						{/each}
					</span>
					<span class="text">
						<strong>{title(g)}</strong>
						<small>{when(g.at)} · {g.rounds} {g.rounds === 1 ? 'round' : 'rounds'} · {g.names.join(', ')}</small>
					</span>
					{#if won(g)}<span class="tag win">Won</span>{:else if g.online}<span class="tag">Online</span>{/if}
				</button>
			</li>
		{/each}
	</ul>
{/if}
<p class="note">The last {KEEP} finished games, daily deals included, are kept on this device.</p>

<style>
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.game {
		width: 100%;
		min-height: 60px;
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 12px;
		border-radius: 14px;
		border: 1px solid var(--line);
		background: var(--surface-2);
		text-align: left;
	}

	.game:hover {
		border-color: var(--line-2);
	}

	.faces {
		display: flex;
		flex: none;
		padding-right: 6px;
	}

	.face {
		width: 26px;
		height: 26px;
		margin-right: -6px;
		border-radius: 50%;
		border: 2px solid var(--surface-2);
		display: grid;
		place-items: center;
		color: var(--ink);
	}

	.face :global(svg) {
		width: 15px;
		height: 15px;
	}

	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.text strong {
		font-size: 14px;
		font-weight: 600;
	}

	.text small {
		font-size: 12px;
		color: var(--muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tag {
		flex: none;
		font-size: 11px;
		font-weight: 700;
		padding: 4px 8px;
		border-radius: 999px;
		background: var(--sky-d);
	}

	.tag.win {
		background: var(--amber);
		color: var(--ink);
	}

	.empty,
	.note {
		margin: 12px 0 0;
		font-size: 12px;
		color: var(--muted);
	}
</style>
