/**
 * @file game/crawl.js
 * @description Pub crawl itinerary calculation and route rendering.
 */

/**
 * Calculates optimal walking route between user GPS location and N closest unvisited pubs.
 */
function planPubCrawl() {
  if (!lastUserCoords && !pubs.length) {
    showToast("Attiva prima 'Vicino a me' per pianificare dal tuo punto GPS.", "bad", "📍");
    return;
  }

  const startCoords = lastUserCoords || { latitude: pubs[0].lat, longitude: pubs[0].lng };
  const count = parseInt(els.crawlPubCount.value, 10) || 3;
  const unvisitedOnly = els.crawlUnvisitedOnly.checked;

  let candidates = pubs.slice();
  if (unvisitedOnly) {
    candidates = candidates.filter(p => {
      const claim = getClaimPlayer(p.id);
      return !claim || claim.id !== activePlayerId;
    });
  }

  if (candidates.length === 0) {
    els.crawlResults.innerHTML = '<div class="empty">Nessun pub disponibile con i criteri selezionati.</div>';
    return;
  }

  const stops = [];
  let currentLat = startCoords.latitude;
  let currentLng = startCoords.longitude;
  let remaining = candidates.slice();

  for (let i = 0; i < count && remaining.length > 0; i++) {
    let nearestIdx = -1;
    let nearestDist = Infinity;
    for (let j = 0; j < remaining.length; j++) {
      const dist = distanceMeters(currentLat, currentLng, remaining[j].lat, remaining[j].lng);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearestIdx = j;
      }
    }
    if (nearestIdx >= 0) {
      const chosen = remaining.splice(nearestIdx, 1)[0];
      stops.push({ pub: chosen, legDistanceMeters: nearestDist });
      currentLat = chosen.lat;
      currentLng = chosen.lng;
    }
  }

  activeCrawlRoute = stops;
  renderCrawlRoute(stops, startCoords);
}

/**
 * Renders the calculated Pub Crawl polyline and step markers on the Leaflet map.
 * @param {Array<Object>} stops - Ordered stop list
 * @param {Object} startCoords - Starting coordinates
 */
function renderCrawlRoute(stops, startCoords) {
  crawlRouteLayer.clearLayers();
  if (!stops.length) return;

  const latLngs = [
    [startCoords.latitude, startCoords.longitude],
    ...stops.map(s => [s.pub.lat, s.pub.lng])
  ];

  const polyline = L.polyline(latLngs, {
    color: "#7c1d1d",
    weight: 4,
    opacity: 0.9,
    dashArray: "6, 8",
    lineJoin: "round"
  }).addTo(crawlRouteLayer);

  stops.forEach((stop, idx) => {
    const icon = L.divIcon({
      html: `<div style="background:#7c1d1d;color:#fff;font-weight:900;border:2px solid #fff;border-radius:999px;width:28px;height:28px;display:grid;place-items:center;box-shadow:0 2px 5px rgba(0,0,0,0.35);">${idx + 1}</div>`,
      className: "crawl-step-marker",
      iconSize: [28, 28]
    });
    L.marker([stop.pub.lat, stop.pub.lng], { icon })
      .bindPopup(`<strong>Tappa ${idx + 1}: ${escapeHTML(stop.pub.name)}</strong><br>${escapeHTML(stop.pub.fullAddress)}<br>Distanza: ${formatDistance(stop.legDistanceMeters)}`)
      .addTo(crawlRouteLayer);
  });

  map.fitBounds(polyline.getBounds(), { padding: [50, 50] });

  const totalMeters = stops.reduce((acc, s) => acc + s.legDistanceMeters, 0);
  const walkingMinutes = Math.round((totalMeters / 1000) / 4.5 * 60);

  els.crawlResults.innerHTML = `
    <div class="crawl-summary-box">
      <div>🚶 Percorso totale: ${formatDistance(totalMeters)} (~${walkingMinutes} min a piedi)</div>
      <div style="font-size:12px;color:var(--muted);margin-top:2px;">Tappe: ${stops.length} pub Wetherspoon</div>
    </div>
    <div class="crawl-step-list">
      ${stops.map((s, idx) => `
        <div class="crawl-step-item">
          <div class="crawl-step-num">${idx + 1}</div>
          <div style="flex:1;">
            <div style="font-weight:800;">${escapeHTML(s.pub.name)}</div>
            <div style="font-size:12px;color:var(--muted);">${escapeHTML(s.pub.locality || s.pub.region)} • +${formatDistance(s.legDistanceMeters)}</div>
          </div>
          <button class="secondary" type="button" onclick="focusPub('${escapeAttr(s.pub.id)}')" style="min-height:32px;padding:4px 8px;font-size:12px;">Mappa</button>
        </div>
      `).join("")}
    </div>
  `;

  showToast(`Itinerario generato: ${stops.length} pub (${formatDistance(totalMeters)})`, "good", "🚶");
}

/**
 * Clears the active Pub Crawl route overlay from the map.
 */
function clearCrawlRoute() {
  crawlRouteLayer.clearLayers();
  activeCrawlRoute = null;
  if (els.crawlResults) els.crawlResults.innerHTML = "";
  showToast("Itinerario Pub Crawl rimosso", "", "🧹");
}

Object.assign(globalThis, {
  planPubCrawl,
  renderCrawlRoute,
  clearCrawlRoute
});
