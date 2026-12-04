<script lang="ts">
	import { onMount } from 'svelte';
	import Home from '../lib/components/Home.svelte';
	import Lobby from '../lib/components/Lobby.svelte';
	import Table from '../lib/components/Table.svelte';
	import { game } from '../lib/game/store.svelte';

	let failed = $state<string | null>(null);

	onMount(() => {
		if (import.meta.env.DEV) (window as unknown as { __strato: typeof game }).__strato = game;
		game.init().catch((e: unknown) => (failed = String(e)));
	});
</script>

{#if failed}
	<p class="status" role="alert">Strato couldn't load: {failed}</p>
{:else if !game.ready}
	<p class="status">Shuffling…</p>
{:else}
	{#if game.replay}
		{#key game.replay}
			<Table replay={game.replay} />
		{/key}
	{/if}
	{#if game.screen === 'game' && game.view}
		{#if !game.replay}<Table />{/if}
	{:else if game.screen === 'lobby' && game.online}
		{#if !game.replay}<Lobby />{/if}
	{:else}
		<!-- Kept mounted under a replay, so setup edits and the open page survive it. -->
		<div class="home" hidden={!!game.replay}><Home /></div>
	{/if}
{/if}

<style>
	.status {
		height: 100dvh;
		margin: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--muted);
	}
</style>
