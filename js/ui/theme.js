/**
 * @file ui/theme.js
 * @description Light/dark theme application and map tile switching.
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

Object.assign(globalThis, {
  applyTheme,
  toggleTheme
});
