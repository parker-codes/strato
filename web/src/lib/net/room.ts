// A thin wrapper over Trystero. Peers find each other through public Nostr relays (the room
// password encrypts that handshake), then talk directly over encrypted WebRTC.

import { joinRoom } from 'trystero';
import type { Message } from './protocol';

const APP_ID = 'parker-codes.github.io/strato';

export interface Room {
	send(message: Message, to?: string): void;
	/** Everyone currently connected. */
	peers(): string[];
	/** This device's own peer id in the room. */
	self(): Promise<string>;
	leave(): void;
}

/**
 * Why joining is stuck. `connect`: a peer answered through the relays but no direct connection
 * opened (no TURN fallback). `relays`: none of the relays could be reached.
 */
export type Problem = 'connect' | 'relays';

/** The Trystero room errors worth telling a player about. */
export function problemOf(error: { code: string }): Problem | null {
	if (error.code === 'peer-connect-failed') return 'connect';
	if (error.code === 'relay-failed') return 'relays';
	return null;
}

export interface RoomHandlers {
	message(message: Message, peer: string): void;
	join(peer: string): void;
	leave(peer: string): void;
	problem(problem: Problem): void;
}

interface Open {
	send: (message: Message, to?: string) => void;
	handlers: RoomHandlers;
	leave: () => void;
	peers: Set<string>;
	self: () => Promise<string>;
}

// Trystero allows one join per room name per page, so a room is reused if it's opened again
// (leaving and rejoining the same code, or a hot reload in development).
const open = new Map<string, Open>();

export function openRoom(code: string, handlers: RoomHandlers): Room {
	let entry = open.get(code);
	if (entry) {
		entry.handlers = handlers;
		// Whoever is already connected needs to be introduced to the new handlers.
		for (const peer of entry.peers) handlers.join(peer);
	} else {
		// identity 'none': two tabs in one browser are still two players, which is also how testing works.
		const room = joinRoom({ appId: APP_ID, password: `strato-${code}`, identity: 'none' }, `room-${code}`);
		const channel = room.makeAction<Message>('m');
		const created: Open = {
			handlers,
			peers: new Set(),
			send(message, to) {
				void channel.send(message, to ? { target: to } : undefined).catch(() => {
					// A peer that just dropped can't be reached; their reconnect gets a fresh sync.
				});
			},
			self: async () => (await room.getSelf()).peerId,
			leave() {
				open.delete(code);
				void room.leave();
			}
		};
		channel.onMessage((data, { peerId }) => created.handlers.message(data, peerId));
		room.onPeerJoin(({ peerId }) => {
			created.peers.add(peerId);
			created.handlers.join(peerId);
		});
		room.onPeerLeave(({ peerId }) => {
			created.peers.delete(peerId);
			created.handlers.leave(peerId);
		});
		room.onError((error) => {
			const problem = problemOf(error);
			if (problem) created.handlers.problem(problem);
		});
		open.set(code, created);
		entry = created;
	}
	const current = entry;
	return {
		send: (message, to) => current.send(message, to),
		peers: () => [...current.peers],
		self: () => current.self(),
		leave: () => current.leave()
	};
}
