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
{:else if game.replay}
	{#key game.replay}
		<Table replay={game.replay} />
	{/key}
{:else if game.screen === 'game' && game.view}
	<Table />
{:else if game.screen === 'lobby' && game.online}
	<Lobby />
{:else}
	<Home />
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
