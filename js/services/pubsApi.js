/**
 * @file services/pubsApi.js
 * @description Wetherspoon WordPress REST API ingestion, cache and load orchestration.
 */

/**
 * Constructs the paginated API URL for the Wetherspoon WordPress REST endpoint.
 * @param {number} page - Page number (1-indexed)
 * @returns {string} URL string
 */
function apiURL(page) {
  const url = new URL(PUBS_API_URL);
  url.searchParams.set("per_page", String(PUBS_API_PAGE_SIZE));
  url.searchParams.set("page", String(page));
  url.searchParams.set("_fields", PUBS_API_FIELDS);
  url.searchParams.set("orderby", "id");
  url.searchParams.set("order", "asc");
  return url.toString();
}

/**
 * Fetches a single page of pub records from the WordPress REST API.
 * @param {number} page - Page number to fetch
 * @returns {Promise<{data: Array<Object>, totalPages: number}>} Response data and total pages header
 */
async function fetchAPIPubsPage(page) {
  const response = await fetch(apiURL(page), { cache: "no-store" });
  if (!response.ok) throw new Error("HTTP " + response.status);

  const data = await response.json();
  if (!Array.isArray(data)) throw new Error("Risposta API non valida");

  return {
    data,
    totalPages: Number(response.headers.get("X-WP-TotalPages") || "1")
  };
}

/**
 * Converts a raw WordPress REST API pub item into the normalized application format.
 * @param {Object} apiPub - Raw WordPress post JSON object
 * @returns {Object} Normalized pub object with latitude, longitude, and address strings
 */
function normalizeAPIPub(apiPub) {
  const acf = apiPub.acf || {};
  const stableId = acf.jdw_pub_id ? "jdw-" + acf.jdw_pub_id : "wp-" + apiPub.id;
  const name = apiPub.title && apiPub.title.rendered ? htmlToText(apiPub.title.rendered) : "Pub senza nome";
  const street = acf.address_line_1 || acf.full_address || "";
  const locality = acf.towncity || "";
  const region = acf.county || acf.country || "";

  return {
    id: stableId,
    wpId: apiPub.id,
    slug: apiPub.slug || "",
    name,
    lat: Number(acf.latitude),
    lng: Number(acf.longitude),
    street,
    locality,
    region,
    postcode: acf.postcode || "",
    telephone: acf.phone_number || "",
    url: apiPub.link || "",
    fullAddress: acf.full_address || [street, locality, region, acf.postcode].filter(Boolean).join(", ")
  };
}

/**
 * Checks whether a pub slug is an auto-incremented duplicate copy (e.g. 'moon-and-spoon-2').
 * @param {Object} pub - Pub object
 * @returns {boolean} True if slug ends with -<digits>
 */
function isCopySlug(pub) {
  return /-\d+$/.test(pub.slug || "");
}

/**
 * Selects the preferred canonical pub between two duplicates.
 * @param {Object} existingPub - Previously registered pub
 * @param {Object} candidatePub - Newly encountered pub with same ID
 * @returns {Object} Preferred pub object
 */
function preferPub(existingPub, candidatePub) {
  if (isCopySlug(existingPub) && !isCopySlug(candidatePub)) return candidatePub;
  return existingPub;
}

/**
 * Deduplicates pubs sharing the same internal jdw_pub_id.
 * @param {Array<Object>} pubsToDedupe - Raw normalized list of pubs
 * @returns {Array<Object>} Unique list of pubs
 */
function dedupePubs(pubsToDedupe) {
  const byId = new Map();
  pubsToDedupe.forEach(pub => {
    const existingPub = byId.get(pub.id);
    byId.set(pub.id, existingPub ? preferPub(existingPub, pub) : pub);
  });
  return Array.from(byId.values());
}

/**
 * Reads cached pub data from browser localStorage.
 * @param {Object} [options={}] - Options (e.g. { allowStale: true })
 * @returns {{pubs: Array<Object>, duplicateCount: number, savedAt: number}|null} Cached payload or null
 */
function readPubsCache(options = {}) {
  try {
    const cache = JSON.parse(localStorage.getItem(PUBS_CACHE_STORAGE_KEY) || "null");
    if (!cache || typeof cache !== "object" || !Array.isArray(cache.pubs) || !Number.isFinite(cache.savedAt)) {
      return null;
    }

    if (!options.allowStale && Date.now() - cache.savedAt > PUBS_CACHE_TTL_MS) {
      return null;
    }

    const cachedPubs = cache.pubs.filter(pub => (
      pub
      && typeof pub.id === "string"
      && typeof pub.name === "string"
      && Number.isFinite(pub.lat)
      && Number.isFinite(pub.lng)
    ));

    if (!cachedPubs.length) return null;

    return {
      pubs: cachedPubs,
      duplicateCount: Number(cache.duplicateCount || 0),
      savedAt: cache.savedAt
    };
  } catch (error) {
    console.warn("Could not read local pubs cache", error);
    return null;
  }
}

/**
 * Saves fetched pub payload into browser localStorage.
 * @param {Object} payload - Serialized cache object
 */
function savePubsCache(payload) {
  try {
    localStorage.setItem(PUBS_CACHE_STORAGE_KEY, JSON.stringify(payload));
  } catch (error) {
    console.warn("Could not save local pubs cache", error);
  }
}

/**
 * Formats elapsed time since cache was saved into human-readable Italian string.
 * @param {number} savedAt - Timestamp in milliseconds
 * @returns {string} Relative age string (e.g. "aggiornata 5 min fa")
 */
function formatCacheAge(savedAt) {
  const ageMs = Math.max(Date.now() - savedAt, 0);
  const minutes = Math.round(ageMs / 60000);
  if (minutes < 1) return "aggiornata ora";
  if (minutes < 60) return "aggiornata " + minutes + " min fa";

  const hours = Math.round(minutes / 60);
  if (hours < 24) return "aggiornata " + hours + " h fa";

  const days = Math.round(hours / 24);
  return "aggiornata " + days + " g fa";
}

/**
 * Fetches all pages of pubs from the live WordPress REST API in parallel.
 * @returns {Promise<{pubs: Array<Object>, duplicateCount: number, savedAt: number}>} Payload
 */
async function fetchPubsFromAPI() {
  const firstPage = await fetchAPIPubsPage(1);
  const totalPages = Math.max(firstPage.totalPages, 1);
  const remainingPages = [];

  for (let page = 2; page <= totalPages; page += 1) {
    remainingPages.push(fetchAPIPubsPage(page));
  }

  const remainingResults = await Promise.all(remainingPages);
  const data = [firstPage, ...remainingResults].flatMap(result => result.data);

  if (!data.length) throw new Error("API without pubs");

  const normalizedPubs = data
    .map(normalizeAPIPub)
    .filter(pub => Number.isFinite(pub.lat) && Number.isFinite(pub.lng));
  const dedupedPubs = dedupePubs(normalizedPubs);

  return {
    pubs: dedupedPubs,
    duplicateCount: normalizedPubs.length - dedupedPubs.length,
    savedAt: Date.now()
  };
}

/**
 * Updates loading state and UI buttons during pub data fetching.
 * @param {boolean} value - True if loading
 */
function setPubsLoading(value) {
  isLoadingPubs = value;
  els.refreshDataBtn.textContent = value ? "Aggiorno..." : "Aggiorna dati";
  updateResultSummary();
}

/**
 * Orchestrates pub loading from cache or live API, synchronizes claims with Supabase,
 * and updates map markers and results.
 * @param {Object} [options={}] - Options (e.g. { forceRefresh: true })
 */
async function loadPubsFromAPI(options = {}) {
  const forceRefresh = options.forceRefresh === true;
  let loadedFromCache = false;
  let loadedFromStaleCache = false;

  try {
    setPubsLoading(true);
    setStatus(forceRefresh ? "Aggiornamento dati pub Wetherspoon..." : "Caricamento dati pub Wetherspoon...", "");

    let pubPayload = forceRefresh ? null : readPubsCache();
    loadedFromCache = Boolean(pubPayload);

    if (!pubPayload) {
      try {
        pubPayload = await fetchPubsFromAPI();
        savePubsCache(pubPayload);
      } catch (error) {
        const staleCache = readPubsCache({ allowStale: true });
        if (!staleCache) throw error;

        console.warn("API unreachable, falling back to stale cache", error);
        pubPayload = staleCache;
        loadedFromCache = true;
        loadedFromStaleCache = true;
      }
    }

    pubs = pubPayload.pubs;
    const cloudLoaded = await loadCloudClaims();
    cleanClaims();
    setupSupabaseRealtime();
    processOfflineSyncQueue();

    const details = [];
    details.push(
      loadedFromCache
        ? (loadedFromStaleCache ? "cache locale non aggiornata" : "cache locale") + ", " + formatCacheAge(pubPayload.savedAt)
        : "dati live"
    );
    if (pubPayload.duplicateCount) details.push(pubPayload.duplicateCount + " duplicati esclusi");
    if (cloudLoaded) details.push("database condiviso attivo");
    if (cloudLoaded && !proofPhotoCloudReady) details.push("foto prova da configurare in Supabase");
    if (isCloudConfigured() && !cloudLoaded) details.push("database condiviso non raggiungibile");
    const detailText = " (" + details.join(", ") + ").";
    setStatus(
      "Dati " + (loadedFromCache ? "caricati" : "aggiornati") + ". " + pubs.length + " pub in gioco" + detailText,
      (cloudLoaded || !isCloudConfigured()) && !loadedFromStaleCache ? "good" : "bad"
    );
    filterPubs({ fit: false });
    scheduleMapRefresh();
    fitToVisible(false);
  } catch (error) {
    console.error(error);
    setStatus("Non riesco a caricare i pub Wetherspoon.", "bad");
    els.results.innerHTML = '<div class="empty">Dati non caricati. Controlla la connessione e riprova.</div>';
  } finally {
    setPubsLoading(false);
  }
}

Object.assign(globalThis, {
  apiURL,
  fetchAPIPubsPage,
  normalizeAPIPub,
  isCopySlug,
  preferPub,
  dedupePubs,
  readPubsCache,
  savePubsCache,
  formatCacheAge,
  fetchPubsFromAPI,
  setPubsLoading,
  loadPubsFromAPI
});
