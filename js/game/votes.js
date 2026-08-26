/**
 * @file game/votes.js
 * @description Peer validation, consensus and vote actions.
 */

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
    eligibleVotersCount: eligibleVoters.length,
    requiredRejections: eligibleVoters.length
  };
}

/**
 * Formats a list of players into a human-readable comma/and string (e.g. "Daniel e Stefano").
 * @param {Player[]} players - List of player objects
 * @returns {string} Formatted string
 */
function playerNamesText(players) {
  const names = players.map(player => player.name);
  if (!names.length) return "";
  if (names.length === 1) return names[0];
  return names.slice(0, -1).join(", ") + " e " + names[names.length - 1];
}

/**
 * Determines whether a pub claim is fully validated.
 * A visit is validated ONLY when ALL other eligible players have approved it.
 * @param {string|number} pubId - Unique pub ID
 * @returns {boolean} True if all peer approvals are present
 */
function isClaimValidated(pubId) {
  const summary = getVoteSummary(pubId);
  return summary.eligibleVotersCount > 0 && summary.approvals.length === summary.eligibleVotersCount;
}

/**
 * Calculates how many additional peer approvals are required for full validation.
 * @param {string|number} pubId - Unique pub ID
 * @returns {number} Number of remaining approvals needed
 */
function approvalsNeeded(pubId) {
  const s = getVoteSummary(pubId);
  return Math.max(0, (s.eligibleVotersCount || 0) - (s.approvals ? s.approvals.length : 0));
}

/**
 * Checks whether a claim should be automatically canceled due to unanimous peer rejection.
 * @param {string|number} pubId - Unique pub ID
 * @returns {boolean} True if all opponents rejected the claim
 */
function shouldCancelClaim(pubId) {
  const summary = getVoteSummary(pubId);
  return summary.requiredRejections > 0 && summary.rejections.length >= summary.requiredRejections;
}

/**
 * Cleans orphaned claims and votes from local memory if pubs or players no longer exist.
 */

function getScore(playerId) {
  return Object.entries(claims)
    .filter(([pubId, claimedBy]) => claimedBy === playerId && isClaimValidated(pubId))
    .length;
}

/**
 * Renders the top player picker tab buttons with live scores.
 */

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
    setStatus("Validazione salvata nella coda offline.", "bad");
    focusPub(key);
    return;
  }

  claimVotes[key] = claimVotes[key] || {};
  claimVotes[key][voter.id] = vote;
  saveClaimVotes();

  if (shouldCancelClaim(key)) {
    const proof = getClaimProof(key);
    await deleteCloudClaim(key, claimedBy.id);
    if (proof && proof.photoPath) {
      deleteProofPhoto(proof.photoPath);
    }
    delete claims[key];
    delete claimVotes[key];
    delete claimProofs[key];
    saveClaims();
    saveClaimVotes();
    saveClaimProofs();
    filterPubs({ fit: false });
    setStatus("Visita annullata: " + pub.name + " è stata rifiutata dagli altri giocatori.", "bad");
    showToast(`Visita a ${pub.name} annullata (rifiuto unanime)`, "bad", "❌");
    focusPub(key);
    return;
  }

  filterPubs({ fit: false });
  if (vote === "approve") {
    if (isClaimValidated(key)) {
      setStatus("Visita validata: " + pub.name + ".", "good");
      showToast(`🎉 Visita validata per ${claimedBy.name}!`, "good", "🏆");
    } else {
      setStatus("Validazione registrata da " + voter.name + ".", "good");
      showToast(`Approvazione registrata da ${voter.name}`, "good", "👍");
    }
  } else {
    setStatus("Visita rifiutata da " + voter.name + ".", "bad");
    showToast(`Visita contestata da ${voter.name}`, "bad", "👎");
  }
  focusPub(key);
}

/* ==========================================================================
   12. HTML Popup & Card Component Builders
   ========================================================================== */

/**
 * Builds an upload control for the proof photo required when claiming a pub.
 * @param {Object} pub - Pub object
 * @returns {string} HTML markup
 */

Object.assign(globalThis, {
  getVoteSummary,
  playerNamesText,
  isClaimValidated,
  approvalsNeeded,
  shouldCancelClaim,
  getScore,
  voteOnClaim
});
