// Synthesized stand-ins for the approved sound palette; swap in the CC0 files later without touching callers.

let ctx: AudioContext | null = null;
let muted = false;

function audio(): AudioContext | null {
	if (muted || typeof window === 'undefined') return null;
	try {
		ctx ??= new AudioContext();
		if (ctx.state === 'suspended') void ctx.resume();
		return ctx;
	} catch {
		return null;
	}
}

export function setMuted(value: boolean) {
	muted = value;
}

function blip(f0: number, f1: number, dur: number, type: OscillatorType, delay = 0, vol = 0.15) {
	const ac = audio();
	if (!ac) return;
	const t = ac.currentTime + delay;
	const o = ac.createOscillator();
	const g = ac.createGain();
	o.type = type;
	o.frequency.setValueAtTime(f0, t);
	o.frequency.exponentialRampToValueAtTime(f1, t + dur);
	g.gain.setValueAtTime(0.0001, t);
	g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
	g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
	o.connect(g);
	g.connect(ac.destination);
	o.start(t);
	o.stop(t + dur + 0.02);
}

/** A short filtered noise burst: paper on paper. */
function rustle(delay: number, dur: number, freq: number, vol: number) {
	const ac = audio();
	if (!ac) return;
	const t = ac.currentTime + delay;
	const buffer = ac.createBuffer(1, Math.ceil(ac.sampleRate * dur), ac.sampleRate);
	const data = buffer.getChannelData(0);
	for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
	const src = ac.createBufferSource();
	src.buffer = buffer;
	const bp = ac.createBiquadFilter();
	bp.type = 'bandpass';
	bp.frequency.value = freq;
	bp.Q.value = 0.9;
	const g = ac.createGain();
	g.gain.setValueAtTime(0.0001, t);
	g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
	g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
	src.connect(bp);
	bp.connect(g);
	g.connect(ac.destination);
	src.start(t);
	src.stop(t + dur + 0.02);
}

function brass(f: number, delay: number, dur: number, vol: number) {
	const ac = audio();
	if (!ac) return;
	const t = ac.currentTime + delay;
	const lp = ac.createBiquadFilter();
	const g = ac.createGain();
	lp.type = 'lowpass';
	lp.Q.value = 1;
	lp.frequency.setValueAtTime(f * 1.5, t);
	lp.frequency.linearRampToValueAtTime(f * 6, t + 0.05);
	lp.frequency.exponentialRampToValueAtTime(f * 2.5, t + dur);
	g.gain.setValueAtTime(0.0001, t);
	g.gain.exponentialRampToValueAtTime(vol, t + 0.03);
	g.gain.setValueAtTime(vol, t + dur * 0.7);
	g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
	for (const detune of [0, -7]) {
		const o = ac.createOscillator();
		o.type = 'sawtooth';
		o.frequency.value = f;
		o.detune.value = detune;
		o.connect(lp);
		o.start(t);
		o.stop(t + dur + 0.02);
	}
	lp.connect(g);
	g.connect(ac.destination);
}

export const sfx = {
	/** A card turning over: "thwip", then a soft tap as it lands. */
	flip(delay = 0, volume = 1) {
		blip(380, 1300, 0.1, 'triangle', delay, 0.12 * volume);
		blip(240, 170, 0.09, 'sine', delay + 0.36, 0.09 * volume);
	},
	/** Drawing, taking or discarding a card. */
	slide() {
		blip(900, 300, 0.12, 'triangle', 0, 0.06);
	},
	/** A card landing in a grid slot. */
	place() {
		blip(240, 170, 0.09, 'sine', 0.05, 0.1);
	},
	/** One soft pluck per card, timed with the pop animation. */
	columnClear() {
		[587, 740, 880].forEach((f, i) => blip(f, f, 0.22, 'sine', 0.62 + i * 0.13, 0.12));
	},
	/** Two bright notes; haptics.yourTurn buzzes on the same beats. */
	yourTurn() {
		blip(784, 784, 0.14, 'sine', 0, 0.09);
		blip(1175, 1175, 0.2, 'sine', 0.12, 0.08);
	},
	/** Two rising horn notes under the last-round banner. */
	lastRound() {
		brass(392, 0, 0.28, 0.05);
		brass(523, 0.22, 0.7, 0.055);
		blip(110, 165, 0.6, 'triangle', 0.22, 0.08);
	},
	/** A riffle: a run of quick paper flicks that speeds up. */
	shuffle(delay = 0) {
		for (let i = 0; i < 14; i++) rustle(delay + i * 0.045 - i * i * 0.0008, 0.05, 2600 + (i % 3) * 500, 0.11);
		rustle(delay + 0.62, 0.12, 1400, 0.14);
	},
	/** One card sliding off the deck. */
	deal(delay = 0) {
		rustle(delay, 0.06, 3200, 0.05);
	},
	roundWin() {
		[523, 659].forEach((f, i) => brass(f, i * 0.12, 0.3, 0.06));
	},
	/** Someone's reaction popping up: a quiet bubbly blip. */
	pop() {
		blip(520, 980, 0.07, 'sine', 0, 0.05);
	},
	/** A chat message arriving: one soft high note. */
	chat() {
		blip(1320, 1320, 0.08, 'sine', 0, 0.04);
	},
	/** Ta-ta-ta-TAAA on a held chord, with a drum under the last note. */
	fanfare() {
		[0, 0.15, 0.3].forEach((d) => brass(392, d, 0.13, 0.07));
		[523, 659, 784].forEach((f, i) => brass(f, 0.45, 0.8, 0.07 - i * 0.01));
		blip(140, 50, 0.4, 'sine', 0.45, 0.3);
	}
};
