"use strict";

// Endpoint pubblico WordPress REST di Wetherspoon usato come sorgente live.
const PUBS_API_URL = "https://www.jdwetherspoon.com/wp-json/wp/v2/pubs";
const PUBS_API_FIELDS = "id,slug,link,title,acf";
const PUBS_API_PAGE_SIZE = 100;
const CLOUD_CONFIG = window.SPOON_CLOUD_CONFIG || {};
const CLOUD_TABLE = CLOUD_CONFIG.table || "pub_claims";
const CLOUD_VOTES_TABLE = CLOUD_CONFIG.votesTable || "pub_claim_votes";

// Chiavi localStorage: lo stato del gioco resta salvato solo in questo browser.
const CLAIMS_STORAGE_KEY = "wetherspoonPubRace.claims.api.v1";
const CLAIM_VOTES_STORAGE_KEY = "wetherspoonPubRace.claimVotes.api.v1";
const ACTIVE_PLAYER_STORAGE_KEY = "wetherspoonPubRace.activePlayer.v1";
const ACTIVE_FILTER_STORAGE_KEY = "wetherspoonPubRace.activeFilter.v1";
const PUBS_CACHE_STORAGE_KEY = "wetherspoonPubRace.pubs.cache.v1";
const PUBS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const PLAYERS = [
  { id: "daniel", name: "Daniel", color: "#991b1b", dark: "#7f1d1d" },
  { id: "stefano", name: "Stefano", color: "#2563eb", dark: "#1d4ed8" },
  { id: "nicola", name: "Nicola", color: "#15803d", dark: "#166534" }
];
const PLAYER_BY_ID = new Map(PLAYERS.map(player => [player.id, player]));
const FILTERS = [
  { id: "all", label: "Tutti" },
  { id: "free", label: "Liberi" },
  { id: "pending", label: "Attesa" },
  { id: "validated", label: "Validati" },
  { id: "mine", label: "Miei" }
];
const FILTER_BY_ID = new Map(FILTERS.map(filter => [filter.id, filter]));
const mobileSheetQuery = window.matchMedia("(max-width: 900px)");

const mapElement = document.getElementById("map");
const map = L.map(mapElement, {
  scrollWheelZoom: true,
  updateWhenIdle: true
}).setView([54.5, -3.2], 6);

// Le tile OpenStreetMap sono separate dai dati pub caricati dall'API Wetherspoon.
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  keepBuffer: 5,
  updateWhenIdle: true,
  updateWhenZooming: false,
  attribution: "&copy; OpenStreetMap contributors"
}).addTo(map);

const markersLayer = L.layerGroup().addTo(map);
const userLocationLayer = L.layerGroup().addTo(map);
const EARTH_RADIUS_METERS = 6371000;
const NEARBY_PUB_ZOOM = 17;
const GPS_DESIRED_ACCURACY_METERS = 25;
const GPS_MAX_WAIT_MS = 16000;
const GEOLOCATION_ERROR = {
  PERMISSION_DENIED: 1,
  POSITION_UNAVAILABLE: 2,
  TIMEOUT: 3
};
const freeMarkerStyle = {
  radius: 6.5,
  color: "#ffffff",
  weight: 2.5,
  opacity: 1,
  fillColor: "#334155",
  fillOpacity: 0.95,
  className: "pub-marker pub-marker-free"
};

// Stato mutabile dell'app: pub caricati, ricerca, spunte e giocatore attivo.
let pubs = [];
let filteredPubs = [];
let claims = loadClaims();
let claimVotes = loadClaimVotes();
let activePlayerId = loadActivePlayerId();
let activeFilter = loadActiveFilter();
let cloudClient = null;
let selectedPubId = "";
let isLocating = false;
let isLoadingPubs = false;
let lastUserCoords = null;
const markerById = new Map();

const els = {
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
  statusDot: document.getElementById("statusDot"),
  statusText: document.getElementById("statusText")
};

function refreshMapSize() {
  map.invalidateSize({ animate: false, pan: false });
}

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

function isMobileSheetLayout() {
  return mobileSheetQuery.matches;
}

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

function setStatus(message, type = "") {
  els.statusText.textContent = message;
  els.statusDot.className = ["dot", type].filter(Boolean).join(" ");
}

function getCloudClient() {
  if (!CLOUD_CONFIG.enabled || CLOUD_CONFIG.provider !== "supabase") return null;
  if (!CLOUD_CONFIG.supabaseUrl || !CLOUD_CONFIG.supabaseAnonKey || !window.supabase) return null;

  if (!cloudClient) {
    cloudClient = window.supabase.createClient(CLOUD_CONFIG.supabaseUrl, CLOUD_CONFIG.supabaseAnonKey);
  }

  return cloudClient;
}

function isCloudConfigured() {
  return Boolean(getCloudClient());
}

function loadClaims() {
  try {
    const stored = JSON.parse(localStorage.getItem(CLAIMS_STORAGE_KEY) || "{}");
    return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  } catch (error) {
    console.warn("Spunte non caricate", error);
    return {};
  }
}

function saveClaims() {
  localStorage.setItem(CLAIMS_STORAGE_KEY, JSON.stringify(claims));
}

function loadClaimVotes() {
  try {
    const stored = JSON.parse(localStorage.getItem(CLAIM_VOTES_STORAGE_KEY) || "{}");
    return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
  } catch (error) {
    console.warn("Validazioni non caricate", error);
    return {};
  }
}

function saveClaimVotes() {
  localStorage.setItem(CLAIM_VOTES_STORAGE_KEY, JSON.stringify(claimVotes));
}

function rowsToClaims(rows) {
  return Object.fromEntries(
    rows
      .filter(row => row.pub_id && PLAYER_BY_ID.has(row.player_id))
      .map(row => [String(row.pub_id), row.player_id])
  );
}

function rowsToClaimVotes(rows) {
  return (rows || []).reduce((votesByPub, row) => {
    if (!row.pub_id || !PLAYER_BY_ID.has(row.voter_id) || !["approve", "reject"].includes(row.vote)) {
      return votesByPub;
    }

    const pubId = String(row.pub_id);
    votesByPub[pubId] = votesByPub[pubId] || {};
    votesByPub[pubId][row.voter_id] = row.vote;
    return votesByPub;
  }, {});
}

async function loadCloudClaims() {
  const client = getCloudClient();
  if (!client) return false;

  const [claimsResult, votesResult] = await Promise.all([
    client.from(CLOUD_TABLE).select("pub_id,player_id"),
    client.from(CLOUD_VOTES_TABLE).select("pub_id,voter_id,vote")
  ]);

  if (claimsResult.error || votesResult.error) {
    console.warn("Spunte cloud non caricate", claimsResult.error || votesResult.error);
    return false;
  }

  claims = rowsToClaims(claimsResult.data || []);
  claimVotes = rowsToClaimVotes(votesResult.data || []);
  saveClaims();
  saveClaimVotes();
  return true;
}

async function insertCloudClaim(pubId, playerId) {
  const client = getCloudClient();
  if (!client) return true;

  const { error } = await client
    .from(CLOUD_TABLE)
    .insert({ pub_id: String(pubId), player_id: playerId });

  if (error) {
    console.warn("Spunta cloud non salvata", error);
    return false;
  }

  return true;
}

async function deleteCloudClaim(pubId, playerId) {
  const client = getCloudClient();
  if (!client) return true;

  const { error } = await client
    .from(CLOUD_TABLE)
    .delete()
    .eq("pub_id", String(pubId))
    .eq("player_id", playerId);

  if (error) {
    console.warn("Spunta cloud non rimossa", error);
    return false;
  }

  return true;
}

async function upsertCloudVote(pubId, voterId, vote) {
  const client = getCloudClient();
  if (!client) return true;

  const { error } = await client
    .from(CLOUD_VOTES_TABLE)
    .upsert(
      { pub_id: String(pubId), voter_id: voterId, vote },
      { onConflict: "pub_id,voter_id" }
    );

  if (error) {
    console.warn("Validazione cloud non salvata", error);
    return false;
  }

  return true;
}

function loadActivePlayerId() {
  const stored = localStorage.getItem(ACTIVE_PLAYER_STORAGE_KEY);
  return PLAYER_BY_ID.has(stored) ? stored : PLAYERS[0].id;
}

function saveActivePlayerId() {
  localStorage.setItem(ACTIVE_PLAYER_STORAGE_KEY, activePlayerId);
}

function loadActiveFilter() {
  const stored = localStorage.getItem(ACTIVE_FILTER_STORAGE_KEY);
  return FILTER_BY_ID.has(stored) ? stored : FILTERS[0].id;
}

function saveActiveFilter() {
  localStorage.setItem(ACTIVE_FILTER_STORAGE_KEY, activeFilter);
}

function getPlayer(playerId) {
  return PLAYER_BY_ID.get(playerId) || null;
}

function getActivePlayer() {
  return getPlayer(activePlayerId) || PLAYERS[0];
}

function getClaim(pubId) {
  return claims[String(pubId)] || "";
}

function getClaimPlayer(pubId) {
  return getPlayer(getClaim(pubId));
}

function getClaimVotes(pubId) {
  return claimVotes[String(pubId)] || {};
}

function getVoteSummary(pubId) {
  const claimedBy = getClaimPlayer(pubId);
  const votes = getClaimVotes(pubId);
  const eligibleVoters = PLAYERS.filter(player => !claimedBy || player.id !== claimedBy.id);
  const approvals = eligibleVoters.filter(player => votes[player.id] === "approve");
  const rejections = eligibleVoters.filter(player => votes[player.id] === "reject");
  const pending = eligibleVoters.filter(player => !votes[player.id]);

  return {
    approvals,
    rejections,
    pending,
    // numero di giocatori che possono votare (esclude chi ha segnato la spunta)
    eligibleVotersCount: eligibleVoters.length,
    // mantenuto per compatibilità con la logica esistente di annullamento
    requiredRejections: eligibleVoters.length
  };
}

function playerNamesText(players) {
  const names = players.map(player => player.name);
  if (!names.length) return "";
  if (names.length === 1) return names[0];
  return names.slice(0, -1).join(", ") + " e " + names[names.length - 1];
}

function isClaimValidated(pubId) {
  const summary = getVoteSummary(pubId);
  // Una visita è considerata validata solo quando TUTTI gli altri giocatori hanno approvato
  return summary.eligibleVotersCount > 0 && summary.approvals.length === summary.eligibleVotersCount;
}

function approvalsNeeded(pubId) {
  const s = getVoteSummary(pubId);
  return Math.max(0, (s.eligibleVotersCount || 0) - (s.approvals ? s.approvals.length : 0));
}

function shouldCancelClaim(pubId) {
  const summary = getVoteSummary(pubId);
  return summary.requiredRejections > 0 && summary.rejections.length >= summary.requiredRejections;
}

// Elimina spunte e voti salvati se l'API non restituisce più quel pub o giocatore.
function cleanClaims() {
  const validPubIds = new Set(pubs.map(pub => String(pub.id)));
  claims = Object.fromEntries(
    Object.entries(claims).filter(([pubId, playerId]) => validPubIds.has(pubId) && PLAYER_BY_ID.has(playerId))
  );
  claimVotes = Object.fromEntries(
    Object.entries(claimVotes)
      .filter(([pubId]) => validPubIds.has(pubId) && claims[pubId])
      .map(([pubId, votes]) => [
        pubId,
        Object.fromEntries(
          Object.entries(votes).filter(([playerId, vote]) => PLAYER_BY_ID.has(playerId) && ["approve", "reject"].includes(vote))
        )
      ])
  );
  saveClaims();
  saveClaimVotes();
}

function playerStyleVars(player) {
  return "--player-color: " + escapeAttr(player.color) + "; --player-dark: " + escapeAttr(player.dark) + ";";
}

function claimStyleVars(player) {
  return "--claim-color: " + escapeAttr(player.color) + ";";
}

function getScore(playerId) {
  return Object.entries(claims)
    .filter(([pubId, claimedBy]) => claimedBy === playerId && isClaimValidated(pubId))
    .length;
}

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

function updateSidebarControls() {
  renderPlayerPicker();
  renderFilterTabs();
  updateResultSummary();
}

function getFilterCount(filterId) {
  return pubs.filter(pub => pubMatchesFilter(pub, filterId)).length;
}

function pubMatchesFilter(pub, filterId) {
  const claimedBy = getClaimPlayer(pub.id);

  if (filterId === "free") return !claimedBy;
  if (filterId === "pending") return Boolean(claimedBy) && !isClaimValidated(pub.id);
  if (filterId === "validated") return Boolean(claimedBy) && isClaimValidated(pub.id);
  if (filterId === "mine") return Boolean(claimedBy) && claimedBy.id === activePlayerId;
  return true;
}

function getSearchQuery() {
  return els.searchInput.value.trim().toLowerCase();
}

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

function updateResultSummary() {
  const noun = filteredPubs.length === 1 ? "risultato" : "risultati";
  els.resultSummary.textContent = filteredPubs.length + " " + noun;
  els.clearBtn.disabled = !getSearchQuery() && activeFilter === "all";
  els.fitBtn.disabled = isLoadingPubs || !pubs.length;
  els.nearMeBtn.disabled = isLocating || isLoadingPubs || !pubs.length;
  els.refreshDataBtn.disabled = isLoadingPubs;
}

function setActiveFilter(filterId, options = {}) {
  if (!FILTER_BY_ID.has(filterId)) return;
  activeFilter = filterId;
  saveActiveFilter();
  filterPubs(options);
}

function setActivePlayer(playerId) {
  if (!PLAYER_BY_ID.has(playerId)) return;
  activePlayerId = playerId;
  saveActivePlayerId();
  renderPlayerPicker();
  map.closePopup();
  filterPubs({ fit: false });
  setStatus("Giocatore attivo: " + getActivePlayer().name + ".", "good");
}

function markerStyleFor(pub) {
  const player = getClaimPlayer(pub.id);
  if (!player) return freeMarkerStyle;
  return {
    radius: 8,
    color: "#ffffff",
    weight: 3,
    opacity: 1,
    fillColor: player.color,
    fillOpacity: 1,
    className: "pub-marker pub-marker-claimed"
  };
}

// Ogni pub può essere segnato da un solo giocatore; gli altri restano bloccati.
async function claimPub(pubId, playerId) {
  const key = String(pubId);
  const pub = pubs.find(item => item.id === key);
  const player = getPlayer(playerId);
  if (!pub || !player) return;

  const existingPlayer = getClaimPlayer(key);
  if (existingPlayer && existingPlayer.id !== player.id) {
    setStatus(pub.name + " è già stato visitato da " + existingPlayer.name + ".", "bad");
    focusPub(key);
    return;
  }

  if (!(await insertCloudClaim(key, player.id))) {
    await loadCloudClaims();
    filterPubs({ fit: false });
    const remotePlayer = getClaimPlayer(key);
    const message = remotePlayer
      ? pub.name + " è già stato visitato da " + remotePlayer.name + "."
      : "Non riesco a salvare la spunta nel database condiviso.";
    setStatus(message, "bad");
    focusPub(key);
    return;
  }

  claims[key] = player.id;
  delete claimVotes[key];
  saveClaims();
  saveClaimVotes();
  filterPubs({ fit: false });
  setStatus(pub.name + " segnato per " + player.name + ". In attesa di validazione.", "good");
  focusPub(key);
}

async function unclaimPub(pubId) {
  const key = String(pubId);
  const pub = pubs.find(item => item.id === key);
  const existingPlayer = getClaimPlayer(key);
  if (!pub || !existingPlayer) return;

  if (existingPlayer.id !== activePlayerId) {
    setStatus("Spunta bloccata: " + pub.name + " è di " + existingPlayer.name + ".", "bad");
    focusPub(key);
    return;
  }

  if (!(await deleteCloudClaim(key, existingPlayer.id))) {
    await loadCloudClaims();
    filterPubs({ fit: false });
    setStatus("Non riesco a rimuovere la spunta dal database condiviso.", "bad");
    focusPub(key);
    return;
  }

  delete claims[key];
  delete claimVotes[key];
  saveClaims();
  saveClaimVotes();
  filterPubs({ fit: false });
  setStatus("Spunta rimossa da " + pub.name + ".", "good");
  focusPub(key);
}

async function voteOnClaim(pubId, voterId, vote) {
  const key = String(pubId);
  const pub = pubs.find(item => item.id === key);
  const claimedBy = getClaimPlayer(key);
  const voter = getPlayer(voterId);
  if (!pub || !claimedBy || !voter || !["approve", "reject"].includes(vote)) return;

  if (claimedBy.id === voter.id) {
    setStatus("Non puoi validare una visita segnata da te.", "bad");
    focusPub(key);
    return;
  }

  if (!(await upsertCloudVote(key, voter.id, vote))) {
    await loadCloudClaims();
    cleanClaims();
    filterPubs({ fit: false });
    setStatus("Non riesco a salvare la validazione nel database condiviso.", "bad");
    focusPub(key);
    return;
  }

  claimVotes[key] = claimVotes[key] || {};
  claimVotes[key][voter.id] = vote;
  saveClaimVotes();

  if (shouldCancelClaim(key)) {
    if (!(await deleteCloudClaim(key, claimedBy.id))) {
      await loadCloudClaims();
      cleanClaims();
      filterPubs({ fit: false });
      setStatus("Visita rifiutata, ma non riesco ad annullarla nel database condiviso.", "bad");
      focusPub(key);
      return;
    }

    delete claims[key];
    delete claimVotes[key];
    saveClaims();
    saveClaimVotes();
    filterPubs({ fit: false });
    setStatus("Visita annullata: " + pub.name + " è stata rifiutata dagli altri giocatori.", "bad");
    focusPub(key);
    return;
  }

  filterPubs({ fit: false });
  // Mostra messaggi diversi se la validazione è completa o parziale
  if (vote === "approve") {
    if (isClaimValidated(key)) {
      setStatus("Visita validata: " + pub.name + ".", "good");
    } else {
      setStatus("Validazione registrata da " + voter.name + ".", "good");
    }
  } else {
    setStatus("Visita rifiutata da " + voter.name + ".", "bad");
  }
  focusPub(key);
}

function validationStateHTML(pub) {
  const summary = getVoteSummary(pub.id);
  const approvals = playerNamesText(summary.approvals);
  const rejections = playerNamesText(summary.rejections);
  const pending = playerNamesText(summary.pending);

  // Se tutte le approvazioni sono presenti, mostra lo stato "Validato".
  if (isClaimValidated(pub.id)) {
    return [
      '<div class="popup-state claimed" style="' + claimStyleVars(summary.approvals[0]) + '">Validato da ' + escapeHTML(approvals) + '</div>',
      pending ? '<div class="popup-detail">Ancora senza voto: ' + escapeHTML(pending) + '</div>' : ""
    ].join("");
  }

  // Se ci sono approvazioni ma non complete, segnala come parziale
  if (summary.approvals.length) {
    return [
      '<div class="popup-state pending">Parzialmente validato da ' + escapeHTML(approvals) + '</div>',
      pending ? '<div class="popup-detail">Ancora senza voto: ' + escapeHTML(pending) + '</div>' : ""
    ].join("");
  }

  if (summary.rejections.length) {
    return [
      '<div class="popup-state rejected">Contestato da ' + escapeHTML(rejections),
      ' (' + summary.rejections.length + '/' + summary.requiredRejections + ' rifiuti)</div>',
      pending ? '<div class="popup-detail">' + (summary.pending.length === 1 ? "Manca: " : "Mancano: ") + escapeHTML(pending) + '</div>' : ""
    ].join("");
  }

  return '<div class="popup-state pending">In attesa di ' + escapeHTML(pending || "validazione") + '</div>';
}

function voteControlsHTML(pub, activePlayer, claimedBy) {
  if (activePlayer.id === claimedBy.id) {
    return [
      '<button class="popup-action secondary" type="button" data-game-action="unclaim"',
      ' data-pub-id="' + escapeAttr(pub.id) + '">Togli spunta</button>'
    ].join("");
  }

  const currentVote = getClaimVotes(pub.id)[activePlayer.id] || "";
  return [
    '<div class="popup-vote-actions">',
    '<button class="popup-action" type="button" data-game-action="approve"',
    ' data-pub-id="' + escapeAttr(pub.id) + '"',
    ' data-player-id="' + escapeAttr(activePlayer.id) + '"',
    ' style="' + playerStyleVars(activePlayer) + '">',
    currentVote === "approve" ? "Validato da te" : "Valida visita",
    '</button>',
    '<button class="popup-action secondary" type="button" data-game-action="reject"',
    ' data-pub-id="' + escapeAttr(pub.id) + '"',
    ' data-player-id="' + escapeAttr(activePlayer.id) + '">',
    currentVote === "reject" ? "Rifiutato da te" : "Rifiuta",
    '</button>',
    '</div>'
  ].join("");
}

function claimControlsHTML(pub) {
  const activePlayer = getActivePlayer();
  const claimedBy = getClaimPlayer(pub.id);

  if (!claimedBy) {
    return [
      '<div class="popup-game">',
      '<div class="popup-state">Pub libero</div>',
      '<button class="popup-action" type="button" data-game-action="claim"',
      ' data-pub-id="' + escapeAttr(pub.id) + '"',
      ' data-player-id="' + escapeAttr(activePlayer.id) + '"',
      ' style="' + playerStyleVars(activePlayer) + '">',
      'Metti spunta per ' + escapeHTML(activePlayer.name),
      '</button>',
      '</div>'
    ].join("");
  }

  return [
    '<div class="popup-game">',
    '<div class="popup-state claimed" style="' + claimStyleVars(claimedBy) + '">',
    'Visitato da ' + escapeHTML(claimedBy.name),
    '</div>',
    validationStateHTML(pub),
    voteControlsHTML(pub, activePlayer, claimedBy),
    // Suggerimento UX: mostra quante approvazioni mancano (se non validato)
    (isClaimValidated(pub.id) ? '' : ('<div class="popup-detail">Serve l\'approvazione di ' + approvalsNeeded(pub.id) + ' giocatori per validare.</div>')),
    '</div>'
  ].join("");
}

function apiURL(page) {
  const url = new URL(PUBS_API_URL);
  url.searchParams.set("per_page", String(PUBS_API_PAGE_SIZE));
  url.searchParams.set("page", String(page));
  url.searchParams.set("_fields", PUBS_API_FIELDS);
  url.searchParams.set("orderby", "id");
  url.searchParams.set("order", "asc");
  return url.toString();
}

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

// Converte la risposta Wetherspoon nel formato più piccolo usato dal gioco.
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

function isCopySlug(pub) {
  return /-\d+$/.test(pub.slug || "");
}

function preferPub(existingPub, candidatePub) {
  if (isCopySlug(existingPub) && !isCopySlug(candidatePub)) return candidatePub;
  return existingPub;
}

// L'API può esporre duplicati con lo stesso jdw_pub_id: ne teniamo uno solo.
function dedupePubs(pubsToDedupe) {
  const byId = new Map();
  pubsToDedupe.forEach(pub => {
    const existingPub = byId.get(pub.id);
    byId.set(pub.id, existingPub ? preferPub(existingPub, pub) : pub);
  });
  return Array.from(byId.values());
}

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
    console.warn("Cache pub non leggibile", error);
    return null;
  }
}

function savePubsCache(payload) {
  try {
    localStorage.setItem(PUBS_CACHE_STORAGE_KEY, JSON.stringify(payload));
  } catch (error) {
    console.warn("Cache pub non salvata", error);
  }
}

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

async function fetchPubsFromAPI() {
  const firstPage = await fetchAPIPubsPage(1);
  const totalPages = Math.max(firstPage.totalPages, 1);
  const remainingPages = [];

  for (let page = 2; page <= totalPages; page += 1) {
    remainingPages.push(fetchAPIPubsPage(page));
  }

  const remainingResults = await Promise.all(remainingPages);
  const data = [firstPage, ...remainingResults].flatMap(result => result.data);

  if (!data.length) throw new Error("API senza pub");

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

function setPubsLoading(value) {
  isLoadingPubs = value;
  els.refreshDataBtn.textContent = value ? "Aggiorno..." : "Aggiorna dati";
  updateResultSummary();
}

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

        console.warn("API pub non raggiungibile, uso cache locale", error);
        pubPayload = staleCache;
        loadedFromCache = true;
        loadedFromStaleCache = true;
      }
    }

    pubs = pubPayload.pubs;
    const cloudLoaded = await loadCloudClaims();
    cleanClaims();

    const details = [];
    details.push(
      loadedFromCache
        ? (loadedFromStaleCache ? "cache locale non aggiornata" : "cache locale") + ", " + formatCacheAge(pubPayload.savedAt)
        : "dati live"
    );
    if (pubPayload.duplicateCount) details.push(pubPayload.duplicateCount + " duplicati esclusi");
    if (cloudLoaded) details.push("database condiviso attivo");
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

function popupHTML(pub) {
  const address = pub.fullAddress || [pub.street, pub.locality, pub.region, pub.postcode].filter(Boolean).join(", ");
  const phone = pub.telephone ? '<div class="popup-phone">' + escapeHTML(pub.telephone) + '</div>' : "";
  const link = pub.url
    ? '<a class="popup-link" href="' + escapeAttr(pub.url) + '" target="_blank" rel="noopener">Apri pagina pub</a>'
    : "";

  return [
    '<div class="popup-title">' + escapeHTML(pub.name) + '</div>',
    '<div class="popup-address">' + escapeHTML(address) + '</div>',
    distanceHTML(pub, "popup-distance"),
    phone,
    link,
    claimControlsHTML(pub)
  ].join("");
}

function renderMarkers() {
  markersLayer.clearLayers();
  markerById.clear();

  filteredPubs.forEach(pub => {
    const marker = L.circleMarker([pub.lat, pub.lng], markerStyleFor(pub)).bindPopup(() => popupHTML(pub));
    marker.on("popupopen", () => {
      selectedPubId = pub.id;
      renderResults();
      scrollSelectedResult();
    });
    marker.addTo(markersLayer);
    markerById.set(pub.id, marker);
  });
}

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
        '</article>'
      ].join("");
    })
    .join("");

  if (filteredPubs.length > 500) {
    els.results.insertAdjacentHTML("beforeend", '<div class="empty">Mostrati i primi 500 risultati. Usa la ricerca per restringere.</div>');
  }
}

function resultStateHTML(pub, claimedBy) {
  if (!claimedBy) return '<div class="card-state">Libero</div>';

  const summary = getVoteSummary(pub.id);
  const total = summary.eligibleVotersCount || summary.requiredRejections || 0;

  if (isClaimValidated(pub.id)) {
    return '<div class="card-state claimed" style="' + claimStyleVars(claimedBy) + '">Validato</div>';
  }

  if (summary.approvals.length) {
    return '<div class="card-state partial" style="' + claimStyleVars(claimedBy) + '">Parziale ' + summary.approvals.length + '/' + total + '</div>';
  }

  if (summary.rejections.length) {
    return '<div class="card-state rejected">Contestato ' + summary.rejections.length + '/' + total + '</div>';
  }

  return '<div class="card-state pending">Attesa 0/' + total + '</div>';
}

function resultOwnerHTML(pub, claimedBy) {
  const summary = getVoteSummary(pub.id);
  const pending = playerNamesText(summary.pending);
  const approvals = playerNamesText(summary.approvals);
  const rejections = playerNamesText(summary.rejections);
  let text = "Segnato da " + claimedBy.name;

  if (isClaimValidated(pub.id)) {
    text = "Validato per " + claimedBy.name + (approvals ? " da " + approvals : "");
  } else if (summary.approvals.length) {
    const needed = approvalsNeeded(pub.id);
    text = "Parzialmente validato da " + approvals + " per " + claimedBy.name;
    if (needed > 0) text += ". Mancano " + needed + (needed === 1 ? " approvazione" : " approvazioni");
  } else if (summary.rejections.length) {
    text = "Contestato da " + rejections + " per " + claimedBy.name;
  }

  if (pending) {
    text += ". " + (summary.pending.length === 1 ? "Manca " : "Mancano ") + pending;
  }

  return '<div class="card-owner" style="' + claimStyleVars(claimedBy) + '">' + escapeHTML(text) + '</div>';
}

function render() {
  renderMarkers();
  renderResults();
  updateSidebarControls();
}

function filterPubs(options = {}) {
  const query = getSearchQuery();
  filteredPubs = sortPubsByDistance(
    pubs.filter(pub => pubMatchesFilter(pub, activeFilter) && pubMatchesSearch(pub, query))
  );

  render();
  if (options.fit !== false) fitToVisible(false);
}

function fitToVisible(animate = true) {
  const pubsToFit = filteredPubs.length ? filteredPubs : pubs;
  if (!pubsToFit.length) return;
  const bounds = L.latLngBounds(pubsToFit.map(pub => [pub.lat, pub.lng]));
  map.fitBounds(bounds, { padding: [40, 40], animate, maxZoom: 14 });
}

function setLocating(value) {
  isLocating = value;
  els.nearMeBtn.textContent = value ? "Localizzo..." : "Vicino a me";
  updateResultSummary();
}

function positionAccuracy(position) {
  return Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : Infinity;
}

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

function toRadians(degrees) {
  return degrees * Math.PI / 180;
}

function distanceMeters(fromLat, fromLng, toLat, toLng) {
  const fromRadians = toRadians(fromLat);
  const toRadiansValue = toRadians(toLat);
  const deltaLat = toRadians(toLat - fromLat);
  const deltaLng = toRadians(toLng - fromLng);
  const halfChord = Math.sin(deltaLat / 2) ** 2
    + Math.cos(fromRadians) * Math.cos(toRadiansValue) * Math.sin(deltaLng / 2) ** 2;

  return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(halfChord), Math.sqrt(1 - halfChord));
}

function findNearestPub(coords) {
  return pubs.reduce((nearest, pub) => {
    const distance = distanceMeters(coords.latitude, coords.longitude, pub.lat, pub.lng);
    if (!nearest || distance < nearest.distanceMeters) {
      return { pub, distanceMeters: distance };
    }

    return nearest;
  }, null);
}

function formatDistance(meters) {
  if (meters < 1000) return Math.round(meters) + " m";
  const value = meters / 1000;
  const formatter = new Intl.NumberFormat("it-IT", {
    maximumFractionDigits: value < 10 ? 1 : 0
  });
  return formatter.format(value) + " km";
}

function setLastUserPosition(position) {
  lastUserCoords = {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracy: positionAccuracy(position),
    timestamp: position.timestamp || Date.now()
  };
}

function distanceFromUser(pub) {
  if (!lastUserCoords) return null;
  return distanceMeters(lastUserCoords.latitude, lastUserCoords.longitude, pub.lat, pub.lng);
}

function sortPubsByDistance(pubsToSort) {
  if (!lastUserCoords) return pubsToSort;

  return pubsToSort.slice().sort((firstPub, secondPub) => {
    const firstDistance = distanceFromUser(firstPub);
    const secondDistance = distanceFromUser(secondPub);
    return firstDistance - secondDistance;
  });
}

function distanceHTML(pub, className) {
  const distance = distanceFromUser(pub);
  if (!Number.isFinite(distance)) return "";
  return '<div class="' + className + '">Distanza da te: ' + escapeHTML(formatDistance(distance)) + '</div>';
}

function ensurePubVisible(pubId) {
  if (filteredPubs.some(pub => pub.id === pubId)) return false;

  els.searchInput.value = "";
  activeFilter = "all";
  saveActiveFilter();
  filterPubs({ fit: false });
  return true;
}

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

function geolocationUnavailableMessage() {
  const secureContextHint = window.isSecureContext ? "" : " Apri la pagina da HTTPS o localhost per abilitarlo.";
  return "GPS non disponibile in questo browser." + secureContextHint;
}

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

function scrollSelectedResult() {
  const selectedCard = els.results.querySelector(".card.is-selected");
  if (!selectedCard) return;
  selectedCard.scrollIntoView({ block: "nearest" });
}

function htmlToText(value) {
  const doc = new DOMParser().parseFromString(String(value || ""), "text/html");
  return doc.body.textContent || "";
}

function escapeHTML(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttr(value) {
  return escapeHTML(value).replaceAll("`", "&#096;");
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;

  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(error => {
      console.warn("Service worker non registrato", error);
    });
  });
}

// Eventi UI: giocatori, ricerca, mappa e azioni nei popup.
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
  setActivePlayer(button.dataset.playerId);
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
els.clearBtn.addEventListener("click", () => {
  els.searchInput.value = "";
  setActiveFilter("all");
});

document.addEventListener("click", event => {
  const button = event.target.closest("[data-game-action]");
  if (!button || button.disabled) return;
  const pubId = button.dataset.pubId;
  if (button.dataset.gameAction === "claim") {
    claimPub(pubId, button.dataset.playerId);
  } else if (button.dataset.gameAction === "unclaim") {
    unclaimPub(pubId);
  } else if (button.dataset.gameAction === "approve") {
    voteOnClaim(pubId, button.dataset.playerId, "approve");
  } else if (button.dataset.gameAction === "reject") {
    voteOnClaim(pubId, button.dataset.playerId, "reject");
  }
}, true);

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

renderPlayerPicker();
updateSidebarControls();
registerServiceWorker();

try {
  loadPubsFromAPI();
} catch (error) {
  console.error(error);
  setStatus("Errore iniziale nello script. Controlla la console del browser.", "bad");
}
