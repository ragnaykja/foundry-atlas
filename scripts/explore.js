import { setting, getFog } from "./common.js";
import { appendFogStrokes } from "./fog.js";

/*
 * Exploring by moving: when a token owned by a player moves on a scene with cloud fog, the
 * clouds around its way drift away (radius from the "exploreRadius" setting, in grid squares).
 * Only the active GM writes, so each move is saved once.
 */

/** Last known center per token id, to reveal along the whole way, not just at the end. */
const lastCenter = new Map();

function center(doc) {
  const size = doc.parent?.grid?.size ?? canvas.grid?.size ?? 100;
  return { x: doc.x + ((doc.width * size) / 2), y: doc.y + ((doc.height * size) / 2) };
}

/** Tokens that explore: visible ones belonging to a player character. */
function explores(doc) {
  return !doc.hidden && !!doc.actor?.hasPlayerOwner;
}

function isActiveGM() {
  const gm = game.users.activeGM ?? game.users.find(u => u.isGM && u.active);
  return !!gm?.isSelf;
}

/** Reveal along a way on the token's scene (only if that scene has cloud fog). */
function reveal(doc, from, to) {
  const radius = Number(setting("exploreRadius")) || 0;
  if ( (radius <= 0) || !isActiveGM() || !explores(doc) ) return;
  const scene = doc.parent;
  if ( !scene || !getFog(scene).enabled ) return;
  const r = Math.round(radius * (scene.grid?.size ?? 100));
  const pts = [Math.round(from.x), Math.round(from.y)];
  if ( Math.hypot(to.x - from.x, to.y - from.y) >= 1 ) pts.push(Math.round(to.x), Math.round(to.y));
  appendFogStrokes([{ id: foundry.utils.randomID(), mode: "reveal", r, pts, explore: true }], scene);
}

export function initExploration() {
  // Remember where tokens stand when a scene is shown
  Hooks.on("canvasReady", () => {
    lastCenter.clear();
    for ( const doc of canvas.scene?.tokens ?? [] ) lastCenter.set(doc.id, center(doc));
  });

  Hooks.on("updateToken", (doc, changes) => {
    if ( !("x" in changes) && !("y" in changes) ) return;
    const to = center(doc);
    const from = lastCenter.get(doc.id) ?? to;
    lastCenter.set(doc.id, to);
    reveal(doc, from, to);
  });

  // A token placed on the map uncovers its surroundings right away
  Hooks.on("createToken", doc => {
    const at = center(doc);
    lastCenter.set(doc.id, at);
    reveal(doc, at, at);
  });

  Hooks.on("deleteToken", doc => lastCenter.delete(doc.id));
}
