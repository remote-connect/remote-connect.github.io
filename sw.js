// Minimal service worker: makes the site installable ("Add to Home Screen") for fullscreen.
// No caching — the app must always load the latest version and needs a live connection anyway.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
