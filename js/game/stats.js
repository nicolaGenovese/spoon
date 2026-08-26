/**
 * @file game/stats.js
 * @description Player statistics, leaderboard and achievement badges.
 */

const BADGES = [
  {
    id: "first_pint",
    icon: "🍺",
    title: "Prima Pinta",
    desc: "Valida il tuo primo pub Wetherspoon nel gioco.",
    check: (player, stats) => stats.validatedCount >= 1
  },
  {
    id: "hat_trick",
    icon: "⚡",
    title: "Hat-Trick",
    desc: "Valida almeno 3 pub Wetherspoon.",
    check: (player, stats) => stats.validatedCount >= 3
  },
  {
    id: "ten_club",
    icon: "🔟",
    title: "Doppia Cifra",
    desc: "Valida almeno 10 pub.",
    check: (player, stats) => stats.validatedCount >= 10
  },
  {
    id: "century_club",
    icon: "💯",
    title: "Century Club",
    desc: "Conquista 100 pub validati in tutto il Regno Unito.",
    check: (player, stats) => stats.validatedCount >= 100
  },
  {
    id: "airport_spoon",
    icon: "✈️",
    title: "Airport & Station Spoon",
    desc: "Visita un Wetherspoon in un aeroporto o stazione ferroviaria.",
    check: (player, stats) => {
      return stats.validatedPubs.some(p => {
        const text = `${p.name} ${p.street} ${p.locality}`.toLowerCase();
        return text.includes("airport") || text.includes("station") || text.includes("terminal");
      });
    }
  },
  {
    id: "scotland",
    icon: "🏴󠁧󠁢󠁳󠁣󠁴󠁿",
    title: "Scottish Voyager",
    desc: "Visita almeno 3 pub in Scozia.",
    check: (player, stats) => {
      return stats.validatedPubs.filter(p => (p.region || "").toLowerCase().includes("scotland") || (p.locality || "").toLowerCase().includes("edinburgh") || (p.locality || "").toLowerCase().includes("glasgow")).length >= 3;
    }
  },
  {
    id: "wales",
    icon: "🏴󠁧󠁢󠁷󠁬󠁳󠁿",
    title: "Welsh Dragon",
    desc: "Visita almeno 3 pub in Galles.",
    check: (player, stats) => {
      return stats.validatedPubs.filter(p => (p.region || "").toLowerCase().includes("wales") || (p.locality || "").toLowerCase().includes("cardiff") || (p.locality || "").toLowerCase().includes("swansea")).length >= 3;
    }
  },
  {
    id: "london",
    icon: "🏛️",
    title: "London Master",
    desc: "Visita almeno 5 pub nella Greater London.",
    check: (player, stats) => {
      return stats.validatedPubs.filter(p => (p.region || "").toLowerCase().includes("london") || (p.locality || "").toLowerCase().includes("london")).length >= 5;
    }
  },
  {
    id: "chief_inspector",
    icon: "🧐",
    title: "Ispettore Capo",
    desc: "Valida o vota almeno 5 visite degli altri giocatori.",
    check: (player, stats) => stats.votesCastCount >= 5
  }
];

/**
 * Calculates complete gameplay statistics and breakdown for a player.
 * @param {string} playerId - Player ID
 * @returns {Object} Comprehensive statistics
 */
function calculatePlayerStats(playerId) {
  const validatedPubIds = Object.entries(claims)
    .filter(([pubId, claimedBy]) => claimedBy === playerId && isClaimValidated(pubId))
    .map(([pubId]) => pubId);

  const pendingPubIds = Object.entries(claims)
    .filter(([pubId, claimedBy]) => claimedBy === playerId && !isClaimValidated(pubId))
    .map(([pubId]) => pubId);

  const validatedPubs = pubs.filter(p => validatedPubIds.includes(p.id));
  const pendingPubs = pubs.filter(p => pendingPubIds.includes(p.id));

  let votesCastCount = 0;
  Object.entries(claimVotes).forEach(([pubId, votes]) => {
    if (claims[pubId] && claims[pubId] !== playerId && votes[playerId]) {
      votesCastCount++;
    }
  });

  return {
    playerId,
    validatedCount: validatedPubs.length,
    pendingCount: pendingPubs.length,
    totalClaims: validatedPubs.length + pendingPubs.length,
    validatedPubs,
    pendingPubs,
    votesCastCount
  };
}

/**
 * Renders the Statistics, Leaderboard, Badges and Region breakdown modal.
 */
function renderStatsModal() {
  const allStats = PLAYERS.map(player => ({
    player,
    stats: calculatePlayerStats(player.id)
  })).sort((a, b) => b.stats.validatedCount - a.stats.validatedCount);

  const totalPubs = pubs.length || 850;
  const activeStats = calculatePlayerStats(activePlayerId);
  const activePlayer = getActivePlayer();

  // Leaderboard Tab
  const medals = ["🥇", "🥈", "🥉"];
  const podiumHTML = `
    <div class="podium">
      ${allStats.map((item, idx) => `
        <div class="podium-card" style="--podium-color:${item.player.color};">
          <div class="podium-rank">${medals[idx] || (idx + 1)}</div>
          <div class="podium-name">${escapeHTML(item.player.name)}</div>
          <div class="podium-score">${item.stats.validatedCount}</div>
          <div class="podium-sub">${item.stats.pendingCount} in attesa</div>
        </div>
      `).join("")}
    </div>
    <div class="stats-progress-section">
      <div style="display:flex;justify-content:space-between;font-weight:750;font-size:13px;">
        <span>Progresso Totale Regno Unito</span>
        <span>${((activeStats.validatedCount / totalPubs) * 100).toFixed(1)}% (${activeStats.validatedCount}/${totalPubs})</span>
      </div>
      <div class="progress-bar-wrap">
        ${allStats.map(item => {
          const widthPct = ((item.stats.validatedCount / totalPubs) * 100);
          return `<div class="progress-bar-segment" style="width:${widthPct}%;background:${item.player.color};" title="${item.player.name}: ${item.stats.validatedCount}"></div>`;
        }).join("")}
      </div>
    </div>
  `;
  els.leaderboardTabContent.innerHTML = podiumHTML;

  // Badges Tab
  let unlockedCount = 0;
  const badgesHTML = `
    <div class="badges-grid">
      ${BADGES.map(badge => {
        const isUnlocked = badge.check(activePlayer, activeStats);
        if (isUnlocked) unlockedCount++;
        return `
          <div class="badge-card ${isUnlocked ? "is-unlocked" : "is-locked"}">
            <div class="badge-icon">${badge.icon}</div>
            <div>
              <div class="badge-title">${escapeHTML(badge.title)} ${isUnlocked ? "✓" : "🔒"}</div>
              <div class="badge-desc">${escapeHTML(badge.desc)}</div>
            </div>
          </div>
        `;
      }).join("")}
    </div>
  `;
  els.badgesTabContent.innerHTML = badgesHTML;
  els.unlockedBadgesCount.textContent = `${unlockedCount}/${BADGES.length}`;

  // Regions Tab
  const regionsMap = new Map();
  pubs.forEach(p => {
    const reg = p.region || p.locality || "Altre regioni";
    if (!regionsMap.has(reg)) regionsMap.set(reg, { name: reg, total: 0, validated: 0 });
    const regObj = regionsMap.get(reg);
    regObj.total++;
    if (activeStats.validatedPubs.some(vp => vp.id === p.id)) {
      regObj.validated++;
    }
  });

  const topRegions = Array.from(regionsMap.values())
    .sort((a, b) => b.total - a.total)
    .slice(0, 15);

  const regionsHTML = `
    <div style="display:flex;flex-direction:column;gap:10px;">
      ${topRegions.map(reg => `
        <div style="padding:8px 12px;background:var(--surface);border-radius:var(--radius);border:1px solid var(--line);">
          <div style="display:flex;justify-content:space-between;font-weight:750;font-size:13px;margin-bottom:4px;">
            <span>${escapeHTML(reg.name)}</span>
            <span>${reg.validated} / ${reg.total} visitati</span>
          </div>
          <div style="height:6px;background:var(--line);border-radius:999px;overflow:hidden;">
            <div style="height:100%;background:var(--accent);width:${((reg.validated / reg.total) * 100)}%;"></div>
          </div>
        </div>
      `).join("")}
    </div>
  `;
  els.regionsTabContent.innerHTML = regionsHTML;
}

/* ==========================================================================
   17. Pub Crawl Planner, Export & Share Engine
   ========================================================================== */

/**
 * Calculates optimal walking route between user GPS location and N closest unvisited pubs.
 */

Object.assign(globalThis, {
  calculatePlayerStats,
  renderStatsModal
});
