/**
 * @file main.js
 * @description Application entry point: loads modules, registers event listeners and bootstraps the app.
 */

import "./config.js";
import "./utils/html.js";
import "./services/storage.js";
import "./state.js";
import "./ui/dom.js";
import "./map/clusters.js";
import "./map/mapInstance.js";
import "./ui/bottomSheet.js";
import "./ui/notifications.js";
import "./ui/theme.js";
import "./game/votes.js";
import "./services/supabase.js";
import "./game/claims.js";
import "./ui/pubViews.js";
import "./services/pubsApi.js";
import "./ui/render.js";
import "./services/geo.js";
import "./ui/modals.js";
import "./game/stats.js";
import "./game/crawl.js";
import "./ui/export.js";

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
