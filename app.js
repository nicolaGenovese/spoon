/**
 * @file app.js
 * @description Main application controller for the Wetherspoon Pub Race PWA.
 *
 * Handles live REST API data ingestion, Leaflet map rendering, player visit claims,
 * peer-validation voting consensus, GPS geolocation distance tracking, and hybrid
 * Supabase + LocalStorage state synchronization.
 */
"use strict";

/* ==========================================================================
   1. Configuration & Constants
   ========================================================================== */

/** @type {string} Public WordPress REST API endpoint for J D Wetherspoon pubs */
const PUBS_API_URL = "https://www.jdwetherspoon.com/wp-json/wp/v2/pubs";

/** @type {string} Comma-separated list of WP REST fields requested */
const PUBS_API_FIELDS = "id,slug,link,title,acf";

/** @type {number} Number of pub records fetched per page */
const PUBS_API_PAGE_SIZE = 100;

/** @type {Object} Global cloud configuration object injected via cloud-config.js */
const CLOUD_CONFIG = window.SPOON_CLOUD_CONFIG || {};

/** @type {string} Target Supabase table name for pub claims */
const CLOUD_TABLE = CLOUD_CONFIG.table || "pub_claims";

/** @type {string} Target Supabase table name for peer validation votes */
const CLOUD_VOTES_TABLE = CLOUD_CONFIG.votesTable || "pub_claim_votes";

/** @type {string} Target Supabase Storage bucket for visit proof photos */
const CLOUD_PROOF_PHOTO_BUCKET = CLOUD_CONFIG.proofPhotoBucket || "pub-visit-proofs";

/* LocalStorage Keys for offline-first persistence */
const CLAIMS_STORAGE_KEY = "wetherspoonPubRace.claims.api.v1";
const CLAIM_VOTES_STORAGE_KEY = "wetherspoonPubRace.claimVotes.api.v1";
const CLAIM_PROOFS_STORAGE_KEY = "wetherspoonPubRace.claimProofs.api.v1";
const CLAIM_PROOF_NOTIFICATIONS_STORAGE_KEY = "wetherspoonPubRace.claimProofNotifications.api.v1";
const ACTIVE_PLAYER_STORAGE_KEY = "wetherspoonPubRace.activePlayer.v1";
const ACTIVE_FILTER_STORAGE_KEY = "wetherspoonPubRace.activeFilter.v1";
const PUBS_CACHE_STORAGE_KEY = "wetherspoonPubRace.pubs.cache.v1";
const THEME_STORAGE_KEY = "wetherspoonPubRace.theme.v1";
const SYNC_QUEUE_STORAGE_KEY = "wetherspoonPubRace.syncQueue.v1";
const PIN_STORAGE_PREFIX = "wetherspoonPubRace.playerPin.";

/** @type {number} Cache expiration time in milliseconds (24 hours) */
const PUBS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** @type {number} Geofencing threshold in meters for physical check-in */
const GEOFENCE_RADIUS_METERS = 200;

/** @type {number} Maximum accepted proof photo size in bytes (6 MB) */
const PROOF_PHOTO_MAX_BYTES = 6 * 1024 * 1024;

/** @type {number} Initial notification lookback window for first-time clients */
const CLAIM_NOTIFICATION_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * @typedef {Object} Player
 * @property {string} id - Unique player identifier ('daniel' | 'stefano' | 'nicola')
 * @property {string} name - Player display name
 * @property {string} color - Primary accent color for UI and map markers
 * @property {string} dark - Darker accent color variant for borders and focus states
 */
const PLAYERS = [
  { id: "daniel", name: "Daniel", color: "#991b1b", dark: "#7f1d1d" },
  { id: "stefano", name: "Stefano", color: "#2563eb", dark: "#1d4ed8" },
  { id: "nicola", name: "Nicola", color: "#15803d", dark: "#166534" }
];

/** @type {Map<string, Player>} Fast lookup map of players indexed by player ID */
const PLAYER_BY_ID = new Map(PLAYERS.map(player => [player.id, player]));

/**
 * @typedef {Object} FilterTab
 * @property {string} id - Filter identifier ('all' | 'free' | 'pending' | 'validated' | 'mine')
 * @property {string} label - Display label in the UI
 */
const FILTERS = [
  { id: "all", label: "Tutti" },
  { id: "free", label: "Liberi" },
  { id: "pending", label: "Attesa" },
  { id: "validated", label: "Validati" },
  { id: "mine", label: "Miei" }
];

/** @type {Map<string, FilterTab>} Fast lookup map of filters indexed by filter ID */
const FILTER_BY_ID = new Map(FILTERS.map(filter => [filter.id, filter]));

/** @type {MediaQueryList} Media query tracking mobile vs desktop layout (<= 900px) */
const mobileSheetQuery = window.matchMedia("(max-width: 900px)");

/* ==========================================================================
   2. Map & Geolocation Initialization
   ========================================================================== */

/** @type {HTMLElement} DOM element containing the Leaflet map */
const mapElement = document.getElementById("map");

/** @type {L.Map} Leaflet map instance centered over Great Britain */
const map = L.map(mapElement, {
  scrollWheelZoom: true,
  updateWhenIdle: true
}).setView([54.5, -3.2], 6);

/** Tile Layer URLs for Light and Dark modes */
const TILE_URL_LIGHT = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_URL_DARK = "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png";

/** @type {L.TileLayer} Active tile layer instance */
const baseTileLayer = L.tileLayer(TILE_URL_LIGHT, {
  maxZoom: 19,
  keepBuffer: 5,
  updateWhenIdle: true,
  updateWhenZooming: false,
  attribution: "&copy; OpenStreetMap contributors"
}).addTo(map);

/**
 * Custom MarkerClusterGroup configured with SVG Donut Chart cluster icons.
 */
const markersLayer = L.markerClusterGroup ? L.markerClusterGroup({
  maxClusterRadius: 45,
  spiderfyOnMaxZoom: true,
  showCoverageOnHover: false,
  zoomToBoundsOnClick: true,
  iconCreateFunction: createClusterIcon
}).addTo(map) : L.layerGroup().addTo(map);

/** @type {L.LayerGroup} Layer group displaying the user's current GPS location and accuracy circle */
const userLocationLayer = L.layerGroup().addTo(map);

/** @type {L.LayerGroup} Layer group displaying the active Pub Crawl route polyline and step markers */
const crawlRouteLayer = L.layerGroup().addTo(map);

/** @type {number} Mean radius of Earth in meters for Haversine distance calculations */
const EARTH_RADIUS_METERS = 6371000;

/** @type {number} Map zoom level applied when focusing on a nearby pub */
const NEARBY_PUB_ZOOM = 17;

/** @type {number} Target GPS accuracy in meters to consider a location fix optimal */
const GPS_DESIRED_ACCURACY_METERS = 25;

/** @type {number} Maximum duration to wait for a high-accuracy GPS fix in milliseconds */
const GPS_MAX_WAIT_MS = 16000;

/** @enum {number} Standard Geolocation API error codes */
const GEOLOCATION_ERROR = {
  PERMISSION_DENIED: 1,
  POSITION_UNAVAILABLE: 2,
  TIMEOUT: 3
};

/** @type {L.CircleMarkerOptions} Default visual style for unclaimed (free) pub markers */
const freeMarkerStyle = {
  radius: 6.5,
  color: "#ffffff",
  weight: 2.5,
  opacity: 1,
  fillColor: "#334155",
  fillOpacity: 0.95,
  className: "pub-marker pub-marker-free"
};

/* ==========================================================================
   3. Application Mutable State
   ========================================================================== */

/** @type {Array<Object>} Complete list of loaded and deduplicated pub objects */
let pubs = [];

/** @type {Array<Object>} Currently visible pubs filtered by search query and active filter */
let filteredPubs = [];

/** @type {Object<string, string>} Dictionary mapping pub ID -> player ID who claimed the visit */
let claims = loadClaims();

/** @type {Object<string, Object<string, string>>} Dictionary mapping pub ID -> { voterId: 'approve'|'reject' } */
let claimVotes = loadClaimVotes();

/** @type {Object<string, Object>} Dictionary mapping pub ID -> proof photo metadata */
let claimProofs = loadClaimProofs();

/** @type {Object<string, number>} Last seen proof notification timestamp by player ID */
let claimProofNotificationState = loadClaimProofNotificationState();

/** @type {Array<Object>} Queue of offline mutations pending synchronization with Supabase */
let syncQueue = loadSyncQueue();

/** @type {string} Currently selected active player ID */
let activePlayerId = loadActivePlayerId();

/** @type {string} Currently active category filter ID */
let activeFilter = loadActiveFilter();

/** @type {string} Current color theme ('light' | 'dark') */
let currentTheme = loadTheme();

/** @type {Object|null} Cached Supabase client instance */
let cloudClient = null;

/** @type {Object|null} Realtime channel subscription reference */
let realtimeChannel = null;

/** @type {boolean} True when Supabase claim proof columns are available */
let proofPhotoCloudReady = true;

/** @type {string} Currently highlighted pub ID */
let selectedPubId = "";

/** @type {boolean} Flag indicating whether GPS location acquisition is in progress */
let isLocating = false;

/** @type {boolean} Flag indicating whether pub data is currently being fetched */
let isLoadingPubs = false;

/** @type {Object|null} Last recorded user GPS coordinates and accuracy */
let lastUserCoords = null;

/** @type {Map<string, L.CircleMarker>} Map of Leaflet circle markers indexed by pub ID */
const markerById = new Map();

/** @type {Array<Object>|null} Active calculated pub crawl itinerary */
let activeCrawlRoute = null;

/** Callback for pending PIN verification */
let pendingPinCallback = null;

/** Callback for pending confirmation modal */
let pendingConfirmCallback = null;

/* ==========================================================================
   4. DOM Elements Cache
   ========================================================================== */

const els = {
  sidebar: document.getElementById("sidebar"),
  mobileSheetBar: document.getElementById("mobileSheetBar"),
  sheetToggleBtn: document.getElementById("sheetToggleBtn"),
  searchInput: document.getElementById("searchInput"),
  results: document.getElementById("results"),
  playerPicker: document.getElementById("playerPicker"),
  filterTabs: document.getElementById("filterTabs"),
  resultSummary: document.getElementById("resultSummary"),
  fitBtn: document.getElementById("fitBtn"),
  nearMeBtn: document.getElementById("nearMeBtn"),
  clearBtn: document.getElementById("clearBtn"),
  refreshDataBtn: document.getElementById("refreshDataBtn"),
  syncQueueBtn: document.getElementById("syncQueueBtn"),
  statusDot: document.getElementById("statusDot"),
  statusText: document.getElementById("statusText"),
  // Toolbar Buttons
  statsBtn: document.getElementById("statsBtn"),
  crawlBtn: document.getElementById("crawlBtn"),
  exportBtn: document.getElementById("exportBtn"),
  themeToggleBtn: document.getElementById("themeToggleBtn"),
  pinLockBtn: document.getElementById("pinLockBtn"),
  // Toast & Modals
  toastContainer: document.getElementById("toastContainer"),
  statsModal: document.getElementById("statsModal"),
  crawlModal: document.getElementById("crawlModal"),
  exportModal: document.getElementById("exportModal"),
  pinModal: document.getElementById("pinModal"),
  confirmModal: document.getElementById("confirmModal"),
  // Stats Modal Elements
  unlockedBadgesCount: document.getElementById("unlockedBadgesCount"),
  leaderboardTabContent: document.getElementById("leaderboardTabContent"),
  badgesTabContent: document.getElementById("badgesTabContent"),
  regionsTabContent: document.getElementById("regionsTabContent"),
  // Crawl Elements
  crawlPubCount: document.getElementById("crawlPubCount"),
  crawlUnvisitedOnly: document.getElementById("crawlUnvisitedOnly"),
  generateCrawlBtn: document.getElementById("generateCrawlBtn"),
  clearCrawlBtn: document.getElementById("clearCrawlBtn"),
  crawlResults: document.getElementById("crawlResults"),
  // Export Elements
  exportGeoJsonBtn: document.getElementById("exportGeoJsonBtn"),
  exportCsvBtn: document.getElementById("exportCsvBtn"),
  shareCanvas: document.getElementById("shareCanvas"),
  downloadShareCardBtn: document.getElementById("downloadShareCardBtn"),
  // PIN Elements
  pinInputField: document.getElementById("pinInputField"),
  pinPromptText: document.getElementById("pinPromptText"),
  pinSubmitBtn: document.getElementById("pinSubmitBtn"),
  pinCancelBtn: document.getElementById("pinCancelBtn"),
  pinResetBtn: document.getElementById("pinResetBtn"),
  // Confirm Elements
  confirmModalText: document.getElementById("confirmModalText"),
  confirmOkBtn: document.getElementById("confirmOkBtn"),
  confirmCancelBtn: document.getElementById("confirmCancelBtn")
};



/* ==========================================================================
   5. Layout, Resizing & Mobile Bottom-Sheet Handlers
   ========================================================================== */

/**
 * Invalidates Leaflet map dimensions to force tile recalculation after layout changes.
 */
function refreshMapSize() {
  map.invalidateSize({ animate: false, pan: false });
}

/**
 * Debounces and schedules a map size refresh via requestAnimationFrame and a fallback timeout.
 */
function scheduleMapRefresh() {
  requestAnimationFrame(() => {
    refreshMapSize();
    window.setTimeout(refreshMapSize, 150);
  });
}

scheduleMapRefresh();
window.addEventListener("load", scheduleMapRefresh);
window.addEventListener("resize", scheduleMapRefresh);

if ("ResizeObserver" in window) {
  const resizeObserver = new ResizeObserver(scheduleMapRefresh);
  resizeObserver.observe(mapElement);
}

/**
 * Checks whether the current viewport matches the mobile bottom-sheet layout (<= 900px).
 * @returns {boolean} True if mobile screen width
 */
function isMobileSheetLayout() {
  return mobileSheetQuery.matches;
}

/**
 * Controls the expanded / collapsed state of the mobile bottom-sheet drawer.
 * @param {boolean} expanded - True to display the drawer, false to collapse down to map
 */
function setMobileSheetExpanded(expanded) {
  if (!isMobileSheetLayout()) {
    document.body.classList.remove("sheet-collapsed");
    els.sheetToggleBtn.textContent = "Mappa";
    els.sheetToggleBtn.setAttribute("aria-expanded", "true");
    scheduleMapRefresh();
    return;
  }

  document.body.classList.toggle("sheet-collapsed", !expanded);
  els.sheetToggleBtn.textContent = expanded ? "Mappa" : "Elenco";
  els.sheetToggleBtn.setAttribute("aria-expanded", expanded ? "true" : "false");
  scheduleMapRefresh();
}

/**
 * Synchronizes the mobile bottom-sheet layout on viewport resize or initial load.
 */
function syncMobileSheetLayout() {
  if (!isMobileSheetLayout()) {
    setMobileSheetExpanded(true);
    return;
  }

  if (!document.body.dataset.sheetInitialized) {
    document.body.dataset.sheetInitialized = "true";
    setMobileSheetExpanded(false);
  }
}

/**
 * Toggles the mobile bottom-sheet between expanded and collapsed states.
 */
function toggleMobileSheet() {
  const isCollapsed = document.body.classList.contains("sheet-collapsed");
  setMobileSheetExpanded(isCollapsed);
}

syncMobileSheetLayout();
if (mobileSheetQuery.addEventListener) {
  mobileSheetQuery.addEventListener("change", syncMobileSheetLayout);
} else {
  mobileSheetQuery.addListener(syncMobileSheetLayout);
}

/**
 * Updates the top status message and dot indicator class in the UI.
 * @param {string} message - Status text to display
 * @param {string} [type=""] - Status dot style class ('good' | 'bad' | '')
 */
function setStatus(message, type = "") {
  els.statusText.textContent = message;
  els.statusDot.className = ["dot", type].filter(Boolean).join(" ");
}


/* ==========================================================================
   5.1 UI Audio, Haptic & Toast Notification Engine
   ========================================================================== */

/**
 * Procedurally synthesizes a crystal glass clink / chime sound using Web Audio API.
 * Requires no external audio files and complies with browser audio contexts.
 */
function playGlassClinkSound() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const now = ctx.currentTime;

    // High crystal harmonic chime
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(2400, now);
    osc1.frequency.exponentialRampToValueAtTime(1800, now + 0.35);
    gain1.gain.setValueAtTime(0.3, now);
    gain1.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.36);

    // Subtle second resonance
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(3200, now);
    gain2.gain.setValueAtTime(0.15, now);
    gain2.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now);
    osc2.stop(now + 0.26);
  } catch (e) {
    // Gracefully ignore audio autoplay policy blocks before first user interaction
  }
}

/**
 * Triggers mobile device haptic vibration feedback when supported.
 * @param {number[]} [pattern=[30, 40, 30]] - Vibration pulse array
 */
function triggerHaptic(pattern = [30, 40, 30]) {
  if ("vibrate" in navigator) {
    try {
      navigator.vibrate(pattern);
    } catch (e) {}
  }
}

/**
 * Displays an animated toast notification at the top-right of the viewport.
 * @param {string} message - Toast text
 * @param {'good'|'bad'|'badge'|''} [type=""] - Visual style type
 * @param {string} [icon="🍺"] - Leading emoji or icon
 */
function showToast(message, type = "", icon = "🍺") {
  if (!els.toastContainer) return;
  const toast = document.createElement("div");
  const typeClass = type ? `toast-${type}` : "";
  toast.className = `toast ${typeClass}`.trim();
  toast.innerHTML = `<span class="toast-icon">${escapeHTML(icon)}</span><span class="toast-text">${escapeHTML(message)}</span>`;
  els.toastContainer.appendChild(toast);

  if (type === "good" || type === "badge") {
    playGlassClinkSound();
    triggerHaptic([40, 50, 40]);
  }

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(-10px) scale(0.9)";
    setTimeout(() => {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 250);
  }, 4200);
}

/* ==========================================================================
   5.2 Theme & Marker Clustering Engine
   ========================================================================== */

/**
 * Loads the active color theme from localStorage or system preference.
 * @returns {'light'|'dark'} Active theme
 */
function loadTheme() {
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  if (stored === "dark" || stored === "light") return stored;
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/**
 * Saves current theme to localStorage.
 */
function saveTheme() {
  localStorage.setItem(THEME_STORAGE_KEY, currentTheme);
}

/**
 * Applies the active color theme classes and switches map tile layers.
 */
function applyTheme() {
  const isDark = currentTheme === "dark";
  document.body.classList.toggle("dark-mode", isDark);
  if (els.themeToggleBtn) {
    els.themeToggleBtn.textContent = isDark ? "☀️" : "🌙";
    els.themeToggleBtn.title = isDark ? "Passa al tema Chiaro" : "Passa al tema Scuro";
  }
  if (baseTileLayer) {
    baseTileLayer.setUrl(isDark ? TILE_URL_DARK : TILE_URL_LIGHT);
  }
}

/**
 * Toggles between light and dark theme modes.
 */
function toggleTheme() {
  currentTheme = currentTheme === "dark" ? "light" : "dark";
  saveTheme();
  applyTheme();
}

/**
 * Builds custom SVG Donut Chart cluster icons for Leaflet.markercluster.
 * Displays player proportion slices (Daniel: red, Stefano: blue, Nicola: green, Unclaimed: slate).
 * @param {Object} cluster - Leaflet cluster instance
 * @returns {L.DivIcon} Custom div icon
 */
function createClusterIcon(cluster) {
  const markers = cluster.getAllChildMarkers();
  const total = markers.length;

  const counts = { daniel: 0, stefano: 0, nicola: 0, free: 0 };
  markers.forEach(marker => {
    const pub = marker.__pubData;
    const player = pub ? getClaimPlayer(pub.id) : null;
    if (player && counts[player.id] !== undefined) {
      counts[player.id]++;
    } else {
      counts.free++;
    }
  });

  const claimedCount = counts.daniel + counts.stefano + counts.nicola;

  if (claimedCount === 0) {
    return L.divIcon({
      html: '<div class="pub-cluster-wrap"><div class="pub-cluster-count" style="background:#334155;color:#ffffff;border:2px solid #ffffff;">' + total + '</div></div>',
      className: "pub-cluster-div",
      iconSize: [44, 44]
    });
  }

  const circumference = 100.53; // 2 * PI * 16
  let offset = 0;
  const segments = [];

  const addSegment = (count, color) => {
    if (count <= 0) return;
    const fraction = count / total;
    const dashLength = fraction * circumference;
    const strokeDasharray = `${dashLength.toFixed(2)} ${(circumference - dashLength).toFixed(2)}`;
    const strokeDashoffset = (-offset).toFixed(2);
    offset += dashLength;
    segments.push(
      `<circle cx="22" cy="22" r="16" fill="transparent" stroke="${color}" stroke-width="5" stroke-dasharray="${strokeDasharray}" stroke-dashoffset="${strokeDashoffset}" />`
    );
  };

  addSegment(counts.daniel, "#991b1b");
  addSegment(counts.stefano, "#2563eb");
  addSegment(counts.nicola, "#15803d");
  addSegment(counts.free, "#475569");

  const svgHTML = `<svg class="pub-cluster-svg" viewBox="0 0 44 44">${segments.join("")}</svg>`;
  const innerHTML = `<div class="pub-cluster-wrap">${svgHTML}<div class="pub-cluster-count">${total}</div></div>`;

  return L.divIcon({
    html: innerHTML,
    className: "pub-cluster-div",
    iconSize: [44, 44]
  });
}

/* ==========================================================================
   6. Cloud Synchronization & Local Storage Layer (Supabase & LocalStorage)
   ========================================================================== */

/**
 * Loads the offline mutation sync queue from localStorage.
 * @returns {Array<Object>} Mutation queue
 */
function loadSyncQueue() {
  try {
    const stored = JSON.parse(localStorage.getItem(SYNC_QUEUE_STORAGE_KEY) || "[]");
    return Array.isArray(stored) ? stored : [];
  } catch (e) {
    return [];
  }
}

/**
 * Saves the mutation sync queue to localStorage and updates UI badge.
 */
function saveSyncQueue() {
  localStorage.setItem(SYNC_QUEUE_STORAGE_KEY, JSON.stringify(syncQueue));
  updateSyncQueueButton();
}

/**
 * Updates the visibility and badge count of the offline sync button in the UI.
 */
function updateSyncQueueButton() {
  if (!els.syncQueueBtn) return;
  if (syncQueue.length > 0) {
    els.syncQueueBtn.style.display = "inline-block";
    els.syncQueueBtn.textContent = `Sincronizza (${syncQueue.length} offline)`;
  } else {
    els.syncQueueBtn.style.display = "none";
  }
}

/**
 * Enqueues a failed mutation for automatic background synchronization.
 * @param {Object} mutation - Action descriptor
 */
function queueOfflineMutation(mutation) {
  syncQueue.push(mutation);
  saveSyncQueue();
  showToast(`Azione salvata offline (${syncQueue.length} in attesa)`, "bad", "📶");
}

/**
 * Replays all queued mutations to Supabase upon network reconnection.
 */
async function processOfflineSyncQueue() {
  if (!syncQueue.length || !isCloudConfigured() || !navigator.onLine) return;
  const queueToProcess = [...syncQueue];
  syncQueue = [];
  saveSyncQueue();

  showToast(`Sincronizzazione di ${queueToProcess.length} azioni offline...`, "", "🔄");
  let succeeded = 0;
  for (const item of queueToProcess) {
    let ok = false;
    if (item.type === "claim") {
      ok = await insertCloudClaim(item.pubId, item.playerId, item.proof || null, true);
    } else if (item.type === "unclaim") {
      ok = await deleteCloudClaim(item.pubId, item.playerId, true);
    } else if (item.type === "vote") {
      ok = await upsertCloudVote(item.pubId, item.voterId, item.vote, true);
    }
    if (ok) succeeded++;
  }

  await loadCloudClaims();
  filterPubs({ fit: false });
  showToast(`Sincronizzazione completata: ${succeeded}/${queueToProcess.length} salvate.`, "good", "✅");
}

/**
 * Sets up Supabase Realtime channel subscriptions on tables pub_claims and pub_claim_votes.
 */
function setupSupabaseRealtime() {
  const client = getCloudClient();
  if (!client || realtimeChannel) return;

  try {
    realtimeChannel = client
      .channel("public:pub_race_realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: CLOUD_TABLE }, payload => {
        handleRealtimeClaimChange(payload);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: CLOUD_VOTES_TABLE }, payload => {
        handleRealtimeVoteChange(payload);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          console.log("Supabase Realtime connected");
        }
      });
  } catch (err) {
    console.warn("Realtime subscription failed", err);
  }
}

/**
 * Handles incoming realtime claim change events from peer players.
 * @param {Object} payload - Realtime change payload
 */
function handleRealtimeClaimChange(payload) {
  const { eventType, new: newRow, old: oldRow } = payload;
  if (eventType === "INSERT" || eventType === "UPDATE") {
    if (newRow && newRow.pub_id && PLAYER_BY_ID.has(newRow.player_id)) {
      const pubId = String(newRow.pub_id);
      claims[pubId] = newRow.player_id;
      syncClaimProofFromRow(newRow);
      const player = getPlayer(newRow.player_id);
      const pub = pubs.find(p => p.id === pubId);
      const pubName = pub ? pub.name : "un pub";
      if (player && player.id !== activePlayerId) {
        const proof = getClaimProof(pubId);
        if (proof) {
          markClaimProofNotificationsSeen(activePlayerId, proofTimestampMs(proof) || Date.now());
          showToast(`${player.name} ha caricato una prova per ${pubName}!`, "good", "📷");
        } else {
          showToast(`${player.name} ha segnato ${pubName}!`, "good", "🍻");
        }
      }
    }
  } else if (eventType === "DELETE") {
    if (oldRow && oldRow.pub_id) {
      delete claims[String(oldRow.pub_id)];
      delete claimVotes[String(oldRow.pub_id)];
      delete claimProofs[String(oldRow.pub_id)];
    }
  }
  saveClaims();
  saveClaimVotes();
  saveClaimProofs();
  render();
}

/**
 * Handles incoming realtime peer validation votes from opponents.
 * @param {Object} payload - Realtime change payload
 */
function handleRealtimeVoteChange(payload) {
  const { new: newRow } = payload;
  if (newRow && newRow.pub_id && newRow.voter_id && newRow.vote) {
    const pubId = String(newRow.pub_id);
    claimVotes[pubId] = claimVotes[pubId] || {};
    claimVotes[pubId][newRow.voter_id] = newRow.vote;
    saveClaimVotes();

    const voter = getPlayer(newRow.voter_id);
    const pub = pubs.find(p => p.id === pubId);
    const pubName = pub ? pub.name : "un pub";
    if (voter && voter.id !== activePlayerId) {
      if (newRow.vote === "approve") {
        showToast(`${voter.name} ha validato ${pubName}!`, "good", "👍");
      } else {
        showToast(`${voter.name} ha rifiutato ${pubName}!`, "bad", "👎");
      }
    }

    if (shouldCancelClaim(pubId)) {
      delete claims[pubId];
      delete claimVotes[pubId];
      delete claimProofs[pubId];
      saveClaims();
      saveClaimVotes();
      saveClaimProofs();
    }
  }
  render();
}

/**
 * Initializes and returns the Supabase JavaScript client singleton.
 * Returns null if cloud syncing is disabled or misconfigured.
 * @returns {Object|null} Supabase client instance or null
 */
function getCloudClient() {
  if (!CLOUD_CONFIG.enabled || CLOUD_CONFIG.provider !== "supabase") return null;
  if (!CLOUD_CONFIG.supabaseUrl || !CLOUD_CONFIG.supabaseAnonKey || !window.supabase) return null;

  if (!cloudClient) {
    cloudClient = window.supabase.createClient(CLOUD_CONFIG.supabaseUrl, CLOUD_CONFIG.supabaseAnonKey);
  }

  return cloudClient;
}

/**
 * Checks whether Supabase cloud syncing is active and properly configured.
 * @returns {boolean} True if cloud client is ready
 */
function isCloudConfigured() {
  return Boolean(getCloudClient());
}

/**
 * Loads pub claims from localStorage.
 * @returns {Object<string, string>} Dictionary mapping pubId -> playerId
 */
function loadClaims() {
  try {
    const stored = JSON.parse(localStorage.getItem(CLAIMS_STORAGE_KEY) || "{}");
    return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  } catch (error) {
    console.warn("Could not load local claims", error);
    return {};
  }
}

/**
 * Persists the current claims dictionary to browser localStorage.
 */
function saveClaims() {
  localStorage.setItem(CLAIMS_STORAGE_KEY, JSON.stringify(claims));
}

/**
 * Loads peer validation votes from localStorage.
 * @returns {Object<string, Object<string, string>>} Dictionary mapping pubId -> { voterId: vote }
 */
function loadClaimVotes() {
  try {
    const stored = JSON.parse(localStorage.getItem(CLAIM_VOTES_STORAGE_KEY) || "{}");
    return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  } catch (error) {
    console.warn("Could not load local validation votes", error);
    return {};
  }
}

/**
 * Persists the current validation votes dictionary to browser localStorage.
 */
function saveClaimVotes() {
  localStorage.setItem(CLAIM_VOTES_STORAGE_KEY, JSON.stringify(claimVotes));
}

/**
 * Loads locally cached proof photo metadata.
 * @returns {Object<string, Object>} Dictionary mapping pubId -> proof metadata
 */
function loadClaimProofs() {
  try {
    const stored = JSON.parse(localStorage.getItem(CLAIM_PROOFS_STORAGE_KEY) || "{}");
    return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  } catch (error) {
    console.warn("Could not load local proof photos", error);
    return {};
  }
}

/**
 * Persists locally cached proof photo metadata.
 */
function saveClaimProofs() {
  localStorage.setItem(CLAIM_PROOFS_STORAGE_KEY, JSON.stringify(claimProofs));
}

/**
 * Loads per-player last-seen timestamps for proof notifications.
 * @returns {Object<string, number>} Dictionary mapping playerId -> timestamp in ms
 */
function loadClaimProofNotificationState() {
  try {
    const stored = JSON.parse(localStorage.getItem(CLAIM_PROOF_NOTIFICATIONS_STORAGE_KEY) || "{}");
    return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  } catch (error) {
    console.warn("Could not load proof notification state", error);
    return {};
  }
}

/**
 * Persists per-player last-seen timestamps for proof notifications.
 */
function saveClaimProofNotificationState() {
  localStorage.setItem(CLAIM_PROOF_NOTIFICATIONS_STORAGE_KEY, JSON.stringify(claimProofNotificationState));
}

/**
 * Marks proof notifications as seen up to a timestamp for a player.
 * @param {string} playerId - Player ID
 * @param {number} timestampMs - Seen timestamp in milliseconds
 */
function markClaimProofNotificationsSeen(playerId, timestampMs) {
  if (!PLAYER_BY_ID.has(playerId) || !Number.isFinite(timestampMs)) return;
  const current = Number(claimProofNotificationState[playerId] || 0);
  claimProofNotificationState[playerId] = Math.max(current, timestampMs);
  saveClaimProofNotificationState();
}

/**
 * Converts Supabase database rows into the internal claims dictionary format.
 * @param {Array<{pub_id: string, player_id: string}>} rows - Raw rows from Supabase
 * @returns {Object<string, string>} Sanitized claims map
 */
function rowsToClaims(rows) {
  return Object.fromEntries(
    rows
      .filter(row => row.pub_id && PLAYER_BY_ID.has(row.player_id))
      .map(row => [String(row.pub_id), row.player_id])
  );
}

/**
 * Normalizes proof metadata from a Supabase pub_claims row.
 * @param {Object} row - Raw claim row
 * @returns {Object|null} Proof metadata or null when no proof exists
 */
function claimProofFromRow(row) {
  if (!row || !row.pub_id || !PLAYER_BY_ID.has(row.player_id)) return null;

  const photoPath = row.proof_photo_path || "";
  const photoUrl = row.proof_photo_url || "";
  if (!photoPath && !photoUrl) return null;

  return {
    playerId: row.player_id,
    photoPath,
    photoUrl,
    uploadedAt: row.proof_uploaded_at || row.claimed_at || "",
    claimedAt: row.claimed_at || ""
  };
}

/**
 * Updates local proof metadata from a single Supabase row.
 * @param {Object} row - Raw claim row
 */
function syncClaimProofFromRow(row) {
  const pubId = row && row.pub_id ? String(row.pub_id) : "";
  if (!pubId) return;
  const proof = claimProofFromRow(row);
  if (proof) {
    claimProofs[pubId] = proof;
  } else {
    delete claimProofs[pubId];
  }
}

/**
 * Converts Supabase claim rows into proof metadata indexed by pub ID.
 * @param {Array<Object>} rows - Raw rows from Supabase
 * @returns {Object<string, Object>} Sanitized proof map
 */
function rowsToClaimProofs(rows) {
  return (rows || []).reduce((proofsByPub, row) => {
    const proof = claimProofFromRow(row);
    if (proof) proofsByPub[String(row.pub_id)] = proof;
    return proofsByPub;
  }, {});
}

/**
 * Converts Supabase database rows into the internal validation votes dictionary format.
 * @param {Array<{pub_id: string, voter_id: string, vote: string}>} rows - Raw vote rows from Supabase
 * @returns {Object<string, Object<string, string>>} Sanitized votes map
 */
function rowsToClaimVotes(rows) {
  return (rows || []).reduce((votesByPub, row) => {
    if (!row.pub_id || !PLAYER_BY_ID.has(row.voter_id) || !["approve", "reject"].includes(row.vote)) {
      return votesByPub;
    }

    const pubId = String(row.pub_id);
    votesByPub[pubId] = votesByPub[pubId] || {};
    votesByPub[pubId][row.voter_id] = row.vote;
    return votesByPub;
  }, {});
}

/**
 * Extracts a comparable timestamp from a proof row or normalized proof metadata.
 * @param {Object} rowOrProof - Supabase row or proof metadata
 * @returns {number} Timestamp in milliseconds or 0
 */
function proofTimestampMs(rowOrProof) {
  const value = rowOrProof
    ? (rowOrProof.proof_uploaded_at || rowOrProof.uploadedAt || rowOrProof.claimed_at || rowOrProof.claimedAt)
    : "";
  const timestamp = Date.parse(value || "");
  return Number.isFinite(timestamp) ? timestamp : 0;
}

/**
 * Builds notification rows from locally cached proof metadata.
 * @returns {Array<Object>} Rows shaped like Supabase claim rows
 */
function proofNotificationRowsFromCache() {
  return Object.entries(claimProofs).map(([pubId, proof]) => ({
    pub_id: pubId,
    player_id: proof.playerId || claims[pubId] || "",
    proof_photo_path: proof.photoPath || "",
    proof_photo_url: proof.photoUrl || "",
    proof_uploaded_at: proof.uploadedAt || "",
    claimed_at: proof.claimedAt || ""
  }));
}

/**
 * Shows in-app notifications for peer proof photos that appeared since last open.
 * @param {Array<Object>} rows - Supabase claim rows
 */
function notifyNewPeerClaimProofs(rows) {
  if (!Array.isArray(rows) || !PLAYER_BY_ID.has(activePlayerId)) return;

  const now = Date.now();
  const lastSeen = Number(claimProofNotificationState[activePlayerId] || 0);
  const since = lastSeen || (now - CLAIM_NOTIFICATION_LOOKBACK_MS);
  const proofRows = rows
    .filter(row => {
      if (!row || row.player_id === activePlayerId || !PLAYER_BY_ID.has(row.player_id)) return false;
      if (!row.proof_photo_path && !row.proof_photo_url) return false;
      return proofTimestampMs(row) > since;
    })
    .sort((a, b) => proofTimestampMs(a) - proofTimestampMs(b));

  const maxKnownTimestamp = rows.reduce((maxValue, row) => {
    if (!row || row.player_id === activePlayerId || (!row.proof_photo_path && !row.proof_photo_url)) {
      return maxValue;
    }
    return Math.max(maxValue, proofTimestampMs(row));
  }, 0);

  if (!proofRows.length) {
    markClaimProofNotificationsSeen(activePlayerId, Math.max(now, maxKnownTimestamp));
    return;
  }

  proofRows.slice(0, 3).forEach(row => {
    const player = getPlayer(row.player_id);
    const pub = pubs.find(item => item.id === String(row.pub_id));
    const playerName = player ? player.name : "Un giocatore";
    const pubName = pub ? pub.name : "un pub";
    showToast(`${playerName} ha caricato una prova per ${pubName}.`, "good", "📷");
  });

  if (proofRows.length > 3) {
    showToast(`Ci sono ${proofRows.length - 3} altre nuove prove visita da controllare.`, "", "🔔");
  }

  const maxNewTimestamp = proofRows.reduce((maxValue, row) => Math.max(maxValue, proofTimestampMs(row)), 0);
  markClaimProofNotificationsSeen(activePlayerId, Math.max(now, maxNewTimestamp));
}

/**
 * Fetches all claims and peer validation votes from Supabase and mirrors them into localStorage.
 * @returns {Promise<boolean>} True if cloud sync succeeded, false otherwise
 */
async function loadCloudClaims() {
  const client = getCloudClient();
  if (!client) return false;

  let [claimsResult, votesResult] = await Promise.all([
    client.from(CLOUD_TABLE).select("pub_id,player_id,claimed_at,proof_photo_path,proof_photo_url,proof_uploaded_at"),
    client.from(CLOUD_VOTES_TABLE).select("pub_id,voter_id,vote")
  ]);

  if (claimsResult.error) {
    const fallbackClaimsResult = await client.from(CLOUD_TABLE).select("pub_id,player_id,claimed_at");
    if (!fallbackClaimsResult.error) {
      claimsResult = fallbackClaimsResult;
      proofPhotoCloudReady = false;
      console.warn("Cloud claims loaded without proof-photo columns. Run supabase-schema.sql to enable photo proofs.");
    }
  } else {
    proofPhotoCloudReady = true;
  }

  if (claimsResult.error || votesResult.error) {
    console.warn("Cloud claims could not be fetched", claimsResult.error || votesResult.error);
    return false;
  }

  const claimRows = claimsResult.data || [];
  notifyNewPeerClaimProofs(claimRows);
  claims = rowsToClaims(claimRows);
  claimProofs = rowsToClaimProofs(claimRows);
  claimVotes = rowsToClaimVotes(votesResult.data || []);
  saveClaims();
  saveClaimProofs();
  saveClaimVotes();
  return true;
}

/**
 * Inserts a new pub visit claim into the Supabase database.
 * @param {string|number} pubId - Unique ID of the pub
 * @param {string} playerId - Player ID making the claim
 * @param {Object|null} [proof=null] - Uploaded proof photo metadata
 * @param {boolean} [isReplay=false] - Whether this is a replay from offline queue
 * @returns {Promise<boolean>} True if inserted successfully, false on failure
 */
async function insertCloudClaim(pubId, playerId, proof = null, isReplay = false) {
  if (typeof proof === "boolean") {
    isReplay = proof;
    proof = null;
  }

  const client = getCloudClient();
  if (!client) return true;

  try {
    const payload = {
      pub_id: String(pubId),
      player_id: playerId
    };

    if (proof) {
      payload.proof_photo_path = proof.photoPath || "";
      payload.proof_photo_url = proof.photoUrl || "";
      payload.proof_uploaded_at = proof.uploadedAt || new Date().toISOString();
    }

    const { error } = await client
      .from(CLOUD_TABLE)
      .insert(payload);

    if (error) {
      console.warn("Cloud claim could not be saved", error);
      const isConflict = error.code === "23505" || error.status === 409;
      if (!isReplay && !isConflict) queueOfflineMutation({ type: "claim", pubId, playerId, proof });
      return false;
    }

    return true;
  } catch (err) {
    if (!isReplay) queueOfflineMutation({ type: "claim", pubId, playerId, proof });
    return false;
  }
}

/**
 * Removes a pub visit claim from the Supabase database (cascades to votes).
 * @param {string|number} pubId - Unique ID of the pub
 * @param {string} playerId - Player ID owning the claim
 * @param {boolean} [isReplay=false] - Whether this is a replay from offline queue
 * @returns {Promise<boolean>} True if deleted successfully, false on failure
 */
async function deleteCloudClaim(pubId, playerId, isReplay = false) {
  const client = getCloudClient();
  if (!client) return true;

  try {
    const { error } = await client
      .from(CLOUD_TABLE)
      .delete()
      .eq("pub_id", String(pubId))
      .eq("player_id", playerId);

    if (error) {
      console.warn("Cloud claim could not be deleted", error);
      if (!isReplay) queueOfflineMutation({ type: "unclaim", pubId, playerId });
      return false;
    }

    return true;
  } catch (err) {
    if (!isReplay) queueOfflineMutation({ type: "unclaim", pubId, playerId });
    return false;
  }
}

/**
 * Upserts a peer validation vote into the Supabase database.
 * @param {string|number} pubId - Unique ID of the claimed pub
 * @param {string} voterId - Player ID casting the vote
 * @param {'approve'|'reject'} vote - Vote choice
 * @param {boolean} [isReplay=false] - Whether this is a replay from offline queue
 * @returns {Promise<boolean>} True if saved successfully, false on failure
 */
async function upsertCloudVote(pubId, voterId, vote, isReplay = false) {
  const client = getCloudClient();
  if (!client) return true;

  try {
    const { error } = await client
      .from(CLOUD_VOTES_TABLE)
      .upsert(
        { pub_id: String(pubId), voter_id: voterId, vote },
        { onConflict: "pub_id,voter_id" }
      );

    if (error) {
      console.warn("Cloud vote could not be saved", error);
      if (!isReplay) queueOfflineMutation({ type: "vote", pubId, voterId, vote });
      return false;
    }

    return true;
  } catch (err) {
    if (!isReplay) queueOfflineMutation({ type: "vote", pubId, voterId, vote });
    return false;
  }
}


/* ==========================================================================
   7. Player, Filter & Game State Getters
   ========================================================================== */

/**
 * Loads the active player ID from localStorage, falling back to the first player.
 * @returns {string} Player ID ('daniel' | 'stefano' | 'nicola')
 */
function loadActivePlayerId() {
  const stored = localStorage.getItem(ACTIVE_PLAYER_STORAGE_KEY);
  return PLAYER_BY_ID.has(stored) ? stored : PLAYERS[0].id;
}

/**
 * Saves the currently active player ID to localStorage.
 */
function saveActivePlayerId() {
  localStorage.setItem(ACTIVE_PLAYER_STORAGE_KEY, activePlayerId);
}

/**
 * Loads the active category filter ID from localStorage.
 * @returns {string} Filter ID ('all' | 'free' | 'pending' | 'validated' | 'mine')
 */
function loadActiveFilter() {
  const stored = localStorage.getItem(ACTIVE_FILTER_STORAGE_KEY);
  return FILTER_BY_ID.has(stored) ? stored : FILTERS[0].id;
}

/**
 * Saves the currently active category filter ID to localStorage.
 */
function saveActiveFilter() {
  localStorage.setItem(ACTIVE_FILTER_STORAGE_KEY, activeFilter);
}

/**
 * Retrieves player metadata by player ID.
 * @param {string} playerId - Unique player ID
 * @returns {Player|null} Player object or null if not found
 */
function getPlayer(playerId) {
  return PLAYER_BY_ID.get(playerId) || null;
}

/**
 * Retrieves metadata for the currently active player.
 * @returns {Player} Active Player object
 */
function getActivePlayer() {
  return getPlayer(activePlayerId) || PLAYERS[0];
}

/**
 * Retrieves the player ID who claimed a specific pub.
 * @param {string|number} pubId - Unique pub ID
 * @returns {string} Player ID or empty string if unclaimed
 */
function getClaim(pubId) {
  return claims[String(pubId)] || "";
}

/**
 * Retrieves the Player object for the claimant of a pub.
 * @param {string|number} pubId - Unique pub ID
 * @returns {Player|null} Claimant Player object or null if unclaimed
 */
function getClaimPlayer(pubId) {
  return getPlayer(getClaim(pubId));
}

/**
 * Retrieves the validation votes object for a given pub.
 * @param {string|number} pubId - Unique pub ID
 * @returns {Object<string, string>} Map of voterId -> 'approve'|'reject'
 */
function getClaimVotes(pubId) {
  return claimVotes[String(pubId)] || {};
}

/**
 * Retrieves proof photo metadata for a given claimed pub.
 * @param {string|number} pubId - Unique pub ID
 * @returns {Object|null} Proof metadata or null when absent
 */
function getClaimProof(pubId) {
  return claimProofs[String(pubId)] || null;
}

/* ==========================================================================
   8. Peer Validation & Consensus Logic
   ========================================================================== */

/**
 * @typedef {Object} VoteSummary
 * @property {Player[]} approvals - Array of players who voted 'approve'
 * @property {Player[]} rejections - Array of players who voted 'reject'
 * @property {Player[]} pending - Array of eligible players who haven't voted yet
 * @property {number} eligibleVotersCount - Total count of voters (excluding the claimant)
 * @property {number} requiredRejections - Rejections needed to auto-cancel (equals eligible voters)
 */

/**
 * Summarizes the voting status for a claimed pub.
 * @param {string|number} pubId - Unique pub ID
 * @returns {VoteSummary} Aggregated vote summary
 */
function getVoteSummary(pubId) {
  const claimedBy = getClaimPlayer(pubId);
  const votes = getClaimVotes(pubId);
  const eligibleVoters = PLAYERS.filter(player => !claimedBy || player.id !== claimedBy.id);
  const approvals = eligibleVoters.filter(player => votes[player.id] === "approve");
  const rejections = eligibleVoters.filter(player => votes[player.id] === "reject");
  const pending = eligibleVoters.filter(player => !votes[player.id]);

  return {
    approvals,
    rejections,
    pending,
    eligibleVotersCount: eligibleVoters.length,
    requiredRejections: eligibleVoters.length
  };
}

/**
 * Formats a list of players into a human-readable comma/and string (e.g. "Daniel e Stefano").
 * @param {Player[]} players - List of player objects
 * @returns {string} Formatted string
 */
function playerNamesText(players) {
  const names = players.map(player => player.name);
  if (!names.length) return "";
  if (names.length === 1) return names[0];
  return names.slice(0, -1).join(", ") + " e " + names[names.length - 1];
}

/**
 * Determines whether a pub claim is fully validated.
 * A visit is validated ONLY when ALL other eligible players have approved it.
 * @param {string|number} pubId - Unique pub ID
 * @returns {boolean} True if all peer approvals are present
 */
function isClaimValidated(pubId) {
  const summary = getVoteSummary(pubId);
  return summary.eligibleVotersCount > 0 && summary.approvals.length === summary.eligibleVotersCount;
}

/**
 * Calculates how many additional peer approvals are required for full validation.
 * @param {string|number} pubId - Unique pub ID
 * @returns {number} Number of remaining approvals needed
 */
function approvalsNeeded(pubId) {
  const s = getVoteSummary(pubId);
  return Math.max(0, (s.eligibleVotersCount || 0) - (s.approvals ? s.approvals.length : 0));
}

/**
 * Checks whether a claim should be automatically canceled due to unanimous peer rejection.
 * @param {string|number} pubId - Unique pub ID
 * @returns {boolean} True if all opponents rejected the claim
 */
function shouldCancelClaim(pubId) {
  const summary = getVoteSummary(pubId);
  return summary.requiredRejections > 0 && summary.rejections.length >= summary.requiredRejections;
}

/**
 * Cleans orphaned claims and votes from local memory if pubs or players no longer exist.
 */
function cleanClaims() {
  const validPubIds = new Set(pubs.map(pub => String(pub.id)));
  claims = Object.fromEntries(
    Object.entries(claims).filter(([pubId, playerId]) => validPubIds.has(pubId) && PLAYER_BY_ID.has(playerId))
  );
  claimVotes = Object.fromEntries(
    Object.entries(claimVotes)
      .filter(([pubId]) => validPubIds.has(pubId) && claims[pubId])
      .map(([pubId, votes]) => [
        pubId,
        Object.fromEntries(
          Object.entries(votes).filter(([playerId, vote]) => PLAYER_BY_ID.has(playerId) && ["approve", "reject"].includes(vote))
        )
      ])
  );
  claimProofs = Object.fromEntries(
    Object.entries(claimProofs).filter(([pubId, proof]) => {
      const proofPlayerId = proof && proof.playerId ? proof.playerId : claims[pubId];
      return validPubIds.has(pubId) && claims[pubId] && PLAYER_BY_ID.has(proofPlayerId);
    })
  );
  saveClaims();
  saveClaimVotes();
  saveClaimProofs();
}

/* ==========================================================================
   9. Score Calculation & UI Controls Rendering
   ========================================================================== */

/**
 * Generates CSS custom property inline strings for player colors.
 * @param {Player} player - Player object
 * @returns {string} Inline style declaration
 */
function playerStyleVars(player) {
  return "--player-color: " + escapeAttr(player.color) + "; --player-dark: " + escapeAttr(player.dark) + ";";
}

/**
 * Generates CSS custom property inline strings for claim accents.
 * @param {Player} player - Player object
 * @returns {string} Inline style declaration
 */
function claimStyleVars(player) {
  return "--claim-color: " + escapeAttr(player.color) + ";";
}

/**
 * Calculates a player's official score (count of fully validated pub visits).
 * @param {string} playerId - Player ID
 * @returns {number} Score count
 */
function getScore(playerId) {
  return Object.entries(claims)
    .filter(([pubId, claimedBy]) => claimedBy === playerId && isClaimValidated(pubId))
    .length;
}

/**
 * Renders the top player picker tab buttons with live scores.
 */
function renderPlayerPicker() {
  els.playerPicker.innerHTML = PLAYERS
    .map(player => {
      const isActive = player.id === activePlayerId;
      return [
        '<button class="player-tab' + (isActive ? " is-active" : "") + '"',
        ' type="button"',
        ' data-player-id="' + escapeAttr(player.id) + '"',
        ' style="' + playerStyleVars(player) + '">',
        '<strong>' + escapeHTML(player.name) + '</strong>',
        '<span>' + getScore(player.id) + ' validati</span>',
        '</button>'
      ].join("");
    })
    .join("");
}

/**
 * Renders the filter tab buttons with item counters.
 */
function renderFilterTabs() {
  els.filterTabs.innerHTML = FILTERS
    .map(filter => {
      const isActive = filter.id === activeFilter;
      return [
        '<button class="filter-tab' + (isActive ? " is-active" : "") + '"',
        ' type="button"',
        ' data-filter-id="' + escapeAttr(filter.id) + '"',
        ' aria-pressed="' + (isActive ? "true" : "false") + '">',
        '<span>' + escapeHTML(filter.label) + '</span>',
        '<span class="filter-count">' + getFilterCount(filter.id) + '</span>',
        '</button>'
      ].join("");
    })
    .join("");
}

/**
 * Updates all sidebar control components (player picker, filter tabs, result counter).
 */
function updateSidebarControls() {
  renderPlayerPicker();
  renderFilterTabs();
  updateResultSummary();
}

/**
 * Computes the number of pubs matching a specific filter ID.
 * @param {string} filterId - Filter identifier
 * @returns {number} Matching pub count
 */
function getFilterCount(filterId) {
  return pubs.filter(pub => pubMatchesFilter(pub, filterId)).length;
}

/* ==========================================================================
   10. Search & Filter Matching Logic
   ========================================================================== */

/**
 * Evaluates whether a given pub satisfies the criteria of an active category filter.
 * @param {Object} pub - Pub object
 * @param {string} filterId - Filter identifier ('free'|'pending'|'validated'|'mine'|'all')
 * @returns {boolean} True if matching
 */
function pubMatchesFilter(pub, filterId) {
  const claimedBy = getClaimPlayer(pub.id);

  if (filterId === "free") return !claimedBy;
  if (filterId === "pending") return Boolean(claimedBy) && !isClaimValidated(pub.id);
  if (filterId === "validated") return Boolean(claimedBy) && isClaimValidated(pub.id);
  if (filterId === "mine") return Boolean(claimedBy) && claimedBy.id === activePlayerId;
  return true;
}

/**
 * Retrieves the normalized lowercase search term entered by the user.
 * @returns {string} Search query
 */
function getSearchQuery() {
  return els.searchInput.value.trim().toLowerCase();
}

/**
 * Performs case-insensitive matching across all textual properties of a pub.
 * @param {Object} pub - Pub object
 * @param {string} query - Lowercase search term
 * @returns {boolean} True if query matches any pub field
 */
function pubMatchesSearch(pub, query) {
  if (!query) return true;

  const haystack = [
    pub.name,
    pub.slug,
    pub.street,
    pub.locality,
    pub.region,
    pub.postcode,
    pub.telephone,
    pub.fullAddress
  ].join(" ").toLowerCase();

  return haystack.includes(query);
}

/**
 * Updates the search result counter and enables/disables navigation action buttons.
 */
function updateResultSummary() {
  const noun = filteredPubs.length === 1 ? "risultato" : "risultati";
  els.resultSummary.textContent = filteredPubs.length + " " + noun;
  els.clearBtn.disabled = !getSearchQuery() && activeFilter === "all";
  els.fitBtn.disabled = isLoadingPubs || !pubs.length;
  els.nearMeBtn.disabled = isLocating || isLoadingPubs || !pubs.length;
  els.refreshDataBtn.disabled = isLoadingPubs;
}

/**
 * Sets the active category filter, saves to localStorage, and refreshes the pub list.
 * @param {string} filterId - Target filter identifier
 * @param {Object} [options={}] - Options object (e.g. { fit: false })
 */
function setActiveFilter(filterId, options = {}) {
  if (!FILTER_BY_ID.has(filterId)) return;
  activeFilter = filterId;
  saveActiveFilter();
  filterPubs(options);
}

/**
 * Sets the active player, updates styling, and refreshes the view.
 * @param {string} playerId - Target player ID ('daniel' | 'stefano' | 'nicola')
 */
function setActivePlayer(playerId) {
  if (!PLAYER_BY_ID.has(playerId)) return;
  activePlayerId = playerId;
  saveActivePlayerId();
  renderPlayerPicker();
  map.closePopup();
  filterPubs({ fit: false });
  setStatus("Giocatore attivo: " + getActivePlayer().name + ".", "good");
  showToast(`Giocatore attivo: ${getActivePlayer().name}`, "good", "👤");
  notifyNewPeerClaimProofs(proofNotificationRowsFromCache());
}

/**
 * Handles player selection, prompting for PIN if profile is secured.
 * @param {string} playerId - Target player ID
 */
function selectPlayer(playerId) {
  if (!PLAYER_BY_ID.has(playerId)) return;
  if (playerId === activePlayerId) return;

  if (isPlayerPinLocked(playerId)) {
    promptPlayerPin(playerId, valid => {
      if (valid) {
        setActivePlayer(playerId);
      } else {
        showToast("PIN errato. Accesso al profilo negato.", "bad", "🔒");
      }
    });
  } else {
    setActivePlayer(playerId);
  }
}

/* ==========================================================================
   11. Map Marker Styling & Game Actions
   ========================================================================== */

/**
 * Computes Leaflet circle marker style options based on pub claim status.
 * @param {Object} pub - Pub object
 * @returns {L.CircleMarkerOptions} Circle marker styling configuration
 */
function markerStyleFor(pub) {
  const player = getClaimPlayer(pub.id);
  if (!player) return freeMarkerStyle;
  return {
    radius: 8,
    color: "#ffffff",
    weight: 3,
    opacity: 1,
    fillColor: player.color,
    fillOpacity: 1,
    className: "pub-marker pub-marker-claimed"
  };
}

/**
 * Formats a byte count into a compact Italian file-size string.
 * @param {number} bytes - File size in bytes
 * @returns {string} Formatted size
 */
function formatFileSize(bytes) {
  if (!Number.isFinite(bytes)) return "";
  if (bytes < 1024 * 1024) return Math.ceil(bytes / 1024) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1).replace(".", ",") + " MB";
}

/**
 * Validates an uploaded proof photo file before it is sent to Supabase Storage.
 * @param {File|null} file - Browser File object
 * @returns {string} Empty string when valid, otherwise user-facing error text
 */
function validateProofPhotoFile(file) {
  if (!file) return "Carica una foto come prova della visita prima di mettere la spunta.";
  const extension = String(file.name || "").split(".").pop().toLowerCase();
  const hasImageMime = Boolean(file.type && file.type.startsWith("image/"));
  const hasImageExtension = ["jpg", "jpeg", "png", "webp", "gif", "heic", "heif"].includes(extension);
  if (!hasImageMime && !hasImageExtension) return "Il file prova deve essere un'immagine.";
  if (file.size > PROOF_PHOTO_MAX_BYTES) {
    return "La foto è troppo grande: massimo " + formatFileSize(PROOF_PHOTO_MAX_BYTES) + ".";
  }
  return "";
}

/**
 * Sanitizes a storage path segment for predictable Supabase object names.
 * @param {string|number} value - Raw path segment
 * @returns {string} Safe path segment
 */
function sanitizeStoragePathSegment(value) {
  const cleaned = String(value || "item")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return cleaned || "item";
}

/**
 * Derives a safe file extension from browser file metadata.
 * @param {File} file - Browser File object
 * @returns {string} File extension without dot
 */
function proofFileExtension(file) {
  const nameExt = String(file.name || "").split(".").pop().toLowerCase();
  if (["jpg", "jpeg", "png", "webp", "gif", "heic", "heif"].includes(nameExt)) return nameExt;
  if (file.type === "image/png") return "png";
  if (file.type === "image/webp") return "webp";
  if (file.type === "image/gif") return "gif";
  if (file.type === "image/heic") return "heic";
  if (file.type === "image/heif") return "heif";
  return "jpg";
}

/**
 * Builds the Supabase Storage object path for a visit proof photo.
 * @param {string|number} pubId - Pub ID
 * @param {string} playerId - Player ID
 * @param {File} file - Browser File object
 * @returns {string} Storage object path
 */
function proofPhotoStoragePath(pubId, playerId, file) {
  const randomId = window.crypto && window.crypto.randomUUID
    ? window.crypto.randomUUID()
    : Math.random().toString(36).slice(2);
  const pubSegment = sanitizeStoragePathSegment(pubId);
  return [
    sanitizeStoragePathSegment(playerId),
    pubSegment,
    Date.now() + "-" + randomId + "." + proofFileExtension(file)
  ].join("/");
}

/**
 * Uploads a visit proof photo to Supabase Storage and returns public metadata.
 * @param {string|number} pubId - Pub ID
 * @param {string} playerId - Player ID
 * @param {File} file - Browser File object
 * @returns {Promise<Object>} Uploaded proof metadata
 */
async function uploadProofPhoto(pubId, playerId, file) {
  const validationError = validateProofPhotoFile(file);
  if (validationError) throw new Error(validationError);

  const client = getCloudClient();
  if (!client) throw new Error("Supabase non è configurato: non posso salvare la foto prova.");

  const photoPath = proofPhotoStoragePath(pubId, playerId, file);
  const { data, error } = await client.storage
    .from(CLOUD_PROOF_PHOTO_BUCKET)
    .upload(photoPath, file, {
      cacheControl: "31536000",
      contentType: file.type || "image/jpeg",
      upsert: false
    });

  if (error) {
    throw new Error(error.message || "Upload foto non riuscito.");
  }

  const storedPath = data && data.path ? data.path : photoPath;
  const publicResult = client.storage.from(CLOUD_PROOF_PHOTO_BUCKET).getPublicUrl(storedPath);
  const publicUrl = publicResult && publicResult.data ? publicResult.data.publicUrl : "";

  return {
    photoPath: storedPath,
    photoUrl: publicUrl,
    uploadedAt: new Date().toISOString()
  };
}

/**
 * Deletes an uploaded proof photo from Supabase Storage.
 * @param {string} photoPath - Storage object path
 * @returns {Promise<boolean>} True if deletion succeeded or no path was provided
 */
async function deleteProofPhoto(photoPath) {
  if (!photoPath) return true;
  const client = getCloudClient();
  if (!client) return false;

  try {
    const { error } = await client.storage.from(CLOUD_PROOF_PHOTO_BUCKET).remove([photoPath]);
    if (error) {
      console.warn("Proof photo could not be deleted", error);
      return false;
    }
    return true;
  } catch (error) {
    console.warn("Proof photo deletion failed", error);
    return false;
  }
}

/**
 * Claims a pub visit for a given player with GPS proximity geofencing.
 * @param {string|number} pubId - Unique ID of the pub
 * @param {string} playerId - Player ID making the claim
 * @param {boolean} [bypassGeofence=false] - Whether manual confirmation was already granted
 * @param {File|null} [proofFile=null] - Photo file proving the visit
 * @param {HTMLButtonElement|null} [actionButton=null] - Button that triggered the claim
 */
async function claimPub(pubId, playerId, bypassGeofence = false, proofFile = null, actionButton = null) {
  const key = String(pubId);
  const pub = pubs.find(item => item.id === key);
  const player = getPlayer(playerId);
  if (!pub || !player) return;

  const existingPlayer = getClaimPlayer(key);
  if (existingPlayer && existingPlayer.id !== player.id) {
    setStatus(pub.name + " è già stato visitato da " + existingPlayer.name + ".", "bad");
    focusPub(key);
    return;
  }

  if (existingPlayer && existingPlayer.id === player.id) {
    setStatus(pub.name + " è già segnato per " + player.name + ".", "good");
    focusPub(key);
    return;
  }

  const proofValidationError = validateProofPhotoFile(proofFile);
  if (proofValidationError) {
    setStatus(proofValidationError, "bad");
    showToast(proofValidationError, "bad", "📷");
    focusPub(key);
    return;
  }

  if (!isCloudConfigured()) {
    const message = "Serve Supabase attivo per salvare la foto prova della visita.";
    setStatus(message, "bad");
    showToast(message, "bad", "☁️");
    focusPub(key);
    return;
  }

  if (!proofPhotoCloudReady) {
    const message = "Esegui prima la migrazione Supabase per abilitare le foto prova.";
    setStatus(message, "bad");
    showToast(message, "bad", "🛠️");
    focusPub(key);
    return;
  }

  // Physical Presence Verification (Geofencing at 200m)
  if (!bypassGeofence && lastUserCoords) {
    const distance = distanceFromUser(pub);
    if (Number.isFinite(distance) && distance > GEOFENCE_RADIUS_METERS) {
      pendingConfirmCallback = () => {
        closeModal(els.confirmModal);
        claimPub(pubId, playerId, true, proofFile, actionButton);
      };
      els.confirmModalText.innerHTML = `Ti trovi a <strong>${formatDistance(distance)}</strong> da <em>${escapeHTML(pub.name)}</em> (oltre il raggio GPS di ${GEOFENCE_RADIUS_METERS} m).<br><br>Vuoi confermare comunque la spunta manuale?`;
      openModal(els.confirmModal);
      return;
    }
  }

  const originalButtonText = actionButton ? actionButton.textContent : "";
  if (actionButton) {
    actionButton.disabled = true;
    actionButton.textContent = "Carico foto...";
  }

  let proof;
  try {
    proof = await uploadProofPhoto(key, player.id, proofFile);
  } catch (error) {
    console.warn("Proof photo upload failed", error);
    if (actionButton) {
      actionButton.disabled = false;
      actionButton.textContent = originalButtonText || "Metti spunta";
    }
    const message = error && error.message ? error.message : "Non riesco a caricare la foto prova.";
    setStatus(message, "bad");
    showToast(message, "bad", "📷");
    focusPub(key);
    return;
  }

  if (actionButton) actionButton.textContent = "Salvo visita...";

  if (!(await insertCloudClaim(key, player.id, proof))) {
    await loadCloudClaims();
    filterPubs({ fit: false });
    const remotePlayer = getClaimPlayer(key);
    const message = remotePlayer
      ? pub.name + " è già stato visitato da " + remotePlayer.name + "."
      : "Foto caricata, ma la spunta è in coda offline e verrà sincronizzata appena torna la connessione.";
    if (remotePlayer && proof && proof.photoPath) {
      deleteProofPhoto(proof.photoPath);
    }
    if (actionButton) {
      actionButton.disabled = false;
      actionButton.textContent = originalButtonText || "Metti spunta";
    }
    setStatus(message, "bad");
    focusPub(key);
    return;
  }

  claims[key] = player.id;
  claimProofs[key] = {
    playerId: player.id,
    photoPath: proof.photoPath,
    photoUrl: proof.photoUrl,
    uploadedAt: proof.uploadedAt,
    claimedAt: proof.uploadedAt
  };
  delete claimVotes[key];
  saveClaims();
  saveClaimProofs();
  saveClaimVotes();
  markClaimProofNotificationsSeen(player.id, proofTimestampMs(claimProofs[key]) || Date.now());
  filterPubs({ fit: false });
  setStatus(pub.name + " segnato per " + player.name + ". In attesa di validazione.", "good");
  showToast(`Spunta registrata con foto per ${player.name}`, "good", "📷");
  focusPub(key);
}

/**
 * Removes an existing visit claim made by the active player.
 * @param {string|number} pubId - Unique ID of the pub
 */
async function unclaimPub(pubId) {
  const key = String(pubId);
  const pub = pubs.find(item => item.id === key);
  const existingPlayer = getClaimPlayer(key);
  if (!pub || !existingPlayer) return;

  if (existingPlayer.id !== activePlayerId) {
    setStatus("Spunta bloccata: " + pub.name + " è di " + existingPlayer.name + ".", "bad");
    focusPub(key);
    return;
  }

  if (!(await deleteCloudClaim(key, existingPlayer.id))) {
    await loadCloudClaims();
    filterPubs({ fit: false });
    setStatus("Non riesco a rimuovere la spunta dal database condiviso (in coda offline).", "bad");
    focusPub(key);
    return;
  }

  const proof = getClaimProof(key);
  if (proof && proof.photoPath) {
    deleteProofPhoto(proof.photoPath);
  }
  delete claims[key];
  delete claimVotes[key];
  delete claimProofs[key];
  saveClaims();
  saveClaimVotes();
  saveClaimProofs();
  filterPubs({ fit: false });
  setStatus("Spunta rimossa da " + pub.name + ".", "good");
  showToast(`Spunta rimossa da ${pub.name}`, "", "🗑️");
  focusPub(key);
}

/**
 * Casts a peer validation vote ('approve' or 'reject') on another player's visit claim.
 * If all opponents reject the visit, the claim is automatically canceled and deleted.
 * @param {string|number} pubId - Unique pub ID
 * @param {string} voterId - Player ID casting the vote
 * @param {'approve'|'reject'} vote - Vote choice
 */
async function voteOnClaim(pubId, voterId, vote) {
  const key = String(pubId);
  const pub = pubs.find(item => item.id === key);
  const claimedBy = getClaimPlayer(key);
  const voter = getPlayer(voterId);
  if (!pub || !claimedBy || !voter || !["approve", "reject"].includes(vote)) return;

  if (claimedBy.id === voter.id) {
    setStatus("Non puoi validare una visita segnata da te.", "bad");
    focusPub(key);
    return;
  }

  if (!(await upsertCloudVote(key, voter.id, vote))) {
    await loadCloudClaims();
    cleanClaims();
    filterPubs({ fit: false });
    setStatus("Validazione salvata nella coda offline.", "bad");
    focusPub(key);
    return;
  }

  claimVotes[key] = claimVotes[key] || {};
  claimVotes[key][voter.id] = vote;
  saveClaimVotes();

  if (shouldCancelClaim(key)) {
    const proof = getClaimProof(key);
    await deleteCloudClaim(key, claimedBy.id);
    if (proof && proof.photoPath) {
      deleteProofPhoto(proof.photoPath);
    }
    delete claims[key];
    delete claimVotes[key];
    delete claimProofs[key];
    saveClaims();
    saveClaimVotes();
    saveClaimProofs();
    filterPubs({ fit: false });
    setStatus("Visita annullata: " + pub.name + " è stata rifiutata dagli altri giocatori.", "bad");
    showToast(`Visita a ${pub.name} annullata (rifiuto unanime)`, "bad", "❌");
    focusPub(key);
    return;
  }

  filterPubs({ fit: false });
  if (vote === "approve") {
    if (isClaimValidated(key)) {
      setStatus("Visita validata: " + pub.name + ".", "good");
      showToast(`🎉 Visita validata per ${claimedBy.name}!`, "good", "🏆");
    } else {
      setStatus("Validazione registrata da " + voter.name + ".", "good");
      showToast(`Approvazione registrata da ${voter.name}`, "good", "👍");
    }
  } else {
    setStatus("Visita rifiutata da " + voter.name + ".", "bad");
    showToast(`Visita contestata da ${voter.name}`, "bad", "👎");
  }
  focusPub(key);
}


/* ==========================================================================
   12. HTML Popup & Card Component Builders
   ========================================================================== */

/**
 * Builds an upload control for the proof photo required when claiming a pub.
 * @param {Object} pub - Pub object
 * @returns {string} HTML markup
 */
function proofUploadHTML(pub) {
  const inputId = "proof-photo-" + sanitizeStoragePathSegment(pub.id);
  return [
    '<div class="popup-proof-upload">',
    '<label for="' + escapeAttr(inputId) + '">Foto prova visita</label>',
    '<input id="' + escapeAttr(inputId) + '" class="popup-proof-input" type="file"',
    ' accept="image/*" capture="environment"',
    ' data-proof-input data-pub-id="' + escapeAttr(pub.id) + '" />',
    '<div class="popup-proof-hint">Scatta o scegli una foto del pub prima di segnare la visita.</div>',
    '</div>'
  ].join("");
}

/**
 * Builds the proof photo preview shown on claimed pub popups.
 * @param {Object} pub - Pub object
 * @returns {string} HTML markup
 */
function claimProofHTML(pub) {
  const proof = getClaimProof(pub.id);
  if (!proof) return "";

  const uploadedAt = proof.uploadedAt ? new Date(proof.uploadedAt) : null;
  const uploadedText = uploadedAt && Number.isFinite(uploadedAt.getTime())
    ? uploadedAt.toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" })
    : "";
  const image = proof.photoUrl
    ? '<a class="popup-proof-link" href="' + escapeAttr(proof.photoUrl) + '" target="_blank" rel="noopener"><img class="popup-proof-image" src="' + escapeAttr(proof.photoUrl) + '" alt="Foto prova visita per ' + escapeAttr(pub.name) + '" loading="lazy" /></a>'
    : '<div class="popup-proof-missing">Foto salvata nello Storage: ' + escapeHTML(proof.photoPath || "path non disponibile") + '</div>';

  return [
    '<div class="popup-proof-card">',
    '<div class="popup-proof-title">Prova visita caricata</div>',
    image,
    uploadedText ? '<div class="popup-proof-time">Caricata: ' + escapeHTML(uploadedText) + '</div>' : "",
    '</div>'
  ].join("");
}

/**
 * Builds the HTML string describing the peer-validation status badge in map popups.
 * @param {Object} pub - Pub object
 * @returns {string} HTML markup
 */
function validationStateHTML(pub) {
  const summary = getVoteSummary(pub.id);
  const approvals = playerNamesText(summary.approvals);
  const rejections = playerNamesText(summary.rejections);
  const pending = playerNamesText(summary.pending);

  if (isClaimValidated(pub.id)) {
    return [
      '<div class="popup-state claimed" style="' + claimStyleVars(summary.approvals[0]) + '">Validato da ' + escapeHTML(approvals) + '</div>',
      pending ? '<div class="popup-detail">Ancora senza voto: ' + escapeHTML(pending) + '</div>' : ""
    ].join("");
  }

  if (summary.approvals.length) {
    return [
      '<div class="popup-state pending">Parzialmente validato da ' + escapeHTML(approvals) + '</div>',
      pending ? '<div class="popup-detail">Ancora senza voto: ' + escapeHTML(pending) + '</div>' : ""
    ].join("");
  }

  if (summary.rejections.length) {
    return [
      '<div class="popup-state rejected">Contestato da ' + escapeHTML(rejections),
      ' (' + summary.rejections.length + '/' + summary.requiredRejections + ' rifiuti)</div>',
      pending ? '<div class="popup-detail">' + (summary.pending.length === 1 ? "Manca: " : "Mancano: ") + escapeHTML(pending) + '</div>' : ""
    ].join("");
  }

  return '<div class="popup-state pending">In attesa di ' + escapeHTML(pending || "validazione") + '</div>';
}

/**
 * Builds the HTML action buttons (Approve / Reject / Unclaim) inside map popups.
 * @param {Object} pub - Pub object
 * @param {Player} activePlayer - Currently active player
 * @param {Player} claimedBy - Player who claimed the pub
 * @returns {string} HTML markup
 */
function voteControlsHTML(pub, activePlayer, claimedBy) {
  if (activePlayer.id === claimedBy.id) {
    return [
      '<button class="popup-action secondary" type="button" data-game-action="unclaim"',
      ' data-pub-id="' + escapeAttr(pub.id) + '">Togli spunta</button>'
    ].join("");
  }

  const currentVote = getClaimVotes(pub.id)[activePlayer.id] || "";
  return [
    '<div class="popup-vote-actions">',
    '<button class="popup-action" type="button" data-game-action="approve"',
    ' data-pub-id="' + escapeAttr(pub.id) + '"',
    ' data-player-id="' + escapeAttr(activePlayer.id) + '"',
    ' style="' + playerStyleVars(activePlayer) + '">',
    currentVote === "approve" ? "Validato da te" : "Valida visita",
    '</button>',
    '<button class="popup-action secondary" type="button" data-game-action="reject"',
    ' data-pub-id="' + escapeAttr(pub.id) + '"',
    ' data-player-id="' + escapeAttr(activePlayer.id) + '">',
    currentVote === "reject" ? "Rifiutato da te" : "Rifiuta",
    '</button>',
    '</div>'
  ].join("");
}

/**
 * Builds the full interactive game container for a map popup.
 * @param {Object} pub - Pub object
 * @returns {string} HTML markup
 */
function claimControlsHTML(pub) {
  const activePlayer = getActivePlayer();
  const claimedBy = getClaimPlayer(pub.id);

  if (!claimedBy) {
    return [
      '<div class="popup-game">',
      '<div class="popup-state">Pub libero</div>',
      proofUploadHTML(pub),
      '<button class="popup-action" type="button" data-game-action="claim"',
      ' data-pub-id="' + escapeAttr(pub.id) + '"',
      ' data-player-id="' + escapeAttr(activePlayer.id) + '"',
      ' style="' + playerStyleVars(activePlayer) + '">',
      'Metti spunta con foto per ' + escapeHTML(activePlayer.name),
      '</button>',
      '</div>'
    ].join("");
  }

  return [
    '<div class="popup-game">',
    '<div class="popup-state claimed" style="' + claimStyleVars(claimedBy) + '">',
    'Visitato da ' + escapeHTML(claimedBy.name),
    '</div>',
    claimProofHTML(pub),
    validationStateHTML(pub),
    voteControlsHTML(pub, activePlayer, claimedBy),
    (isClaimValidated(pub.id) ? '' : ('<div class="popup-detail">Serve l\'approvazione di ' + approvalsNeeded(pub.id) + ' giocatori per validare.</div>')),
    '</div>'
  ].join("");
}

/**
 * Generates the full HTML markup for a Leaflet map marker popup.
 * @param {Object} pub - Pub object
 * @returns {string} HTML markup
 */
function popupHTML(pub) {
  const address = pub.fullAddress || [pub.street, pub.locality, pub.region, pub.postcode].filter(Boolean).join(", ");
  const phone = pub.telephone ? '<div class="popup-phone">' + escapeHTML(pub.telephone) + '</div>' : "";
  const link = pub.url
    ? '<a class="popup-link" href="' + escapeAttr(pub.url) + '" target="_blank" rel="noopener">Apri pagina pub</a>'
    : "";

  return [
    '<div class="popup-title">' + escapeHTML(pub.name) + '</div>',
    '<div class="popup-address">' + escapeHTML(address) + '</div>',
    distanceHTML(pub, "popup-distance"),
    phone,
    link,
    claimControlsHTML(pub)
  ].join("");
}

/**
 * Builds the status pill HTML for a pub card in the sidebar.
 * @param {Object} pub - Pub object
 * @param {Player|null} claimedBy - Claimant player or null
 * @returns {string} HTML markup
 */
function resultStateHTML(pub, claimedBy) {
  if (!claimedBy) return '<div class="card-state">Libero</div>';

  const summary = getVoteSummary(pub.id);
  const total = summary.eligibleVotersCount || summary.requiredRejections || 0;

  if (isClaimValidated(pub.id)) {
    return '<div class="card-state claimed" style="' + claimStyleVars(claimedBy) + '">Validato</div>';
  }

  if (summary.approvals.length) {
    return '<div class="card-state partial" style="' + claimStyleVars(claimedBy) + '">Parziale ' + summary.approvals.length + '/' + total + '</div>';
  }

  if (summary.rejections.length) {
    return '<div class="card-state rejected">Contestato ' + summary.rejections.length + '/' + total + '</div>';
  }

  return '<div class="card-state pending">Attesa 0/' + total + '</div>';
}

/**
 * Builds the textual subtitle description for a claimed pub card in the sidebar.
 * @param {Object} pub - Pub object
 * @param {Player} claimedBy - Claimant player
 * @returns {string} HTML markup
 */
function resultOwnerHTML(pub, claimedBy) {
  const summary = getVoteSummary(pub.id);
  const pending = playerNamesText(summary.pending);
  const approvals = playerNamesText(summary.approvals);
  const rejections = playerNamesText(summary.rejections);
  let text = "Segnato da " + claimedBy.name;

  if (isClaimValidated(pub.id)) {
    text = "Validato per " + claimedBy.name + (approvals ? " da " + approvals : "");
  } else if (summary.approvals.length) {
    const needed = approvalsNeeded(pub.id);
    text = "Parzialmente validato da " + approvals + " per " + claimedBy.name;
    if (needed > 0) text += ". Mancano " + needed + (needed === 1 ? " approvazione" : " approvazioni");
  } else if (summary.rejections.length) {
    text = "Contestato da " + rejections + " per " + claimedBy.name;
  }

  if (pending) {
    text += ". " + (summary.pending.length === 1 ? "Manca " : "Mancano ") + pending;
  }

  return '<div class="card-owner" style="' + claimStyleVars(claimedBy) + '">' + escapeHTML(text) + '</div>';
}

/**
 * Builds a compact proof photo indicator for result cards.
 * @param {Object} pub - Pub object
 * @returns {string} HTML markup
 */
function resultProofHTML(pub) {
  const proof = getClaimProof(pub.id);
  if (!proof) return "";
  return '<div class="card-proof">📷 Prova foto caricata</div>';
}

/* ==========================================================================
   13. JDW WordPress REST API Ingestion & Deduplication
   ========================================================================== */

/**
 * Constructs the paginated API URL for the Wetherspoon WordPress REST endpoint.
 * @param {number} page - Page number (1-indexed)
 * @returns {string} URL string
 */
function apiURL(page) {
  const url = new URL(PUBS_API_URL);
  url.searchParams.set("per_page", String(PUBS_API_PAGE_SIZE));
  url.searchParams.set("page", String(page));
  url.searchParams.set("_fields", PUBS_API_FIELDS);
  url.searchParams.set("orderby", "id");
  url.searchParams.set("order", "asc");
  return url.toString();
}

/**
 * Fetches a single page of pub records from the WordPress REST API.
 * @param {number} page - Page number to fetch
 * @returns {Promise<{data: Array<Object>, totalPages: number}>} Response data and total pages header
 */
async function fetchAPIPubsPage(page) {
  const response = await fetch(apiURL(page), { cache: "no-store" });
  if (!response.ok) throw new Error("HTTP " + response.status);

  const data = await response.json();
  if (!Array.isArray(data)) throw new Error("Risposta API non valida");

  return {
    data,
    totalPages: Number(response.headers.get("X-WP-TotalPages") || "1")
  };
}

/**
 * Converts a raw WordPress REST API pub item into the normalized application format.
 * @param {Object} apiPub - Raw WordPress post JSON object
 * @returns {Object} Normalized pub object with latitude, longitude, and address strings
 */
function normalizeAPIPub(apiPub) {
  const acf = apiPub.acf || {};
  const stableId = acf.jdw_pub_id ? "jdw-" + acf.jdw_pub_id : "wp-" + apiPub.id;
  const name = apiPub.title && apiPub.title.rendered ? htmlToText(apiPub.title.rendered) : "Pub senza nome";
  const street = acf.address_line_1 || acf.full_address || "";
  const locality = acf.towncity || "";
  const region = acf.county || acf.country || "";

  return {
    id: stableId,
    wpId: apiPub.id,
    slug: apiPub.slug || "",
    name,
    lat: Number(acf.latitude),
    lng: Number(acf.longitude),
    street,
    locality,
    region,
    postcode: acf.postcode || "",
    telephone: acf.phone_number || "",
    url: apiPub.link || "",
    fullAddress: acf.full_address || [street, locality, region, acf.postcode].filter(Boolean).join(", ")
  };
}

/**
 * Checks whether a pub slug is an auto-incremented duplicate copy (e.g. 'moon-and-spoon-2').
 * @param {Object} pub - Pub object
 * @returns {boolean} True if slug ends with -<digits>
 */
function isCopySlug(pub) {
  return /-\d+$/.test(pub.slug || "");
}

/**
 * Selects the preferred canonical pub between two duplicates.
 * @param {Object} existingPub - Previously registered pub
 * @param {Object} candidatePub - Newly encountered pub with same ID
 * @returns {Object} Preferred pub object
 */
function preferPub(existingPub, candidatePub) {
  if (isCopySlug(existingPub) && !isCopySlug(candidatePub)) return candidatePub;
  return existingPub;
}

/**
 * Deduplicates pubs sharing the same internal jdw_pub_id.
 * @param {Array<Object>} pubsToDedupe - Raw normalized list of pubs
 * @returns {Array<Object>} Unique list of pubs
 */
function dedupePubs(pubsToDedupe) {
  const byId = new Map();
  pubsToDedupe.forEach(pub => {
    const existingPub = byId.get(pub.id);
    byId.set(pub.id, existingPub ? preferPub(existingPub, pub) : pub);
  });
  return Array.from(byId.values());
}

/**
 * Reads cached pub data from browser localStorage.
 * @param {Object} [options={}] - Options (e.g. { allowStale: true })
 * @returns {{pubs: Array<Object>, duplicateCount: number, savedAt: number}|null} Cached payload or null
 */
function readPubsCache(options = {}) {
  try {
    const cache = JSON.parse(localStorage.getItem(PUBS_CACHE_STORAGE_KEY) || "null");
    if (!cache || typeof cache !== "object" || !Array.isArray(cache.pubs) || !Number.isFinite(cache.savedAt)) {
      return null;
    }

    if (!options.allowStale && Date.now() - cache.savedAt > PUBS_CACHE_TTL_MS) {
      return null;
    }

    const cachedPubs = cache.pubs.filter(pub => (
      pub
      && typeof pub.id === "string"
      && typeof pub.name === "string"
      && Number.isFinite(pub.lat)
      && Number.isFinite(pub.lng)
    ));

    if (!cachedPubs.length) return null;

    return {
      pubs: cachedPubs,
      duplicateCount: Number(cache.duplicateCount || 0),
      savedAt: cache.savedAt
    };
  } catch (error) {
    console.warn("Could not read local pubs cache", error);
    return null;
  }
}

/**
 * Saves fetched pub payload into browser localStorage.
 * @param {Object} payload - Serialized cache object
 */
function savePubsCache(payload) {
  try {
    localStorage.setItem(PUBS_CACHE_STORAGE_KEY, JSON.stringify(payload));
  } catch (error) {
    console.warn("Could not save local pubs cache", error);
  }
}

/**
 * Formats elapsed time since cache was saved into human-readable Italian string.
 * @param {number} savedAt - Timestamp in milliseconds
 * @returns {string} Relative age string (e.g. "aggiornata 5 min fa")
 */
function formatCacheAge(savedAt) {
  const ageMs = Math.max(Date.now() - savedAt, 0);
  const minutes = Math.round(ageMs / 60000);
  if (minutes < 1) return "aggiornata ora";
  if (minutes < 60) return "aggiornata " + minutes + " min fa";

  const hours = Math.round(minutes / 60);
  if (hours < 24) return "aggiornata " + hours + " h fa";

  const days = Math.round(hours / 24);
  return "aggiornata " + days + " g fa";
}

/**
 * Fetches all pages of pubs from the live WordPress REST API in parallel.
 * @returns {Promise<{pubs: Array<Object>, duplicateCount: number, savedAt: number}>} Payload
 */
async function fetchPubsFromAPI() {
  const firstPage = await fetchAPIPubsPage(1);
  const totalPages = Math.max(firstPage.totalPages, 1);
  const remainingPages = [];

  for (let page = 2; page <= totalPages; page += 1) {
    remainingPages.push(fetchAPIPubsPage(page));
  }

  const remainingResults = await Promise.all(remainingPages);
  const data = [firstPage, ...remainingResults].flatMap(result => result.data);

  if (!data.length) throw new Error("API without pubs");

  const normalizedPubs = data
    .map(normalizeAPIPub)
    .filter(pub => Number.isFinite(pub.lat) && Number.isFinite(pub.lng));
  const dedupedPubs = dedupePubs(normalizedPubs);

  return {
    pubs: dedupedPubs,
    duplicateCount: normalizedPubs.length - dedupedPubs.length,
    savedAt: Date.now()
  };
}

/**
 * Updates loading state and UI buttons during pub data fetching.
 * @param {boolean} value - True if loading
 */
function setPubsLoading(value) {
  isLoadingPubs = value;
  els.refreshDataBtn.textContent = value ? "Aggiorno..." : "Aggiorna dati";
  updateResultSummary();
}

/**
 * Orchestrates pub loading from cache or live API, synchronizes claims with Supabase,
 * and updates map markers and results.
 * @param {Object} [options={}] - Options (e.g. { forceRefresh: true })
 */
async function loadPubsFromAPI(options = {}) {
  const forceRefresh = options.forceRefresh === true;
  let loadedFromCache = false;
  let loadedFromStaleCache = false;

  try {
    setPubsLoading(true);
    setStatus(forceRefresh ? "Aggiornamento dati pub Wetherspoon..." : "Caricamento dati pub Wetherspoon...", "");

    let pubPayload = forceRefresh ? null : readPubsCache();
    loadedFromCache = Boolean(pubPayload);

    if (!pubPayload) {
      try {
        pubPayload = await fetchPubsFromAPI();
        savePubsCache(pubPayload);
      } catch (error) {
        const staleCache = readPubsCache({ allowStale: true });
        if (!staleCache) throw error;

        console.warn("API unreachable, falling back to stale cache", error);
        pubPayload = staleCache;
        loadedFromCache = true;
        loadedFromStaleCache = true;
      }
    }

    pubs = pubPayload.pubs;
    const cloudLoaded = await loadCloudClaims();
    cleanClaims();
    setupSupabaseRealtime();
    processOfflineSyncQueue();

    const details = [];
    details.push(
      loadedFromCache
        ? (loadedFromStaleCache ? "cache locale non aggiornata" : "cache locale") + ", " + formatCacheAge(pubPayload.savedAt)
        : "dati live"
    );
    if (pubPayload.duplicateCount) details.push(pubPayload.duplicateCount + " duplicati esclusi");
    if (cloudLoaded) details.push("database condiviso attivo");
    if (cloudLoaded && !proofPhotoCloudReady) details.push("foto prova da configurare in Supabase");
    if (isCloudConfigured() && !cloudLoaded) details.push("database condiviso non raggiungibile");
    const detailText = " (" + details.join(", ") + ").";
    setStatus(
      "Dati " + (loadedFromCache ? "caricati" : "aggiornati") + ". " + pubs.length + " pub in gioco" + detailText,
      (cloudLoaded || !isCloudConfigured()) && !loadedFromStaleCache ? "good" : "bad"
    );
    filterPubs({ fit: false });
    scheduleMapRefresh();
    fitToVisible(false);
  } catch (error) {
    console.error(error);
    setStatus("Non riesco a caricare i pub Wetherspoon.", "bad");
    els.results.innerHTML = '<div class="empty">Dati non caricati. Controlla la connessione e riprova.</div>';
  } finally {
    setPubsLoading(false);
  }
}

/* ==========================================================================
   14. Map Layer & Results List View Rendering
   ========================================================================== */

/**
 * Re-renders all Leaflet circle markers on the map for the currently filtered pubs.
 */
function renderMarkers() {
  markersLayer.clearLayers();
  markerById.clear();

  filteredPubs.forEach(pub => {
    const marker = L.circleMarker([pub.lat, pub.lng], markerStyleFor(pub)).bindPopup(() => popupHTML(pub));
    marker.__pubData = pub;
    marker.on("popupopen", () => {
      selectedPubId = pub.id;
      renderResults();
      scrollSelectedResult();
    });
    marker.addTo(markersLayer);
    markerById.set(pub.id, marker);
  });
}

/**
 * Renders the filtered pub cards into the sidebar results container.
 */
function renderResults() {
  updateResultSummary();

  if (!pubs.length) {
    els.results.innerHTML = '<div class="empty">Nessun pub caricato.</div>';
    return;
  }

  if (!filteredPubs.length) {
    els.results.innerHTML = '<div class="empty">Nessun pub trovato.</div>';
    return;
  }

  els.results.innerHTML = filteredPubs
    .slice(0, 500)
    .map(pub => {
      const address = pub.fullAddress || [pub.street, pub.locality, pub.region, pub.postcode].filter(Boolean).join(", ");
      const claimedBy = getClaimPlayer(pub.id);
      const articleClass = [
        "card",
        claimedBy ? "claimed" : "",
        pub.id === selectedPubId ? "is-selected" : ""
      ].filter(Boolean).join(" ");
      const articleStyle = claimedBy ? ' style="' + claimStyleVars(claimedBy) + '"' : "";
      const state = resultStateHTML(pub, claimedBy);
      const locality = [pub.locality, pub.region].filter(Boolean).join(", ");
      const localityLine = [locality, pub.postcode].filter(Boolean).join(" - ");
      const owner = claimedBy ? resultOwnerHTML(pub, claimedBy) : "";
      const proof = claimedBy ? resultProofHTML(pub) : "";
      const distance = distanceHTML(pub, "card-distance");
      return [
        '<article class="' + articleClass + '" data-id="' + escapeAttr(pub.id) + '"' + articleStyle,
        ' role="button" tabindex="0" aria-label="Apri ' + escapeAttr(pub.name) + ' sulla mappa">',
        '<div class="card-top">',
        '<div class="card-title">' + escapeHTML(pub.name) + '</div>',
        state,
        '</div>',
        localityLine ? '<div class="card-locality">' + escapeHTML(localityLine) + '</div>' : "",
        '<div class="card-meta">' + escapeHTML(address) + '</div>',
        distance,
        owner,
        proof,
        '</article>'
      ].join("");
    })
    .join("");

  if (filteredPubs.length > 500) {
    els.results.insertAdjacentHTML("beforeend", '<div class="empty">Mostrati i primi 500 risultati. Usa la ricerca per restringere.</div>');
  }
}

/**
 * Performs a complete view re-render (markers, results list, and sidebar counters).
 */
function render() {
  renderMarkers();
  renderResults();
  updateSidebarControls();
}

/**
 * Filters and sorts pubs according to active search query, category filter, and GPS proximity.
 * @param {Object} [options={}] - Options (e.g. { fit: false })
 */
function filterPubs(options = {}) {
  const query = getSearchQuery();
  filteredPubs = sortPubsByDistance(
    pubs.filter(pub => pubMatchesFilter(pub, activeFilter) && pubMatchesSearch(pub, query))
  );

  render();
  if (options.fit !== false) fitToVisible(false);
}

/**
 * Fits the Leaflet map bounds to envelop all currently visible pubs.
 * @param {boolean} [animate=true] - Whether to animate map zoom
 */
function fitToVisible(animate = true) {
  const pubsToFit = filteredPubs.length ? filteredPubs : pubs;
  if (!pubsToFit.length) return;
  const bounds = L.latLngBounds(pubsToFit.map(pub => [pub.lat, pub.lng]));
  map.fitBounds(bounds, { padding: [40, 40], animate, maxZoom: 14 });
}

/* ==========================================================================
   15. Device GPS Geolocation & Spatial Sorting Engine
   ========================================================================== */

/**
 * Updates UI state during active GPS location acquisition.
 * @param {boolean} value - True if locating
 */
function setLocating(value) {
  isLocating = value;
  els.nearMeBtn.textContent = value ? "Localizzo..." : "Vicino a me";
  updateResultSummary();
}

/**
 * Safely extracts accuracy radius in meters from a GeolocationPosition object.
 * @param {GeolocationPosition} position - Geolocation fix
 * @returns {number} Accuracy in meters or Infinity
 */
function positionAccuracy(position) {
  return Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : Infinity;
}

/**
 * Acquires the user's high-accuracy GPS position using navigator.geolocation.watchPosition.
 * Automatically resolves when accuracy <= 25m or on timeout fallback.
 * @returns {Promise<GeolocationPosition>} Best resolved position
 */
function getCurrentGPSPosition() {
  return new Promise((resolve, reject) => {
    let bestPosition = null;
    let settled = false;
    let timeoutId = null;
    let watchId = null;

    function cleanup() {
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      window.clearTimeout(timeoutId);
    }

    function finish(position) {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(position);
    }

    function fail(error) {
      if (settled) return;
      if (bestPosition && (!error || error.code !== GEOLOCATION_ERROR.PERMISSION_DENIED)) {
        finish(bestPosition);
        return;
      }

      settled = true;
      cleanup();
      reject(error);
    }

    function handlePosition(position) {
      const accuracy = positionAccuracy(position);
      if (!bestPosition || accuracy < positionAccuracy(bestPosition)) {
        bestPosition = position;
      }

      if (Number.isFinite(accuracy)) {
        setStatus("Aggancio GPS in corso, precisione circa " + formatDistance(accuracy) + ".", "");
      } else {
        setStatus("Aggancio GPS in corso...", "");
      }

      if (accuracy <= GPS_DESIRED_ACCURACY_METERS) {
        finish(position);
      }
    }

    const options = {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: GPS_MAX_WAIT_MS
    };

    timeoutId = window.setTimeout(() => {
      fail({ code: GEOLOCATION_ERROR.TIMEOUT });
    }, GPS_MAX_WAIT_MS);
    watchId = navigator.geolocation.watchPosition(handlePosition, fail, options);
  });
}

/**
 * Converts degrees to radians.
 * @param {number} degrees - Angle in degrees
 * @returns {number} Angle in radians
 */
function toRadians(degrees) {
  return degrees * Math.PI / 180;
}

/**
 * Calculates great-circle distance between two geographical points using the Haversine formula.
 * @param {number} fromLat - Starting latitude
 * @param {number} fromLng - Starting longitude
 * @param {number} toLat - Destination latitude
 * @param {number} toLng - Destination longitude
 * @returns {number} Distance in meters
 */
function distanceMeters(fromLat, fromLng, toLat, toLng) {
  const fromRadians = toRadians(fromLat);
  const toRadiansValue = toRadians(toLat);
  const deltaLat = toRadians(toLat - fromLat);
  const deltaLng = toRadians(toLng - fromLng);
  const halfChord = Math.sin(deltaLat / 2) ** 2
    + Math.cos(fromRadians) * Math.cos(toRadiansValue) * Math.sin(deltaLng / 2) ** 2;

  return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(halfChord), Math.sqrt(1 - halfChord));
}

/**
 * Finds the closest pub in the loaded dataset relative to given coordinates.
 * @param {{latitude: number, longitude: number}} coords - Target coordinates
 * @returns {{pub: Object, distanceMeters: number}|null} Nearest pub and distance
 */
function findNearestPub(coords) {
  return pubs.reduce((nearest, pub) => {
    const distance = distanceMeters(coords.latitude, coords.longitude, pub.lat, pub.lng);
    if (!nearest || distance < nearest.distanceMeters) {
      return { pub, distanceMeters: distance };
    }

    return nearest;
  }, null);
}

/**
 * Formats a distance in meters to a localized human-readable string (m or km).
 * @param {number} meters - Distance in meters
 * @returns {string} Formatted distance (e.g. "450 m" or "12,4 km")
 */
function formatDistance(meters) {
  if (meters < 1000) return Math.round(meters) + " m";
  const value = meters / 1000;
  const formatter = new Intl.NumberFormat("it-IT", {
    maximumFractionDigits: value < 10 ? 1 : 0
  });
  return formatter.format(value) + " km";
}

/**
 * Caches the user's latest GPS position for proximity calculations.
 * @param {GeolocationPosition} position - Geolocation fix
 */
function setLastUserPosition(position) {
  lastUserCoords = {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracy: positionAccuracy(position),
    timestamp: position.timestamp || Date.now()
  };
}

/**
 * Calculates distance between a pub and the user's last recorded GPS position.
 * @param {Object} pub - Pub object
 * @returns {number|null} Distance in meters or null if user position is unknown
 */
function distanceFromUser(pub) {
  if (!lastUserCoords) return null;
  return distanceMeters(lastUserCoords.latitude, lastUserCoords.longitude, pub.lat, pub.lng);
}

/**
 * Sorts an array of pubs by ascending distance from the user's GPS position.
 * @param {Array<Object>} pubsToSort - Array of pub objects
 * @returns {Array<Object>} Sorted array
 */
function sortPubsByDistance(pubsToSort) {
  if (!lastUserCoords) return pubsToSort;

  return pubsToSort.slice().sort((firstPub, secondPub) => {
    const firstDistance = distanceFromUser(firstPub);
    const secondDistance = distanceFromUser(secondPub);
    return firstDistance - secondDistance;
  });
}

/**
 * Builds the HTML string displaying the user distance badge.
 * @param {Object} pub - Pub object
 * @param {string} className - CSS class name
 * @returns {string} HTML markup
 */
function distanceHTML(pub, className) {
  const distance = distanceFromUser(pub);
  if (!Number.isFinite(distance)) return "";
  return '<div class="' + className + '">Distanza da te: ' + escapeHTML(formatDistance(distance)) + '</div>';
}

/**
 * Clears search and category filters if necessary to ensure a specific pub is visible.
 * @param {string} pubId - Pub ID
 * @returns {boolean} True if filters were reset
 */
function ensurePubVisible(pubId) {
  if (filteredPubs.some(pub => pub.id === pubId)) return false;

  els.searchInput.value = "";
  activeFilter = "all";
  saveActiveFilter();
  filterPubs({ fit: false });
  return true;
}

/**
 * Renders the user's GPS position marker and accuracy circle on the Leaflet map.
 * @param {GeolocationPosition} position - Geolocation fix
 */
function renderUserLocation(position) {
  const coords = position.coords;
  const latLng = [coords.latitude, coords.longitude];
  const accuracy = Number.isFinite(coords.accuracy) ? Math.max(coords.accuracy, 20) : 40;

  userLocationLayer.clearLayers();
  L.circle(latLng, {
    radius: accuracy,
    color: "#2563eb",
    weight: 1.5,
    opacity: 0.55,
    fillColor: "#2563eb",
    fillOpacity: 0.08
  }).addTo(userLocationLayer);
  L.circleMarker(latLng, {
    radius: 6,
    color: "#ffffff",
    weight: 2,
    fillColor: "#2563eb",
    fillOpacity: 1
  }).addTo(userLocationLayer).bindTooltip("La tua posizione GPS");
}

/**
 * Focuses and animates the map to the nearest pub relative to the user's GPS fix.
 * @param {{pub: Object, distanceMeters: number}} nearest - Nearest pub object
 * @param {GeolocationPosition} position - Geolocation fix
 */
function focusNearestPubFromGPS(nearest, position) {
  const pub = nearest.pub;
  const marker = markerById.get(pub.id);
  const userLatLng = L.latLng(position.coords.latitude, position.coords.longitude);
  const pubLatLng = L.latLng(pub.lat, pub.lng);
  const accuracy = Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : 0;

  selectedPubId = pub.id;
  renderResults();
  scrollSelectedResult();

  if (nearest.distanceMeters <= Math.max(accuracy, 80)) {
    map.setView(pubLatLng, NEARBY_PUB_ZOOM, { animate: true });
  } else {
    const bounds = L.latLngBounds([userLatLng, pubLatLng]);
    bounds.extend(userLatLng.toBounds(Math.max(accuracy, 80)));
    map.fitBounds(bounds, { padding: [48, 48], animate: true, maxZoom: NEARBY_PUB_ZOOM });
  }

  if (marker) marker.openPopup();
}

/**
 * Generates an informative error message when Geolocation API is unavailable in current context.
 * @returns {string} Error text
 */
function geolocationUnavailableMessage() {
  const secureContextHint = window.isSecureContext ? "" : " Apri la pagina da HTTPS o localhost per abilitarlo.";
  return "GPS non disponibile in questo browser." + secureContextHint;
}

/**
 * Maps standard GeolocationPositionError codes to user-facing Italian error messages.
 * @param {GeolocationPositionError} error - Geolocation error
 * @returns {string} Human-readable error message
 */
function geolocationErrorMessage(error) {
  if (error && error.code === GEOLOCATION_ERROR.PERMISSION_DENIED) {
    return "Accesso GPS negato. Consenti la posizione e riprova.";
  }

  if (error && error.code === GEOLOCATION_ERROR.POSITION_UNAVAILABLE) {
    return "Posizione GPS non disponibile. Mostro i risultati visibili.";
  }

  if (error && error.code === GEOLOCATION_ERROR.TIMEOUT) {
    return "GPS troppo lento a rispondere. Mostro i risultati visibili.";
  }

  return "Non riesco a leggere la posizione GPS. Mostro i risultati visibili.";
}

/**
 * Initiates the "Vicino a me" (Near me) GPS centering flow.
 */
async function centerMapFromGPS() {
  if (!pubs.length) return;
  userLocationLayer.clearLayers();

  if (!navigator.geolocation) {
    setStatus(geolocationUnavailableMessage(), "bad");
    fitToVisible();
    return;
  }

  setLocating(true);
  setStatus("Richiedo accesso GPS...", "");

  try {
    const position = await getCurrentGPSPosition();
    setLastUserPosition(position);
    const nearest = findNearestPub(position.coords);
    if (!nearest) {
      setStatus("Nessun pub disponibile per la posizione GPS.", "bad");
      fitToVisible();
      return;
    }

    if (!ensurePubVisible(nearest.pub.id)) {
      filterPubs({ fit: false });
    }
    renderUserLocation(position);
    focusNearestPubFromGPS(nearest, position);
    const accuracy = positionAccuracy(position);
    const accuracyText = Number.isFinite(accuracy) ? ", precisione GPS circa " + formatDistance(accuracy) : "";
    setStatus(
      "Pub più vicino alla tua posizione GPS: "
        + nearest.pub.name
        + " ("
        + formatDistance(nearest.distanceMeters)
        + accuracyText
        + ").",
      "good"
    );
  } catch (error) {
    console.warn("Geolocalizzazione non riuscita", error);
    setStatus(geolocationErrorMessage(error), "bad");
    fitToVisible();
  } finally {
    setLocating(false);
  }
}

/* ==========================================================================
   16. Modals, PIN Security & Achievements Engine
   ========================================================================== */

/**
 * Opens a modal dialog element and prevents body scrolling.
 * @param {HTMLElement} modalEl - Target modal backdrop element
 */
function openModal(modalEl) {
  if (!modalEl) return;
  modalEl.removeAttribute("hidden");
  document.body.style.overflow = "hidden";
}

/**
 * Closes a modal dialog element and restores body scrolling.
 * @param {HTMLElement} modalEl - Target modal backdrop element
 */
function closeModal(modalEl) {
  if (!modalEl) return;
  modalEl.setAttribute("hidden", "");
  document.body.style.overflow = "";
}

/**
 * Checks whether a player profile has a configured security PIN.
 * @param {string} playerId - Player ID
 * @returns {boolean} True if PIN is set
 */
function isPlayerPinLocked(playerId) {
  return Boolean(localStorage.getItem(PIN_STORAGE_PREFIX + playerId));
}

/**
 * Retrieves the stored 4-digit PIN for a player.
 * @param {string} playerId - Player ID
 * @returns {string} 4-digit PIN string or empty
 */
function getPlayerPin(playerId) {
  return localStorage.getItem(PIN_STORAGE_PREFIX + playerId) || "";
}

/**
 * Configures or removes the 4-digit PIN for a player profile.
 * @param {string} playerId - Player ID
 * @param {string} pin - 4-digit PIN
 */
function setPlayerPin(playerId, pin) {
  if (!pin) {
    localStorage.removeItem(PIN_STORAGE_PREFIX + playerId);
  } else {
    localStorage.setItem(PIN_STORAGE_PREFIX + playerId, pin);
  }
}

let targetPinPlayerId = "";

/**
 * Prompts user with the PIN security modal dialog.
 * @param {string} playerId - Target player ID
 * @param {function(boolean): void} callback - Verification callback
 */
function promptPlayerPin(playerId, callback) {
  const pin = getPlayerPin(playerId);
  if (!pin) {
    callback(true);
    return;
  }
  targetPinPlayerId = playerId;
  pendingPinCallback = callback;
  els.pinInputField.value = "";
  els.pinPromptText.textContent = `Inserisci il PIN per sbloccare il profilo di ${getPlayer(playerId).name}:`;
  openModal(els.pinModal);
  setTimeout(() => els.pinInputField.focus(), 150);
}


/**
 * List of unlockable achievements and trophy definitions.
 */
const BADGES = [
  {
    id: "first_pint",
    icon: "🍺",
    title: "Prima Pinta",
    desc: "Valida il tuo primo pub Wetherspoon nel gioco.",
    check: (player, stats) => stats.validatedCount >= 1
  },
  {
    id: "hat_trick",
    icon: "⚡",
    title: "Hat-Trick",
    desc: "Valida almeno 3 pub Wetherspoon.",
    check: (player, stats) => stats.validatedCount >= 3
  },
  {
    id: "ten_club",
    icon: "🔟",
    title: "Doppia Cifra",
    desc: "Valida almeno 10 pub.",
    check: (player, stats) => stats.validatedCount >= 10
  },
  {
    id: "century_club",
    icon: "💯",
    title: "Century Club",
    desc: "Conquista 100 pub validati in tutto il Regno Unito.",
    check: (player, stats) => stats.validatedCount >= 100
  },
  {
    id: "airport_spoon",
    icon: "✈️",
    title: "Airport & Station Spoon",
    desc: "Visita un Wetherspoon in un aeroporto o stazione ferroviaria.",
    check: (player, stats) => {
      return stats.validatedPubs.some(p => {
        const text = `${p.name} ${p.street} ${p.locality}`.toLowerCase();
        return text.includes("airport") || text.includes("station") || text.includes("terminal");
      });
    }
  },
  {
    id: "scotland",
    icon: "🏴󠁧󠁢󠁳󠁣󠁴󠁿",
    title: "Scottish Voyager",
    desc: "Visita almeno 3 pub in Scozia.",
    check: (player, stats) => {
      return stats.validatedPubs.filter(p => (p.region || "").toLowerCase().includes("scotland") || (p.locality || "").toLowerCase().includes("edinburgh") || (p.locality || "").toLowerCase().includes("glasgow")).length >= 3;
    }
  },
  {
    id: "wales",
    icon: "🏴󠁧󠁢󠁷󠁬󠁳󠁿",
    title: "Welsh Dragon",
    desc: "Visita almeno 3 pub in Galles.",
    check: (player, stats) => {
      return stats.validatedPubs.filter(p => (p.region || "").toLowerCase().includes("wales") || (p.locality || "").toLowerCase().includes("cardiff") || (p.locality || "").toLowerCase().includes("swansea")).length >= 3;
    }
  },
  {
    id: "london",
    icon: "🏛️",
    title: "London Master",
    desc: "Visita almeno 5 pub nella Greater London.",
    check: (player, stats) => {
      return stats.validatedPubs.filter(p => (p.region || "").toLowerCase().includes("london") || (p.locality || "").toLowerCase().includes("london")).length >= 5;
    }
  },
  {
    id: "chief_inspector",
    icon: "🧐",
    title: "Ispettore Capo",
    desc: "Valida o vota almeno 5 visite degli altri giocatori.",
    check: (player, stats) => stats.votesCastCount >= 5
  }
];

/**
 * Calculates complete gameplay statistics and breakdown for a player.
 * @param {string} playerId - Player ID
 * @returns {Object} Comprehensive statistics
 */
function calculatePlayerStats(playerId) {
  const validatedPubIds = Object.entries(claims)
    .filter(([pubId, claimedBy]) => claimedBy === playerId && isClaimValidated(pubId))
    .map(([pubId]) => pubId);

  const pendingPubIds = Object.entries(claims)
    .filter(([pubId, claimedBy]) => claimedBy === playerId && !isClaimValidated(pubId))
    .map(([pubId]) => pubId);

  const validatedPubs = pubs.filter(p => validatedPubIds.includes(p.id));
  const pendingPubs = pubs.filter(p => pendingPubIds.includes(p.id));

  let votesCastCount = 0;
  Object.entries(claimVotes).forEach(([pubId, votes]) => {
    if (claims[pubId] && claims[pubId] !== playerId && votes[playerId]) {
      votesCastCount++;
    }
  });

  return {
    playerId,
    validatedCount: validatedPubs.length,
    pendingCount: pendingPubs.length,
    totalClaims: validatedPubs.length + pendingPubs.length,
    validatedPubs,
    pendingPubs,
    votesCastCount
  };
}

/**
 * Renders the Statistics, Leaderboard, Badges and Region breakdown modal.
 */
function renderStatsModal() {
  const allStats = PLAYERS.map(player => ({
    player,
    stats: calculatePlayerStats(player.id)
  })).sort((a, b) => b.stats.validatedCount - a.stats.validatedCount);

  const totalPubs = pubs.length || 850;
  const activeStats = calculatePlayerStats(activePlayerId);
  const activePlayer = getActivePlayer();

  // Leaderboard Tab
  const medals = ["🥇", "🥈", "🥉"];
  const podiumHTML = `
    <div class="podium">
      ${allStats.map((item, idx) => `
        <div class="podium-card" style="--podium-color:${item.player.color};">
          <div class="podium-rank">${medals[idx] || (idx + 1)}</div>
          <div class="podium-name">${escapeHTML(item.player.name)}</div>
          <div class="podium-score">${item.stats.validatedCount}</div>
          <div class="podium-sub">${item.stats.pendingCount} in attesa</div>
        </div>
      `).join("")}
    </div>
    <div class="stats-progress-section">
      <div style="display:flex;justify-content:space-between;font-weight:750;font-size:13px;">
        <span>Progresso Totale Regno Unito</span>
        <span>${((activeStats.validatedCount / totalPubs) * 100).toFixed(1)}% (${activeStats.validatedCount}/${totalPubs})</span>
      </div>
      <div class="progress-bar-wrap">
        ${allStats.map(item => {
          const widthPct = ((item.stats.validatedCount / totalPubs) * 100);
          return `<div class="progress-bar-segment" style="width:${widthPct}%;background:${item.player.color};" title="${item.player.name}: ${item.stats.validatedCount}"></div>`;
        }).join("")}
      </div>
    </div>
  `;
  els.leaderboardTabContent.innerHTML = podiumHTML;

  // Badges Tab
  let unlockedCount = 0;
  const badgesHTML = `
    <div class="badges-grid">
      ${BADGES.map(badge => {
        const isUnlocked = badge.check(activePlayer, activeStats);
        if (isUnlocked) unlockedCount++;
        return `
          <div class="badge-card ${isUnlocked ? "is-unlocked" : "is-locked"}">
            <div class="badge-icon">${badge.icon}</div>
            <div>
              <div class="badge-title">${escapeHTML(badge.title)} ${isUnlocked ? "✓" : "🔒"}</div>
              <div class="badge-desc">${escapeHTML(badge.desc)}</div>
            </div>
          </div>
        `;
      }).join("")}
    </div>
  `;
  els.badgesTabContent.innerHTML = badgesHTML;
  els.unlockedBadgesCount.textContent = `${unlockedCount}/${BADGES.length}`;

  // Regions Tab
  const regionsMap = new Map();
  pubs.forEach(p => {
    const reg = p.region || p.locality || "Altre regioni";
    if (!regionsMap.has(reg)) regionsMap.set(reg, { name: reg, total: 0, validated: 0 });
    const regObj = regionsMap.get(reg);
    regObj.total++;
    if (activeStats.validatedPubs.some(vp => vp.id === p.id)) {
      regObj.validated++;
    }
  });

  const topRegions = Array.from(regionsMap.values())
    .sort((a, b) => b.total - a.total)
    .slice(0, 15);

  const regionsHTML = `
    <div style="display:flex;flex-direction:column;gap:10px;">
      ${topRegions.map(reg => `
        <div style="padding:8px 12px;background:var(--surface);border-radius:var(--radius);border:1px solid var(--line);">
          <div style="display:flex;justify-content:space-between;font-weight:750;font-size:13px;margin-bottom:4px;">
            <span>${escapeHTML(reg.name)}</span>
            <span>${reg.validated} / ${reg.total} visitati</span>
          </div>
          <div style="height:6px;background:var(--line);border-radius:999px;overflow:hidden;">
            <div style="height:100%;background:var(--accent);width:${((reg.validated / reg.total) * 100)}%;"></div>
          </div>
        </div>
      `).join("")}
    </div>
  `;
  els.regionsTabContent.innerHTML = regionsHTML;
}

/* ==========================================================================
   17. Pub Crawl Planner, Export & Share Engine
   ========================================================================== */

/**
 * Calculates optimal walking route between user GPS location and N closest unvisited pubs.
 */
function planPubCrawl() {
  if (!lastUserCoords && !pubs.length) {
    showToast("Attiva prima 'Vicino a me' per pianificare dal tuo punto GPS.", "bad", "📍");
    return;
  }

  const startCoords = lastUserCoords || { latitude: pubs[0].lat, longitude: pubs[0].lng };
  const count = parseInt(els.crawlPubCount.value, 10) || 3;
  const unvisitedOnly = els.crawlUnvisitedOnly.checked;

  let candidates = pubs.slice();
  if (unvisitedOnly) {
    candidates = candidates.filter(p => {
      const claim = getClaimPlayer(p.id);
      return !claim || claim.id !== activePlayerId;
    });
  }

  if (candidates.length === 0) {
    els.crawlResults.innerHTML = '<div class="empty">Nessun pub disponibile con i criteri selezionati.</div>';
    return;
  }

  const stops = [];
  let currentLat = startCoords.latitude;
  let currentLng = startCoords.longitude;
  let remaining = candidates.slice();

  for (let i = 0; i < count && remaining.length > 0; i++) {
    let nearestIdx = -1;
    let nearestDist = Infinity;
    for (let j = 0; j < remaining.length; j++) {
      const dist = distanceMeters(currentLat, currentLng, remaining[j].lat, remaining[j].lng);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearestIdx = j;
      }
    }
    if (nearestIdx >= 0) {
      const chosen = remaining.splice(nearestIdx, 1)[0];
      stops.push({ pub: chosen, legDistanceMeters: nearestDist });
      currentLat = chosen.lat;
      currentLng = chosen.lng;
    }
  }

  activeCrawlRoute = stops;
  renderCrawlRoute(stops, startCoords);
}

/**
 * Renders the calculated Pub Crawl polyline and step markers on the Leaflet map.
 * @param {Array<Object>} stops - Ordered stop list
 * @param {Object} startCoords - Starting coordinates
 */
function renderCrawlRoute(stops, startCoords) {
  crawlRouteLayer.clearLayers();
  if (!stops.length) return;

  const latLngs = [
    [startCoords.latitude, startCoords.longitude],
    ...stops.map(s => [s.pub.lat, s.pub.lng])
  ];

  const polyline = L.polyline(latLngs, {
    color: "#7c1d1d",
    weight: 4,
    opacity: 0.9,
    dashArray: "6, 8",
    lineJoin: "round"
  }).addTo(crawlRouteLayer);

  stops.forEach((stop, idx) => {
    const icon = L.divIcon({
      html: `<div style="background:#7c1d1d;color:#fff;font-weight:900;border:2px solid #fff;border-radius:999px;width:28px;height:28px;display:grid;place-items:center;box-shadow:0 2px 5px rgba(0,0,0,0.35);">${idx + 1}</div>`,
      className: "crawl-step-marker",
      iconSize: [28, 28]
    });
    L.marker([stop.pub.lat, stop.pub.lng], { icon })
      .bindPopup(`<strong>Tappa ${idx + 1}: ${escapeHTML(stop.pub.name)}</strong><br>${escapeHTML(stop.pub.fullAddress)}<br>Distanza: ${formatDistance(stop.legDistanceMeters)}`)
      .addTo(crawlRouteLayer);
  });

  map.fitBounds(polyline.getBounds(), { padding: [50, 50] });

  const totalMeters = stops.reduce((acc, s) => acc + s.legDistanceMeters, 0);
  const walkingMinutes = Math.round((totalMeters / 1000) / 4.5 * 60);

  els.crawlResults.innerHTML = `
    <div class="crawl-summary-box">
      <div>🚶 Percorso totale: ${formatDistance(totalMeters)} (~${walkingMinutes} min a piedi)</div>
      <div style="font-size:12px;color:var(--muted);margin-top:2px;">Tappe: ${stops.length} pub Wetherspoon</div>
    </div>
    <div class="crawl-step-list">
      ${stops.map((s, idx) => `
        <div class="crawl-step-item">
          <div class="crawl-step-num">${idx + 1}</div>
          <div style="flex:1;">
            <div style="font-weight:800;">${escapeHTML(s.pub.name)}</div>
            <div style="font-size:12px;color:var(--muted);">${escapeHTML(s.pub.locality || s.pub.region)} • +${formatDistance(s.legDistanceMeters)}</div>
          </div>
          <button class="secondary" type="button" onclick="focusPub('${escapeAttr(s.pub.id)}')" style="min-height:32px;padding:4px 8px;font-size:12px;">Mappa</button>
        </div>
      `).join("")}
    </div>
  `;

  showToast(`Itinerario generato: ${stops.length} pub (${formatDistance(totalMeters)})`, "good", "🚶");
}

/**
 * Clears the active Pub Crawl route overlay from the map.
 */
function clearCrawlRoute() {
  crawlRouteLayer.clearLayers();
  activeCrawlRoute = null;
  if (els.crawlResults) els.crawlResults.innerHTML = "";
  showToast("Itinerario Pub Crawl rimosso", "", "🧹");
}

/**
 * Triggers browser download of a dynamically generated text file.
 * @param {string} filename - Target file name
 * @param {string} mimeType - MIME Content-Type
 * @param {string} content - Text payload
 */
function downloadFile(filename, mimeType, content) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Exports all pub claims and coordinates as a GeoJSON FeatureCollection.
 */
function exportGeoJSON() {
  const features = pubs.map(pub => {
    const claim = getClaimPlayer(pub.id);
    const votes = getClaimVotes(pub.id);
    const proof = getClaimProof(pub.id);
    return {
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [pub.lng, pub.lat]
      },
      properties: {
        id: pub.id,
        name: pub.name,
        address: pub.fullAddress,
        phone: pub.telephone,
        claimedBy: claim ? claim.name : null,
        status: !claim ? "free" : (isClaimValidated(pub.id) ? "validated" : "pending"),
        proofPhotoUrl: proof ? proof.photoUrl : null,
        proofPhotoPath: proof ? proof.photoPath : null,
        votes: votes
      }
    };
  });

  const geojson = {
    type: "FeatureCollection",
    features
  };

  downloadFile("wetherspoon-pub-race.geojson", "application/json", JSON.stringify(geojson, null, 2));
  showToast("File GeoJSON scaricato!", "good", "📥");
}

/**
 * Exports pub visit history as a CSV file.
 */
function exportCSV() {
  const headers = ["Pub ID", "Name", "Latitude", "Longitude", "Address", "Locality", "Region", "Postcode", "Claimed By", "Status", "Proof Photo URL"];
  const rows = pubs.map(pub => {
    const claim = getClaimPlayer(pub.id);
    const proof = getClaimProof(pub.id);
    const status = !claim ? "Free" : (isClaimValidated(pub.id) ? "Validated" : "Pending");
    return [
      pub.id,
      `"${(pub.name || "").replaceAll('"', '""')}"`,
      pub.lat,
      pub.lng,
      `"${(pub.fullAddress || "").replaceAll('"', '""')}"`,
      `"${(pub.locality || "").replaceAll('"', '""')}"`,
      `"${(pub.region || "").replaceAll('"', '""')}"`,
      `"${(pub.postcode || "").replaceAll('"', '""')}"`,
      claim ? claim.name : "",
      status,
      proof && proof.photoUrl ? `"${proof.photoUrl.replaceAll('"', '""')}"` : ""
    ].join(",");
  });

  const csvContent = [headers.join(","), ...rows].join("\n");
  downloadFile("wetherspoon-pub-race.csv", "text/csv;charset=utf-8;", csvContent);
  showToast("File CSV scaricato!", "good", "📥");
}

/**
 * Generates a high-res summary card on HTML5 Canvas for sharing on social media.
 */
function generateShareCard() {
  const canvas = els.shareCanvas;
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const player = getActivePlayer();
  const stats = calculatePlayerStats(player.id);
  const totalPubs = pubs.length || 850;
  const pct = ((stats.validatedCount / totalPubs) * 100).toFixed(1);

  // Card Background Gradient
  const bgGrad = ctx.createLinearGradient(0, 0, 600, 400);
  bgGrad.addColorStop(0, player.dark || "#1e293b");
  bgGrad.addColorStop(1, "#0f172a");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, 600, 400);

  // Border & Inner Panel
  ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
  ctx.fillRect(20, 20, 560, 360);
  ctx.strokeStyle = player.color || "#7c1d1d";
  ctx.lineWidth = 3;
  ctx.strokeRect(20, 20, 560, 360);

  // Brand Box
  ctx.fillStyle = player.color || "#7c1d1d";
  ctx.fillRect(40, 40, 50, 50);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 20px Inter, sans-serif";
  ctx.fillText("JDW", 46, 72);

  // Header Title
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 22px Inter, sans-serif";
  ctx.fillText("Wetherspoon Pub Race", 104, 60);
  ctx.fillStyle = "#94a3b8";
  ctx.font = "14px Inter, sans-serif";
  ctx.fillText("Scheda Giocatore Ufficiale", 104, 82);

  // Player Name
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 32px Inter, sans-serif";
  ctx.fillText(player.name, 40, 150);

  // Big Stat Value
  ctx.fillStyle = player.color || "#38bdf8";
  ctx.font = "bold 64px Inter, sans-serif";
  ctx.fillText(String(stats.validatedCount), 40, 230);

  ctx.fillStyle = "#cbd5e1";
  ctx.font = "bold 16px Inter, sans-serif";
  ctx.fillText(`Pub Validati su ${totalPubs} totali (${pct}%)`, 40, 260);

  // Metadata Line
  ctx.fillStyle = "#94a3b8";
  ctx.font = "14px Inter, sans-serif";
  ctx.fillText(`In attesa di voto: ${stats.pendingCount} | Voti espressi: ${stats.votesCastCount}`, 40, 290);

  // Card Footer
  ctx.fillStyle = "#64748b";
  ctx.font = "12px Inter, sans-serif";
  ctx.fillText("Wetherspoon Pub Race • Daniel, Stefano e Nicola", 40, 350);
}

/**
 * Downloads the rendered share card as a PNG image.
 */
function downloadShareCard() {
  const canvas = els.shareCanvas;
  if (!canvas) return;
  const link = document.createElement("a");
  link.download = `wetherspoon-card-${activePlayerId}.png`;
  link.href = canvas.toDataURL("image/png");
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  showToast("Immagine card scaricata!", "good", "🖼️");
}

/* ==========================================================================
   18. Interactive Focus, String Sanitization & Service Worker Registration
   ========================================================================== */

/**
 * Centers the map on a given pub ID, opens its popup, and collapses mobile bottom-sheet.
 * @param {string|number} id - Unique pub ID
 */
function focusPub(id) {
  const key = String(id);
  const pub = pubs.find(item => item.id === key);
  const marker = markerById.get(key);
  selectedPubId = key;
  renderResults();
  scrollSelectedResult();
  if (!pub || !marker) return;
  map.setView([pub.lat, pub.lng], 15, { animate: true });
  marker.openPopup();
  if (isMobileSheetLayout()) setMobileSheetExpanded(false);
}

/**
 * Scrolls the currently selected pub card into view in the sidebar.
 */
function scrollSelectedResult() {
  const selectedCard = els.results.querySelector(".card.is-selected");
  if (!selectedCard) return;
  selectedCard.scrollIntoView({ block: "nearest" });
}

/**
 * Parses an HTML string and returns stripped plain text.
 * @param {string} value - HTML string
 * @returns {string} Plain text
 */
function htmlToText(value) {
  const doc = new DOMParser().parseFromString(String(value || ""), "text/html");
  return doc.body.textContent || "";
}

/**
 * Sanitizes unsafe characters for safe inclusion in HTML body text.
 * @param {string} value - Raw string
 * @returns {string} Escaped HTML string
 */
function escapeHTML(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

/**
 * Sanitizes unsafe characters for inclusion in HTML attribute values.
 * @param {string} value - Raw string
 * @returns {string} Escaped attribute string
 */
function escapeAttr(value) {
  return escapeHTML(value).replaceAll("`", "&#096;");
}

/**
 * Registers the Service Worker for Progressive Web App (PWA) offline capabilities.
 */
function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;

  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(error => {
      console.warn("Service worker registration failed", error);
    });
  });
}

/* ==========================================================================
   19. UI Event Listeners & Application Bootstrap
   ========================================================================== */

els.sheetToggleBtn.addEventListener("click", event => {
  event.stopPropagation();
  toggleMobileSheet();
});

els.mobileSheetBar.addEventListener("click", event => {
  if (event.target.closest("button")) return;
  if (document.body.classList.contains("sheet-collapsed")) {
    setMobileSheetExpanded(true);
  }
});

els.playerPicker.addEventListener("click", event => {
  const button = event.target.closest("[data-player-id]");
  if (!button) return;
  selectPlayer(button.dataset.playerId);
});

els.filterTabs.addEventListener("click", event => {
  const button = event.target.closest("[data-filter-id]");
  if (!button) return;
  setActiveFilter(button.dataset.filterId);
});

els.searchInput.addEventListener("input", filterPubs);
els.fitBtn.addEventListener("click", () => fitToVisible());
els.nearMeBtn.addEventListener("click", centerMapFromGPS);
els.refreshDataBtn.addEventListener("click", () => loadPubsFromAPI({ forceRefresh: true }));
els.syncQueueBtn.addEventListener("click", processOfflineSyncQueue);
els.clearBtn.addEventListener("click", () => {
  els.searchInput.value = "";
  setActiveFilter("all");
});

// Toolbar Buttons
els.statsBtn.addEventListener("click", () => {
  renderStatsModal();
  openModal(els.statsModal);
});

els.crawlBtn.addEventListener("click", () => {
  openModal(els.crawlModal);
});

els.exportBtn.addEventListener("click", () => {
  generateShareCard();
  openModal(els.exportModal);
});

els.themeToggleBtn.addEventListener("click", toggleTheme);

els.pinLockBtn.addEventListener("click", () => {
  const player = getActivePlayer();
  const currentPin = getPlayerPin(player.id);
  const newPin = prompt(`Imposta PIN a 4 cifre per ${player.name} (lascia vuoto per rimuovere):`, currentPin);
  if (newPin !== null) {
    const trimmed = newPin.trim();
    if (trimmed && !/^\d{4}$/.test(trimmed)) {
      alert("Il PIN deve essere composto da esattamente 4 cifre numeriche.");
    } else {
      setPlayerPin(player.id, trimmed);
      showToast(trimmed ? `PIN impostato per ${player.name}` : `PIN rimosso per ${player.name}`, "good", "🔒");
    }
  }
});

// Stats Modal Tabs
els.statsModal.querySelectorAll(".modal-tab").forEach(tabBtn => {
  tabBtn.addEventListener("click", () => {
    els.statsModal.querySelectorAll(".modal-tab").forEach(t => t.classList.remove("is-active"));
    tabBtn.classList.add("is-active");
    const target = tabBtn.dataset.tab;
    els.leaderboardTabContent.hidden = target !== "leaderboard";
    els.badgesTabContent.hidden = target !== "badges";
    els.regionsTabContent.hidden = target !== "regions";
  });
});

// Crawl Planner Buttons
els.generateCrawlBtn.addEventListener("click", planPubCrawl);
els.clearCrawlBtn.addEventListener("click", clearCrawlRoute);

// Export Buttons
els.exportGeoJsonBtn.addEventListener("click", exportGeoJSON);
els.exportCsvBtn.addEventListener("click", exportCSV);
els.downloadShareCardBtn.addEventListener("click", downloadShareCard);

// PIN Modal
els.pinSubmitBtn.addEventListener("click", () => {
  const enteredPin = els.pinInputField.value.trim();
  const targetId = targetPinPlayerId || activePlayerId;
  const activePin = getPlayerPin(targetId);
  const isValid = enteredPin === activePin;
  closeModal(els.pinModal);
  if (pendingPinCallback) {
    pendingPinCallback(isValid);
    pendingPinCallback = null;
  }
});

if (els.pinResetBtn) {
  els.pinResetBtn.addEventListener("click", () => {
    const targetId = targetPinPlayerId || activePlayerId;
    const player = getPlayer(targetId);
    setPlayerPin(targetId, "");
    closeModal(els.pinModal);
    showToast(`PIN resettato per ${player ? player.name : targetId}`, "good", "🔓");
    if (pendingPinCallback) {
      pendingPinCallback(true);
      pendingPinCallback = null;
    }
  });
}

els.pinCancelBtn.addEventListener("click", () => {
  closeModal(els.pinModal);
  if (pendingPinCallback) {
    pendingPinCallback(false);
    pendingPinCallback = null;
  }
});

// Confirmation Modal
els.confirmOkBtn.addEventListener("click", () => {
  closeModal(els.confirmModal);
  if (pendingConfirmCallback) {
    pendingConfirmCallback();
    pendingConfirmCallback = null;
  }
});

els.confirmCancelBtn.addEventListener("click", () => {
  closeModal(els.confirmModal);
  pendingConfirmCallback = null;
});

// Modal close buttons and backdrop dismiss
document.querySelectorAll(".modal-backdrop").forEach(backdrop => {
  backdrop.addEventListener("click", event => {
    if (event.target === backdrop || event.target.closest(".modal-close")) {
      closeModal(backdrop);
    }
  });
});

// Global Game Actions Delegation
document.addEventListener("click", event => {
  const button = event.target.closest("[data-game-action]");
  if (!button || button.disabled) return;
  const pubId = button.dataset.pubId;
  if (button.dataset.gameAction === "claim") {
    const popupGame = button.closest(".popup-game");
    const proofInput = popupGame ? popupGame.querySelector("[data-proof-input]") : null;
    const proofFile = proofInput && proofInput.files ? proofInput.files[0] : null;
    claimPub(pubId, button.dataset.playerId, false, proofFile, button);
  } else if (button.dataset.gameAction === "unclaim") {
    unclaimPub(pubId);
  } else if (button.dataset.gameAction === "approve") {
    voteOnClaim(pubId, button.dataset.playerId, "approve");
  } else if (button.dataset.gameAction === "reject") {
    voteOnClaim(pubId, button.dataset.playerId, "reject");
  }
}, true);

// Pub card clicks
els.results.addEventListener("click", event => {
  const card = event.target.closest(".card");
  if (!card) return;
  focusPub(card.dataset.id);
});

els.results.addEventListener("keydown", event => {
  const card = event.target.closest(".card");
  if (!card || !["Enter", " "].includes(event.key)) return;
  event.preventDefault();
  focusPub(card.dataset.id);
});

// Online sync event
window.addEventListener("online", () => {
  showToast("Connessione internet ripristinata!", "good", "📶");
  processOfflineSyncQueue();
});

// Reset Nicola's PIN immediately as requested
setPlayerPin("nicola", "");

// Bootstrap
applyTheme();
updateSyncQueueButton();
renderPlayerPicker();
updateSidebarControls();
registerServiceWorker();

try {
  loadPubsFromAPI();
} catch (error) {
  console.error(error);
  setStatus("Errore iniziale nello script. Controlla la console del browser.", "bad");
}
