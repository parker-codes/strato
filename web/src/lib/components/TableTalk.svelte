<script lang="ts">
	// The Table talk feed: this round's moves with chat and reactions where they happened, and a box to chat.
	import { tick } from 'svelte';
	import { avatarColor } from '../game/logic';
	import { game } from '../game/store.svelte';
	import { buildFeed } from '../game/talk';
	import { MAX_CHAT } from '../net/protocol';

	const QUICK = ['😂', '😭', '😁', '😢', '😱', '👀', '🔥', '👏'];

	const online = $derived(game.online);
	const talk = $derived(online?.talk ?? null);
	const round = $derived(game.view?.round ?? 1);
	const feed = $derived(buildFeed(game.log, game.lines, round));
	let show = $state<'all' | 'chat' | 'moves'>('all');
	const items = $derived(
		show === 'all'
			? feed
			: feed.filter((f) => f.kind === 'round' || (show === 'moves' ? f.kind === 'move' : f.kind !== 'move'))
	);
	const mine = (seat: number) => online?.mine.includes(seat) ?? false;
	/** A shared phone shows who said its own messages too. */
	const sharedDevice = $derived((online?.mine.length ?? 0) > 1);

	let text = $state('');
	let list = $state<HTMLOListElement>();
	let input = $state<HTMLInputElement>();

	/** Someone scrolled up to read; new lines don't drag them back down. */
	let pinned = true;

	$effect(() => {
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
		if (!game.say(text)) return;
		text = '';
		pinned = true;
	}

	function add(emoji: string) {
		text = `${text}${emoji}`;
		input?.focus();
	}
</script>

<div class="talk">
	{#if online && (talk?.chat || talk?.reactions)}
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
				<li class="reacts">
					{#each item.reacts as r (`${r.seat}${r.emoji}`)}
						<span class="chip"
							><span class="chip-emoji">{r.emoji}</span>{game.name(r.seat)}{#if r.count > 1}
								×{r.count}{/if}</span
						>
					{/each}
				</li>
			{:else if mine(item.seat)}
				<li class="said me">
					{#if sharedDevice}<span class="who">{game.name(item.seat)}</span>{/if}
					<span class="text">{item.text}</span>
				</li>
			{:else}
				<li class="said them">
					<span class="dot" style="background: {avatarColor(item.seat)}" aria-hidden="true"></span>
					<span class="body">
						<span class="who">{game.name(item.seat)}</span>
						<span class="text">{item.text}</span>
					</span>
				</li>
			{/if}
		{/each}
		{#if items.length <= 1}
			<li class="empty">{online ? 'Moves, chat and reactions show up here.' : 'Moves show up here.'}</li>
		{/if}
	</ol>

	{#if online && talk?.chat}
		<div class="quick" role="group" aria-label="Add an emoji">
			{#each QUICK as q (q)}
				<button type="button" aria-label="Add {q}" onclick={() => add(q)}>{q}</button>
			{/each}
		</div>
		<form class="compose" onsubmit={send}>
			<label class="visually-hidden" for="say">Message</label>
			<input
				id="say"
				bind:this={input}
				bind:value={text}
				maxlength={MAX_CHAT * 4}
				autocomplete="off"
				enterkeyhint="send"
				placeholder="Say something…"
			/>
			<button type="submit" class="send" aria-label="Send" disabled={!text.trim()}>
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

	.reacts {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 3px 9px 3px 6px;
		border-radius: 999px;
		background: var(--surface-2);
		border: 1px solid var(--line);
		font-size: 12px;
		color: var(--soft);
	}

	.chip-emoji {
		font-size: 15px;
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

	.dot {
		width: 22px;
		height: 22px;
		border-radius: 50%;
		flex-shrink: 0;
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

	.quick {
		display: flex;
		gap: 2px;
		border-top: 1px solid var(--line);
		padding-top: 6px;
	}

	.quick button {
		flex: 1;
		height: 40px;
		padding: 0;
		border: 0;
		border-radius: 10px;
		background: transparent;
		font-size: 21px;
	}

	.quick button:hover {
		background: var(--line);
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
