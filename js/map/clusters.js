/**
 * @file map/clusters.js
 * @description Leaflet marker and marker-cluster rendering helpers.
 */

function createClusterIcon(cluster) {
  const markers = cluster.getAllChildMarkers();
  const total = markers.length;

  const counts = { daniel: 0, stefano: 0, nicola: 0, free: 0 };
  markers.forEach(marker => {
    const pub = marker.__pubData;
    const player = pub ? getClaimPlayer(pub.id) : null;
    if (player && counts[player.id] !== undefined) {
      counts[player.id]++;
    } else {
      counts.free++;
    }
  });

  const claimedCount = counts.daniel + counts.stefano + counts.nicola;

  if (claimedCount === 0) {
    return L.divIcon({
      html: '<div class="pub-cluster-wrap"><div class="pub-cluster-count" style="background:#334155;color:#ffffff;border:2px solid #ffffff;">' + total + '</div></div>',
      className: "pub-cluster-div",
      iconSize: [44, 44]
    });
  }

  const circumference = 100.53; // 2 * PI * 16
  let offset = 0;
  const segments = [];

  const addSegment = (count, color) => {
    if (count <= 0) return;
    const fraction = count / total;
    const dashLength = fraction * circumference;
    const strokeDasharray = `${dashLength.toFixed(2)} ${(circumference - dashLength).toFixed(2)}`;
    const strokeDashoffset = (-offset).toFixed(2);
    offset += dashLength;
    segments.push(
      `<circle cx="22" cy="22" r="16" fill="transparent" stroke="${color}" stroke-width="5" stroke-dasharray="${strokeDasharray}" stroke-dashoffset="${strokeDashoffset}" />`
    );
  };

  addSegment(counts.daniel, "#991b1b");
  addSegment(counts.stefano, "#2563eb");
  addSegment(counts.nicola, "#15803d");
  addSegment(counts.free, "#475569");

  const svgHTML = `<svg class="pub-cluster-svg" viewBox="0 0 44 44">${segments.join("")}</svg>`;
  const innerHTML = `<div class="pub-cluster-wrap">${svgHTML}<div class="pub-cluster-count">${total}</div></div>`;

  return L.divIcon({
    html: innerHTML,
    className: "pub-cluster-div",
    iconSize: [44, 44]
  });
}

/**
 * Computes Leaflet circle marker style options based on pub claim status.
 * @param {Object} pub - Pub object
 * @returns {L.CircleMarkerOptions} Circle marker styling configuration
 */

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

Object.assign(globalThis, {
  createClusterIcon,
  markerStyleFor
});
