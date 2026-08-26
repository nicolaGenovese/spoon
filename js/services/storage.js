/**
 * @file services/storage.js
 * @description LocalStorage read/write helpers for game state and user preferences.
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

Object.assign(globalThis, {
  loadTheme,
  saveTheme,
  loadSyncQueue,
  loadClaims,
  saveClaims,
  loadClaimVotes,
  saveClaimVotes,
  loadClaimProofs,
  saveClaimProofs,
  loadClaimProofNotificationState,
  saveClaimProofNotificationState,
  loadActivePlayerId,
  saveActivePlayerId,
  loadActiveFilter,
  saveActiveFilter
});
