import { describe, expect, it } from 'vitest';
import { namesWith } from './logic';

describe('namesWith', () => {
	it('uses the singular verb for one named player', () => {
		expect(namesWith(['Parker'], 'wins', 'win')).toBe('Parker wins');
	});

	it('uses the plural verb for "You", the daily deal name for someone with no saved name', () => {
		expect(namesWith(['You'], 'wins', 'win')).toBe('You win');
		expect(namesWith(['you'], 'goes', 'go')).toBe('you go');
	});

	it('uses the plural verb for several players', () => {
		expect(namesWith(['Parker', 'Mira'], 'ties', 'tie')).toBe('Parker and Mira tie');
		expect(namesWith(['You', 'Nova', 'Kai'], 'wins', 'win')).toBe('You, Nova and Kai win');
	});

	it('leaves names that only contain "you" alone', () => {
		expect(namesWith(['Youssef'], 'wins', 'win')).toBe('Youssef wins');
	});
});
