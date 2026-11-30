import { describe, expect, it } from 'vitest';
import { fingerprint, helloText, hostText, loadIdentity, verify } from './identity';

describe('device identity', () => {
	it('signs challenges that only verify for that exact challenge', async () => {
		let stored: string | null = null;
		const me = await loadIdentity(null, (s) => (stored = s));
		const sig = await me.sign(helloText('KQ7S', 'abc'));
		expect(await verify(me.pub, helloText('KQ7S', 'abc'), sig)).toBe(true);
		// Replaying the signature for another challenge or room fails.
		expect(await verify(me.pub, helloText('KQ7S', 'abd'), sig)).toBe(false);
		expect(await verify(me.pub, helloText('ZZZZ', 'abc'), sig)).toBe(false);

		// The same device keeps the same seat key across reloads.
		const again = await loadIdentity(stored, () => {});
		expect(again.key).toBe(me.key);
		expect(await fingerprint(again.pub)).toBe(me.key);
	});

	it("rejects another device's signature and garbage", async () => {
		const a = await loadIdentity(null, () => {});
		const b = await loadIdentity(null, () => {});
		const sig = await b.sign('x');
		expect(await verify(a.pub, 'x', sig)).toBe(false);
		expect(await verify(a.pub, 'x', 'not base64!')).toBe(false);
		expect(await verify({ kty: 'EC' }, 'x', sig)).toBe(false);
		expect(a.key).not.toBe(b.key);
	});

	it('binds a host announcement to the peer it was sent to and every field it claims', async () => {
		const host = await loadIdentity(null, () => {});
		const claim = { code: 'KQ7S', epoch: 2, seat: 1, name: 'Kai', challenge: 'c1', to: 'peer-a' };
		const sig = await host.sign(hostText(claim));
		expect(await verify(host.pub, hostText(claim), sig)).toBe(true);
		// Relayed to another peer, or with any field changed, it no longer verifies.
		for (const change of [{ to: 'peer-b' }, { seat: 0 }, { name: 'Mira' }, { epoch: 3 }, { challenge: 'c2' }, { code: 'ZZZZ' }]) {
			expect(await verify(host.pub, hostText({ ...claim, ...change }), sig)).toBe(false);
		}
	});

	it('keeps host fields apart even when a name contains the separator', () => {
		const a = hostText({ code: 'KQ7S', epoch: 1, seat: 0, name: 'a|b', challenge: 'c', to: 'p' });
		const b = hostText({ code: 'KQ7S', epoch: 1, seat: 0, name: 'a', challenge: 'b|c', to: 'p' });
		expect(a).not.toBe(b);
	});
});
