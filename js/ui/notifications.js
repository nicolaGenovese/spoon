/**
 * @file ui/notifications.js
 * @description Status text, toast notifications, web-audio feedback and haptics.
 */

/**
 * Updates the top status message and dot indicator class in the UI.
 * @param {string} message - Status text to display
 * @param {string} [type=""] - Status dot style class ('good' | 'bad' | '')
 */
function setStatus(message, type = "") {
  els.statusText.textContent = message;
  els.statusDot.className = ["dot", type].filter(Boolean).join(" ");
}

/* ==========================================================================
   5.1 UI Audio, Haptic & Toast Notification Engine
   ========================================================================== */

/**
 * Procedurally synthesizes a crystal glass clink / chime sound using Web Audio API.
 * Requires no external audio files and complies with browser audio contexts.
 */
function playGlassClinkSound() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const now = ctx.currentTime;

    // High crystal harmonic chime
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(2400, now);
    osc1.frequency.exponentialRampToValueAtTime(1800, now + 0.35);
    gain1.gain.setValueAtTime(0.3, now);
    gain1.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.36);

    // Subtle second resonance
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(3200, now);
    gain2.gain.setValueAtTime(0.15, now);
    gain2.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now);
    osc2.stop(now + 0.26);
  } catch (e) {
    // Gracefully ignore audio autoplay policy blocks before first user interaction
  }
}

/**
 * Triggers mobile device haptic vibration feedback when supported.
 * @param {number[]} [pattern=[30, 40, 30]] - Vibration pulse array
 */
function triggerHaptic(pattern = [30, 40, 30]) {
  if ("vibrate" in navigator) {
    try {
      navigator.vibrate(pattern);
    } catch (e) {}
  }
}

/**
 * Displays an animated toast notification at the top-right of the viewport.
 * @param {string} message - Toast text
 * @param {'good'|'bad'|'badge'|''} [type=""] - Visual style type
 * @param {string} [icon="🍺"] - Leading emoji or icon
 */
function showToast(message, type = "", icon = "🍺") {
  if (!els.toastContainer) return;
  const toast = document.createElement("div");
  const typeClass = type ? `toast-${type}` : "";
  toast.className = `toast ${typeClass}`.trim();
  toast.innerHTML = `<span class="toast-icon">${escapeHTML(icon)}</span><span class="toast-text">${escapeHTML(message)}</span>`;
  els.toastContainer.appendChild(toast);

  if (type === "good" || type === "badge") {
    playGlassClinkSound();
    triggerHaptic([40, 50, 40]);
  }

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(-10px) scale(0.9)";
    setTimeout(() => {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 250);
  }, 4200);
}

Object.assign(globalThis, {
  setStatus,
  playGlassClinkSound,
  triggerHaptic,
  showToast
});
