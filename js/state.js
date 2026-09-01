/**
 * @file state.js
 * @description Shared mutable application state and game-state getters.
 */

/** @type {Array<Object>} Complete list of loaded and deduplicated pub objects */
globalThis.pubs = [];

/** @type {Array<Object>} Currently visible pubs filtered by search query and active filter */
globalThis.filteredPubs = [];

/** @type {Object<string, string>} Dictionary mapping pub ID -> player ID who claimed the visit */
globalThis.claims = loadClaims();

/** @type {Object<string, Object<string, string>>} Dictionary mapping pub ID -> { voterId: 'approve'|'reject' } */
globalThis.claimVotes = loadClaimVotes();

/** @type {Object<string, Object>} Dictionary mapping pub ID -> proof photo metadata */
globalThis.claimProofs = loadClaimProofs();

/** @type {Object<string, number>} Last seen proof notification timestamp by player ID */
globalThis.claimProofNotificationState = loadClaimProofNotificationState();

/** @type {Array<Object>} Queue of offline mutations pending synchronization with Supabase */
globalThis.syncQueue = loadSyncQueue();

/** @type {string} Currently selected active player ID */
globalThis.activePlayerId = loadActivePlayerId();

/** @type {string} Currently active category filter ID */
globalThis.activeFilter = loadActiveFilter();

/** @type {string} Current color theme ('light' | 'dark') */
globalThis.currentTheme = loadTheme();

/** @type {Object|null} Cached Supabase client instance */
globalThis.cloudClient = null;

/** @type {Object|null} Realtime channel subscription reference */
globalThis.realtimeChannel = null;

/** @type {boolean} True when Supabase claim proof columns are available */
globalThis.proofPhotoCloudReady = true;

/** @type {string} Currently highlighted pub ID */
globalThis.selectedPubId = "";

/** @type {boolean} Flag indicating whether GPS location acquisition is in progress */
globalThis.isLocating = false;

/** @type {boolean} Flag indicating whether pub data is currently being fetched */
globalThis.isLoadingPubs = false;

/** @type {Object|null} Last recorded user GPS coordinates and accuracy */
globalThis.lastUserCoords = null;

/** @type {Map<string, L.CircleMarker>} Map of Leaflet circle markers indexed by pub ID */
globalThis.markerById = new Map();

/** @type {Array<Object>|null} Active calculated pub crawl itinerary */
globalThis.activeCrawlRoute = null;

/** Callback for pending PIN verification */
globalThis.pendingPinCallback = null;

/** Callback for pending confirmation modal */
globalThis.pendingConfirmCallback = null;

/** @type {string} Player currently targeted by PIN verification/setup */
globalThis.targetPinPlayerId = "";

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
  const votes = claimVotes[String(pubId)];
  if (!votes || typeof votes !== "object" || Array.isArray(votes)) return {};
  return votes;
}

/**
 * Retrieves proof photo metadata for a given claimed pub.
 * @param {string|number} pubId - Unique pub ID
 * @returns {Object|null} Proof metadata or null when absent
 */
function getClaimProof(pubId) {
  return claimProofs[String(pubId)] || null;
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

Object.assign(globalThis, {
  getPlayer,
  getActivePlayer,
  getClaim,
  getClaimPlayer,
  getClaimVotes,
  getClaimProof,
  cleanClaims
});
