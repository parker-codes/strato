<script lang="ts">
	import { dailyStreak, dateKey, type StatsData } from '../game/stats';

	let { stats }: { stats: StatsData } = $props();

	const players = $derived(
		Object.values(stats.players).sort((a, b) => b.played - a.played || a.name.localeCompare(b.name))
	);
	const days = $derived(Object.keys(stats.daily).length);
	const streak = $derived(dailyStreak(stats, dateKey()));
	const bestDaily = $derived(
		Object.values(stats.daily).reduce<number | null>((b, d) => (b === null ? d.score : Math.min(b, d.score)), null)
	);
</script>

<section class="daily">
	<h3>Daily deal</h3>
	<div class="tiles">
		<div class="tile"><strong>{streak}</strong><span>day streak</span></div>
		<div class="tile"><strong>{days}</strong><span>days played</span></div>
		<div class="tile"><strong>{bestDaily ?? '–'}</strong><span>best score</span></div>
	</div>
</section>

{#if players.length === 0}
	<p class="empty">Finish a game to start your stats.</p>
{:else}
	{#each players as p (p.name)}
		<section class="player">
			<div class="head">
				<h3>{p.name}</h3>
				{#if p.streak >= 2}<span class="streak">{p.streak} wins in a row</span>{/if}
			</div>
			<div class="tiles">
				<div class="tile"><strong>{p.wins}/{p.played}</strong><span>wins</span></div>
				<div class="tile">
					<strong>{p.played ? Math.round((p.wins / p.played) * 100) : 0}%</strong><span>win rate</span>
				</div>
				<div class="tile"><strong>{p.bestStreak}</strong><span>best streak</span></div>
				<div class="tile"><strong>{p.bestRound ?? '–'}</strong><span>best round</span></div>
				<div class="tile"><strong>{p.columnsCleared}</strong><span>columns cleared</span></div>
				<div class="tile"><strong>{p.rounds}</strong><span>rounds</span></div>
			</div>
			<p class="beat">
				Wins against bots: Novice {p.beat.novice} · Intermediate {p.beat.intermediate} · Master {p.beat.master}
			</p>
		</section>
	{/each}
{/if}

<style>
	h3 {
		margin: 0;
		font-family: var(--display);
		font-weight: 800;
		font-size: 17px;
	}

	section {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 14px 0;
		border-bottom: 1px solid var(--line);
	}

	section:last-child {
		border-bottom: 0;
	}

	.head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 8px;
	}

	.streak {
		font-size: 12px;
		font-weight: 700;
		color: var(--ink);
		background: var(--amber);
		padding: 3px 8px;
		border-radius: 999px;
	}

	.tiles {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 8px;
	}

	.tile {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 10px;
		border-radius: 12px;
		background: var(--bg);
		border: 1px solid var(--line);
	}

	.tile strong {
		font-family: var(--display);
		font-weight: 800;
		font-size: 20px;
	}

	.tile span {
		font-size: 12px;
		color: var(--muted);
	}

	.beat,
	.empty {
		margin: 0;
		font-size: 13px;
		color: var(--soft);
	}
</style>
