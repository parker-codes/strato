<script lang="ts">
	import { untrack } from 'svelte';
	import { flip } from 'svelte/animate';
	import { slide } from 'svelte/transition';
	import { renderSVG } from 'uqr';
	import type { Difficulty } from '../engine/types';
	import { avatarColor } from '../game/logic';
	import { game } from '../game/store.svelte';
	import { inviteLink } from '../net/protocol';
	import AddSeat from './AddSeat.svelte';
	import RulesSheet from './RulesSheet.svelte';
	import SeatRow from './SeatRow.svelte';
	import SetupOptions from './SetupOptions.svelte';
	import SetupShell from './SetupShell.svelte';

	const online = $derived(game.online!);
	const host = $derived(online.role === 'host');
	const link = $derived(inviteLink(online.code));
	const qr = $derived(renderSVG(link, { border: 1, whiteColor: '#EAF0FA', blackColor: '#0B1426' }));
	const LEVELS: Difficulty[] = ['novice', 'intermediate', 'master'];

	let copied = $state(false);
	let error = $state<string | null>(null);
	let slow = $state(false);
	let showRules = $state(false);
	let showQr = $state(false);
	// The host sets seats and rules here, exactly as on a local New game; startOnline reads them from settings.
	let shuffle = $state(game.settings.shuffleSeats);
	let rules = $state({ ...game.settings.rules });
	let talk = $state({ ...game.settings.talk });
	$effect(() => {
		const next = { shuffleSeats: shuffle, rules: { ...rules } };
		const nextTalk = { ...talk };
		// Saving reads settings too; untracked, so it can't re-trigger this effect.
		if (host)
			untrack(() => {
				game.saveSettings(next);
				game.setTalk(nextTalk);
			});
	});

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

	function status(seat: (typeof online.seats)[number]): 'host' | 'online' | 'away' | undefined {
		if (seat.host) return 'host';
		if (seat.bot || seat.local) return undefined;
		return seat.online ? 'online' : 'away';
	}
</script>

<SetupShell
	title={host ? 'Online game' : online.status === 'connecting' ? 'Joining…' : `${online.hostName}'s room`}
	backLabel={host ? 'Cancel online game' : 'Leave room'}
	onback={() => game.leaveOnline(true)}
	slideIn={!host}
	onsubmit={() => host && (error = game.startOnline())}
>
	<section class="room">
		{#if host}
			<button type="button" class="qr" aria-label="Show QR code" onclick={() => (showQr = true)}>
				{@html qr}
			</button>
		{/if}
		<div class="room-info">
			<span class="label">{host ? 'Room code' : 'Room'}</span>
			<span class="code">{online.code}</span>
		</div>
		{#if host}
			<div class="room-actions">
				<button type="button" class="btn btn-sky small" onclick={share}>Invite</button>
				<button type="button" class="btn-ghost small icon" aria-label={copied ? 'Link copied' : 'Copy link'} onclick={copy}>
					{#if copied}
						<svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"
							><path d="m3 8.5 3 3 7-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg
						>
					{:else}
						<svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"
							><rect x="5.5" y="5.5" width="8" height="8" rx="2" fill="none" stroke="currentColor" stroke-width="1.7" /><path
								d="M10.5 3.5v-.2a1.8 1.8 0 0 0-1.8-1.8H4.3a1.8 1.8 0 0 0-1.8 1.8v4.4a1.8 1.8 0 0 0 1.8 1.8h.2"
								fill="none"
								stroke="currentColor"
								stroke-width="1.7"
							/></svg
						>
					{/if}
				</button>
			</div>
		{/if}
	</section>

	{#if online.status === 'connecting'}
		{#if online.problem === 'connect'}
			<p class="note" role="alert">
				Found the room but couldn't connect. Mobile data or a VPN can block this, so try Wi‑Fi or turn the VPN off.
			</p>
		{:else if online.problem === 'relays'}
			<p class="note" role="alert">Couldn't reach the servers that link up games. Check your internet connection.</p>
		{:else}
			<p class="note">{slow ? 'Still looking. Check the code with the host.' : 'Connecting…'}</p>
		{/if}
	{:else}
		<div class="row-head">
			<h2>Players</h2>
			<span class="count">{online.seats.length}/8</span>
		</div>
		<div class="players">
			{#each online.seats as seat, i (seat.key ?? seat.name)}
				<div class="seat" animate:flip={{ duration: 200 }} transition:slide={{ duration: 200 }}>
					<SeatRow
						color={avatarColor(i)}
						bot={seat.bot}
						name={seat.name}
						editable={host && seat.local}
						label={seat.name}
						onrename={(name) => game.renameOnlineLocal(i, name)}
						status={status(seat)}
						kinds={host && seat.bot ? LEVELS : undefined}
						onkind={(k) => k && game.setOnlineBot(i, k)}
						onremove={host && !seat.host ? () => game.removeOnlineSeat(i) : undefined}
					/>
				</div>
			{/each}
		</div>
		{#if host && online.seats.length < 8}
			<div transition:slide={{ duration: 160 }}>
				<AddSeat
					onperson={() => game.addOnlineLocal()}
					ononline={share}
					onlineLabel="Invite"
					onbot={(level) => game.addOnlineBot(level)}
				/>
			</div>
		{/if}

		{#if host}
			<SetupOptions bind:shuffle bind:rules bind:talk />
		{:else}
			<button type="button" class="btn-ghost rules-link" onclick={() => (showRules = true)}>How to play</button>
		{/if}
	{/if}

	{#snippet footer()}
		{#if error}<p class="error" role="alert">{error}</p>{/if}
		{#if host && online.status !== 'connecting'}
			<p class="note">You're hosting. Keep Strato open until the game ends.</p>
			<button type="submit" class="btn btn-amber start" disabled={online.seats.length < 2}>
				{online.seats.length < 2 ? 'Waiting for players' : 'Start game'}
			</button>
		{:else if online.status !== 'connecting'}
			<p class="note">Waiting for {online.hostName} to start…</p>
		{/if}
	{/snippet}
</SetupShell>

{#if showQr && host}
	<button type="button" class="qr-big" aria-label="Hide QR code" onclick={() => (showQr = false)}>
		{@html qr}
	</button>
{/if}

{#if showRules}
	<RulesSheet rules={host ? game.settings.rules : undefined} onclose={() => (showRules = false)} />
{/if}

<style>
	h2 {
		margin: 0;
		font-family: var(--display);
		font-weight: 800;
		font-size: 20px;
	}

	.room {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 8px;
		border-radius: 18px;
		background: var(--surface);
		border: 1px solid var(--line);
	}

	.qr {
		width: 56px;
		height: 56px;
		flex-shrink: 0;
		padding: 0;
		border: 0;
		border-radius: 10px;
		overflow: hidden;
		background: var(--surface-2);
	}

	.qr :global(svg),
	.qr-big :global(svg) {
		width: 100%;
		height: 100%;
		display: block;
	}

	.room-info {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	.label {
		font-size: 12px;
		color: var(--muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.code {
		font-family: var(--display);
		font-weight: 800;
		font-size: 26px;
		letter-spacing: 0.12em;
		line-height: 1.1;
	}

	.room-actions {
		display: flex;
		gap: 6px;
	}

	.small {
		height: 40px;
		padding: 0 12px;
		font-size: 13px;
	}

	.icon {
		width: 40px;
		padding: 0;
		display: flex;
		align-items: center;
		justify-content: center;
	}


	.row-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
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

	.note {
		margin: 0;
		font-size: 13px;
		color: var(--muted);
		text-align: center;
	}

	.rules-link {
		align-self: center;
		padding: 0 16px;
	}

	.start {
		height: 58px;
		font-size: 18px;
	}

	.error {
		margin: 0;
		color: var(--coral);
		font-size: 14px;
		text-align: center;
	}

	.qr-big {
		position: fixed;
		inset: 0;
		z-index: 40;
		margin: auto;
		width: min(80vw, 320px);
		height: min(80vw, 320px);
		padding: 0;
		border: 0;
		border-radius: 20px;
		overflow: hidden;
		box-shadow: 0 0 0 100vmax rgba(5, 10, 22, 0.7);
		animation: grow 160ms ease both;
	}

	@keyframes grow {
		from {
			transform: scale(0.6);
			opacity: 0;
		}
	}

</style>
