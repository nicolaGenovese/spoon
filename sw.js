/**
 * @file sw.js
 * @description Progressive Web Application (PWA) Service Worker.
 *
 * Implements an offline cache-first strategy with network update fallback
 * for the core application shell assets.
 */
"use strict";

/** @type {string} Unique cache identifier incremented on new releases */
const CACHE_NAME = "spoon-pub-race-v1";

/** @type {string[]} Core application shell assets cached for offline use */
const APP_SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./cloud-config.js",
  "./manifest.json",
  "./icon.svg"
];

/**
 * Service Worker 'install' event.
 * Pre-caches all essential application shell assets and forces active state via skipWaiting().
 */
self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

/**
 * Service Worker 'activate' event.
 * Purges outdated caches from previous versions and claims active clients immediately.
 */
self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

/**
 * Service Worker 'fetch' event.
 * Intercepts same-origin GET requests: fetches from the network, updates cache in background,
 * and falls back to cached responses when offline.
 */
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (new URL(request.url).origin !== self.location.origin) return;

  event.respondWith(
    fetch(request)
      .then(response => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
        return response;
      })
      .catch(() => caches.match(request))
  );
});

