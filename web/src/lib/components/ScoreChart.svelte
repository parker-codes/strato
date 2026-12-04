<script lang="ts">
	import type { RoundResult } from '../engine/types';
	import { avatarColor } from '../game/logic';

	let { history, names }: { history: RoundResult[]; names: string[] } = $props();

	const W = 320;
	const H = 120;
	const LEFT = 30;
	const BOTTOM = 18;

	/** A round step (10, 20, 25, 50, 100…) giving three or four gridlines up to the top total. */
	function niceStep(max: number): number {
		const rough = Math.max(1, max) / 3;
		const mag = 10 ** Math.floor(Math.log10(rough));
		return ([1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= rough) ?? 10 * mag);
	}

	const totals = $derived(names.map((_, id) => [0, ...history.map((r) => r.totals[id] ?? 0)]));
	const low = $derived(Math.min(0, ...totals.flat()));
	const high = $derived(Math.max(1, ...totals.flat()));
	const step = $derived(niceStep(high - low));
	const ticks = $derived.by(() => {
		const out: number[] = [];
		for (let t = Math.floor(low / step) * step; out.length < 12; t += step) {
			out.push(t);
			if (t >= high) break;
		}
		return out;
	});
	const top = $derived(ticks[ticks.length - 1]);
	const bottom = $derived(ticks[0]);
	const x = (i: number) => LEFT + (i / Math.max(1, history.length)) * (W - LEFT - 6);
	const y = (v: number) => 6 + (1 - (v - bottom) / Math.max(1, top - bottom)) * (H - BOTTOM - 6);
	const summary = $derived(
		names.map((n, id) => `${n} ${totals[id][totals[id].length - 1]}`).join(', ')
	);
</script>

<svg viewBox="0 0 {W} {H}" role="img" aria-label="Totals after each round. Final: {summary}">
	{#each ticks as t (t)}
		<line x1={LEFT} x2={W - 4} y1={y(t)} y2={y(t)} class="grid" />
		<text x={LEFT - 6} y={y(t) + 3.5} class="axis" text-anchor="end">{t}</text>
	{/each}
	{#each history as r, i (r.round)}
		<text x={x(i + 1)} y={H - 4} class="axis" text-anchor="middle">R{r.round}</text>
	{/each}
	{#each totals as line, id (id)}
		<polyline
			points={line.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
			fill="none"
			stroke={avatarColor(id)}
			stroke-width="2.5"
			stroke-linejoin="round"
			stroke-linecap="round"
		/>
	{/each}
</svg>

<style>
	svg {
		display: block;
		width: 100%;
		height: auto;
	}

	.grid {
		stroke: var(--line);
		stroke-width: 1;
	}

	.axis {
		fill: var(--muted);
		font-size: 10px;
		font-family: var(--body);
	}
</style>
