import { MODULE_ID, t, getFog, getExploreRadius } from "./common.js";
import { appendFogStrokes } from "./fog.js";

/*
 * Exploring by moving: when an exploring token moves on a scene with cloud fog, the clouds
 * around its way drift away. Only the active GM writes, so each move is saved once.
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
export function tokenExploreRadius(doc) {
  const raw = doc.getFlag?.(MODULE_ID, "exploreRadius") ?? doc.flags?.[MODULE_ID]?.exploreRadius;
  if ( (raw === undefined) || (raw === null) || (raw === "") ) return null;
  const r = Number(raw);
  return Number.isFinite(r) ? Math.max(0, r) : null;
}

/** How far a token uncovers on its scene (grid squares; 0 = not at all). */
export function exploreRadiusOf(doc) {
  const own = tokenExploreRadius(doc);
  if ( own !== null ) return own;
  if ( doc.hidden || !doc.actor?.hasPlayerOwner ) return 0;
  return getExploreRadius(doc.parent);
}

function isActiveGM() {
  const gm = game.users.activeGM ?? game.users.find(u => u.isGM && u.active);
  return !!gm?.isSelf;
}

/** Reveal along a way on the token's scene (only if that scene has cloud fog). */
function reveal(doc, from, to) {
  const scene = doc.parent;
  if ( !scene || !isActiveGM() ) return;
  const radius = exploreRadiusOf(doc);
  if ( (radius <= 0) || !getFog(scene).enabled ) return;
  const r = Math.round(radius * (scene.grid?.size ?? 100));
  const pts = [Math.round(from.x), Math.round(from.y)];
  if ( Math.hypot(to.x - from.x, to.y - from.y) >= 1 ) pts.push(Math.round(to.x), Math.round(to.y));
  appendFogStrokes([{ id: foundry.utils.randomID(), mode: "reveal", r, pts, explore: true }], scene);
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
