/**
 * @file services/supabase.js
 * @description Supabase client, realtime synchronization and offline mutation queue.
 */

function saveSyncQueue() {
  localStorage.setItem(SYNC_QUEUE_STORAGE_KEY, JSON.stringify(syncQueue));
  updateSyncQueueButton();
}

/**
 * Updates the visibility and badge count of the offline sync button in the UI.
 */
function updateSyncQueueButton() {
  if (!els.syncQueueBtn) return;
  if (syncQueue.length > 0) {
    els.syncQueueBtn.style.display = "inline-block";
    els.syncQueueBtn.textContent = `Sincronizza (${syncQueue.length} offline)`;
  } else {
    els.syncQueueBtn.style.display = "none";
  }
}

/**
 * Enqueues a failed mutation for automatic background synchronization.
 * @param {Object} mutation - Action descriptor
 */
function queueOfflineMutation(mutation) {
  syncQueue.push(mutation);
  saveSyncQueue();
  showToast(`Azione salvata offline (${syncQueue.length} in attesa)`, "bad", "📶");
}

/**
 * Replays all queued mutations to Supabase upon network reconnection.
 */
async function processOfflineSyncQueue() {
  if (!syncQueue.length || !isCloudConfigured() || !navigator.onLine) return;
  const queueToProcess = [...syncQueue];
  syncQueue = [];
  saveSyncQueue();

  showToast(`Sincronizzazione di ${queueToProcess.length} azioni offline...`, "", "🔄");
  let succeeded = 0;
  for (const item of queueToProcess) {
    let ok = false;
    if (item.type === "claim") {
      ok = await insertCloudClaim(item.pubId, item.playerId, item.proof || null, true);
    } else if (item.type === "unclaim") {
      ok = await deleteCloudClaim(item.pubId, item.playerId, true);
    } else if (item.type === "vote") {
      ok = await upsertCloudVote(item.pubId, item.voterId, item.vote, true);
    }
    if (ok) succeeded++;
  }

  await loadCloudClaims();
  filterPubs({ fit: false });
  showToast(`Sincronizzazione completata: ${succeeded}/${queueToProcess.length} salvate.`, "good", "✅");
}

/**
 * Sets up Supabase Realtime channel subscriptions on tables pub_claims and pub_claim_votes.
 */
function setupSupabaseRealtime() {
  const client = getCloudClient();
  if (!client || realtimeChannel) return;

  try {
    realtimeChannel = client
      .channel("public:pub_race_realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: CLOUD_TABLE }, payload => {
        handleRealtimeClaimChange(payload);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: CLOUD_VOTES_TABLE }, payload => {
        handleRealtimeVoteChange(payload);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          console.log("Supabase Realtime connected");
        }
      });
  } catch (err) {
    console.warn("Realtime subscription failed", err);
  }
}

/**
 * Handles incoming realtime claim change events from peer players.
 * @param {Object} payload - Realtime change payload
 */
function handleRealtimeClaimChange(payload) {
  const { eventType, new: newRow, old: oldRow } = payload;
  if (eventType === "INSERT" || eventType === "UPDATE") {
    if (newRow && newRow.pub_id && PLAYER_BY_ID.has(newRow.player_id)) {
      const pubId = String(newRow.pub_id);
      claims[pubId] = newRow.player_id;
      syncClaimProofFromRow(newRow);
      const player = getPlayer(newRow.player_id);
      const pub = pubs.find(p => p.id === pubId);
      const pubName = pub ? pub.name : "un pub";
      if (player && player.id !== activePlayerId) {
        const proof = getClaimProof(pubId);
        if (proof) {
          markClaimProofNotificationsSeen(activePlayerId, proofTimestampMs(proof) || Date.now());
          showToast(`${player.name} ha caricato una prova per ${pubName}!`, "good", "📷");
        } else {
          showToast(`${player.name} ha segnato ${pubName}!`, "good", "🍻");
        }
      }
    }
  } else if (eventType === "DELETE") {
    if (oldRow && oldRow.pub_id) {
      delete claims[String(oldRow.pub_id)];
      delete claimVotes[String(oldRow.pub_id)];
      delete claimProofs[String(oldRow.pub_id)];
    }
  }
  saveClaims();
  saveClaimVotes();
  saveClaimProofs();
  render();
}

/**
 * Handles incoming realtime peer validation votes from opponents.
 * @param {Object} payload - Realtime change payload
 */
function handleRealtimeVoteChange(payload) {
  const { new: newRow } = payload;
  if (newRow && newRow.pub_id && newRow.voter_id && newRow.vote) {
    const pubId = String(newRow.pub_id);
    claimVotes[pubId] = claimVotes[pubId] || {};
    claimVotes[pubId][newRow.voter_id] = newRow.vote;
    saveClaimVotes();

    const voter = getPlayer(newRow.voter_id);
    const pub = pubs.find(p => p.id === pubId);
    const pubName = pub ? pub.name : "un pub";
    if (voter && voter.id !== activePlayerId) {
      if (newRow.vote === "approve") {
        showToast(`${voter.name} ha validato ${pubName}!`, "good", "👍");
      } else {
        showToast(`${voter.name} ha rifiutato ${pubName}!`, "bad", "👎");
      }
    }

    if (shouldCancelClaim(pubId)) {
      delete claims[pubId];
      delete claimVotes[pubId];
      delete claimProofs[pubId];
      saveClaims();
      saveClaimVotes();
      saveClaimProofs();
    }
  }
  render();
}

/**
 * Initializes and returns the Supabase JavaScript client singleton.
 * Returns null if cloud syncing is disabled or misconfigured.
 * @returns {Object|null} Supabase client instance or null
 */
function getCloudClient() {
  if (!CLOUD_CONFIG.enabled || CLOUD_CONFIG.provider !== "supabase") return null;
  if (!CLOUD_CONFIG.supabaseUrl || !CLOUD_CONFIG.supabaseAnonKey || !window.supabase) return null;

  if (!cloudClient) {
    cloudClient = window.supabase.createClient(CLOUD_CONFIG.supabaseUrl, CLOUD_CONFIG.supabaseAnonKey);
  }

  return cloudClient;
}

/**
 * Checks whether Supabase cloud syncing is active and properly configured.
 * @returns {boolean} True if cloud client is ready
 */
function isCloudConfigured() {
  return Boolean(getCloudClient());
}

/**
 * Marks proof notifications as seen up to a timestamp for a player.
 * @param {string} playerId - Player ID
 * @param {number} timestampMs - Seen timestamp in milliseconds
 */

function markClaimProofNotificationsSeen(playerId, timestampMs) {
  if (!PLAYER_BY_ID.has(playerId) || !Number.isFinite(timestampMs)) return;
  const current = Number(claimProofNotificationState[playerId] || 0);
  claimProofNotificationState[playerId] = Math.max(current, timestampMs);
  saveClaimProofNotificationState();
}

/**
 * Converts Supabase database rows into the internal claims dictionary format.
 * @param {Array<{pub_id: string, player_id: string}>} rows - Raw rows from Supabase
 * @returns {Object<string, string>} Sanitized claims map
 */
function rowsToClaims(rows) {
  return Object.fromEntries(
    rows
      .filter(row => row.pub_id && PLAYER_BY_ID.has(row.player_id))
      .map(row => [String(row.pub_id), row.player_id])
  );
}

/**
 * Normalizes proof metadata from a Supabase pub_claims row.
 * @param {Object} row - Raw claim row
 * @returns {Object|null} Proof metadata or null when no proof exists
 */
function claimProofFromRow(row) {
  if (!row || !row.pub_id || !PLAYER_BY_ID.has(row.player_id)) return null;

  const photoPath = row.proof_photo_path || "";
  const photoUrl = row.proof_photo_url || "";
  if (!photoPath && !photoUrl) return null;

  return {
    playerId: row.player_id,
    photoPath,
    photoUrl,
    uploadedAt: row.proof_uploaded_at || row.claimed_at || "",
    claimedAt: row.claimed_at || ""
  };
}

/**
 * Updates local proof metadata from a single Supabase row.
 * @param {Object} row - Raw claim row
 */
function syncClaimProofFromRow(row) {
  const pubId = row && row.pub_id ? String(row.pub_id) : "";
  if (!pubId) return;
  const proof = claimProofFromRow(row);
  if (proof) {
    claimProofs[pubId] = proof;
  } else {
    delete claimProofs[pubId];
  }
}

/**
 * Converts Supabase claim rows into proof metadata indexed by pub ID.
 * @param {Array<Object>} rows - Raw rows from Supabase
 * @returns {Object<string, Object>} Sanitized proof map
 */
function rowsToClaimProofs(rows) {
  return (rows || []).reduce((proofsByPub, row) => {
    const proof = claimProofFromRow(row);
    if (proof) proofsByPub[String(row.pub_id)] = proof;
    return proofsByPub;
  }, {});
}

/**
 * Converts Supabase database rows into the internal validation votes dictionary format.
 * @param {Array<{pub_id: string, voter_id: string, vote: string}>} rows - Raw vote rows from Supabase
 * @returns {Object<string, Object<string, string>>} Sanitized votes map
 */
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

/**
 * Extracts a comparable timestamp from a proof row or normalized proof metadata.
 * @param {Object} rowOrProof - Supabase row or proof metadata
 * @returns {number} Timestamp in milliseconds or 0
 */
function proofTimestampMs(rowOrProof) {
  const value = rowOrProof
    ? (rowOrProof.proof_uploaded_at || rowOrProof.uploadedAt || rowOrProof.claimed_at || rowOrProof.claimedAt)
    : "";
  const timestamp = Date.parse(value || "");
  return Number.isFinite(timestamp) ? timestamp : 0;
}

/**
 * Builds notification rows from locally cached proof metadata.
 * @returns {Array<Object>} Rows shaped like Supabase claim rows
 */
function proofNotificationRowsFromCache() {
  return Object.entries(claimProofs).map(([pubId, proof]) => ({
    pub_id: pubId,
    player_id: proof.playerId || claims[pubId] || "",
    proof_photo_path: proof.photoPath || "",
    proof_photo_url: proof.photoUrl || "",
    proof_uploaded_at: proof.uploadedAt || "",
    claimed_at: proof.claimedAt || ""
  }));
}

/**
 * Shows in-app notifications for peer proof photos that appeared since last open.
 * @param {Array<Object>} rows - Supabase claim rows
 */
function notifyNewPeerClaimProofs(rows) {
  if (!Array.isArray(rows) || !PLAYER_BY_ID.has(activePlayerId)) return;

  const now = Date.now();
  const lastSeen = Number(claimProofNotificationState[activePlayerId] || 0);
  const since = lastSeen || (now - CLAIM_NOTIFICATION_LOOKBACK_MS);
  const proofRows = rows
    .filter(row => {
      if (!row || row.player_id === activePlayerId || !PLAYER_BY_ID.has(row.player_id)) return false;
      if (!row.proof_photo_path && !row.proof_photo_url) return false;
      return proofTimestampMs(row) > since;
    })
    .sort((a, b) => proofTimestampMs(a) - proofTimestampMs(b));

  const maxKnownTimestamp = rows.reduce((maxValue, row) => {
    if (!row || row.player_id === activePlayerId || (!row.proof_photo_path && !row.proof_photo_url)) {
      return maxValue;
    }
    return Math.max(maxValue, proofTimestampMs(row));
  }, 0);

  if (!proofRows.length) {
    markClaimProofNotificationsSeen(activePlayerId, Math.max(now, maxKnownTimestamp));
    return;
  }

  proofRows.slice(0, 3).forEach(row => {
    const player = getPlayer(row.player_id);
    const pub = pubs.find(item => item.id === String(row.pub_id));
    const playerName = player ? player.name : "Un giocatore";
    const pubName = pub ? pub.name : "un pub";
    showToast(`${playerName} ha caricato una prova per ${pubName}.`, "good", "📷");
  });

  if (proofRows.length > 3) {
    showToast(`Ci sono ${proofRows.length - 3} altre nuove prove visita da controllare.`, "", "🔔");
  }

  const maxNewTimestamp = proofRows.reduce((maxValue, row) => Math.max(maxValue, proofTimestampMs(row)), 0);
  markClaimProofNotificationsSeen(activePlayerId, Math.max(now, maxNewTimestamp));
}

/**
 * Fetches all claims and peer validation votes from Supabase and mirrors them into localStorage.
 * @returns {Promise<boolean>} True if cloud sync succeeded, false otherwise
 */
async function loadCloudClaims() {
  const client = getCloudClient();
  if (!client) return false;

  let [claimsResult, votesResult] = await Promise.all([
    client.from(CLOUD_TABLE).select("pub_id,player_id,claimed_at,proof_photo_path,proof_photo_url,proof_uploaded_at"),
    client.from(CLOUD_VOTES_TABLE).select("pub_id,voter_id,vote")
  ]);

  if (claimsResult.error) {
    const fallbackClaimsResult = await client.from(CLOUD_TABLE).select("pub_id,player_id,claimed_at");
    if (!fallbackClaimsResult.error) {
      claimsResult = fallbackClaimsResult;
      proofPhotoCloudReady = false;
      console.warn("Cloud claims loaded without proof-photo columns. Run supabase-schema.sql to enable photo proofs.");
    }
  } else {
    proofPhotoCloudReady = true;
  }

  if (claimsResult.error || votesResult.error) {
    console.warn("Cloud claims could not be fetched", claimsResult.error || votesResult.error);
    return false;
  }

  const claimRows = claimsResult.data || [];
  notifyNewPeerClaimProofs(claimRows);
  claims = rowsToClaims(claimRows);
  claimProofs = rowsToClaimProofs(claimRows);
  claimVotes = rowsToClaimVotes(votesResult.data || []);
  saveClaims();
  saveClaimProofs();
  saveClaimVotes();
  return true;
}

/**
 * Inserts a new pub visit claim into the Supabase database.
 * @param {string|number} pubId - Unique ID of the pub
 * @param {string} playerId - Player ID making the claim
 * @param {Object|null} [proof=null] - Uploaded proof photo metadata
 * @param {boolean} [isReplay=false] - Whether this is a replay from offline queue
 * @returns {Promise<boolean>} True if inserted successfully, false on failure
 */
async function insertCloudClaim(pubId, playerId, proof = null, isReplay = false) {
  if (typeof proof === "boolean") {
    isReplay = proof;
    proof = null;
  }

  const client = getCloudClient();
  if (!client) return true;

  try {
    const payload = {
      pub_id: String(pubId),
      player_id: playerId
    };

    if (proof) {
      payload.proof_photo_path = proof.photoPath || "";
      payload.proof_photo_url = proof.photoUrl || "";
      payload.proof_uploaded_at = proof.uploadedAt || new Date().toISOString();
    }

    const { error } = await client
      .from(CLOUD_TABLE)
      .insert(payload);

    if (error) {
      console.warn("Cloud claim could not be saved", error);
      const isConflict = error.code === "23505" || error.status === 409;
      if (!isReplay && !isConflict) queueOfflineMutation({ type: "claim", pubId, playerId, proof });
      return false;
    }

    return true;
  } catch (err) {
    if (!isReplay) queueOfflineMutation({ type: "claim", pubId, playerId, proof });
    return false;
  }
}

/**
 * Removes a pub visit claim from the Supabase database (cascades to votes).
 * @param {string|number} pubId - Unique ID of the pub
 * @param {string} playerId - Player ID owning the claim
 * @param {boolean} [isReplay=false] - Whether this is a replay from offline queue
 * @returns {Promise<boolean>} True if deleted successfully, false on failure
 */
async function deleteCloudClaim(pubId, playerId, isReplay = false) {
  const client = getCloudClient();
  if (!client) return true;

  try {
    const { error } = await client
      .from(CLOUD_TABLE)
      .delete()
      .eq("pub_id", String(pubId))
      .eq("player_id", playerId);

    if (error) {
      console.warn("Cloud claim could not be deleted", error);
      if (!isReplay) queueOfflineMutation({ type: "unclaim", pubId, playerId });
      return false;
    }

    return true;
  } catch (err) {
    if (!isReplay) queueOfflineMutation({ type: "unclaim", pubId, playerId });
    return false;
  }
}

/**
 * Upserts a peer validation vote into the Supabase database.
 * @param {string|number} pubId - Unique ID of the claimed pub
 * @param {string} voterId - Player ID casting the vote
 * @param {'approve'|'reject'} vote - Vote choice
 * @param {boolean} [isReplay=false] - Whether this is a replay from offline queue
 * @returns {Promise<boolean>} True if saved successfully, false on failure
 */
async function upsertCloudVote(pubId, voterId, vote, isReplay = false) {
  const client = getCloudClient();
  if (!client) return true;

  try {
    const { error } = await client
      .from(CLOUD_VOTES_TABLE)
      .upsert(
        { pub_id: String(pubId), voter_id: voterId, vote },
        { onConflict: "pub_id,voter_id" }
      );

    if (error) {
      console.warn("Cloud vote could not be saved", error);
      if (!isReplay) queueOfflineMutation({ type: "vote", pubId, voterId, vote });
      return false;
    }

    return true;
  } catch (err) {
    if (!isReplay) queueOfflineMutation({ type: "vote", pubId, voterId, vote });
    return false;
  }
}

Object.assign(globalThis, {
  saveSyncQueue,
  updateSyncQueueButton,
  queueOfflineMutation,
  processOfflineSyncQueue,
  setupSupabaseRealtime,
  handleRealtimeClaimChange,
  handleRealtimeVoteChange,
  getCloudClient,
  isCloudConfigured,
  markClaimProofNotificationsSeen,
  rowsToClaims,
  claimProofFromRow,
  syncClaimProofFromRow,
  rowsToClaimProofs,
  rowsToClaimVotes,
  proofTimestampMs,
  proofNotificationRowsFromCache,
  notifyNewPeerClaimProofs,
  loadCloudClaims,
  insertCloudClaim,
  deleteCloudClaim,
  upsertCloudVote
});
