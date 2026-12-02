import {
  MODULE_ID, LAYER_NAME, SOCKET, t, setting, escapeHTML,
  STATE_RANK, STATE_ICONS, stateOf, playerName, anchorOf, ensureRumorOffset, saveMarker, getFog
} from "./common.js";
import { appendFogStrokes } from "./fog.js";

/** Around a revealed place the cloud fog opens this far (grid squares); lines open this wide. */
const REVEAL_RADIUS = { place: 1.5, line: 0.8 };

/**
 * Change what the party knows about a marker.
 * Moving up to "rumor" or "known" can be announced to everyone (banner, optional pan + chat).
 * @param {object} marker
 * @param {string} state
 * @param {{announce?: boolean}} options
 */
export async function setMarkerState(marker, state, { announce = setting("announceReveal"), scene = canvas.scene } = {}) {
  const previous = stateOf(marker);
  if ( previous === state ) return;
  const updated = foundry.utils.deepClone(marker);
  updated.state = state;
  updated.hidden = false; // legacy v0.1 flag
  if ( state === "rumor" ) ensureRumorOffset(updated);
  await saveMarker(updated, scene);
  openFogFor(previous, updated, scene);
  if ( announce ) announceIfRevealed(previous, updated, scene);
}

/**
 * When a place becomes known (or visited) and the scene has cloud fog, the fog opens there:
 * around a place, along a route or curved label, over the whole of an area.
 * Rumors open nothing - their location is not certain.
 */
export function openFogFor(previousState, marker, scene = canvas.scene) {
  if ( !game.user.isGM || marker.owner || !setting("revealOpensFog") ) return;
  const known = STATE_RANK.known;
  if ( (STATE_RANK[stateOf(marker)] < known) || (STATE_RANK[previousState] >= known) ) return;
  if ( !scene || !getFog(scene).enabled ) return;
  const grid = scene.grid?.size ?? canvas.grid?.size ?? 100;
  const id = foundry.utils.randomID();
  const pts = marker.points ?? [];
  let stroke;
  if ( (marker.type === "area") && (pts.length >= 6) ) stroke = { id, mode: "reveal", r: 1, pts: [], cells: [pts.map(Math.round)] };
  else if ( pts.length >= 4 ) stroke = { id, mode: "reveal", r: Math.round(grid * REVEAL_RADIUS.line), pts: pts.map(Math.round) };
  else stroke = { id, mode: "reveal", r: Math.round(grid * REVEAL_RADIUS.place), pts: [Math.round(marker.x), Math.round(marker.y)] };
  stroke.marker = marker.id;
  return appendFogStrokes([stroke], scene);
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
