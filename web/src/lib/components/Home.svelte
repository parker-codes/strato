<script lang="ts">
	import type { Rules } from '../engine/types';
	import { game } from '../game/store.svelte';
	import HowToPlay from './HowToPlay.svelte';
	import Sheet from './Sheet.svelte';

	const MIN = 2;
	const MAX = 8;

	let names = $state<string[]>(
		game.settings.names.length >= MIN ? [...game.settings.names] : ['', '']
	);
	let shuffle = $state(game.settings.shuffleSeats);
	let rules = $state<Rules>({ ...game.settings.rules });
	let sheet = $state<'none' | 'rules' | 'how'>('none');
	let error = $state<string | null>(null);

	/** Blank names get a seat number; repeats get a suffix so the history stays unambiguous. */
	const filled = $derived.by(() => {
		const seen = new Map<string, number>();
		return names.map((n, i) => {
			const base = n.trim() || `Player ${i + 1}`;
			const count = (seen.get(base) ?? 0) + 1;
			seen.set(base, count);
			return count > 1 ? `${base} ${count}` : base;
		});
	});

	function add() {
		if (names.length < MAX) names = [...names, ''];
	}

	function remove(i: number) {
		if (names.length > MIN) names = names.filter((_, j) => j !== i);
	}

	function deal() {
		error = game.start(filled, rules, shuffle);
	}
</script>

<main class="home">
	<div class="lockup">
		<div class="mark big" aria-hidden="true"></div>
		<h1>STRATO</h1>
	</div>

	{#if game.hasSave}
		<button type="button" class="btn btn-sky continue" onclick={() => game.resume()}>Continue game</button>
	{/if}

	<form
		class="setup"
		onsubmit={(e) => {
			e.preventDefault();
			deal();
		}}
	>
		<div class="row-head">
			<h2>Players</h2>
			<span class="count">{names.length} of {MAX}</span>
		</div>
		<div class="players">
			{#each names as _, i (i)}
				<div class="player">
					<label class="visually-hidden" for="p{i}">Player {i + 1}</label>
					<input
						id="p{i}"
						type="text"
						maxlength="14"
						autocomplete="off"
						placeholder="Player {i + 1}"
						bind:value={names[i]}
					/>
					{#if names.length > MIN}
						<button type="button" class="remove" aria-label="Remove player {i + 1}" onclick={() => remove(i)}>
							<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"
								><path d="M3 3l10 10M13 3 3 13" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg
							>
						</button>
					{/if}
				</div>
			{/each}
			{#if names.length < MAX}
				<button type="button" class="add" onclick={add}>Add player</button>
			{/if}
		</div>

		<label class="toggle">
			<input type="checkbox" bind:checked={shuffle} />
			<span class="switch" aria-hidden="true"></span>
			<span>Shuffle seating order</span>
		</label>

		<div class="links">
			<button type="button" class="btn-ghost" onclick={() => (sheet = 'rules')}>House rules</button>
			<button type="button" class="btn-ghost" onclick={() => (sheet = 'how')}>How to play</button>
		</div>

		{#if error}<p class="error" role="alert">{error}</p>{/if}

		<button type="submit" class="btn btn-amber deal">Deal cards</button>
	</form>
</main>

{#if sheet === 'rules'}
	<Sheet title="House rules" onclose={() => (sheet = 'none')}>
		<div class="house">
			<label class="field">
				<span>Game ends at</span>
				<select bind:value={rules.target_score}>
					{#each [50, 100, 150, 200] as t (t)}<option value={t}>{t} points</option>{/each}
				</select>
			</label>
			<label class="field">
				<span>Deck</span>
				<select bind:value={rules.deck}>
					<option value="classic">Classic mix</option>
					<option value="uniform">Ten of every value</option>
				</select>
			</label>
			<label class="toggle">
				<input type="checkbox" bind:checked={rules.clear_columns} />
				<span class="switch" aria-hidden="true"></span>
				<span>Clear matching columns</span>
			</label>
			<label class="toggle">
				<input type="checkbox" bind:checked={rules.finisher_penalty} />
				<span class="switch" aria-hidden="true"></span>
				<span>Double the score of whoever goes out without the lowest</span>
			</label>
		</div>
	</Sheet>
{:else if sheet === 'how'}
	<Sheet title="How to play" onclose={() => (sheet = 'none')}>
		<HowToPlay {rules} />
	</Sheet>
{/if}

<style>
	.home {
		height: 100dvh;
		overflow-y: auto;
		scrollbar-width: none;
		display: flex;
		flex-direction: column;
		align-items: center;
		/* `safe` keeps the top reachable when a short screen can't fit the form. */
		justify-content: safe center;
		gap: 18px;
		padding: max(16px, env(safe-area-inset-top)) 16px max(16px, env(safe-area-inset-bottom));
		background:
			radial-gradient(1200px 520px at 50% 118%, #173563 0%, rgba(11, 20, 38, 0) 70%),
			var(--bg);
	}

	.lockup {
		display: flex;
		align-items: center;
		gap: 14px;
	}

	.big {
		width: clamp(44px, 12vw, 64px);
		aspect-ratio: 1;
		border-radius: 16px;
		box-shadow: 0 5px 0 #060d1c;
	}

	h1 {
		margin: 0;
		font-family: var(--display);
		font-weight: 800;
		font-size: clamp(40px, 12vw, 64px);
		letter-spacing: 0.06em;
	}

	.continue {
		width: min(100%, 420px);
	}

	.setup {
		width: min(100%, 420px);
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.row-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
	}

	h2 {
		margin: 0;
		font-family: var(--display);
		font-weight: 800;
		font-size: 20px;
	}

	.count {
		font-size: 13px;
		color: var(--muted);
	}

	.players {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 8px;
	}

	.player {
		position: relative;
	}

	input[type='text'] {
		width: 100%;
		height: 44px;
		border-radius: 12px;
		border: 1px solid var(--line-2);
		background: var(--surface);
		padding: 0 36px 0 12px;
		font-size: 16px;
	}

	input[type='text']::placeholder {
		color: var(--muted);
	}

	.remove {
		position: absolute;
		right: 2px;
		top: 2px;
		width: 40px;
		height: 40px;
		border: 0;
		background: none;
		color: var(--muted);
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.add {
		height: 44px;
		border-radius: 12px;
		border: 1px dashed #3b5285;
		background: transparent;
		color: var(--soft);
		font-size: 14px;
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

	.links {
		display: flex;
		gap: 8px;
	}

	.links .btn-ghost {
		flex: 1;
	}

	.error {
		margin: 0;
		color: var(--coral);
		font-size: 14px;
	}

	.deal {
		height: 58px;
		font-size: 18px;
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

	select {
		height: 44px;
		border-radius: 12px;
		border: 1px solid var(--line-2);
		background: var(--bg);
		padding: 0 10px;
	}
</style>
