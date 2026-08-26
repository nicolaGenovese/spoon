/**
 * @file ui/bottomSheet.js
 * @description Mobile bottom-sheet drawer and responsive map layout handling.
 */

/** @type {MediaQueryList} Media query tracking mobile vs desktop layout (<= 900px) */
globalThis.mobileSheetQuery = window.matchMedia("(max-width: 900px)");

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

Object.assign(globalThis, {
  isMobileSheetLayout,
  setMobileSheetExpanded,
  syncMobileSheetLayout,
  toggleMobileSheet
});
