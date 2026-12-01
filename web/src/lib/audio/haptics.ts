// Vibration feedback. Works on Android browsers; iOS Safari has no Vibration API, so this is a no-op there.

let enabled = true;

export const hapticsSupported = typeof navigator !== 'undefined' && 'vibrate' in navigator;

export function setHaptics(value: boolean) {
	enabled = value;
}

function buzz(pattern: number | number[]) {
	if (!enabled || !hapticsSupported) return;
	try {
		navigator.vibrate(pattern);
	} catch {
		// Some browsers throw when vibration is blocked (e.g. before the first tap); ignore.
	}
}

export const haptics = {
	tap: () => buzz(6),
	flip: () => buzz(10),
	place: () => buzz(14),
	columnClear: () => buzz([18, 40, 18, 40, 32]),
	lastRound: () => buzz([30, 60, 30]),
	/** Two taps, 120ms apart, matching sfx.yourTurn. */
	yourTurn: () => buzz([25, 95, 25]),
	nope: () => buzz([8, 40, 8]),
	roundWin: () => buzz([20, 40, 40]),
	victory: () => buzz([40, 60, 40, 60, 120])
};
