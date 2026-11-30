<script lang="ts">
	import { onMount, tick } from 'svelte';
	import type { Difficulty, Rules } from '../engine/types';
	import { cleanCode, isCode } from '../net/protocol';
	import { game } from '../game/store.svelte';
	import { dailyStreak, dateKey } from '../game/stats';
	import RulesSheet from './RulesSheet.svelte';
	import StatsPanel from './StatsPanel.svelte';
	import Sheet from './Sheet.svelte';

	const MIN = 2;
	const MAX = 8;

	const initialNames = game.settings.names.length >= MIN ? [...game.settings.names] : ['', ''];
	let names = $state<string[]>(initialNames);
	let bots = $state<(Difficulty | null)[]>(initialNames.map((_, i) => game.settings.bots[i] ?? null));

	const KINDS: (Difficulty | null)[] = [null, 'novice', 'intermediate', 'master'];
	// iOS has no install prompt; people add the app from Safari's Share menu instead.
	const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
	const KIND_NAME: Record<Difficulty, string> = {
		novice: 'Novice bot',
		intermediate: 'Intermediate bot',
		master: 'Master bot'
	};
	const BOT_NAMES = ['Nova', 'Kai', 'Mira', 'Orbit', 'Comet', 'Juno', 'Vega', 'Luna'];

	function botName(): string {
		const taken = new Set(names.map((n) => n.trim()));
		return BOT_NAMES.find((n) => !taken.has(n)) ?? 'Bot';
	}

	/** Seats whose name we filled in for a bot, so turning them back into a person can clear it. */
	let autoNamed = $state<boolean[]>(initialNames.map(() => false));

	/** Human → Novice → Intermediate → Master → Human. */
	function cycle(i: number) {
		error = null;
		const next = KINDS[(KINDS.indexOf(bots[i]) + 1) % KINDS.length];
		bots[i] = next;
		if (next && !names[i].trim()) {
			names[i] = botName();
			autoNamed[i] = true;
		} else if (!next && autoNamed[i]) {
			names[i] = '';
			autoNamed[i] = false;
		}
	}
	let shuffle = $state(game.settings.shuffleSeats);
	let rules = $state<Rules>({ ...game.settings.rules });
	let sheet = $state<'none' | 'house' | 'rules' | 'stats' | 'online'>('none');
	let onlineName = $state(game.settings.myName || game.settings.names.find((n) => n.trim()) || '');
	let joinCode = $state('');

	onMount(() => {
		// Invite links look like …/strato/?join=KQ7S: open straight to joining.
		const params = new URLSearchParams(location.search);
		const code = cleanCode(params.get('join') ?? '');
		if (code) {
			joinCode = code;
			sheet = 'online';
			history.replaceState(null, '', location.pathname);
		}
	});

	function join() {
		if (!isCode(joinCode)) return;
		sheet = 'none';
		game.joinOnline(joinCode, onlineName);
	}
	const today = $derived(game.todaysDaily);
	const streak = $derived(dailyStreak(game.stats, dateKey()));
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

	function add(bot: Difficulty | null = null) {
		adding = false;
		error = null;
		if (names.length >= MAX) return;
		names = [...names, bot ? botName() : ''];
		bots = [...bots, bot];
		autoNamed = [...autoNamed, bot !== null];
	}

	function remove(i: number) {
		error = null;
		if (names.length <= MIN) return;
		names = names.filter((_, j) => j !== i);
		bots = bots.filter((_, j) => j !== i);
		autoNamed = autoNamed.filter((_, j) => j !== i);
	}

	let adding = $state(false);
	let addMenu = $state<HTMLDivElement>();
	let confirmOnline = $state(false);

	async function openAdd() {
		adding = true;
		await tick();
		addMenu?.querySelector('button')?.focus();
	}

	/** Online play is one person per phone: you host, bots come along, everyone else joins by code. */
	function goOnline(confirmed = false) {
		adding = false;
		error = null;
		const named = names.filter((n, i) => bots[i] === null && n.trim()).map((n) => n.trim());
		if (named.length > 1) {
			error = 'Online games are one person per phone';
			return;
		}
		// Hosting replaces the saved game, so check before throwing it away.
		if (game.hasSave && !confirmed) {
			confirmOnline = true;
			return;
		}
		confirmOnline = false;
		const seatBots = names.flatMap((_, i) => {
			const bot = bots[i];
			return bot ? [{ name: filled[i], bot }] : [];
		});
		game.saveSettings({ rules: { ...rules }, shuffleSeats: shuffle });
		game.hostOnline(named[0] || game.settings.myName || '', seatBots);
	}

	function deal() {
		error = game.start(filled, bots, rules, shuffle);
	}
</script>

<main class="home">
	<div class="lockup">
		<div class="mark big" aria-hidden="true"></div>
		<h1>STRATO</h1>
	</div>

	{#if game.toast && !game.online}
		<p class="notice" role="status">{game.toast.text}</p>
	{/if}

	{#if game.hasSave || game.rejoin}
		<div class="continue">
			{#if game.hasSave}
				<button type="button" class="btn btn-sky" onclick={() => game.resume()}>Continue</button>
			{/if}
			{#if game.rejoin}
				<button
					type="button"
					class="btn btn-sky"
					onclick={() => game.rejoin && game.joinOnline(game.rejoin.code, game.rejoin.name)}
				>
					Rejoin {game.rejoin.code}
				</button>
			{/if}
		</div>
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
			<span class="count">{names.length}/{MAX}</span>
		</div>
		<div class="players">
			{#each names as _, i (i)}
				<div class="player">
					<label class="visually-hidden" for="p{i}">Player {i + 1} name</label>
					<input
						id="p{i}"
						type="text"
						maxlength="14"
						autocomplete="off"
						placeholder="Player {i + 1}"
						class:bot={bots[i] !== null}
						oninput={() => (autoNamed[i] = false)}
						bind:value={names[i]}
					/>
					<button
						type="button"
						class="kind"
						class:is-bot={bots[i] !== null}
						style:right={names.length > MIN ? null : '4px'}
						aria-label="Player {i + 1} is {bots[i] ? `a ${KIND_NAME[bots[i]]}` : 'a person'}. Change"
						title={bots[i] ? KIND_NAME[bots[i]] : 'Person'}
						onclick={() => cycle(i)}
					>
						{#if bots[i]}
							<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"
								><rect x="2.5" y="5" width="11" height="8" rx="2" fill="none" stroke="currentColor" stroke-width="1.6" /><path
									d="M8 2v3"
									stroke="currentColor"
									stroke-width="1.6"
									stroke-linecap="round"
								/><circle cx="6" cy="9" r="1.1" fill="currentColor" /><circle cx="10" cy="9" r="1.1" fill="currentColor" /></svg
							>
							<span class="level">{bots[i][0].toUpperCase()}</span>
						{:else}
							<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"
								><circle cx="8" cy="5" r="2.8" fill="none" stroke="currentColor" stroke-width="1.6" /><path
									d="M2.8 14c.6-2.8 2.7-4.3 5.2-4.3s4.6 1.5 5.2 4.3"
									fill="none"
									stroke="currentColor"
									stroke-width="1.6"
									stroke-linecap="round"
								/></svg
							>
						{/if}
					</button>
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
				<div class="add-slot">
					<button
						type="button"
						class="add"
						aria-expanded={adding}
						onclick={() => (adding ? (adding = false) : openAdd())}>Add player</button
					>
					{#if adding}
						<div class="add-menu" role="group" aria-label="Add a player" bind:this={addMenu}>
							<button type="button" onclick={() => add()}>This phone</button>
							<button type="button" onclick={() => goOnline()}>Online</button>
							<button type="button" onclick={() => add('intermediate')}>Bot</button>
						</div>
					{/if}
				</div>
			{/if}
		</div>

		<label class="toggle">
			<input type="checkbox" bind:checked={shuffle} />
			<span class="switch" aria-hidden="true"></span>
			<span>Randomize seats</span>
		</label>

		<div class="links">
			<button type="button" class="btn-ghost" onclick={() => (sheet = 'house')}>House rules</button>
			<button type="button" class="btn-ghost" onclick={() => (sheet = 'rules')}>Rules</button>
			<button type="button" class="btn-ghost" onclick={() => (sheet = 'stats')}>Stats</button>
			{#if game.canInstall}
				<button type="button" class="btn-ghost install" onclick={() => game.install()}>Install</button>
			{/if}
		</div>

		{#if error}<p class="error" role="alert">{error}</p>{/if}

		<button type="submit" class="btn btn-amber deal">Deal cards</button>
		<div class="modes">
			<button type="button" class="btn btn-sky daily" onclick={() => (error = game.startDaily())}>
				<span>Daily deal</span>
				<small>
					{#if today}
						Today: {today.score}{today.won ? ' · Won' : ''}
					{:else if streak > 0}
						{streak}-day streak
					{:else}
						Same cards for all
					{/if}
				</small>
			</button>
			<button type="button" class="btn btn-navy daily" onclick={() => (sheet = 'online')}>
				<span>Join online</span>
				<small>Enter a code</small>
			</button>
		</div>
		{#if ios && !game.installed}
			<p class="ios-hint">Install: Share › Add to Home Screen</p>
		{/if}
	</form>
</main>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && adding) adding = false;
	}}
	onpointerdown={(e) => {
		if (adding && !(e.target as Element).closest('.add-slot')) adding = false;
	}}
/>

{#if confirmOnline}
	<Sheet title="Play online?" placement="center" onclose={() => (confirmOnline = false)}>
		<p class="confirm">This ends your saved game.</p>
		<div class="confirm-actions">
			<button type="button" class="btn btn-amber" onclick={() => goOnline(true)}>Play online</button>
			<button type="button" class="btn btn-navy" onclick={() => (confirmOnline = false)}>Cancel</button>
		</div>
	</Sheet>
{/if}

{#if sheet === 'house'}
	<Sheet title="House rules" onclose={() => (sheet = 'none')}>
		<div class="house">
			<label class="field">
				<span>Play to</span>
				<select bind:value={rules.target_score}>
					{#each [50, 100, 150, 200] as t (t)}<option value={t}>{t} points</option>{/each}
				</select>
			</label>
			<label class="field">
				<span>Deck</span>
				<select bind:value={rules.deck}>
					<option value="classic">Classic</option>
					<option value="uniform">Even (10 of each)</option>
				</select>
			</label>
			<label class="toggle">
				<input type="checkbox" bind:checked={rules.clear_columns} />
				<span class="switch" aria-hidden="true"></span>
				<span>Column clears</span>
			</label>
			<label class="toggle">
				<input type="checkbox" bind:checked={rules.finisher_penalty} />
				<span class="switch" aria-hidden="true"></span>
				<span>Going-out penalty</span>
			</label>
		</div>
	</Sheet>
{:else if sheet === 'online'}
	<Sheet title="Join online" onclose={() => (sheet = 'none')}>
		<div class="online">
			<label class="field-col">
				<span>Your name</span>
				<input type="text" maxlength="14" autocomplete="nickname" placeholder="Name" bind:value={onlineName} />
			</label>
			<form
				class="join"
				onsubmit={(e) => {
					e.preventDefault();
					join();
				}}
			>
				<label class="visually-hidden" for="code">Room code</label>
				<input
					id="code"
					class="code"
					type="text"
					inputmode="text"
					autocapitalize="characters"
					autocomplete="off"
					spellcheck="false"
					placeholder="CODE"
					value={joinCode}
					oninput={(e) => (joinCode = cleanCode(e.currentTarget.value))}
				/>
				<button type="submit" class="btn btn-sky" disabled={!isCode(joinCode)}>Join</button>
			</form>
		</div>
	</Sheet>
{:else if sheet === 'stats'}
	<Sheet title="Stats" onclose={() => (sheet = 'none')}>
		<StatsPanel stats={game.stats} />
	</Sheet>
{:else if sheet === 'rules'}
	<RulesSheet {rules} onclose={() => (sheet = 'none')} />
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
		display: flex;
		gap: 8px;
	}

	.continue .btn {
		flex: 1;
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
		padding: 0 78px 0 12px;
		font-size: 16px;
	}

	input.bot {
		border-color: var(--violet);
	}

	.kind {
		position: absolute;
		right: 38px;
		top: 4px;
		height: 36px;
		min-width: 36px;
		padding: 0 6px;
		border-radius: 9px;
		border: 0;
		background: var(--line);
		color: var(--soft);
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 2px;
	}

	.kind.is-bot {
		background: var(--violet);
		color: var(--ink);
	}

	.level {
		font-family: var(--display);
		font-weight: 800;
		font-size: 12px;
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

	.add-slot {
		position: relative;
		display: grid;
	}

	/* Floats over what's below so opening it never makes the page taller. */
	.add-menu {
		position: absolute;
		z-index: 5;
		top: calc(100% + 6px);
		right: 0;
		width: min(300px, calc(100vw - 32px));
		padding: 6px;
		border-radius: 16px;
		background: var(--surface-2);
		border: 1px solid var(--line-2);
		box-shadow: 0 16px 32px rgba(0, 0, 0, 0.45);
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 6px;
		transform-origin: top right;
		animation: pop 140ms ease both;
	}

	/* In the left column the menu opens rightwards. */
	.players > .add-slot:nth-child(odd) .add-menu {
		right: auto;
		left: 0;
		transform-origin: top left;
	}

	.confirm {
		margin: 0 0 16px;
		color: var(--soft);
	}

	.confirm-actions {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
	}

	.add-menu button {
		height: 44px;
		border-radius: 12px;
		border: 1px solid var(--line-2);
		background: var(--surface);
		color: var(--text);
		font-size: 14px;
		font-weight: 600;
	}

	@keyframes pop {
		from {
			opacity: 0;
			transform: scale(0.96);
		}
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

	.links {
		flex-wrap: wrap;
	}

	.links .btn-ghost {
		flex: 1 1 30%;
		padding: 0 8px;
		font-size: 13px;
		white-space: nowrap;
	}

	.daily {
		height: auto;
		min-height: 58px;
		padding: 8px 16px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
	}

	.daily small {
		font-family: var(--body);
		font-weight: 600;
		font-size: 12px;
		letter-spacing: 0;
		text-transform: none;
	}

	.notice {
		margin: 0;
		max-width: 420px;
		text-align: center;
		color: var(--amber);
		font-size: 14px;
	}

	.online {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.field-col {
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: 13px;
		color: var(--muted);
	}

	.field-col input {
		padding-right: 12px;
	}

	.join {
		display: flex;
		gap: 10px;
	}

	.join .code {
		flex: 1;
		min-width: 0;
		height: 52px;
		padding: 0 12px;
		text-align: center;
		font-family: var(--display);
		font-weight: 800;
		font-size: 24px;
		letter-spacing: 0.2em;
		text-transform: uppercase;
	}

	.join .btn:disabled {
		opacity: 0.5;
	}

	.install {
		border-color: var(--sky);
	}

	.ios-hint {
		margin: 0;
		text-align: center;
		font-size: 13px;
		color: var(--muted);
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

	.modes {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
	}

	.modes .daily {
		padding: 8px 10px;
	}

	@media (max-height: 680px) {
		.home {
			gap: 10px;
		}

		.setup {
			gap: 9px;
		}

		.players {
			gap: 6px;
		}

		input[type='text'],
		.add {
			height: 40px;
		}

		h1 {
			font-size: 40px;
		}

		.big {
			width: 40px;
		}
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
