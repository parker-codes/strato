// A picture of a finished game, drawn on this device and handed to the share sheet: no server involved.

import type { PlayerId, RoundResult } from '../engine/types';
import { AVATAR_COLORS, joinNames } from './logic';

export interface Summary {
	names: string[];
	totals: number[];
	winners: PlayerId[];
	history: RoundResult[];
	endedEarly: boolean;
	/** The daily deal's date ("2026-11-30"), when this was one. */
	daily: string | null;
	/** When it finished (ms since 1970). */
	at: number;
}

export interface Row {
	id: PlayerId;
	name: string;
	total: number;
	win: boolean;
	/** Each round's score, `raw` set when going out without the lowest score doubled it. */
	rounds: { scored: number; raw: number | null }[];
}

/** One row per player, best total first; ties keep seat order. */
export function summaryRows(s: Summary): Row[] {
	return s.names
		.map((name, id) => ({
			id,
			name,
			total: s.totals[id] ?? 0,
			win: s.winners.includes(id),
			rounds: s.history.map((r) => ({
				scored: r.scored[id] ?? 0,
				raw: r.doubled && r.finisher === id ? (r.raw[id] ?? null) : null
			}))
		}))
		.sort((a, b) => a.total - b.total || a.id - b.id);
}

export function summaryTitle(s: Summary): string {
	const w = s.winners.map((id) => s.names[id]);
	if (w.length === s.names.length && w.length > 1) return 'Everyone ties!';
	return w.length > 1 ? `${joinNames(w)} tie!` : `${w[0] ?? ''} wins!`;
}

export function summarySubtitle(s: Summary): string {
	const day = (iso: string, opts: Intl.DateTimeFormatOptions) =>
		new Date(iso.includes('T') ? iso : `${iso}T12:00`).toLocaleDateString(undefined, opts);
	const rounds = `${s.history.length} ${s.history.length === 1 ? 'round' : 'rounds'}`;
	const when = s.daily
		? `Daily · ${day(s.daily, { month: 'short', day: 'numeric' })}`
		: new Date(s.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
	return [when, rounds, s.endedEarly ? 'ended early' : ''].filter(Boolean).join(' · ');
}

// Colours from app.css; a canvas can't read CSS variables.
const C = {
	bg: '#0b1426',
	surface: '#13203a',
	surface2: '#0f1a31',
	line: '#1e2e4d',
	line2: '#2a3f6e',
	text: '#eaf0fa',
	muted: '#93a3bf',
	soft: '#b8c4da',
	amber: '#fbbf24',
	coral: '#f87160',
	sky: '#38bdf8',
	green: '#4ade80'
};
const DISPLAY = "'Bricolage Grotesque', system-ui, sans-serif";
const BODY = 'Inter, system-ui, sans-serif';
const W = 1080;
const PAD = 64;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
	ctx.beginPath();
	ctx.roundRect(x, y, w, h, r);
}

/** Cuts text to fit `max` pixels with an ellipsis. */
function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
	if (ctx.measureText(text).width <= max) return text;
	let t = text;
	while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
	return `${t}…`;
}

/** A round step (10, 20, 25, 50…) giving three or four gridlines, as the results chart does. */
function niceStep(span: number): number {
	const rough = Math.max(1, span) / 3;
	const mag = 10 ** Math.floor(Math.log10(rough));
	return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= rough) ?? 10 * mag;
}

async function loadImage(src: string): Promise<HTMLImageElement | null> {
	const img = new Image();
	img.src = src;
	try {
		await img.decode();
		return img;
	} catch {
		return null;
	}
}

/** Draws the summary onto a new canvas, sized to fit every player and round. */
export async function drawSummary(s: Summary, logoSrc: string, site: string): Promise<HTMLCanvasElement> {
	// Canvas text only uses a web font that has already loaded.
	await Promise.allSettled(
		[`800 64px ${DISPLAY}`, `600 28px ${DISPLAY}`, `400 28px ${BODY}`, `600 28px ${BODY}`, `700 28px ${BODY}`].map((f) =>
			document.fonts.load(f)
		)
	);
	const logo = await loadImage(logoSrc);
	const rows = summaryRows(s);
	const n = rows.length;
	const rounds = s.history.length;

	const standH = 24 + n * 64 + 16;
	const rowH = 52;
	const tableH = rounds ? 70 + n * rowH + 20 : 0;
	const chartH = rounds >= 2 ? 360 : 0;
	const H = PAD + 72 + 40 + 96 + 52 + 36 + standH + (tableH ? 32 + tableH : 0) + (chartH ? 32 + chartH : 0) + 40 + 40 + PAD;

	const canvas = document.createElement('canvas');
	canvas.width = W;
	canvas.height = H;
	const ctx = canvas.getContext('2d')!;
	ctx.textBaseline = 'alphabetic';

	// Background, with the table's glow from below.
	ctx.fillStyle = C.bg;
	ctx.fillRect(0, 0, W, H);
	const glow = ctx.createRadialGradient(W / 2, H * 1.1, 0, W / 2, H * 1.1, H * 0.75);
	glow.addColorStop(0, '#173563');
	glow.addColorStop(1, 'rgba(11, 20, 38, 0)');
	ctx.fillStyle = glow;
	ctx.fillRect(0, 0, W, H);

	let y = PAD;
	// Brand line.
	if (logo) {
		ctx.save();
		roundRect(ctx, PAD, y, 72, 72, 18);
		ctx.clip();
		ctx.drawImage(logo, PAD, y, 72, 72);
		ctx.restore();
	}
	ctx.fillStyle = C.text;
	ctx.font = `800 40px ${DISPLAY}`;
	ctx.fillText('STRATO', PAD + (logo ? 96 : 0), y + 50);
	y += 72 + 40;

	// Headline.
	ctx.textAlign = 'center';
	ctx.fillStyle = C.amber;
	ctx.font = `800 80px ${DISPLAY}`;
	ctx.fillText(fit(ctx, summaryTitle(s), W - PAD * 2), W / 2, y + 76);
	y += 96;
	ctx.fillStyle = C.soft;
	ctx.font = `400 30px ${BODY}`;
	ctx.fillText(summarySubtitle(s), W / 2, y + 36);
	y += 52 + 36;
	ctx.textAlign = 'left';

	// Final standings.
	ctx.fillStyle = C.surface;
	roundRect(ctx, PAD, y, W - PAD * 2, standH, 28);
	ctx.fill();
	ctx.strokeStyle = C.line;
	ctx.lineWidth = 2;
	ctx.stroke();
	let ry = y + 24;
	rows.forEach((r, i) => {
		const mid = ry + 32;
		ctx.font = `800 34px ${DISPLAY}`;
		ctx.fillStyle = C.muted;
		ctx.fillText(String(i + 1), PAD + 32, mid + 12);
		ctx.fillStyle = AVATAR_COLORS[r.id % AVATAR_COLORS.length];
		ctx.beginPath();
		ctx.arc(PAD + 92, mid, 11, 0, Math.PI * 2);
		ctx.fill();
		ctx.font = `${r.win ? 700 : 600} 36px ${BODY}`;
		ctx.fillStyle = r.win ? C.amber : C.text;
		ctx.fillText(fit(ctx, r.name, W - PAD * 2 - 300), PAD + 124, mid + 13);
		ctx.textAlign = 'right';
		ctx.font = `800 40px ${DISPLAY}`;
		ctx.fillText(String(r.total), W - PAD - 32, mid + 14);
		ctx.textAlign = 'left';
		ry += 64;
	});
	y += standH;

	// Round by round.
	if (tableH) {
		y += 32;
		ctx.fillStyle = C.surface2;
		roundRect(ctx, PAD, y, W - PAD * 2, tableH, 28);
		ctx.fill();
		ctx.strokeStyle = C.line;
		ctx.stroke();
		const nameW = 210;
		const totalW = 110;
		const left = PAD + 28 + nameW;
		const colW = (W - PAD * 2 - 56 - nameW - totalW) / rounds;
		const size = Math.max(16, Math.min(30, colW * 0.42));
		ctx.font = `600 ${Math.min(24, size)}px ${BODY}`;
		ctx.fillStyle = C.muted;
		ctx.textAlign = 'center';
		const every = Math.ceil(26 / colW) || 1;
		for (let k = 0; k < rounds; k++) {
			if (k % every === 0 || k === rounds - 1) ctx.fillText(colW >= 56 ? `R${k + 1}` : String(k + 1), left + colW * (k + 0.5), y + 50);
		}
		ctx.fillText('Total', W - PAD - 28 - totalW / 2, y + 50);
		let ty = y + 70;
		rows.forEach((r, i) => {
			if (i % 2 === 0) {
				ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
				ctx.fillRect(PAD + 12, ty, W - PAD * 2 - 24, rowH);
			}
			const base = ty + rowH / 2 + size * 0.36;
			ctx.textAlign = 'left';
			ctx.fillStyle = AVATAR_COLORS[r.id % AVATAR_COLORS.length];
			ctx.beginPath();
			ctx.arc(PAD + 36, ty + rowH / 2, 8, 0, Math.PI * 2);
			ctx.fill();
			ctx.font = `600 26px ${BODY}`;
			ctx.fillStyle = C.text;
			ctx.fillText(fit(ctx, r.name, nameW - 40), PAD + 56, ty + rowH / 2 + 9);
			ctx.textAlign = 'center';
			ctx.font = `600 ${size}px ${BODY}`;
			r.rounds.forEach((c, k) => {
				const cx = left + colW * (k + 0.5);
				// The round's lowest score gets a ring.
				const best = Math.min(...s.history[k].scored);
				if (c.scored === best) {
					ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
					ctx.lineWidth = 2;
					roundRect(ctx, cx - Math.min(colW, 64) / 2 + 3, ty + 6, Math.min(colW, 64) - 6, rowH - 12, 10);
					ctx.stroke();
				}
				// Not card colours: whole-round scores of 20+ are normal, and would all read as bad.
				ctx.fillStyle = c.raw !== null ? C.coral : c.scored === best ? C.amber : c.scored < 0 ? C.sky : C.text;
				ctx.fillText(String(c.scored), cx, base);
				if (c.raw !== null && colW >= 44) {
					const half = ctx.measureText(String(c.scored)).width / 2;
					ctx.font = `700 ${Math.round(size * 0.5)}px ${BODY}`;
					ctx.textAlign = 'left';
					ctx.fillText('×2', cx + half + 2, base - size * 0.45);
					ctx.textAlign = 'center';
					ctx.font = `600 ${size}px ${BODY}`;
				}
			});
			ctx.font = `800 ${Math.max(26, size)}px ${DISPLAY}`;
			ctx.fillStyle = r.win ? C.amber : C.text;
			ctx.fillText(String(r.total), W - PAD - 28 - totalW / 2, ty + rowH / 2 + 10);
			ty += rowH;
		});
		ctx.textAlign = 'left';
		y += tableH;
	}

	// Totals after each round.
	if (chartH) {
		y += 32;
		ctx.fillStyle = C.surface2;
		roundRect(ctx, PAD, y, W - PAD * 2, chartH, 28);
		ctx.fill();
		ctx.strokeStyle = C.line;
		ctx.lineWidth = 2;
		ctx.stroke();
		ctx.font = `600 26px ${BODY}`;
		ctx.fillStyle = C.text;
		ctx.fillText('How it unfolded', PAD + 32, y + 50);
		const lines = s.names.map((_, id) => [0, ...s.history.map((r) => r.totals[id] ?? 0)]);
		const low = Math.min(0, ...lines.flat());
		const high = Math.max(1, ...lines.flat());
		const step = niceStep(high - low);
		const ticks: number[] = [];
		for (let t = Math.floor(low / step) * step; ticks.length < 12; t += step) {
			ticks.push(t);
			if (t >= high) break;
		}
		const top = ticks[ticks.length - 1];
		const bottom = ticks[0];
		const x0 = PAD + 84;
		const x1 = W - PAD - 36;
		const y0 = y + 80;
		const y1 = y + chartH - 56;
		const px = (i: number) => x0 + (i / Math.max(1, rounds)) * (x1 - x0);
		const py = (v: number) => y0 + (1 - (v - bottom) / Math.max(1, top - bottom)) * (y1 - y0);
		ctx.font = `400 20px ${BODY}`;
		ctx.lineWidth = 1.5;
		for (const t of ticks) {
			ctx.strokeStyle = C.line;
			ctx.beginPath();
			ctx.moveTo(x0, py(t));
			ctx.lineTo(x1, py(t));
			ctx.stroke();
			ctx.fillStyle = C.muted;
			ctx.textAlign = 'right';
			ctx.fillText(String(t), x0 - 14, py(t) + 7);
		}
		ctx.textAlign = 'center';
		const every = Math.ceil(rounds / 12);
		for (let k = 1; k <= rounds; k++) {
			if (k % every === 0 || k === rounds) ctx.fillText(`R${k}`, px(k), y1 + 36);
		}
		ctx.textAlign = 'left';
		ctx.lineWidth = 5;
		ctx.lineJoin = 'round';
		ctx.lineCap = 'round';
		lines.forEach((line, id) => {
			ctx.strokeStyle = AVATAR_COLORS[id % AVATAR_COLORS.length];
			ctx.beginPath();
			line.forEach((v, i) => (i ? ctx.lineTo(px(i), py(v)) : ctx.moveTo(px(i), py(v))));
			ctx.stroke();
		});
		y += chartH;
	}

	// Footer.
	y += 40;
	ctx.textAlign = 'center';
	ctx.font = `600 26px ${BODY}`;
	ctx.fillStyle = C.muted;
	ctx.fillText(`Play free at ${site}`, W / 2, y + 30);
	return canvas;
}

export type ShareResult = 'shared' | 'saved' | 'cancelled';

/** The summary as a PNG file. Made ahead of the tap: Safari only opens the share sheet straight from one. */
export async function summaryFile(s: Summary, logoSrc: string, site: string): Promise<File | null> {
	const canvas = await drawSummary(s, logoSrc, site);
	const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
	const at = new Date(s.at);
	const day = s.daily ?? `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
	return blob && new File([blob], `strato-${day}.png`, { type: 'image/png' });
}

/** Opens the share sheet with the picture where the browser can share files; otherwise downloads it. */
export async function shareFile(file: File, text: string): Promise<ShareResult> {
	if (navigator.canShare?.({ files: [file] })) {
		try {
			await navigator.share({ files: [file], text });
			return 'shared';
		} catch (e) {
			if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
			// Refused (no share target, or the tap's permission ran out): save the picture instead.
		}
	}
	const url = URL.createObjectURL(file);
	const a = document.createElement('a');
	a.href = url;
	a.download = file.name;
	a.click();
	// Long enough for Safari's "Download?" prompt to be answered.
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
	return 'saved';
}
