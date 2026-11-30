<script lang="ts">
	import { onMount } from 'svelte';
	import { flip } from 'svelte/animate';
	import { fly, slide } from 'svelte/transition';
	import type { Difficulty, Rules } from '../engine/types';
	import { cleanCode, isCode } from '../net/protocol';
	import { game } from '../game/store.svelte';
	import { dailyStreak, dateKey } from '../game/stats';
	import RulesSheet from './RulesSheet.svelte';
	import StatsPanel from './StatsPanel.svelte';
	import Sheet from './Sheet.svelte';
	import SeatRow from './SeatRow.svelte';
	import AddSeat from './AddSeat.svelte';
	import { avatarColor } from '../game/logic';

	/** You can drop to one seat while setting up; a game still needs two. */
	const MIN = 1;
	const TO_START = 2;
	const MAX = 8;

	type Seat = { id: number; name: string; bot: Difficulty | null; auto: boolean };
	let nextId = 0;
	// Last game's bots and named people come back; seats that were only "Player 2" placeholders don't.
	const restored = game.settings.names
		.map((name, i) => ({ name, bot: game.settings.bots[i] ?? null }))
		.filter((s) => s.bot || (s.name.trim() && !/^Player \d+$/.test(s.name.trim())));
	// There's always someone on this phone, starting with the owner's saved name.
	if (!restored.some((s) => s.bot === null)) restored.unshift({ name: game.settings.myName, bot: null });
	/** `auto`: we filled in the name for a bot, so turning it back into a person clears it. */
	let seats = $state<Seat[]>(restored.map((s) => ({ id: nextId++, name: s.name, bot: s.bot, auto: false })));

	const KINDS: (Difficulty | null)[] = [null, 'novice', 'intermediate', 'master'];
	// iOS has no install prompt; people add the app from Safari's Share menu instead.
	const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
	const BOT_NAMES = ['Nova', 'Kai', 'Mira', 'Orbit', 'Comet', 'Juno', 'Vega', 'Luna'];

	function botName(): string {
		const taken = new Set(seats.map((s) => s.name.trim()));
		return BOT_NAMES.find((n) => !taken.has(n)) ?? 'Bot';
	}

	function setKind(seat: Seat, kind: Difficulty | null) {
		error = null;
		seat.bot = kind;
		if (kind && !seat.name.trim()) {
			seat.name = botName();
			seat.auto = true;
		} else if (!kind && seat.auto) {
			seat.name = '';
			seat.auto = false;
		}
	}
	let shuffle = $state(game.settings.shuffleSeats);
	let rules = $state<Rules>({ ...game.settings.rules });
	let sheet = $state<'none' | 'house' | 'rules' | 'stats' | 'online'>('none');
	let onlineName = $state(game.settings.myName || game.settings.names.find((n) => n.trim()) || '');
	let joinCode = $state('');

	onMount(() => {
		const onpop = () => {
			if (page === 'setup') page = 'start';
		};
		addEventListener('popstate', onpop);
		// Invite links look like …/strato/?join=KQ7S: open straight to joining.
		const params = new URLSearchParams(location.search);
		const code = cleanCode(params.get('join') ?? '');
		if (code) {
			joinCode = code;
			sheet = 'online';
			history.replaceState(null, '', location.pathname);
		}
		return () => removeEventListener('popstate', onpop);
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
		return seats.map((s, i) => {
			const base = s.name.trim() || `Player ${i + 1}`;
			const count = (seen.get(base) ?? 0) + 1;
			seen.set(base, count);
			return count > 1 ? `${base} ${count}` : base;
		});
	});

	function add(bot: Difficulty | null = null) {
		error = null;
		if (seats.length >= MAX) return;
		seats.push({ id: nextId++, name: bot ? botName() : '', bot, auto: bot !== null });
	}

	function remove(seat: Seat) {
		error = null;
		if (seats.length <= MIN) return;
		seats = seats.filter((s) => s !== seat);
	}

	let confirmOnline = $state(false);

	/** Online play is one person per phone: you host, bots come along, everyone else joins by code. */
	function goOnline(confirmed = false) {
		error = null;
		const named = seats.filter((s) => s.bot === null && s.name.trim()).map((s) => s.name.trim());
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
		const seatBots = seats.flatMap((s, i) => (s.bot ? [{ name: filled[i], bot: s.bot }] : []));
		game.saveSettings({ rules: { ...rules }, shuffleSeats: shuffle });
		leaveSetupEntry();
		game.hostOnline(named[0] || game.settings.myName || '', seatBots);
	}

	/** start: the menu; setup: players and options for a new game. */
	let page = $state<'start' | 'setup'>('start');

	// Setup gets a history entry so the phone's back gesture returns to the menu.
	function openSetup() {
		error = null;
		page = 'setup';
		history.pushState({ strato: 'setup' }, '');
	}

	/** Once a game starts, Back shouldn't land on a setup page that's gone. */
	function leaveSetupEntry() {
		if (history.state?.strato === 'setup') history.replaceState(null, '');
	}

	function closeSetup() {
		if (history.state?.strato === 'setup') history.back();
		else page = 'start';
	}

	function deal() {
		const first = seats.find((s) => s.bot === null)?.name.trim();
		if (first) game.saveSettings({ myName: first });
		error = game.start(
			filled,
			seats.map((s) => s.bot),
			rules,
			shuffle
		);
		if (!error) leaveSetupEntry();
	}
</script>

{#if page === 'start'}
	<main class="home">
		<div class="lockup">
			<div class="mark big" aria-hidden="true"></div>
			<h1>STRATO</h1>
		</div>

		{#if game.toast && !game.online}
			<p class="notice" role="status">{game.toast.text}</p>
		{/if}

		<div class="menu">
			<div class="group">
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

			<button type="button" class="btn btn-amber deal" onclick={openSetup}>Create game</button>
			</div>
			<div class="group">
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

			{#if error}<p class="error" role="alert">{error}</p>{/if}

			<div class="links">
				<button type="button" class="btn-ghost" onclick={() => (sheet = 'rules')}>How to play</button>
				<button type="button" class="btn-ghost" onclick={() => (sheet = 'stats')}>Stats</button>
				{#if game.canInstall}
					<button type="button" class="btn-ghost install" onclick={() => game.install()}>Install</button>
				{/if}
			</div>
			{#if ios && !game.installed}
				<p class="ios-hint">Install: Share › Add to Home Screen</p>
			{/if}
			</div>
		</div>
	</main>
{:else}
	<main class="setup-page" in:fly={{ x: 40, duration: 220 }}>
		<header class="bar">
			<button type="button" class="icon-btn" aria-label="Back" onclick={closeSetup}>
				<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"
					><path d="M12.5 4 6.5 10l6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg
				>
			</button>
			<h1>New game</h1>
		</header>

		<form
			class="setup"
			onsubmit={(e) => {
				e.preventDefault();
				deal();
			}}
		>
			<div class="row-head">
				<h2>Players</h2>
				<span class="count">{seats.length}/{MAX}</span>
			</div>
			<div class="players">
				{#each seats as seat, i (seat.id)}
					<div class="seat" animate:flip={{ duration: 200 }} transition:slide={{ duration: 200 }}>
						<SeatRow
							color={avatarColor(i)}
							bot={seat.bot}
							bind:name={seat.name}
							editable
							placeholder="Player {i + 1}"
							label="Player {i + 1}"
							kinds={KINDS}
							onkind={(k) => setKind(seat, k)}
							oninput={() => (seat.auto = false)}
							onremove={seats.length > MIN ? () => remove(seat) : undefined}
						/>
					</div>
				{/each}
			</div>
			{#if seats.length < MAX}
				<div transition:slide={{ duration: 160 }}>
					<AddSeat onperson={() => add()} ononline={() => goOnline()} onbot={(level) => add(level)} />
				</div>
			{/if}

			<div class="settings-row">
				<label class="toggle">
					<input type="checkbox" bind:checked={shuffle} />
					<span class="switch" aria-hidden="true"></span>
					<span>Randomize seats</span>
				</label>
				<button type="button" class="icon-btn" aria-label="Game options" title="Game options" onclick={() => (sheet = 'house')}>
					<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"
						><path
							d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z"
							fill="none"
							stroke="currentColor"
							stroke-width="1.9"
						/><path
							d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4 1a7.4 7.4 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.5A7.4 7.4 0 0 0 7 6.5l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-1a7.4 7.4 0 0 0 2.6 1.5l.4 2.5h4l.4-2.5a7.4 7.4 0 0 0 2.6-1.5l2.4 1 2-3.4-2-1.6Z"
							fill="none"
							stroke="currentColor"
							stroke-width="1.9"
							stroke-linejoin="round"
						/></svg
					>
				</button>
			</div>

			<div class="start-bar">
				{#if error}<p class="error" role="alert">{error}</p>{/if}
				<button type="submit" class="btn btn-amber deal" disabled={seats.length < TO_START}>
					{seats.length < TO_START ? 'Add a player to start' : 'Start game'}
				</button>
			</div>
		</form>
	</main>
{/if}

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
	<Sheet title="Game options" onclose={() => (sheet = 'none')}>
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
		gap: 40px;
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
		min-height: 0;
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
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	/* Logo, then Continue/Create, then everything else, each set apart. */
	.menu {
		width: min(100%, 420px);
		display: flex;
		flex-direction: column;
		gap: 32px;
	}

	.group {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.settings-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}

	/* Setup scrolls as a page when the list is long; Start game stays in reach at the bottom. */
	.setup-page {
		height: 100dvh;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: max(12px, env(safe-area-inset-top)) 16px 0;
		background:
			radial-gradient(1200px 520px at 50% 118%, #173563 0%, rgba(11, 20, 38, 0) 70%),
			var(--bg);
	}

	.bar {
		width: min(100%, 420px);
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 52px;
	}

	.bar h1 {
		font-size: 24px;
		letter-spacing: 0.02em;
	}

	.setup-page .setup {
		flex: 1;
		padding-top: 8px;
	}

	.start-bar {
		position: sticky;
		bottom: 0;
		margin-top: auto;
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 16px 0 max(16px, env(safe-area-inset-bottom));
		background: linear-gradient(to top, var(--bg) 70%, rgba(11, 20, 38, 0));
	}

	input[type='text'] {
		width: 100%;
		height: 44px;
		border-radius: 12px;
		border: 1px solid var(--line-2);
		background: var(--surface);
		padding: 0 12px;
		font-size: 16px;
	}

	input[type='text']::placeholder {
		color: var(--muted);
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
			gap: 24px;
		}

		.menu {
			gap: 20px;
		}

		.setup {
			gap: 9px;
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
