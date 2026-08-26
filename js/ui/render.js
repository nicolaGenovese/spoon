/**
 * @file ui/render.js
 * @description Sidebar controls, pub filtering, marker rendering and list rendering.
 */

function renderPlayerPicker() {
  els.playerPicker.innerHTML = PLAYERS
    .map(player => {
      const isActive = player.id === activePlayerId;
      return [
        '<button class="player-tab' + (isActive ? " is-active" : "") + '"',
        ' type="button"',
        ' data-player-id="' + escapeAttr(player.id) + '"',
        ' style="' + playerStyleVars(player) + '">',
        '<strong>' + escapeHTML(player.name) + '</strong>',
        '<span>' + getScore(player.id) + ' validati</span>',
        '</button>'
      ].join("");
    })
    .join("");
}

/**
 * Renders the filter tab buttons with item counters.
 */
function renderFilterTabs() {
  els.filterTabs.innerHTML = FILTERS
    .map(filter => {
      const isActive = filter.id === activeFilter;
      return [
        '<button class="filter-tab' + (isActive ? " is-active" : "") + '"',
        ' type="button"',
        ' data-filter-id="' + escapeAttr(filter.id) + '"',
        ' aria-pressed="' + (isActive ? "true" : "false") + '">',
        '<span>' + escapeHTML(filter.label) + '</span>',
        '<span class="filter-count">' + getFilterCount(filter.id) + '</span>',
        '</button>'
      ].join("");
    })
    .join("");
}

/**
 * Updates all sidebar control components (player picker, filter tabs, result counter).
 */
function updateSidebarControls() {
  renderPlayerPicker();
  renderFilterTabs();
  updateResultSummary();
}

/**
 * Computes the number of pubs matching a specific filter ID.
 * @param {string} filterId - Filter identifier
 * @returns {number} Matching pub count
 */
function getFilterCount(filterId) {
  return pubs.filter(pub => pubMatchesFilter(pub, filterId)).length;
}

/* ==========================================================================
   10. Search & Filter Matching Logic
   ========================================================================== */

/**
 * Evaluates whether a given pub satisfies the criteria of an active category filter.
 * @param {Object} pub - Pub object
 * @param {string} filterId - Filter identifier ('free'|'pending'|'validated'|'mine'|'all')
 * @returns {boolean} True if matching
 */
function pubMatchesFilter(pub, filterId) {
  const claimedBy = getClaimPlayer(pub.id);

  if (filterId === "free") return !claimedBy;
  if (filterId === "pending") return Boolean(claimedBy) && !isClaimValidated(pub.id);
  if (filterId === "validated") return Boolean(claimedBy) && isClaimValidated(pub.id);
  if (filterId === "mine") return Boolean(claimedBy) && claimedBy.id === activePlayerId;
  return true;
}

/**
 * Retrieves the normalized lowercase search term entered by the user.
 * @returns {string} Search query
 */
function getSearchQuery() {
  return els.searchInput.value.trim().toLowerCase();
}

/**
 * Performs case-insensitive matching across all textual properties of a pub.
 * @param {Object} pub - Pub object
 * @param {string} query - Lowercase search term
 * @returns {boolean} True if query matches any pub field
 */
function pubMatchesSearch(pub, query) {
  if (!query) return true;

  const haystack = [
    pub.name,
    pub.slug,
    pub.street,
    pub.locality,
    pub.region,
    pub.postcode,
    pub.telephone,
    pub.fullAddress
  ].join(" ").toLowerCase();

  return haystack.includes(query);
}

/**
 * Updates the search result counter and enables/disables navigation action buttons.
 */
function updateResultSummary() {
  const noun = filteredPubs.length === 1 ? "risultato" : "risultati";
  els.resultSummary.textContent = filteredPubs.length + " " + noun;
  els.clearBtn.disabled = !getSearchQuery() && activeFilter === "all";
  els.fitBtn.disabled = isLoadingPubs || !pubs.length;
  els.nearMeBtn.disabled = isLocating || isLoadingPubs || !pubs.length;
  els.refreshDataBtn.disabled = isLoadingPubs;
}

/**
 * Sets the active category filter, saves to localStorage, and refreshes the pub list.
 * @param {string} filterId - Target filter identifier
 * @param {Object} [options={}] - Options object (e.g. { fit: false })
 */
function setActiveFilter(filterId, options = {}) {
  if (!FILTER_BY_ID.has(filterId)) return;
  activeFilter = filterId;
  saveActiveFilter();
  filterPubs(options);
}

/**
 * Sets the active player, updates styling, and refreshes the view.
 * @param {string} playerId - Target player ID ('daniel' | 'stefano' | 'nicola')
 */
function setActivePlayer(playerId) {
  if (!PLAYER_BY_ID.has(playerId)) return;
  activePlayerId = playerId;
  saveActivePlayerId();
  renderPlayerPicker();
  map.closePopup();
  filterPubs({ fit: false });
  setStatus("Giocatore attivo: " + getActivePlayer().name + ".", "good");
  showToast(`Giocatore attivo: ${getActivePlayer().name}`, "good", "👤");
  notifyNewPeerClaimProofs(proofNotificationRowsFromCache());
}

/**
 * Handles player selection, prompting for PIN if profile is secured.
 * @param {string} playerId - Target player ID
 */
function selectPlayer(playerId) {
  if (!PLAYER_BY_ID.has(playerId)) return;
  if (playerId === activePlayerId) return;

  if (isPlayerPinLocked(playerId)) {
    promptPlayerPin(playerId, valid => {
      if (valid) {
        setActivePlayer(playerId);
      } else {
        showToast("PIN errato. Accesso al profilo negato.", "bad", "🔒");
      }
    });
  } else {
    setActivePlayer(playerId);
  }
}

/**
 * Re-renders all Leaflet circle markers on the map for the currently filtered pubs.
 */

function renderMarkers() {
  markersLayer.clearLayers();
  markerById.clear();

  filteredPubs.forEach(pub => {
    const marker = L.circleMarker([pub.lat, pub.lng], markerStyleFor(pub)).bindPopup(() => popupHTML(pub));
    marker.__pubData = pub;
    marker.on("popupopen", () => {
      selectedPubId = pub.id;
      renderResults();
      scrollSelectedResult();
    });
    marker.addTo(markersLayer);
    markerById.set(pub.id, marker);
  });
}

/**
 * Renders the filtered pub cards into the sidebar results container.
 */
function renderResults() {
  updateResultSummary();

  if (!pubs.length) {
    els.results.innerHTML = '<div class="empty">Nessun pub caricato.</div>';
    return;
  }

  if (!filteredPubs.length) {
    els.results.innerHTML = '<div class="empty">Nessun pub trovato.</div>';
    return;
  }

  els.results.innerHTML = filteredPubs
    .slice(0, 500)
    .map(pub => {
      const address = pub.fullAddress || [pub.street, pub.locality, pub.region, pub.postcode].filter(Boolean).join(", ");
      const claimedBy = getClaimPlayer(pub.id);
      const articleClass = [
        "card",
        claimedBy ? "claimed" : "",
        pub.id === selectedPubId ? "is-selected" : ""
      ].filter(Boolean).join(" ");
      const articleStyle = claimedBy ? ' style="' + claimStyleVars(claimedBy) + '"' : "";
      const state = resultStateHTML(pub, claimedBy);
      const locality = [pub.locality, pub.region].filter(Boolean).join(", ");
      const localityLine = [locality, pub.postcode].filter(Boolean).join(" - ");
      const owner = claimedBy ? resultOwnerHTML(pub, claimedBy) : "";
      const proof = claimedBy ? resultProofHTML(pub) : "";
      const distance = distanceHTML(pub, "card-distance");
      return [
        '<article class="' + articleClass + '" data-id="' + escapeAttr(pub.id) + '"' + articleStyle,
        ' role="button" tabindex="0" aria-label="Apri ' + escapeAttr(pub.name) + ' sulla mappa">',
        '<div class="card-top">',
        '<div class="card-title">' + escapeHTML(pub.name) + '</div>',
        state,
        '</div>',
        localityLine ? '<div class="card-locality">' + escapeHTML(localityLine) + '</div>' : "",
        '<div class="card-meta">' + escapeHTML(address) + '</div>',
        distance,
        owner,
        proof,
        '</article>'
      ].join("");
    })
    .join("");

  if (filteredPubs.length > 500) {
    els.results.insertAdjacentHTML("beforeend", '<div class="empty">Mostrati i primi 500 risultati. Usa la ricerca per restringere.</div>');
  }
}

/**
 * Performs a complete view re-render (markers, results list, and sidebar counters).
 */
function render() {
  renderMarkers();
  renderResults();
  updateSidebarControls();
}

/**
 * Filters and sorts pubs according to active search query, category filter, and GPS proximity.
 * @param {Object} [options={}] - Options (e.g. { fit: false })
 */
function filterPubs(options = {}) {
  const query = getSearchQuery();
  filteredPubs = sortPubsByDistance(
    pubs.filter(pub => pubMatchesFilter(pub, activeFilter) && pubMatchesSearch(pub, query))
  );

  render();
  if (options.fit !== false) fitToVisible(false);
}

/**
 * Fits the Leaflet map bounds to envelop all currently visible pubs.
 * @param {boolean} [animate=true] - Whether to animate map zoom
 */

Object.assign(globalThis, {
  renderPlayerPicker,
  renderFilterTabs,
  updateSidebarControls,
  getFilterCount,
  pubMatchesFilter,
  getSearchQuery,
  pubMatchesSearch,
  updateResultSummary,
  setActiveFilter,
  setActivePlayer,
  selectPlayer,
  renderMarkers,
  renderResults,
  render,
  filterPubs
});
