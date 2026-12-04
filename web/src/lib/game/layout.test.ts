import { describe, expect, it } from 'vitest';
import { shrinkLayout, tableLayout } from './logic';

describe('tableLayout', () => {
	it('shows a lone opponent on a tall phone but not on a short one', () => {
		expect(tableLayout(412, 860, 2).all).toBe(true);
		expect(tableLayout(360, 640, 2).all).toBe(false);
	});

	it('keeps phones with several opponents on avatars (heights net of safe areas)', () => {
		expect(tableLayout(414, 896 - 56, 3).all).toBe(false);
		expect(tableLayout(375, 812 - 52, 2).all).toBe(false);
	});

	it('drops to avatars when a foldable is crowded', () => {
		expect(tableLayout(884, 1040, 4).all).toBe(true);
		expect(tableLayout(884, 1040, 8).all).toBe(false);
	});

	it('shows everyone on a desktop', () => {
		expect(tableLayout(1440, 900, 8).all).toBe(true);
	});

	it('never shrinks your own cards much to fit everyone in', () => {
		for (const [w, h] of [[412, 860], [884, 1040], [1440, 900]]) {
			for (let n = 2; n <= 8; n++) {
				const shown = tableLayout(w, h, n);
				const alone = tableLayout(w, h, 1);
				if (shown.all) {
					expect(shown.ow).toBeGreaterThanOrEqual(22);
					expect(shown.cw).toBeGreaterThanOrEqual(alone.cw * 0.84);
				}
			}
		}
	});

	it('keeps every grid on screen in a replay, with smaller cards for the seek bar', () => {
		const game = tableLayout(1280, 800, 3);
		expect(game.all).toBe(true);
		const replay = shrinkLayout(game, 1280, 800, 60);
		expect(replay.all).toBe(true);
		expect(replay.cw).toBeLessThan(game.cw);
		expect(replay.ow).toBeLessThan(game.ow);
		expect(shrinkLayout(game, 1280, 800, 0)).toBe(game);
	});
});
