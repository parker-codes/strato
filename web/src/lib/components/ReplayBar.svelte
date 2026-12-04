<script lang="ts">
	import type { ReplayPlayer } from '../game/replay.svelte';
	import { game } from '../game/store.svelte';

	/** `dock` is the width of the Table talk column on the right, which the bar stops short of. */
	let { player, dock = 0 }: { player: ReplayPlayer; dock?: number } = $props();

	let scrubbing = $state(false);

	const rounds = $derived(
		player.rounds.map((start, i) => {
			const end = player.rounds[i + 1] ?? player.last;
			const span = Math.max(1, end - start);
			const fill = Math.max(0, Math.min(1, (player.frame - start) / span));
			return { start, span, fill };
		})
	);
	const current = $derived(player.roundOf(player.frame));
	const at = $derived(player.last ? player.frame / player.last : 0);
	const mover = $derived(player.focus !== null ? player.view.players[player.focus]?.name : null);
	const label = $derived(`Round ${current + 1}${mover ? ` · ${mover}` : ''}`);

	/** Someone dealt the next online game while this device was watching; it waits until they join. */
	const newGame = $derived(
		!!game.online && game.screen === 'game' && !!game.view && game.view.phase.phase !== 'match_over'
	);

	function onkeydown(e: KeyboardEvent) {
		const el = e.target as HTMLElement | null;
		// Fields and the seek slider answer their own keys; a focused button answers Space itself.
		if (el?.closest('input, textarea, select, [contenteditable], [role="dialog"]') || e.metaKey || e.ctrlKey || e.altKey) return;
		if ((e.key === ' ' && !el?.closest('button, a')) || e.key === 'k') {
			e.preventDefault();
			player.toggle();
		} else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
			e.preventDefault();
			const dir = e.key === 'ArrowRight' ? 1 : -1;
			if (e.shiftKey) {
				const r = Math.max(0, Math.min(player.rounds.length - 1, current + dir));
				player.seek(dir < 0 && player.frame > player.rounds[current] ? player.rounds[current] : player.rounds[r]);
			} else if (dir > 0) {
				player.pause();
				player.next();
			} else player.prev();
		}
	}
</script>

<svelte:window {onkeydown} />

{#if newGame}
	<div class="join" role="status" style="right: {12 + dock}px">
		<span><strong>{game.online?.hostName || 'The host'} dealt a new game.</strong> It waits for you.</span>
		<button type="button" class="btn btn-navy" onclick={() => game.closeReplay()}>Join</button>
	</div>
{/if}

<section class="bar" aria-label="Replay controls" style="right: {dock}px">
	<div class="seek">
		<div class="rounds" aria-hidden="true">
			{#each rounds as r, i (r.start)}
				<span class="round" class:now={i === current} style="flex-grow: {r.span}; --fill: {r.fill * 100}%"></span>
			{/each}
		</div>
		{#if scrubbing}
			<span class="tip" style="left: {at * 100}%">{label}</span>
		{/if}
		<input
			type="range"
			min="0"
			max={player.last}
			step="1"
			value={player.frame}
			aria-label="Seek"
			aria-valuetext="{label}, move {player.frame} of {player.last}"
			oninput={(e) => player.seek(Number(e.currentTarget.value))}
			onpointerdown={() => {
				scrubbing = true;
				player.pause();
			}}
			onpointerup={() => (scrubbing = false)}
			onpointercancel={() => (scrubbing = false)}
			onblur={() => (scrubbing = false)}
		/>
		<span class="thumb" class:big={scrubbing} style="left: {at * 100}%" aria-hidden="true"></span>
	</div>
	<div class="controls">
		<button type="button" class="ctl" aria-label={player.playing ? 'Pause' : 'Play'} onclick={() => player.toggle()}>
			{#if player.playing}
				<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"
					><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" /><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" /></svg
				>
			{:else}
				<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5l12 7-12 7z" fill="currentColor" /></svg>
			{/if}
		</button>
		<button type="button" class="ctl" aria-label="Previous move" disabled={player.frame === 0} onclick={() => player.prev()}>
			<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"
				><path d="M15 18l-6-6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" /></svg
			>
		</button>
		<button
			type="button"
			class="ctl"
			aria-label="Next move"
			disabled={player.frame === player.last}
			onclick={() => {
				player.pause();
				player.next();
			}}
		>
			<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"
				><path d="M9 18l6-6-6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" /></svg
			>
		</button>
		<span class="count">{player.frame} / {player.last}</span>
		<button type="button" class="speed" aria-label="Playback speed {player.speed}×" onclick={() => player.cycleSpeed()}
			>{player.speed}×</button
		>
	</div>
</section>

<style>
	.bar {
		position: fixed;
		left: 0;
		right: 0;
		bottom: max(0px, env(safe-area-inset-bottom));
		z-index: 5;
		height: var(--replay-bar, 96px);
		padding: 14px 16px 4px;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		max-width: 960px;
		margin: 0 auto;
	}

	.seek {
		position: relative;
		height: 20px;
		display: flex;
		align-items: center;
	}

	.rounds {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		gap: 3px;
	}

	.round {
		flex: 1 1 0;
		min-width: 3px;
		height: 5px;
		border-radius: 3px;
		background: linear-gradient(90deg, var(--amber) var(--fill), var(--line-2) var(--fill));
	}

	.round.now {
		height: 9px;
	}

	/* The real slider sits on top, invisible, so touch, mouse and keyboard all work as usual. */
	input {
		position: absolute;
		inset: -14px 0;
		width: 100%;
		height: calc(100% + 28px);
		margin: 0;
		opacity: 0;
		cursor: pointer;
		touch-action: none;
	}

	.thumb {
		position: absolute;
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: var(--amber);
		box-shadow: 0 0 0 4px rgba(251, 191, 36, 0.25);
		transform: translateX(-50%);
		pointer-events: none;
		transition:
			width 120ms,
			height 120ms;
	}

	.thumb.big {
		width: 22px;
		height: 22px;
	}

	input:focus-visible ~ .thumb {
		outline: 3px solid var(--sky);
		outline-offset: 2px;
	}

	.tip {
		position: absolute;
		bottom: 22px;
		transform: translateX(-50%);
		white-space: nowrap;
		font-size: 12px;
		font-weight: 700;
		padding: 4px 8px;
		border-radius: 8px;
		background: var(--text);
		color: var(--ink);
		pointer-events: none;
	}

	.controls {
		display: flex;
		align-items: center;
		gap: 4px;
	}

	.ctl {
		width: 44px;
		height: 44px;
		border: 0;
		border-radius: 50%;
		background: transparent;
		display: grid;
		place-items: center;
	}

	.ctl:disabled {
		opacity: 0.35;
	}

	.count {
		flex: 1;
		font-size: 13px;
		color: var(--soft);
		font-variant-numeric: tabular-nums;
	}

	.speed {
		min-width: 52px;
		height: 36px;
		border-radius: 999px;
		border: 1px solid var(--line-2);
		background: var(--surface);
		font-size: 13px;
		font-weight: 700;
	}

	/* Wide screens: one row, so the table keeps room for every player's grid, as in the game. */
	@media (min-width: 700px) {
		.bar {
			flex-direction: row-reverse;
			align-items: center;
			gap: 16px;
			padding: 0 24px;
		}

		.seek {
			flex: 1;
		}

		.count {
			flex: none;
			min-width: 76px;
		}
	}

	.join {
		position: fixed;
		left: 12px;
		right: 12px;
		bottom: calc(max(0px, env(safe-area-inset-bottom)) + var(--replay-bar, 96px) + 6px);
		z-index: 6;
		max-width: 520px;
		margin: 0 auto;
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 8px 8px 14px;
		border-radius: 14px;
		background: var(--amber);
		color: var(--ink);
		font-size: 14px;
		line-height: 1.3;
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
	}

	.join span {
		flex: 1;
	}

	.join .btn {
		flex: none;
	}
</style>
