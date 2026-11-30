<script lang="ts">
	let { bot = false }: { bot?: boolean } = $props();
</script>

{#if bot}
	<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"
		><rect x="2.5" y="5" width="11" height="8" rx="2" fill="none" stroke="currentColor" stroke-width="1.7" /><path
			d="M8 2v3"
			stroke="currentColor"
			stroke-width="1.7"
			stroke-linecap="round"
		/><circle cx="6" cy="9" r="1.15" fill="currentColor" /><circle cx="10" cy="9" r="1.15" fill="currentColor" /></svg
	>
{:else}
	<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"
		><circle cx="8" cy="5" r="2.8" fill="none" stroke="currentColor" stroke-width="1.7" /><path
			d="M2.8 14c.6-2.8 2.7-4.3 5.2-4.3s4.6 1.5 5.2 4.3"
			fill="none"
			stroke="currentColor"
			stroke-width="1.7"
			stroke-linecap="round"
		/></svg
	>
{/if}

<style>
	.icon {
		width: 62%;
		height: 62%;
	}
</style>
