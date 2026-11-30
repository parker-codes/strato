<script lang="ts">
	import { renderSVG } from 'uqr';
	import type { Difficulty } from '../engine/types';
	import { avatarColor } from '../game/logic';
	import PlayerIcon from './PlayerIcon.svelte';
	import { game } from '../game/store.svelte';
	import { inviteLink } from '../net/protocol';
	import RulesSheet from './RulesSheet.svelte';

	const online = $derived(game.online!);
	const host = $derived(online.role === 'host');
	const link = $derived(inviteLink(online.code));
	const qr = $derived(renderSVG(link, { border: 1, whiteColor: '#EAF0FA', blackColor: '#0B1426' }));
	const LEVEL_NAME: Record<Difficulty, string> = { novice: 'Novice', intermediate: 'Intermediate', master: 'Master' };

	let copied = $state(false);
	let error = $state<string | null>(null);
	let slow = $state(false);
	let showRules = $state(false);

	$effect(() => {
		// If the host isn't found quickly, say what usually fixes it.
		if (online.status !== 'connecting') return;
		slow = false;
		const t = setTimeout(() => (slow = true), 12000);
		return () => clearTimeout(t);
	});

	async function share() {
		const data = { title: 'Strato', text: `Play Strato with me. Room ${online.code}`, url: link };
		try {
			if (navigator.share) await navigator.share(data);
			else {
				await navigator.clipboard.writeText(link);
				copied = true;
			}
		} catch {
			// Closed the share sheet; nothing to do.
		}
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(link);
			copied = true;
		} catch {
			copied = false;
		}
	}

</script>

<main class="lobby">
	<header>
		<div class="mark logo" aria-hidden="true"></div>
		<h1>{host ? 'Lobby' : online.status === 'connecting' ? 'Joining…' : `${online.hostName}'s game`}</h1>
	</header>

	{#if online.status === 'connecting'}
		<section class="card center">
			<span class="label">Room</span>
			<span class="code">{online.code}</span>
			<p class="muted">Connecting…</p>
			{#if slow}
				<p class="hint">Can't find this room. Check the code with the host.</p>
			{/if}
		</section>
	{:else}
		{#if host}
			<section class="card invite">
				<div class="qr" aria-label="QR code for the invite link" role="img">{@html qr}</div>
				<div class="code-box">
					<span class="label">Room</span>
					<span class="code">{online.code}</span>
					<div class="row">
						<button type="button" class="btn btn-sky small" onclick={share}>Invite</button>
						<button type="button" class="btn-ghost" onclick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
					</div>
				</div>
			</section>
			<p class="note">You're hosting. Keep Strato open until the game ends.</p>
		{/if}

		<section class="card players">
			<div class="row-head">
				<h2>Players</h2>
				<span class="muted">{online.seats.length}/8</span>
			</div>
			<ul class="seats">
				{#each online.seats as seat, i (seat.name)}
					<li>
						<span class="avatar" style="background: {avatarColor(i)}"><PlayerIcon bot={seat.bot !== null} /></span>
						<span class="name">{seat.name}</span>
						{#if seat.host}
							<span class="tag">host</span>
						{:else if seat.bot}
							{#if host}
								<button type="button" class="tag bot" onclick={() => game.cycleOnlineBot(i)} aria-label="{seat.name} is a {LEVEL_NAME[seat.bot]} bot. Change level">
									{LEVEL_NAME[seat.bot]} bot
								</button>
							{:else}
								<span class="tag bot">{LEVEL_NAME[seat.bot]} bot</span>
							{/if}
						{:else}
							<span class="tag" class:off={!seat.online}>{seat.online ? 'here' : 'away'}</span>
						{/if}
						{#if host && !seat.host}
							<button type="button" class="remove" aria-label="Remove {seat.name}" onclick={() => game.removeOnlineSeat(i)}>
								<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"
									><path d="M3 3l10 10M13 3 3 13" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg
								>
							</button>
						{/if}
					</li>
				{/each}
			</ul>
			{#if host && online.seats.length < 8}
				<button type="button" class="add" onclick={() => game.addOnlineBot('intermediate')}>Add bot</button>
			{/if}
		</section>

		{#if error}<p class="error" role="alert">{error}</p>{/if}

		{#if host}
			<button
				type="button"
				class="btn btn-amber start"
				disabled={online.seats.length < 2}
				onclick={() => (error = game.startOnline())}
			>
				{online.seats.length < 2 ? 'Waiting for players' : 'Start game'}
			</button>
		{:else}
			<p class="note center-text">Waiting for {online.hostName}…</p>
		{/if}
	{/if}

	<div class="foot">
		<button type="button" class="btn-ghost" onclick={() => (showRules = true)}>Rules</button>
		<button type="button" class="btn-ghost" onclick={() => game.leaveOnline(true)}>
			{host ? 'Cancel' : 'Leave'}
		</button>
	</div>
</main>

{#if showRules}
	<RulesSheet rules={host ? game.settings.rules : undefined} onclose={() => (showRules = false)} />
{/if}

<style>
	.lobby {
		height: 100dvh;
		overflow-y: auto;
		scrollbar-width: none;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: safe center;
		gap: 14px;
		padding: max(16px, env(safe-area-inset-top)) 16px max(16px, env(safe-area-inset-bottom));
		background:
			radial-gradient(1200px 520px at 50% 118%, #173563 0%, rgba(11, 20, 38, 0) 70%),
			var(--bg);
	}

	header {
		display: flex;
		align-items: center;
		gap: 12px;
	}

	.logo {
		width: 36px;
		height: 36px;
		border-radius: 10px;
	}

	h1 {
		margin: 0;
		font-family: var(--display);
		font-weight: 800;
		font-size: 26px;
	}

	h2 {
		margin: 0;
		font-family: var(--display);
		font-weight: 800;
		font-size: 18px;
	}

	.card {
		flex-shrink: 0;
		width: min(100%, 420px);
		padding: 16px;
		border-radius: 18px;
		background: var(--surface);
		border: 1px solid var(--line);
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.card.center {
		align-items: center;
		text-align: center;
	}

	.invite {
		flex-direction: row;
		align-items: center;
		gap: 16px;
	}

	.qr {
		width: 132px;
		height: 132px;
		flex-shrink: 0;
		border-radius: 12px;
		overflow: hidden;
		background: var(--text);
	}

	.qr :global(svg) {
		width: 100%;
		height: 100%;
		display: block;
	}

	.code-box {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}

	.label {
		font-size: 12px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--muted);
	}

	.code {
		font-family: var(--display);
		font-weight: 800;
		font-size: 40px;
		letter-spacing: 0.12em;
		line-height: 1;
	}

	.row {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}

	.btn.small {
		height: 44px;
		font-size: 14px;
		padding: 0 14px;
	}

	.note {
		width: min(100%, 420px);
		margin: 0;
		font-size: 14px;
		color: var(--soft);
	}

	.center-text {
		text-align: center;
	}

	.muted {
		margin: 0;
		font-size: 13px;
		color: var(--muted);
	}

	.hint {
		margin: 0;
		font-size: 13px;
		color: var(--amber);
	}

	.row-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
	}

	.seats {
		min-height: 0;
		overflow-y: auto;
		scrollbar-width: none;
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.seats li {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 44px;
	}

	.avatar {
		width: 32px;
		height: 32px;
		border-radius: 16px;
		display: flex;
		align-items: center;
		justify-content: center;
		font-family: var(--display);
		font-weight: 800;
		color: var(--ink);
		flex-shrink: 0;
	}

	.name {
		flex: 1;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tag {
		font-size: 12px;
		font-weight: 700;
		color: var(--green);
		border: 0;
		background: none;
		padding: 4px 0;
	}

	.tag.off {
		color: var(--coral);
	}

	.tag.bot {
		color: var(--violet);
	}

	button.tag {
		min-height: 36px;
		padding: 0 10px;
		border-radius: 999px;
		border: 1px solid var(--violet);
	}

	.remove {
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

	.start {
		width: min(100%, 420px);
		height: 58px;
		font-size: 18px;
	}

	.start:disabled {
		opacity: 0.5;
	}

	.foot {
		width: min(100%, 420px);
		display: flex;
		justify-content: space-between;
	}

	.error {
		margin: 0;
		color: var(--coral);
		font-size: 14px;
	}

	/* A full table of seats scrolls inside its card so the page itself never does. */
	.players {
		min-height: 0;
		flex-shrink: 1;
	}

	@media (max-height: 700px) {
		.lobby {
			gap: 10px;
			justify-content: flex-start;
		}

		.card {
			padding: 12px;
			gap: 8px;
		}

		.qr {
			width: 100px;
			height: 100px;
		}

		.seats li {
			min-height: 38px;
		}
	}
</style>
