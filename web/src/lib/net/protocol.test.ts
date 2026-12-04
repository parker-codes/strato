import { describe, expect, it } from 'vitest';
import {
	cleanCode,
	hostOnlyReason,
	isCode,
	isMessage,
	newRoomCode,
	successionRank,
	uniqueName,
	type LobbySeat
} from './protocol';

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


describe('host succession', () => {
	const seats: LobbySeat[] = [
		{ name: 'Parker', bot: null, host: true, online: false },
		{ name: 'Nova', bot: 'master', online: true },
		{ name: 'Jess', bot: null, online: true },
		{ name: 'Sam', bot: null, online: true },
		{ name: 'Lee', bot: null, online: false, standIn: true }
	];
	const order = ['Sam', 'Parker', 'Nova', 'Jess', 'Lee'];
	const connected = [true, false, true, true, true];

	it('goes to connected people in seat order, never the old host, bots or stand-ins', () => {
		expect(successionRank(seats, connected, order, 'Sam')).toBe(0);
		expect(successionRank(seats, connected, order, 'Jess')).toBe(1);
		expect(successionRank(seats, connected, order, 'Nova')).toBe(-1);
		expect(successionRank(seats, connected, order, 'Lee')).toBe(-1);
	});

	it('uses lobby order before the game starts', () => {
		expect(successionRank(seats, [], [], 'Jess')).toBe(0);
		expect(successionRank(seats, [], [], 'Sam')).toBe(1);
	});

	it("never picks someone playing on the host's own phone", () => {
		const withLocal: LobbySeat[] = [
			{ name: 'Ann', bot: null, host: true, online: true, key: 'a' },
			{ name: 'Kid', bot: null, online: true, local: true },
			{ name: 'Sam', bot: null, online: true, key: 's' }
		];
		expect(successionRank(withLocal, [], [], 'Kid')).toBe(-1);
		expect(successionRank(withLocal, [], [], 'Sam')).toBe(0);
	});
});

describe('message validation', () => {
	it('drops anything malformed', () => {
		expect(isMessage(null)).toBe(false);
		expect(isMessage('hello')).toBe(false);
		expect(isMessage({ t: 'boom' })).toBe(false);
		expect(isMessage({ t: 'watching', on: true })).toBe(true);
		expect(isMessage({ t: 'watching', on: 'yes' })).toBe(false);
		expect(isMessage({ t: 'hello', pub: 'nope', sig: 'x', name: 'x' })).toBe(false);
		expect(isMessage({ t: 'sync', seq: 0, epoch: 0, seats: [], connected: [], backup: '', view: {}, log: [], history: [] })).toBe(false);
		expect(isMessage({ t: 'update', epoch: 0, seats: [], connected: [], backup: '', view: { players: [] }, events: [] })).toBe(false);
		expect(isMessage({ t: 'act', action: 'swap' })).toBe(false);
	});

	it('accepts well-formed messages', () => {
		const pub = { kty: 'EC', crv: 'P-256', x: 'a', y: 'b' };
		expect(isMessage({ t: 'hello', pub, sig: 's', name: 'Jess' })).toBe(true);
		expect(isMessage({ t: 'host', epoch: 1, seat: 2, name: 'Jess', pub, sig: 's', challenge: 'c' })).toBe(true);
		expect(isMessage({ t: 'host', epoch: 1, seat: 2, name: 'Jess' })).toBe(false);
		expect(
			isMessage({ t: 'sync', seq: 3, seat: 1, hostName: 'Jess', epoch: 0, seats: [], connected: [], backup: '', view: { players: [{ id: 0 }, { id: 1 }] }, log: [], history: [] })
		).toBe(true);
		expect(isMessage({ t: 'seats', seats: [], connected: [] })).toBe(true);
		expect(isMessage({ t: 'resync' })).toBe(true);
	});

	it('takes only well-formed steps', () => {
		const step = (op: unknown, seq: unknown = 4) => isMessage({ t: 'step', seq, op, check: 'abc' });
		expect(step({ t: 'act', player: 1, action: { type: 'draw_from_deck' } })).toBe(true);
		expect(step({ t: 'bot', player: 2, bot: 'intermediate' })).toBe(true);
		expect(step({ t: 'bot', player: 2, bot: null })).toBe(true);
		expect(step({ t: 'bot', player: 2, bot: 'godlike' })).toBe(false);
		expect(step({ t: 'act', player: 9, action: { type: 'draw_from_deck' } })).toBe(false);
		expect(step({ t: 'act', player: 1, action: 'draw' })).toBe(false);
		expect(step({ t: 'act', player: 1, action: {} }, -1)).toBe(false);
		expect(step({ t: 'act', player: 1, action: {} }, 1.5)).toBe(false);
	});

	it('rejects seat lists and player lists a keyed list could choke on', () => {
		const seat = (name: string, key?: string) => ({ name, bot: null, online: true, key });
		expect(isMessage({ t: 'lobby', epoch: 0, seats: [seat('Jess', 'k1'), seat('Kai', 'k2')] })).toBe(true);
		expect(isMessage({ t: 'lobby', epoch: 0, seats: [seat('Jess', 'k1'), seat('Kai', 'k1')] })).toBe(false);
		expect(isMessage({ t: 'lobby', epoch: 0, seats: [seat('Jess'), seat('Jess')] })).toBe(false);
		expect(isMessage({ t: 'lobby', epoch: 0, seats: Array.from({ length: 9 }, (_, i) => seat(`P${i}`)) })).toBe(false);
		const update = (players: unknown[]) => ({ t: 'sync', seq: 0, seat: 0, hostName: 'Jess', epoch: 0, seats: [], connected: [], backup: '', view: { players }, log: [], history: [] });
		expect(isMessage(update([{ id: 0 }, { id: 1 }]))).toBe(true);
		expect(isMessage(update([{ id: 0 }, { id: 0 }]))).toBe(false);
		expect(isMessage(update([{ id: '0"] *' }]))).toBe(false);
	});
});

describe('host-only moves', () => {
	it('keeps dealing the next round and ending the game with the host', () => {
		expect(hostOnlyReason({ type: 'start_next_round' }, 'Ana')).toBe('Only Ana can deal the next round');
		expect(hostOnlyReason({ type: 'end_match' }, 'Ana')).toBe('Only Ana can end the game');
	});

	it('lets guests make their own turns', () => {
		expect(hostOnlyReason({ type: 'draw_from_deck' }, 'Ana')).toBeNull();
		expect(hostOnlyReason({ type: 'take_discard' }, 'Ana')).toBeNull();
		expect(hostOnlyReason({ type: 'flip_to_start', row: 0, col: 0 }, 'Ana')).toBeNull();
		expect(hostOnlyReason({ type: 'swap', row: 1, col: 2 }, 'Ana')).toBeNull();
		expect(hostOnlyReason({ type: 'discard_and_flip', row: 2, col: 3 }, 'Ana')).toBeNull();
	});
});

describe('table talk messages', () => {
	it('accepts chat and the five reactions only', () => {
		expect(isMessage({ t: 'say', text: 'hi' })).toBe(true);
		expect(isMessage({ t: 'say', text: 5 })).toBe(false);
		expect(isMessage({ t: 'say', text: 'x'.repeat(2001) })).toBe(false);
		expect(isMessage({ t: 'react', emoji: '😂' })).toBe(true);
		expect(isMessage({ t: 'react', emoji: '💩' })).toBe(false);
	});

	it('checks the lines the host relays', () => {
		const line = { id: 1, seat: 2, round: 1, at: 0 };
		expect(isMessage({ t: 'talk', line: { ...line, text: 'hi' } })).toBe(true);
		expect(isMessage({ t: 'talk', line: { ...line, emoji: '😱' } })).toBe(true);
		expect(isMessage({ t: 'talk', line: { ...line, text: 'hi', emoji: '😱' } })).toBe(false);
		expect(isMessage({ t: 'talk', line: { ...line, text: '' } })).toBe(false);
		expect(isMessage({ t: 'talk', line: { ...line, seat: 9, text: 'hi' } })).toBe(false);
		expect(isMessage({ t: 'talk', line: { ...line, seat: -1, text: 'hi' } })).toBe(false);
		expect(isMessage({ t: 'talk', line })).toBe(false);
	});

	it('accepts the host switches on syncs and seat updates, and their absence from older hosts', () => {
		const sync = { t: 'sync', seq: 0, seat: 0, hostName: 'Jess', epoch: 0, seats: [], connected: [], backup: '', view: { players: [{ id: 0 }] }, log: [], history: [] };
		expect(isMessage({ ...sync, talk: { chat: true, reactions: false } })).toBe(true);
		expect(isMessage({ ...sync, talk: { chat: 'yes', reactions: false } })).toBe(false);
		expect(isMessage(sync)).toBe(true);
		expect(isMessage({ t: 'seats', seats: [], connected: [], talk: { chat: false, reactions: true } })).toBe(true);
		expect(isMessage({ ...sync, seat: 1 })).toBe(false);
	});

	it('takes a chat line stamped with its move, and older ones without', () => {
		const line = { id: 1, seat: 0, round: 1, at: 2, text: 'hi' };
		expect(isMessage({ t: 'talk', line })).toBe(true);
		expect(isMessage({ t: 'talk', line: { ...line, frame: 7 } })).toBe(true);
		expect(isMessage({ t: 'talk', line: { ...line, frame: -1 } })).toBe(false);
		expect(isMessage({ t: 'talk', line: { ...line, frame: 'x' } })).toBe(false);
	});
});
