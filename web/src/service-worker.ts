/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

// Makes Strato playable offline once it has loaded: the app shell, the engine's
// WebAssembly and static files are cached per release; fonts are cached as used.
import { version } from '$app/env';
import { assets, immutable, prerendered } from '$app/manifest';

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE = `strato-${version}`;
const FONTS = 'strato-fonts';
// The worker is served from the app's base path (e.g. /strato/ on GitHub Pages).
const SHELL = new URL('./', sw.location.href).pathname;
// A Set because the prerendered home page is also SHELL, and cache.addAll rejects duplicates.
const PRECACHE = [
	...new Set([
		SHELL,
		...[...immutable, ...assets, ...prerendered].map(({ path }) => SHELL + path.replace(/^\//, ''))
	])
];

sw.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(CACHE)
			.then((cache) => cache.addAll(PRECACHE))
			.then(() => sw.skipWaiting())
	);
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(keys.filter((k) => k !== CACHE && k !== FONTS).map((k) => caches.delete(k)))
			)
			.then(() => sw.clients.claim())
	);
});

sw.addEventListener('fetch', (event) => {
	const request = event.request;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);

	if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
		event.respondWith(staleWhileRevalidate(request));
		return;
	}
	if (url.origin !== sw.location.origin) return;

	// Pages: try the network for fresh releases, fall back to the cached shell offline.
	if (request.mode === 'navigate') {
		event.respondWith(
			fetch(request).catch(
				async () => (await caches.match(SHELL, { ignoreVary: true })) ?? Response.error()
			)
		);
		return;
	}

	// ignoreVary: servers send `Vary: Origin`, and module imports carry an Origin header the
	// precache requests didn't, so a strict match would miss every script offline.
	event.respondWith(
		caches.match(request, { ignoreVary: true }).then((cached) => cached ?? fetch(request))
	);
});

async function staleWhileRevalidate(request: Request): Promise<Response> {
	const cache = await caches.open(FONTS);
	const cached = await cache.match(request);
	const fresh = fetch(request)
		.then((response) => {
			if (response.ok || response.type === 'opaque') void cache.put(request, response.clone());
			return response;
		})
		.catch(() => cached ?? Response.error());
	return cached ?? fresh;
}
