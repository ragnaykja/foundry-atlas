import {
  MODULE_ID, LAYER_NAME, SOCKET, t, setting, escapeHTML,
  STATE_RANK, STATE_ICONS, stateOf, playerName, anchorOf, ensureRumorOffset, saveMarker
} from "./common.js";

/**
 * Change what the party knows about a marker.
 * Moving up to "rumor" or "known" can be announced to everyone (banner, optional pan + chat).
 * @param {object} marker
 * @param {string} state
 * @param {{announce?: boolean}} options
 */
export async function setMarkerState(marker, state, { announce = setting("announceReveal") } = {}) {
  const previous = stateOf(marker);
  if ( previous === state ) return;
  const updated = foundry.utils.deepClone(marker);
  updated.state = state;
  updated.hidden = false; // legacy v0.1 flag
  if ( state === "rumor" ) ensureRumorOffset(updated);
  await saveMarker(updated);
  if ( announce ) announceIfRevealed(previous, updated);
}

/** Announce when a marker became a rumor or became known (not for "visited" or downgrades). */
export function announceIfRevealed(previousState, marker, scene = canvas.scene) {
  const state = stateOf(marker);
  if ( !["rumor", "known"].includes(state) ) return;
  if ( STATE_RANK[state] <= STATE_RANK[previousState] ) return;
  const anchor = anchorOf(marker, { forPlayers: true });
  const payload = {
    action: "reveal",
    sceneId: scene.id,
    markerId: marker.id,
    kind: state === "rumor" ? "rumor" : (previousState === "rumor" ? "confirmed" : "discovered"),
    name: playerName(marker),
    x: anchor.x,
    y: anchor.y,
    pan: setting("panOnReveal")
  };
  game.socket.emit(SOCKET, payload);
  handleReveal(payload, { local: true });
  if ( setting("chatOnReveal") ) postRevealChat(payload);
}

/** Runs on every client that receives a reveal (and locally for the GM). */
export function handleReveal(payload, { local = false } = {}) {
  showRevealBanner(payload.kind, payload.name);
  if ( !local && payload.pan && (canvas.scene?.id === payload.sceneId) ) {
    canvas.animatePan({ x: payload.x, y: payload.y, duration: 1200 });
  }
}

function showRevealBanner(kind, name) {
  document.getElementById("atlas-reveal-banner")?.remove();
  const banner = document.createElement("div");
  banner.id = "atlas-reveal-banner";
  banner.className = `atlas-reveal-${kind}`;
  banner.innerHTML = `
    <div class="atlas-reveal-caption">
      <i class="fa-solid ${kind === "rumor" ? STATE_ICONS.rumor : "fa-compass"}"></i>
      ${escapeHTML(t(`Reveal.${kind}`))}
    </div>
    <div class="atlas-reveal-name">${escapeHTML(name)}</div>`;
  document.body.append(banner);
  banner.addEventListener("animationend", () => banner.remove());
}

function postRevealChat(payload) {
  const icon = payload.kind === "rumor" ? STATE_ICONS.rumor : "fa-compass";
  ChatMessage.create({
    speaker: { alias: t("Control") },
    content: `<div class="atlas-chat-reveal">
      <i class="fa-solid ${icon}"></i>
      <span>${escapeHTML(t(`Reveal.${payload.kind}`))}:</span>
      <strong>${escapeHTML(payload.name)}</strong>
    </div>`,
    flags: { [MODULE_ID]: { sceneId: payload.sceneId, markerId: payload.markerId } }
  });
}

/** Chat reveal messages pan to the place when clicked. */
export function enhanceRevealChat(message, html) {
  const flags = message.flags?.[MODULE_ID];
  if ( !flags ) return;
  const root = html instanceof HTMLElement ? html : html[0];
  const el = root?.querySelector(".atlas-chat-reveal");
  if ( !el ) return;
  el.classList.add("clickable");
  el.addEventListener("click", () => {
    if ( canvas.scene?.id !== flags.sceneId ) return;
    const layer = canvas[LAYER_NAME];
    const marker = layer?.markerById(flags.markerId);
    if ( !marker ) return;
    const { x, y } = anchorOf(marker);
    canvas.animatePan({ x, y, duration: 600 });
  });
}
