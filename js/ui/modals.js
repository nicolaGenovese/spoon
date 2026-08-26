/**
 * @file ui/modals.js
 * @description Shared modal controls and player PIN security helpers.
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

Object.assign(globalThis, {
  openModal,
  closeModal,
  isPlayerPinLocked,
  getPlayerPin,
  setPlayerPin,
  promptPlayerPin
});
