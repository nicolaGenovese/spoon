/**
 * @file game/claims.js
 * @description Visit claim management, geofence confirmation and proof-photo storage.
 */

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes)) return "";
  if (bytes < 1024 * 1024) return Math.ceil(bytes / 1024) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1).replace(".", ",") + " MB";
}

/**
 * Validates an uploaded proof photo file before it is sent to Supabase Storage.
 * @param {File|null} file - Browser File object
 * @returns {string} Empty string when valid, otherwise user-facing error text
 */
function validateProofPhotoFile(file) {
  if (!file) return "Carica una foto come prova della visita prima di mettere la spunta.";
  const extension = String(file.name || "").split(".").pop().toLowerCase();
  const hasImageMime = Boolean(file.type && file.type.startsWith("image/"));
  const hasImageExtension = ["jpg", "jpeg", "png", "webp", "gif", "heic", "heif"].includes(extension);
  if (!hasImageMime && !hasImageExtension) return "Il file prova deve essere un'immagine.";
  if (file.size > PROOF_PHOTO_MAX_BYTES) {
    return "La foto è troppo grande: massimo " + formatFileSize(PROOF_PHOTO_MAX_BYTES) + ".";
  }
  return "";
}

/**
 * Sanitizes a storage path segment for predictable Supabase object names.
 * @param {string|number} value - Raw path segment
 * @returns {string} Safe path segment
 */
function sanitizeStoragePathSegment(value) {
  const cleaned = String(value || "item")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return cleaned || "item";
}

/**
 * Derives a safe file extension from browser file metadata.
 * @param {File} file - Browser File object
 * @returns {string} File extension without dot
 */
function proofFileExtension(file) {
  const nameExt = String(file.name || "").split(".").pop().toLowerCase();
  if (["jpg", "jpeg", "png", "webp", "gif", "heic", "heif"].includes(nameExt)) return nameExt;
  if (file.type === "image/png") return "png";
  if (file.type === "image/webp") return "webp";
  if (file.type === "image/gif") return "gif";
  if (file.type === "image/heic") return "heic";
  if (file.type === "image/heif") return "heif";
  return "jpg";
}

/**
 * Builds the Supabase Storage object path for a visit proof photo.
 * @param {string|number} pubId - Pub ID
 * @param {string} playerId - Player ID
 * @param {File} file - Browser File object
 * @returns {string} Storage object path
 */
function proofPhotoStoragePath(pubId, playerId, file) {
  const randomId = window.crypto && window.crypto.randomUUID
    ? window.crypto.randomUUID()
    : Math.random().toString(36).slice(2);
  const pubSegment = sanitizeStoragePathSegment(pubId);
  return [
    sanitizeStoragePathSegment(playerId),
    pubSegment,
    Date.now() + "-" + randomId + "." + proofFileExtension(file)
  ].join("/");
}

/**
 * Uploads a visit proof photo to Supabase Storage and returns public metadata.
 * @param {string|number} pubId - Pub ID
 * @param {string} playerId - Player ID
 * @param {File} file - Browser File object
 * @returns {Promise<Object>} Uploaded proof metadata
 */
async function uploadProofPhoto(pubId, playerId, file) {
  const validationError = validateProofPhotoFile(file);
  if (validationError) throw new Error(validationError);

  const client = getCloudClient();
  if (!client) throw new Error("Supabase non è configurato: non posso salvare la foto prova.");

  const photoPath = proofPhotoStoragePath(pubId, playerId, file);
  const { data, error } = await client.storage
    .from(CLOUD_PROOF_PHOTO_BUCKET)
    .upload(photoPath, file, {
      cacheControl: "31536000",
      contentType: file.type || "image/jpeg",
      upsert: false
    });

  if (error) {
    throw new Error(error.message || "Upload foto non riuscito.");
  }

  const storedPath = data && data.path ? data.path : photoPath;
  const publicResult = client.storage.from(CLOUD_PROOF_PHOTO_BUCKET).getPublicUrl(storedPath);
  const publicUrl = publicResult && publicResult.data ? publicResult.data.publicUrl : "";

  return {
    photoPath: storedPath,
    photoUrl: publicUrl,
    uploadedAt: new Date().toISOString()
  };
}

/**
 * Deletes an uploaded proof photo from Supabase Storage.
 * @param {string} photoPath - Storage object path
 * @returns {Promise<boolean>} True if deletion succeeded or no path was provided
 */
async function deleteProofPhoto(photoPath) {
  if (!photoPath) return true;
  const client = getCloudClient();
  if (!client) return false;

  try {
    const { error } = await client.storage.from(CLOUD_PROOF_PHOTO_BUCKET).remove([photoPath]);
    if (error) {
      console.warn("Proof photo could not be deleted", error);
      return false;
    }
    return true;
  } catch (error) {
    console.warn("Proof photo deletion failed", error);
    return false;
  }
}

/**
 * Claims a pub visit for a given player with GPS proximity geofencing.
 * @param {string|number} pubId - Unique ID of the pub
 * @param {string} playerId - Player ID making the claim
 * @param {boolean} [bypassGeofence=false] - Whether manual confirmation was already granted
 * @param {File|null} [proofFile=null] - Photo file proving the visit
 * @param {HTMLButtonElement|null} [actionButton=null] - Button that triggered the claim
 */
async function claimPub(pubId, playerId, bypassGeofence = false, proofFile = null, actionButton = null) {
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

  if (existingPlayer && existingPlayer.id === player.id) {
    setStatus(pub.name + " è già segnato per " + player.name + ".", "good");
    focusPub(key);
    return;
  }

  const proofValidationError = validateProofPhotoFile(proofFile);
  if (proofValidationError) {
    setStatus(proofValidationError, "bad");
    showToast(proofValidationError, "bad", "📷");
    focusPub(key);
    return;
  }

  if (!isCloudConfigured()) {
    const message = "Serve Supabase attivo per salvare la foto prova della visita.";
    setStatus(message, "bad");
    showToast(message, "bad", "☁️");
    focusPub(key);
    return;
  }

  if (!proofPhotoCloudReady) {
    const message = "Esegui prima la migrazione Supabase per abilitare le foto prova.";
    setStatus(message, "bad");
    showToast(message, "bad", "🛠️");
    focusPub(key);
    return;
  }

  // Physical Presence Verification (Geofencing at 200m)
  if (!bypassGeofence && lastUserCoords) {
    const distance = distanceFromUser(pub);
    if (Number.isFinite(distance) && distance > GEOFENCE_RADIUS_METERS) {
      pendingConfirmCallback = () => {
        closeModal(els.confirmModal);
        claimPub(pubId, playerId, true, proofFile, actionButton);
      };
      els.confirmModalText.innerHTML = `Ti trovi a <strong>${formatDistance(distance)}</strong> da <em>${escapeHTML(pub.name)}</em> (oltre il raggio GPS di ${GEOFENCE_RADIUS_METERS} m).<br><br>Vuoi confermare comunque la spunta manuale?`;
      openModal(els.confirmModal);
      return;
    }
  }

  const originalButtonText = actionButton ? actionButton.textContent : "";
  if (actionButton) {
    actionButton.disabled = true;
    actionButton.textContent = "Carico foto...";
  }

  let proof;
  try {
    proof = await uploadProofPhoto(key, player.id, proofFile);
  } catch (error) {
    console.warn("Proof photo upload failed", error);
    if (actionButton) {
      actionButton.disabled = false;
      actionButton.textContent = originalButtonText || "Metti spunta";
    }
    const message = error && error.message ? error.message : "Non riesco a caricare la foto prova.";
    setStatus(message, "bad");
    showToast(message, "bad", "📷");
    focusPub(key);
    return;
  }

  if (actionButton) actionButton.textContent = "Salvo visita...";

  if (!(await insertCloudClaim(key, player.id, proof))) {
    await loadCloudClaims();
    filterPubs({ fit: false });
    const remotePlayer = getClaimPlayer(key);
    const message = remotePlayer
      ? pub.name + " è già stato visitato da " + remotePlayer.name + "."
      : "Foto caricata, ma la spunta è in coda offline e verrà sincronizzata appena torna la connessione.";
    if (remotePlayer && proof && proof.photoPath) {
      deleteProofPhoto(proof.photoPath);
    }
    if (actionButton) {
      actionButton.disabled = false;
      actionButton.textContent = originalButtonText || "Metti spunta";
    }
    setStatus(message, "bad");
    focusPub(key);
    return;
  }

  claims[key] = player.id;
  claimProofs[key] = {
    playerId: player.id,
    photoPath: proof.photoPath,
    photoUrl: proof.photoUrl,
    uploadedAt: proof.uploadedAt,
    claimedAt: proof.uploadedAt
  };
  delete claimVotes[key];
  saveClaims();
  saveClaimProofs();
  saveClaimVotes();
  markClaimProofNotificationsSeen(player.id, proofTimestampMs(claimProofs[key]) || Date.now());
  filterPubs({ fit: false });
  setStatus(pub.name + " segnato per " + player.name + ". In attesa di validazione.", "good");
  showToast(`Spunta registrata con foto per ${player.name}`, "good", "📷");
  focusPub(key);
}

/**
 * Removes an existing visit claim made by the active player.
 * @param {string|number} pubId - Unique ID of the pub
 */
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
    setStatus("Non riesco a rimuovere la spunta dal database condiviso (in coda offline).", "bad");
    focusPub(key);
    return;
  }

  const proof = getClaimProof(key);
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
  setStatus("Spunta rimossa da " + pub.name + ".", "good");
  showToast(`Spunta rimossa da ${pub.name}`, "", "🗑️");
  focusPub(key);
}

/**
 * Casts a peer validation vote ('approve' or 'reject') on another player's visit claim.
 * If all opponents reject the visit, the claim is automatically canceled and deleted.
 * @param {string|number} pubId - Unique pub ID
 * @param {string} voterId - Player ID casting the vote
 * @param {'approve'|'reject'} vote - Vote choice
 */

Object.assign(globalThis, {
  formatFileSize,
  validateProofPhotoFile,
  sanitizeStoragePathSegment,
  proofFileExtension,
  proofPhotoStoragePath,
  uploadProofPhoto,
  deleteProofPhoto,
  claimPub,
  unclaimPub
});
