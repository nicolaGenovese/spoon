/**
 * @file ui/dom.js
 * @description Cached DOM element references used across the app.
 */

globalThis.els = {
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
