/**
 * @file ui/export.js
 * @description GeoJSON/CSV export and share-card generation.
 */

function downloadFile(filename, mimeType, content) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Exports all pub claims and coordinates as a GeoJSON FeatureCollection.
 */
function exportGeoJSON() {
  const features = pubs.map(pub => {
    const claim = getClaimPlayer(pub.id);
    const votes = getClaimVotes(pub.id);
    const proof = getClaimProof(pub.id);
    return {
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [pub.lng, pub.lat]
      },
      properties: {
        id: pub.id,
        name: pub.name,
        address: pub.fullAddress,
        phone: pub.telephone,
        claimedBy: claim ? claim.name : null,
        status: !claim ? "free" : (isClaimValidated(pub.id) ? "validated" : "pending"),
        proofPhotoUrl: proof ? proof.photoUrl : null,
        proofPhotoPath: proof ? proof.photoPath : null,
        votes: votes
      }
    };
  });

  const geojson = {
    type: "FeatureCollection",
    features
  };

  downloadFile("wetherspoon-pub-race.geojson", "application/json", JSON.stringify(geojson, null, 2));
  showToast("File GeoJSON scaricato!", "good", "📥");
}

/**
 * Exports pub visit history as a CSV file.
 */
function exportCSV() {
  const headers = ["Pub ID", "Name", "Latitude", "Longitude", "Address", "Locality", "Region", "Postcode", "Claimed By", "Status", "Proof Photo URL"];
  const rows = pubs.map(pub => {
    const claim = getClaimPlayer(pub.id);
    const proof = getClaimProof(pub.id);
    const status = !claim ? "Free" : (isClaimValidated(pub.id) ? "Validated" : "Pending");
    return [
      pub.id,
      `"${(pub.name || "").replaceAll('"', '""')}"`,
      pub.lat,
      pub.lng,
      `"${(pub.fullAddress || "").replaceAll('"', '""')}"`,
      `"${(pub.locality || "").replaceAll('"', '""')}"`,
      `"${(pub.region || "").replaceAll('"', '""')}"`,
      `"${(pub.postcode || "").replaceAll('"', '""')}"`,
      claim ? claim.name : "",
      status,
      proof && proof.photoUrl ? `"${proof.photoUrl.replaceAll('"', '""')}"` : ""
    ].join(",");
  });

  const csvContent = [headers.join(","), ...rows].join("\n");
  downloadFile("wetherspoon-pub-race.csv", "text/csv;charset=utf-8;", csvContent);
  showToast("File CSV scaricato!", "good", "📥");
}

/**
 * Generates a high-res summary card on HTML5 Canvas for sharing on social media.
 */
function generateShareCard() {
  const canvas = els.shareCanvas;
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const player = getActivePlayer();
  const stats = calculatePlayerStats(player.id);
  const totalPubs = pubs.length || 850;
  const pct = ((stats.validatedCount / totalPubs) * 100).toFixed(1);

  // Card Background Gradient
  const bgGrad = ctx.createLinearGradient(0, 0, 600, 400);
  bgGrad.addColorStop(0, player.dark || "#1e293b");
  bgGrad.addColorStop(1, "#0f172a");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, 600, 400);

  // Border & Inner Panel
  ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
  ctx.fillRect(20, 20, 560, 360);
  ctx.strokeStyle = player.color || "#7c1d1d";
  ctx.lineWidth = 3;
  ctx.strokeRect(20, 20, 560, 360);

  // Brand Box
  ctx.fillStyle = player.color || "#7c1d1d";
  ctx.fillRect(40, 40, 50, 50);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 20px Inter, sans-serif";
  ctx.fillText("JDW", 46, 72);

  // Header Title
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 22px Inter, sans-serif";
  ctx.fillText("Wetherspoon Pub Race", 104, 60);
  ctx.fillStyle = "#94a3b8";
  ctx.font = "14px Inter, sans-serif";
  ctx.fillText("Scheda Giocatore Ufficiale", 104, 82);

  // Player Name
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 32px Inter, sans-serif";
  ctx.fillText(player.name, 40, 150);

  // Big Stat Value
  ctx.fillStyle = player.color || "#38bdf8";
  ctx.font = "bold 64px Inter, sans-serif";
  ctx.fillText(String(stats.validatedCount), 40, 230);

  ctx.fillStyle = "#cbd5e1";
  ctx.font = "bold 16px Inter, sans-serif";
  ctx.fillText(`Pub Validati su ${totalPubs} totali (${pct}%)`, 40, 260);

  // Metadata Line
  ctx.fillStyle = "#94a3b8";
  ctx.font = "14px Inter, sans-serif";
  ctx.fillText(`In attesa di voto: ${stats.pendingCount} | Voti espressi: ${stats.votesCastCount}`, 40, 290);

  // Card Footer
  ctx.fillStyle = "#64748b";
  ctx.font = "12px Inter, sans-serif";
  ctx.fillText("Wetherspoon Pub Race • Daniel, Stefano e Nicola", 40, 350);
}

/**
 * Downloads the rendered share card as a PNG image.
 */
function downloadShareCard() {
  const canvas = els.shareCanvas;
  if (!canvas) return;
  const link = document.createElement("a");
  link.download = `wetherspoon-card-${activePlayerId}.png`;
  link.href = canvas.toDataURL("image/png");
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  showToast("Immagine card scaricata!", "good", "🖼️");
}

/* ==========================================================================
   18. Interactive Focus, String Sanitization & Service Worker Registration
   ========================================================================== */

/**
 * Centers the map on a given pub ID, opens its popup, and collapses mobile bottom-sheet.
 * @param {string|number} id - Unique pub ID
 */

Object.assign(globalThis, {
  downloadFile,
  exportGeoJSON,
  exportCSV,
  generateShareCard,
  downloadShareCard
});
