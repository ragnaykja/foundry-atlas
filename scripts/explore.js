import { MODULE_ID, t, setting, getFog, getMarkers, getExploreRadius, stateOf, pointInPolygon } from "./common.js";
import { appendFogStrokes } from "./fog.js";
import { setMarkerState } from "./discovery.js";

/*
 * Exploring by moving: when an exploring token moves, the cloud fog around its way drifts away
 * (on scenes with fog) and places it passes close to become known. Only the active GM writes,
 * so each move is saved once.
 *
 * Which tokens explore, and how far:
 * - a token with its own range (token settings) explores with that range, whoever owns it;
 *   0 there means "never" (a familiar, a mount)
 * - otherwise visible tokens of player characters explore with the scene's sight range
 */

/** Last known center per token id (all scenes), to reveal along the whole way. */
const lastCenter = new Map();

/**
 * Center of a token. `changes` (from an update) win over the document: depending on the
 * Foundry version the document may still hold the old position while the hook runs.
 */
function center(doc, changes = {}) {
  const size = doc.parent?.grid?.size ?? canvas.grid?.size ?? 100;
  const pick = key => Number(changes[key] ?? doc[key] ?? 0);
  const w = Number(changes.width ?? doc.width ?? 1), h = Number(changes.height ?? doc.height ?? 1);
  return { x: pick("x") + ((w * size) / 2), y: pick("y") + ((h * size) / 2) };
}

/** The token's own range in grid squares, or null if it has none. */
function tokenExploreRadius(doc) {
  const raw = doc.getFlag?.(MODULE_ID, "exploreRadius") ?? doc.flags?.[MODULE_ID]?.exploreRadius;
  if ( (raw === undefined) || (raw === null) || (raw === "") ) return null;
  const r = Number(raw);
  return Number.isFinite(r) ? Math.max(0, r) : null;
}

/** How far a token uncovers on its scene (grid squares; 0 = not at all). */
function exploreRadiusOf(doc) {
  const own = tokenExploreRadius(doc);
  if ( own !== null ) return own;
  if ( doc.hidden || !doc.actor?.hasPlayerOwner ) return 0;
  return getExploreRadius(doc.parent);
}

function isActiveGM() {
  const gm = game.users.activeGM ?? game.users.find(u => u.isGM && u.active);
  return !!gm?.isSelf;
}

/** A token explored along a way: clear the cloud fog there and discover places nearby. */
function reveal(doc, from, to) {
  const scene = doc.parent;
  if ( !scene || !isActiveGM() ) return;
  const radius = exploreRadiusOf(doc);
  if ( radius <= 0 ) return;
  const r = Math.round(radius * (scene.grid?.size ?? 100));
  if ( getFog(scene).enabled ) {
    const pts = [Math.round(from.x), Math.round(from.y)];
    if ( Math.hypot(to.x - from.x, to.y - from.y) >= 1 ) pts.push(Math.round(to.x), Math.round(to.y));
    appendFogStrokes([{ id: foundry.utils.randomID(), mode: "reveal", r, pts, explore: true }], scene);
  }
  if ( setting("discoverByProximity") ) discoverNear(scene, from, to, r);
}

function segmentDistance(px, py, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = (dx * dx) + (dy * dy);
  const f = len2 ? Math.max(0, Math.min(1, (((px - a.x) * dx) + ((py - a.y) * dy)) / len2)) : 0;
  return Math.hypot(px - (a.x + (f * dx)), py - (a.y + (f * dy)));
}

/**
 * Places the party passed close enough to become known: unknown places and rumors within the
 * sight range of the way (areas also when the way enters them). Markers can opt out
 * ("discover by proximity" off), player notes never take part.
 */
function discoverNear(scene, from, to, r) {
  for ( const m of getMarkers(scene) ) {
    if ( m.owner || (m.autoDiscover === false) ) continue;
    if ( !["unknown", "rumor"].includes(stateOf(m)) ) continue;
    const pts = m.points ?? [];
    let near;
    if ( (m.type === "area") && (pts.length >= 6) ) {
      near = pointInPolygon(to.x, to.y, pts) || pointInPolygon(from.x, from.y, pts) || (segmentDistance(m.x, m.y, from, to) <= r);
    }
    else if ( pts.length >= 4 ) {
      near = false;
      for ( let i = 0; (i < pts.length) && !near; i += 2 ) near = segmentDistance(pts[i], pts[i + 1], from, to) <= r;
    }
    else near = segmentDistance(m.x, m.y, from, to) <= r;
    if ( near ) setMarkerState(m, "known", { scene });
  }
}

function remember(doc) {
  lastCenter.set(doc.id, center(doc));
}

/** Token settings: a field for the token's own range (vision tab). */
function addTokenField(app, html) {
  const doc = app.document ?? app.object;
  if ( !game.user.isGM || !doc ) return;
  const root = html instanceof HTMLElement ? html : (html?.[0] ?? app.element);
  if ( !root || root.querySelector?.(".atlas-explore-token") ) return;
  const tab = root.querySelector(".tab[data-tab=vision]") ?? root.querySelector("[data-tab=vision].tab")
    ?? root.querySelector(".tab[data-tab=character]") ?? root.querySelector("form");
  if ( !tab ) return;
  const own = tokenExploreRadius(doc);
  const group = document.createElement("div");
  group.className = "form-group atlas-explore-token";
  group.innerHTML = `
    <label>${t("Explore.TokenRadius")}</label>
    <div class="form-fields">
      <input type="number" name="flags.${MODULE_ID}.exploreRadius" min="0" max="50" step="0.5"
             value="${own ?? ""}" placeholder="${t("Explore.TokenDefault")}">
    </div>
    <p class="hint">${t("Explore.TokenHint")}</p>`;
  tab.append(group);
  app.setPosition?.({ height: "auto" });
}

export function initExploration() {
  // Remember where all tokens stand, on every scene
  Hooks.once("ready", () => {
    for ( const scene of game.scenes ) for ( const doc of scene.tokens ) remember(doc);
  });
  Hooks.on("canvasReady", () => {
    for ( const doc of canvas.scene?.tokens ?? [] ) if ( !lastCenter.has(doc.id) ) remember(doc);
  });

  Hooks.on("updateToken", (doc, changes) => {
    if ( !("x" in changes) && !("y" in changes) ) return;
    const to = center(doc, changes);
    const from = lastCenter.get(doc.id) ?? to;
    lastCenter.set(doc.id, to);
    reveal(doc, from, to);
  });

  // A token placed on the map uncovers its surroundings right away
  Hooks.on("createToken", doc => {
    remember(doc);
    const at = center(doc);
    reveal(doc, at, at);
  });

  Hooks.on("deleteToken", doc => lastCenter.delete(doc.id));

  // v12: renderTokenConfig (jQuery), v13: renderTokenConfig (element)
  Hooks.on("renderTokenConfig", addTokenField);
}
