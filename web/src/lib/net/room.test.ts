import { describe, expect, it } from 'vitest';
import { problemOf } from './room';

describe('problemOf', () => {
	it('names the failures a joining player can do something about', () => {
		expect(problemOf({ code: 'peer-connect-failed' })).toBe('connect');
		expect(problemOf({ code: 'relay-failed' })).toBe('relays');
	});

	it('ignores the rest', () => {
		for (const code of ['handshake-failed', 'decrypt-failed', 'room-full', 'peer-error', 'banned']) {
			expect(problemOf({ code })).toBeNull();
		}
	});
});
