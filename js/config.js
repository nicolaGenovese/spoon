/**
 * @file config.js
 * @description Application constants, LocalStorage keys and API/cloud configuration.
 */

/** @type {string} Public WordPress REST API endpoint for J D Wetherspoon pubs */
globalThis.PUBS_API_URL = "https://www.jdwetherspoon.com/wp-json/wp/v2/pubs";

/** @type {string} Comma-separated list of WP REST fields requested */
globalThis.PUBS_API_FIELDS = "id,slug,link,title,acf";

/** @type {number} Number of pub records fetched per page */
globalThis.PUBS_API_PAGE_SIZE = 100;

/** @type {Object} Global cloud configuration object injected via cloud-config.js */
globalThis.CLOUD_CONFIG = window.SPOON_CLOUD_CONFIG || {};

/** @type {string} Target Supabase table name for pub claims */
globalThis.CLOUD_TABLE = globalThis.CLOUD_CONFIG.table || "pub_claims";

/** @type {string} Target Supabase table name for peer validation votes */
globalThis.CLOUD_VOTES_TABLE = globalThis.CLOUD_CONFIG.votesTable || "pub_claim_votes";

/** @type {string} Target Supabase Storage bucket for visit proof photos */
globalThis.CLOUD_PROOF_PHOTO_BUCKET = globalThis.CLOUD_CONFIG.proofPhotoBucket || "pub-visit-proofs";

/* LocalStorage Keys for offline-first persistence */
globalThis.CLAIMS_STORAGE_KEY = "wetherspoonPubRace.claims.api.v1";
globalThis.CLAIM_VOTES_STORAGE_KEY = "wetherspoonPubRace.claimVotes.api.v1";
globalThis.CLAIM_PROOFS_STORAGE_KEY = "wetherspoonPubRace.claimProofs.api.v1";
globalThis.CLAIM_PROOF_NOTIFICATIONS_STORAGE_KEY = "wetherspoonPubRace.claimProofNotifications.api.v1";
globalThis.ACTIVE_PLAYER_STORAGE_KEY = "wetherspoonPubRace.activePlayer.v1";
globalThis.ACTIVE_FILTER_STORAGE_KEY = "wetherspoonPubRace.activeFilter.v1";
globalThis.PUBS_CACHE_STORAGE_KEY = "wetherspoonPubRace.pubs.cache.v1";
globalThis.THEME_STORAGE_KEY = "wetherspoonPubRace.theme.v1";
globalThis.SYNC_QUEUE_STORAGE_KEY = "wetherspoonPubRace.syncQueue.v1";
globalThis.PIN_STORAGE_PREFIX = "wetherspoonPubRace.playerPin.";

/** @type {number} Cache expiration time in milliseconds (24 hours) */
globalThis.PUBS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** @type {number} Geofencing threshold in meters for physical check-in */
globalThis.GEOFENCE_RADIUS_METERS = 200;

/** @type {number} Maximum accepted proof photo size in bytes (10 MB) */
globalThis.PROOF_PHOTO_MAX_BYTES = 10 * 1024 * 1024;

/** @type {number} Initial notification lookback window for first-time clients */
globalThis.CLAIM_NOTIFICATION_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

globalThis.PLAYERS = [
  { id: "daniel", name: "Daniel", color: "#991b1b", dark: "#7f1d1d" },
  { id: "stefano", name: "Stefano", color: "#2563eb", dark: "#1d4ed8" },
  { id: "nicola", name: "Nicola", color: "#15803d", dark: "#166534" }
];

globalThis.PLAYER_BY_ID = new Map(globalThis.PLAYERS.map(player => [player.id, player]));

globalThis.FILTERS = [
  { id: "all", label: "Tutti" },
  { id: "free", label: "Liberi" },
  { id: "pending", label: "Attesa" },
  { id: "validated", label: "Validati" },
  { id: "mine", label: "Miei" }
];

globalThis.FILTER_BY_ID = new Map(globalThis.FILTERS.map(filter => [filter.id, filter]));

/** Tile Layer URLs. Dark mode reuses OSM tiles and applies a CSS filter, avoiding key-gated basemap providers. */
globalThis.TILE_URL_LIGHT = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
globalThis.TILE_URL_DARK = globalThis.TILE_URL_LIGHT;

/** @type {number} Mean radius of Earth in meters for Haversine distance calculations */
globalThis.EARTH_RADIUS_METERS = 6371000;

/** @type {number} Map zoom level applied when focusing on a nearby pub */
globalThis.NEARBY_PUB_ZOOM = 17;

/** @type {number} Target GPS accuracy in meters to consider a location fix optimal */
globalThis.GPS_DESIRED_ACCURACY_METERS = 25;

/** @type {number} Maximum duration to wait for a high-accuracy GPS fix in milliseconds */
globalThis.GPS_MAX_WAIT_MS = 16000;

/** @enum {number} Standard Geolocation API error codes */
globalThis.GEOLOCATION_ERROR = {
  PERMISSION_DENIED: 1,
  POSITION_UNAVAILABLE: 2,
  TIMEOUT: 3
};

/** @type {L.CircleMarkerOptions} Default visual style for unclaimed (free) pub markers */
globalThis.freeMarkerStyle = {
  radius: 6.5,
  color: "#ffffff",
  weight: 2.5,
  opacity: 1,
  fillColor: "#334155",
  fillOpacity: 0.95,
  className: "pub-marker pub-marker-free"
};
