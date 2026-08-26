/**
 * @file map/mapInstance.js
 * @description Leaflet map initialization, layers, resize handling and pub focusing helpers.
 */

globalThis.mapElement = document.getElementById("map");

/** @type {L.Map} Leaflet map instance centered over Great Britain */
globalThis.map = L.map(mapElement, {
  scrollWheelZoom: true,
  updateWhenIdle: true
}).setView([54.5, -3.2], 6);

/** Tile Layer URLs for Light and Dark modes */

globalThis.baseTileLayer = L.tileLayer(TILE_URL_LIGHT, {
  maxZoom: 19,
  keepBuffer: 5,
  updateWhenIdle: true,
  updateWhenZooming: false,
  attribution: "&copy; OpenStreetMap contributors"
}).addTo(map);

/**
 * Custom MarkerClusterGroup configured with SVG Donut Chart cluster icons.
 */
globalThis.markersLayer = L.markerClusterGroup ? L.markerClusterGroup({
  maxClusterRadius: 45,
  spiderfyOnMaxZoom: true,
  showCoverageOnHover: false,
  zoomToBoundsOnClick: true,
  iconCreateFunction: createClusterIcon
}).addTo(map) : L.layerGroup().addTo(map);

/** @type {L.LayerGroup} Layer group displaying the user's current GPS location and accuracy circle */
globalThis.userLocationLayer = L.layerGroup().addTo(map);

/** @type {L.LayerGroup} Layer group displaying the active Pub Crawl route polyline and step markers */
globalThis.crawlRouteLayer = L.layerGroup().addTo(map);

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

Object.assign(globalThis, {
  refreshMapSize,
  scheduleMapRefresh,
  fitToVisible,
  renderUserLocation,
  focusNearestPubFromGPS,
  focusPub,
  scrollSelectedResult
});
