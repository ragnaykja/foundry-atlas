import {
  MODULE_ID, LEGACY_ID, LAYER_NAME, SOCKET, t, setting, escapeHTML,
  STATE_RANK, STATE_ICONS, TYPE_ICONS, stateOf, playerName, anchorOf, ensureRumorOffset, saveMarker, getFog, excerpt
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
  if ( setting("chatOnReveal") ) postRevealChat(payload, marker);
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

/** Icon of the occasion in the chat card's banner. */
const KIND_ICONS = { discovered: "fa-compass", rumor: "fa-ear-listen", confirmed: "fa-circle-check" };

/**
 * A discovery as a chat card in map style: banner with the occasion, the marker's emblem,
 * its name, category and a short text - only what players may know (a rumor shows its rumor
 * title and text, never the real place) - and a button that shows the place on the map.
 */
function revealCardHTML(kind, marker) {
  const rumor = kind === "rumor";
  const color = rumor ? "#7d7464" : (marker.color || "#b03a2e");
  const name = playerName(marker);
  const meta = [!rumor && marker.category?.trim(), t(`Types.${marker.type}`)].filter(Boolean).join(" · ");
  const text = excerpt(rumor ? marker.rumorText : marker.description, 150);
  const usesImage = (marker.iconType === "image") || (!marker.iconType && !!marker.icon);
  let emblem;
  if ( rumor ) emblem = `<i class="fa-solid fa-question"></i>`;
  else if ( (marker.type === "pin") && usesImage && marker.icon ) emblem = `<img src="${escapeHTML(marker.icon)}" alt="">`;
  else if ( marker.type === "pin" ) emblem = `<i class="${escapeHTML(marker.glyph || "fa-solid fa-location-dot")}"></i>`;
  else emblem = `<i class="fa-solid ${TYPE_ICONS[marker.type]}"></i>`;
  const shape = (marker.type === "pin") && !rumor ? (marker.shape ?? "circle") : "circle";
  return `<div class="atlas-chat-reveal atlas-chat-${kind}" style="--atlas-accent: ${escapeHTML(color)}">
    <div class="atlas-chat-banner"><i class="fa-solid ${KIND_ICONS[kind]}"></i> ${escapeHTML(t(`Reveal.${kind}`))}</div>
    <div class="atlas-chat-body">
      <div class="atlas-chat-emblem atlas-emblem-${shape}"><span>${emblem}</span></div>
      <div class="atlas-chat-text">
        <strong class="atlas-chat-name">${escapeHTML(name)}${rumor ? "&nbsp;?" : ""}</strong>
        <span class="atlas-chat-meta">${escapeHTML(meta)}</span>
        ${text ? `<p>${escapeHTML(text)}</p>` : ""}
      </div>
    </div>
    <a class="atlas-chat-show"><i class="fa-solid fa-location-crosshairs"></i> ${escapeHTML(t("Reveal.Show"))}</a>
  </div>`;
}

function postRevealChat(payload, marker) {
  ChatMessage.create({
    speaker: { alias: t("Control") },
    content: revealCardHTML(payload.kind, marker),
    flags: { [MODULE_ID]: { sceneId: payload.sceneId, markerId: payload.markerId } }
  });
}

/** The chat card's button pans to the place and pings it. */
export function enhanceRevealChat(message, html) {
  // Cards posted before the rename carry the old module id
  const flags = message.flags?.[MODULE_ID] ?? message.flags?.[LEGACY_ID];
  if ( !flags ) return;
  const root = html instanceof HTMLElement ? html : html[0];
  const card = root?.querySelector(".atlas-chat-reveal");
  if ( !card ) return;
  const show = card.querySelector(".atlas-chat-show") ?? card;
  show.classList.add("clickable");
  show.addEventListener("click", async () => {
    if ( canvas.scene?.id !== flags.sceneId ) return ui.notifications.info(t("Reveal.OtherScene"));
    const marker = canvas[LAYER_NAME]?.markerById(flags.markerId);
    if ( !marker ) return;
    const { x, y } = anchorOf(marker);
    await canvas.animatePan({ x, y, duration: 600 });
    canvas.ping?.({ x, y });
  });
}
