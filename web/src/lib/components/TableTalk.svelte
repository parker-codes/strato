<script lang="ts">
	// The Table talk feed: this round's moves with chat and reactions where they happened, and a box to chat.
	import { tick } from 'svelte';
	import { TALK_ON } from '../net/protocol';
	import { avatarColor } from '../game/logic';
	import type { ReplayPlayer } from '../game/replay.svelte';
	import { game } from '../game/store.svelte';
	import { buildFeed, chatRoom } from '../game/talk';
	import PlayerIcon from './PlayerIcon.svelte';

	/** Set to show a replay's feed up to where it's playing: read only. */
	let { replay = null }: { replay?: ReplayPlayer | null } = $props();

	const online = $derived(replay ? null : game.online);
	/** Played online, so there's talk to show; a replay shows its game's. */
	const isOnline = $derived(replay ? replay.entry.online : online !== null);
	const talk = $derived(replay ? (replay.entry.lines?.length ? TALK_ON : null) : (online?.talk ?? null));
	const view = $derived(replay ? replay.view : game.view);
	const round = $derived(view?.round ?? 1);
	const feed = $derived(buildFeed(replay ? replay.log : game.log, replay ? replay.lines : game.lines, round));
	let show = $state<'all' | 'chat' | 'moves'>('all');
	const items = $derived(
		show === 'all'
			? feed
			: feed.filter((f) => f.kind === 'round' || (show === 'moves' ? f.kind === 'move' : f.kind !== 'move'))
	);
	const mineSeats = $derived(replay ? replay.entry.mine : (online?.mine ?? []));
	const mine = (seat: number) => mineSeats.includes(seat);
	/** A shared phone shows who said its own messages too. */
	const sharedDevice = $derived(mineSeats.length > 1);
	const isBot = (seat: number) => (view?.players[seat]?.bot ?? null) !== null;
	const name = (seat: number): string => (replay ? replay.name(seat) : game.name(seat));

	let text = $state('');
	let list = $state<HTMLOListElement>();
	const room = $derived(chatRoom(text));
	const over = $derived(Math.max(0, -room));

	/** Someone scrolled up to read; new lines don't drag them back down. */
	let pinned = true;

	$effect(() => {
		if (replay) return;
		game.feedViews += 1;
		game.unread = 0;
		return () => (game.feedViews -= 1);
	});

	$effect(() => {
		void items.length;
		if (pinned) void tick().then(() => list?.scrollTo({ top: list.scrollHeight }));
	});

	function onscroll() {
		if (list) pinned = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
	}

	function send(e: SubmitEvent) {
		e.preventDefault();
		if (over > 0 || !game.say(text)) return;
		text = '';
		pinned = true;
	}
</script>

<div class="talk">
	{#if isOnline && (talk?.chat || talk?.reactions)}
		<div class="filters" role="group" aria-label="Show">
			<button type="button" aria-pressed={show === 'all'} onclick={() => (show = 'all')}>Everything</button>
			<button type="button" aria-pressed={show === 'chat'} onclick={() => (show = 'chat')}>Chat only</button>
			<button type="button" aria-pressed={show === 'moves'} onclick={() => (show = 'moves')}>Moves only</button>
		</div>
	{/if}

	<ol class="feed" bind:this={list} {onscroll} aria-label="Table talk">
		{#each items as item (item.key)}
			{#if item.kind === 'round'}
				<li class="round"><span>Round {item.round}</span></li>
			{:else if item.kind === 'move'}
				<li class="move">{item.text}</li>
			{:else if item.kind === 'reacts'}
				{#each item.reacts as r (`${r.seat}${r.emoji}`)}
					{#if mine(r.seat)}
						<li class="said me">
							{#if sharedDevice}<span class="who">{name(r.seat)}</span>{/if}
							<span class="emoji" aria-label="{name(r.seat)} reacted {r.emoji}"
								><span class="glyph">{r.emoji}</span>{#if r.count > 1}<small>×{r.count}</small>{/if}</span
							>
						</li>
					{:else}
						<li class="react">
							<span class="who">{name(r.seat)}</span>
							<span class="avatar" style="background: {avatarColor(r.seat)}" aria-hidden="true"
								><PlayerIcon bot={isBot(r.seat)} /></span
							>
							<span class="emoji"><span class="glyph">{r.emoji}</span>{#if r.count > 1}<small>×{r.count}</small>{/if}</span>
						</li>
					{/if}
				{/each}
			{:else if mine(item.seat)}
				<li class="said me">
					{#if sharedDevice}<span class="who">{name(item.seat)}</span>{/if}
					<span class="text">{item.text}</span>
				</li>
			{:else}
				<li class="said them">
					<span class="avatar" style="background: {avatarColor(item.seat)}" aria-hidden="true"
						><PlayerIcon bot={isBot(item.seat)} /></span
					>
					<span class="body">
						<span class="who">{name(item.seat)}</span>
						<span class="text">{item.text}</span>
					</span>
				</li>
			{/if}
		{/each}
		{#if items.length <= 1}
			<li class="empty">{isOnline ? 'Moves, chat and reactions show up here.' : 'Moves show up here.'}</li>
		{/if}
	</ol>

	{#if online && talk?.chat}
		{#if room <= 20}
			<p class="limit" class:over={over > 0} aria-live="polite">
				{over > 0
					? `Too long by ${over} character${over === 1 ? '' : 's'}`
					: `${room} character${room === 1 ? '' : 's'} left`}
			</p>
		{/if}
		<form class="compose" onsubmit={send}>
			<label class="visually-hidden" for="say">Message</label>
			<input
				id="say"
				bind:value={text}
				maxlength={2000}
				aria-invalid={over > 0}
				autocomplete="off"
				enterkeyhint="send"
				placeholder="Say something…"
			/>
			<button type="submit" class="send" aria-label="Send" disabled={!text.trim() || over > 0}>
				<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"
					><path
						d="M3.5 10h12M11 5l5 5-5 5"
						fill="none"
						stroke="currentColor"
						stroke-width="2.2"
						stroke-linecap="round"
						stroke-linejoin="round"
					/></svg
				>
			</button>
		</form>
	{:else if online}
		<p class="off">Chat is off for this game</p>
	{/if}
</div>

<style>
	.talk {
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-height: 0;
		height: 100%;
	}

	.filters {
		display: flex;
		gap: 4px;
		padding: 3px;
		border-radius: 12px;
		background: var(--surface-2);
	}

	.filters button {
		flex: 1;
		height: 34px;
		border: 0;
		border-radius: 9px;
		background: transparent;
		color: var(--muted);
		font-size: 13px;
		font-weight: 600;
	}

	.filters button[aria-pressed='true'] {
		background: var(--line);
		color: var(--text);
	}

	.feed {
		list-style: none;
		margin: 0;
		padding: 4px 2px;
		flex: 1;
		min-height: 120px;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 8px;
		overscroll-behavior: contain;
	}

	.round {
		display: flex;
		align-items: center;
		gap: 10px;
		color: var(--muted);
		font-size: 11px;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
	}

	.round::before,
	.round::after {
		content: '';
		flex: 1;
		height: 1px;
		background: var(--line);
	}

	.move {
		font-size: 12.5px;
		color: var(--muted);
		padding-left: 2px;
	}

	.emoji {
		display: inline-flex;
		align-items: center;
		font-size: 28px;
		line-height: 1.1;
	}

	/* Emoji fonts draw the face high in the line; this centres what you see. */
	.glyph {
		translate: 0 0.04em;
	}

	/* Name above, the emoji centred on the avatar beside it. */
	.react {
		display: grid;
		grid-template-columns: auto 1fr;
		align-items: center;
		column-gap: 8px;
		row-gap: 3px;
	}

	.react .who {
		grid-column: 2;
	}

	.emoji small {
		font-family: var(--display);
		font-weight: 800;
		font-size: 13px;
		color: var(--amber);
		margin-left: 3px;
	}

	.said {
		max-width: 82%;
		font-size: 14px;
		line-height: 1.35;
		overflow-wrap: anywhere;
	}

	.said.them {
		display: flex;
		align-items: flex-end;
		gap: 8px;
	}

	.avatar {
		width: 26px;
		height: 26px;
		border-radius: 50%;
		flex-shrink: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--ink);
	}

	.body {
		display: flex;
		flex-direction: column;
		gap: 3px;
	}

	.who {
		font-size: 11px;
		color: var(--muted);
		margin-left: 4px;
	}

	.them .text {
		background: var(--line);
		padding: 8px 12px;
		border-radius: 16px 16px 16px 4px;
	}

	.said.me {
		align-self: flex-end;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 3px;
	}

	.me .text {
		background: var(--sky);
		color: var(--ink);
		font-weight: 500;
		padding: 8px 12px;
		border-radius: 16px 16px 4px 16px;
	}

	.empty {
		color: var(--muted);
		font-size: 13px;
		text-align: center;
		padding: 16px 0;
	}

	.limit {
		margin: 0 0 -2px;
		padding: 0 16px;
		font-size: 12.5px;
		color: var(--muted);
		text-align: right;
	}

	.limit.over {
		color: var(--coral);
		font-weight: 600;
	}

	.compose input[aria-invalid='true'] {
		border-color: var(--coral);
	}

	.compose {
		display: flex;
		gap: 8px;
		align-items: center;
	}

	.compose input {
		flex: 1;
		min-width: 0;
		height: 46px;
		padding: 0 16px;
		border-radius: 23px;
		border: 1px solid var(--line-2);
		background: var(--surface-2);
		color: var(--text);
		/* 16px keeps iOS from zooming the page when the box gets focus. */
		font-size: 16px;
	}

	.send {
		width: 46px;
		height: 46px;
		flex-shrink: 0;
		border-radius: 50%;
		border: 0;
		background: var(--amber);
		color: var(--ink);
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.send:disabled {
		opacity: 0.5;
	}

	.off {
		margin: 0;
		padding: 12px 16px;
		border-radius: 23px;
		border: 1px dashed var(--line-2);
		color: var(--muted);
		font-size: 14px;
	}
</style>
