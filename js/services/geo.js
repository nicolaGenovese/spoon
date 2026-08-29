/**
 * @file services/geo.js
 * @description Geolocation, Haversine distance, geofencing helpers and near-me flow.
 */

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

Object.assign(globalThis, {
  setLocating,
  positionAccuracy,
  getCurrentGPSPosition,
  toRadians,
  distanceMeters,
  findNearestPub,
  formatDistance,
  setLastUserPosition,
  distanceFromUser,
  sortPubsByDistance,
  distanceHTML,
  ensurePubVisible,
  geolocationUnavailableMessage,
  geolocationErrorMessage,
  centerMapFromGPS
});
