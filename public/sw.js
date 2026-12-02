/**
 * Service-worker kill switch.
 *
 * The app itself does NOT use a service worker. This file exists purely to
 * clean up stale registrations from earlier development versions of the
 * project: when a browser still holds an old service worker at /sw.js,
 * Chrome updates it with this script, which deletes every cache this
 * origin accumulated and then unregisters itself. After one reload the
 * app runs without any service worker.
 */

// Take over immediately so the stale worker's fetch handler stops running.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // 1. Delete every cache this origin has (old workers cached
    //    cross-scheme requests like chrome-extension://, which throws).
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames.map((name) => caches.delete(name)));

    // 2. Unregister this worker — no service worker should remain.
    await self.registration.unregister();

    // 3. Let open pages know; they drop the controller on next reload.
    const clients = await self.clients.matchAll({ type: 'window' });
    clients.forEach((client) => client.postMessage({ type: 'SVJ_SW_UNREGISTERED' }));
  })());
});

// Network-only fetch handler: never intercepts or caches anything.
self.addEventListener('fetch', () => {
  // Intentionally empty — the browser handles all requests normally.
});
