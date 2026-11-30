import { describe, expect, it } from 'vitest';
import { cleanCode, isCode, newRoomCode, uniqueName } from './protocol';

describe('room codes', () => {
	it('are four unambiguous characters', () => {
		for (let i = 0; i < 200; i++) {
			const code = newRoomCode();
			expect(isCode(code)).toBe(true);
			expect(code).not.toMatch(/[01ILO]/);
		}
	});

	it('are cleaned up from whatever people type', () => {
		expect(cleanCode(' kq7s ')).toBe('KQ7S');
		expect(cleanCode('kq-7s-extra')).toBe('KQ7S');
		expect(isCode('KQ7')).toBe(false);
		expect(isCode('KQ7O')).toBe(false);
	});
});

describe('seat names', () => {
	it('stay unique so seats can be matched after shuffling', () => {
		expect(uniqueName('Kai', ['Parker'])).toBe('Kai');
		expect(uniqueName('Kai', ['Kai', 'Kai 2'])).toBe('Kai 3');
		expect(uniqueName('  ', [])).toBe('Player');
		expect(uniqueName('A very long name indeed', [])).toHaveLength(14);
	});
});
