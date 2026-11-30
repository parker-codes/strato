// Each device has its own ECDSA keypair. Its public-key fingerprint is the seat `key`; joining and
// host announcements are signed, so nobody can claim a seat or the host role without the private key,
// and a signature made for one challenge can't be replayed for another.

export interface Identity {
	/** SHA-256 of the public key; safe to share. */
	key: string;
	pub: JsonWebKey;
	sign(text: string): Promise<string>;
}

const ALG = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIG = { name: 'ECDSA', hash: 'SHA-256' } as const;

function toBase64(buffer: ArrayBuffer): string {
	return btoa(String.fromCharCode(...new Uint8Array(buffer)));
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
	const bytes = atob(text);
	const out = new Uint8Array(bytes.length);
	for (let i = 0; i < bytes.length; i++) out[i] = bytes.charCodeAt(i);
	return out;
}

/** The public key's fingerprint, used as the seat key. */
export async function fingerprint(pub: JsonWebKey): Promise<string> {
	const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${pub.x}.${pub.y}`));
	return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Loads this device's keypair from storage, making one the first time. */
export async function loadIdentity(stored: string | null, save: (jwks: string) => void): Promise<Identity> {
	let pair: { pub: JsonWebKey; priv: JsonWebKey } | null = null;
	try {
		pair = stored ? JSON.parse(stored) : null;
	} catch {
		pair = null;
	}
	let privateKey: CryptoKey;
	let pub: JsonWebKey;
	if (pair?.pub && pair.priv) {
		privateKey = await crypto.subtle.importKey('jwk', pair.priv, ALG, false, ['sign']);
		pub = pair.pub;
	} else {
		const keys = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
		pub = await crypto.subtle.exportKey('jwk', keys.publicKey);
		const priv = await crypto.subtle.exportKey('jwk', keys.privateKey);
		save(JSON.stringify({ pub, priv }));
		privateKey = keys.privateKey;
	}
	const publicOnly: JsonWebKey = { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y };
	return {
		key: await fingerprint(publicOnly),
		pub: publicOnly,
		sign: async (text) =>
			toBase64(await crypto.subtle.sign(SIG, privateKey, new TextEncoder().encode(text)))
	};
}

/** True when `sig` is `pub`'s signature of `text`. Anything malformed is simply not valid. */
export async function verify(pub: JsonWebKey, text: string, sig: string): Promise<boolean> {
	try {
		const key = await crypto.subtle.importKey(
			'jwk',
			{ kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y },
			ALG,
			false,
			['verify']
		);
		return await crypto.subtle.verify(SIG, key, fromBase64(sig), new TextEncoder().encode(text));
	} catch {
		return false;
	}
}

export function nonce(): string {
	return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** What a joiner signs: the room and the host's one-time challenge to them. */
export const helloText = (code: string, challenge: string) => `strato-hello|${code}|${challenge}`;
/** What a host signs to announce itself. */
export interface HostClaim {
	code: string;
	epoch: number;
	seat: number;
	name: string;
	challenge: string;
	/** The receiving peer's id, so an announcement relayed by anyone else fails to verify. */
	to: string;
}

/** JSON keeps any `|` in a player name from shifting fields. */
export const hostText = (c: HostClaim) =>
	`strato-host|${JSON.stringify([c.code, c.epoch, c.seat, c.name, c.challenge, c.to])}`;
