/**
 * @file utils/html.js
 * @description HTML escaping and plain-text conversion helpers.
 */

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

Object.assign(globalThis, {
  htmlToText,
  escapeHTML,
  escapeAttr
});
