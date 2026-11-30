import { describe, expect, it } from 'vitest';
import { fingerprint, helloText, loadIdentity, verify } from './identity';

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
});
