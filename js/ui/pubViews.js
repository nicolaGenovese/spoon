/**
 * @file ui/pubViews.js
 * @description HTML builders for map popups and sidebar pub cards.
 */

function playerStyleVars(player) {
  return "--player-color: " + escapeAttr(player.color) + "; --player-dark: " + escapeAttr(player.dark) + ";";
}

/**
 * Generates CSS custom property inline strings for claim accents.
 * @param {Player} player - Player object
 * @returns {string} Inline style declaration
 */
function claimStyleVars(player) {
  return "--claim-color: " + escapeAttr(player.color) + ";";
}

/**
 * Calculates a player's official score (count of fully validated pub visits).
 * @param {string} playerId - Player ID
 * @returns {number} Score count
 */

function proofUploadHTML(pub) {
  const inputId = "proof-photo-" + sanitizeStoragePathSegment(pub.id);
  return [
    '<div class="popup-proof-upload">',
    '<label for="' + escapeAttr(inputId) + '">Foto prova visita</label>',
    '<input id="' + escapeAttr(inputId) + '" class="popup-proof-input" type="file"',
    ' accept="image/*" capture="environment"',
    ' data-proof-input data-pub-id="' + escapeAttr(pub.id) + '" />',
    '<div class="popup-proof-hint">Scatta o scegli una foto del pub prima di segnare la visita.</div>',
    '</div>'
  ].join("");
}

/**
 * Builds the proof photo preview shown on claimed pub popups.
 * @param {Object} pub - Pub object
 * @returns {string} HTML markup
 */
function claimProofHTML(pub) {
  const proof = getClaimProof(pub.id);
  if (!proof) return "";

  const uploadedAt = proof.uploadedAt ? new Date(proof.uploadedAt) : null;
  const uploadedText = uploadedAt && Number.isFinite(uploadedAt.getTime())
    ? uploadedAt.toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" })
    : "";
  const image = proof.photoUrl
    ? '<a class="popup-proof-link" href="' + escapeAttr(proof.photoUrl) + '" target="_blank" rel="noopener"><img class="popup-proof-image" src="' + escapeAttr(proof.photoUrl) + '" alt="Foto prova visita per ' + escapeAttr(pub.name) + '" loading="lazy" /></a>'
    : '<div class="popup-proof-missing">Foto salvata nello Storage: ' + escapeHTML(proof.photoPath || "path non disponibile") + '</div>';

  return [
    '<div class="popup-proof-card">',
    '<div class="popup-proof-title">Prova visita caricata</div>',
    image,
    uploadedText ? '<div class="popup-proof-time">Caricata: ' + escapeHTML(uploadedText) + '</div>' : "",
    '</div>'
  ].join("");
}

/**
 * Builds the HTML string describing the peer-validation status badge in map popups.
 * @param {Object} pub - Pub object
 * @returns {string} HTML markup
 */
function validationStateHTML(pub) {
  const summary = getVoteSummary(pub.id);
  const approvals = playerNamesText(summary.approvals);
  const rejections = playerNamesText(summary.rejections);
  const pending = playerNamesText(summary.pending);

  if (isClaimValidated(pub.id)) {
    return [
      '<div class="popup-state claimed" style="' + claimStyleVars(summary.approvals[0]) + '">Validato da ' + escapeHTML(approvals) + '</div>',
      pending ? '<div class="popup-detail">Ancora senza voto: ' + escapeHTML(pending) + '</div>' : ""
    ].join("");
  }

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

/**
 * Builds the HTML action buttons (Approve / Reject / Unclaim) inside map popups.
 * @param {Object} pub - Pub object
 * @param {Player} activePlayer - Currently active player
 * @param {Player} claimedBy - Player who claimed the pub
 * @returns {string} HTML markup
 */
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

/**
 * Builds the full interactive game container for a map popup.
 * @param {Object} pub - Pub object
 * @returns {string} HTML markup
 */
function claimControlsHTML(pub) {
  const activePlayer = getActivePlayer();
  const claimedBy = getClaimPlayer(pub.id);

  if (!claimedBy) {
    return [
      '<div class="popup-game">',
      '<div class="popup-state">Pub libero</div>',
      proofUploadHTML(pub),
      '<button class="popup-action" type="button" data-game-action="claim"',
      ' data-pub-id="' + escapeAttr(pub.id) + '"',
      ' data-player-id="' + escapeAttr(activePlayer.id) + '"',
      ' style="' + playerStyleVars(activePlayer) + '">',
      'Metti spunta con foto per ' + escapeHTML(activePlayer.name),
      '</button>',
      '</div>'
    ].join("");
  }

  return [
    '<div class="popup-game">',
    '<div class="popup-state claimed" style="' + claimStyleVars(claimedBy) + '">',
    'Visitato da ' + escapeHTML(claimedBy.name),
    '</div>',
    claimProofHTML(pub),
    validationStateHTML(pub),
    voteControlsHTML(pub, activePlayer, claimedBy),
    (isClaimValidated(pub.id) ? '' : ('<div class="popup-detail">Serve l\'approvazione di ' + approvalsNeeded(pub.id) + ' giocatori per validare.</div>')),
    '</div>'
  ].join("");
}

/**
 * Generates the full HTML markup for a Leaflet map marker popup.
 * @param {Object} pub - Pub object
 * @returns {string} HTML markup
 */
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

/**
 * Builds the status pill HTML for a pub card in the sidebar.
 * @param {Object} pub - Pub object
 * @param {Player|null} claimedBy - Claimant player or null
 * @returns {string} HTML markup
 */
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

/**
 * Builds the textual subtitle description for a claimed pub card in the sidebar.
 * @param {Object} pub - Pub object
 * @param {Player} claimedBy - Claimant player
 * @returns {string} HTML markup
 */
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

/**
 * Builds a compact proof photo indicator for result cards.
 * @param {Object} pub - Pub object
 * @returns {string} HTML markup
 */
function resultProofHTML(pub) {
  const proof = getClaimProof(pub.id);
  if (!proof) return "";
  return '<div class="card-proof">📷 Prova foto caricata</div>';
}

/* ==========================================================================
   13. JDW WordPress REST API Ingestion & Deduplication
   ========================================================================== */

/**
 * Constructs the paginated API URL for the Wetherspoon WordPress REST endpoint.
 * @param {number} page - Page number (1-indexed)
 * @returns {string} URL string
 */

Object.assign(globalThis, {
  playerStyleVars,
  claimStyleVars,
  proofUploadHTML,
  claimProofHTML,
  validationStateHTML,
  voteControlsHTML,
  claimControlsHTML,
  popupHTML,
  resultStateHTML,
  resultOwnerHTML,
  resultProofHTML
});
