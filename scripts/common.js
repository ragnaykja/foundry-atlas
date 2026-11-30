export const MODULE_ID = "atlas-markers";
export const LAYER_NAME = "atlasMarkers";
export const SOCKET = `module.${MODULE_ID}`;
const FLAG_KEY = "markers";

/* -------------------------------------------- */
/*  Version compatibility (v12 globals / v13+ namespaces)  */
/* -------------------------------------------- */

export const compat = {
  get loadTexture() { return foundry.canvas?.loadTexture ?? globalThis.loadTexture; },
  get PreciseText() { return foundry.canvas?.containers?.PreciseText ?? globalThis.PreciseText; },
  get TextEditor() { return foundry.applications?.ux?.TextEditor?.implementation ?? globalThis.TextEditor; },
  get FormDataExtended() { return foundry.applications?.ux?.FormDataExtended ?? globalThis.FormDataExtended; },
  get FilePicker() { return foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker; },
  get DialogV2() { return foundry.applications.api.DialogV2; }
};

/* -------------------------------------------- */
/*  Helpers                                     */
/* -------------------------------------------- */

export const t = (key, data) => data ? game.i18n.format(`ATLAS.${key}`, data) : game.i18n.localize(`ATLAS.${key}`);

export const setting = key => game.settings.get(MODULE_ID, key);

export function escapeHTML(str) {
  return String(str ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]);
}

export function colorToInt(color, fallback = 0xFFFFFF) {
  const n = parseInt(String(color ?? "").replace("#", ""), 16);
  return Number.isFinite(n) ? n : fallback;
}

/** Centroid of a flat [x0,y0,x1,y1,...] polygon; falls back to the bounding-box center. */
export function polygonCenter(points) {
  let a = 0, cx = 0, cy = 0;
  const n = points.length / 2;
  for ( let i = 0; i < n; i++ ) {
    const x0 = points[i * 2], y0 = points[(i * 2) + 1];
    const x1 = points[((i + 1) % n) * 2], y1 = points[(((i + 1) % n) * 2) + 1];
    const f = (x0 * y1) - (x1 * y0);
    a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
  }
  if ( Math.abs(a) > 1e-6 ) return { x: cx / (3 * a), y: cy / (3 * a) };
  const xs = points.filter((_, i) => i % 2 === 0), ys = points.filter((_, i) => i % 2 === 1);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

/* -------------------------------------------- */
/*  Discovery states                            */
/* -------------------------------------------- */

/** What the party knows about a marker, from nothing to "been there". */
export const STATES = ["unknown", "rumor", "known", "visited"];
export const STATE_RANK = { unknown: 0, rumor: 1, known: 2, visited: 3 };
export const STATE_ICONS = {
  unknown: "fa-eye-slash",
  rumor: "fa-question",
  known: "fa-eye",
  visited: "fa-flag-checkered"
};

/** Current state; markers from v0.1 only had a `hidden` boolean. */
export function stateOf(marker) {
  if ( STATES.includes(marker.state) ) return marker.state;
  return marker.hidden ? "unknown" : "known";
}

export const isRumor = marker => stateOf(marker) === "rumor";

/** Real name (what the GM sees). */
export function displayName(marker) {
  return marker.name?.trim() || t("Unnamed");
}

/** Name as the players know it: rumors only show the rumor title. */
export function playerName(marker) {
  if ( isRumor(marker) ) return marker.rumorName?.trim() || t("Rumor.Default");
  return displayName(marker);
}

export const viewName = marker => (game.user.isGM ? displayName(marker) : playerName(marker));

/** Whether a rumored pin is drawn at a blurred position instead of its real one. */
export const isFuzzy = marker => isRumor(marker) && (marker.type === "pin") && (marker.rumorFuzzy !== false)
  && Number.isFinite(marker.rumorX) && Number.isFinite(marker.rumorY);

/** The point players associate with this marker (pan target etc.). */
export function anchorOf(marker, { forPlayers = !game.user.isGM } = {}) {
  if ( forPlayers && isFuzzy(marker) ) return { x: marker.rumorX, y: marker.rumorY };
  return { x: marker.x, y: marker.y };
}

/**
 * Give a rumored pin a random "somewhere around here" center inside its rumor radius.
 * Kept stable once rolled, re-rolled only if the radius shrinks below the offset.
 */
export function ensureRumorOffset(marker) {
  if ( (marker.type !== "pin") || (marker.rumorFuzzy === false) ) return marker;
  const r = Number(marker.rumorRadius) || 0;
  const has = Number.isFinite(marker.rumorX) && Number.isFinite(marker.rumorY);
  if ( has && (Math.hypot(marker.rumorX - marker.x, marker.rumorY - marker.y) <= r * 0.75) ) return marker;
  const angle = Math.random() * Math.PI * 2;
  const dist = r * (0.25 + (Math.random() * 0.45));
  marker.rumorX = Math.round(marker.x + (Math.cos(angle) * dist));
  marker.rumorY = Math.round(marker.y + (Math.sin(angle) * dist));
  return marker;
}

/* -------------------------------------------- */
/*  Storage: markers live in a scene flag, keyed by id  */
/* -------------------------------------------- */

export function getMarkers(scene = canvas.scene) {
  const raw = scene?.getFlag(MODULE_ID, FLAG_KEY) ?? {};
  return Object.values(raw).filter(m => m?.id);
}

export function getVisibleMarkers(scene = canvas.scene) {
  return getMarkers(scene).filter(m => game.user.isGM || (stateOf(m) !== "unknown"));
}

export function saveMarker(marker, scene = canvas.scene) {
  return scene.update({ [`flags.${MODULE_ID}.${FLAG_KEY}.${marker.id}`]: marker });
}

export function deleteMarker(id, scene = canvas.scene) {
  return scene.update({ [`flags.${MODULE_ID}.${FLAG_KEY}.-=${id}`]: null });
}

/** Last style used per marker type, so consecutive markers look alike. */
const lastStyle = {};

export function rememberStyle(marker) {
  const { color, textColor, fontSize, iconSize, fillAlpha, icon } = marker;
  lastStyle[marker.type] = { color, textColor, fontSize, iconSize, fillAlpha, icon };
}

export function defaultIcon() {
  const icons = CONFIG.JournalEntry?.noteIcons ?? {};
  return icons.Village ?? icons.City ?? Object.values(icons)[0] ?? "icons/svg/village.svg";
}

export function createMarkerData(type, extra = {}) {
  const grid = canvas.grid?.size ?? 100;
  return {
    id: foundry.utils.randomID(),
    type,
    name: "",
    description: "",
    journal: "",
    state: setting("defaultState"),
    rumorName: "",
    rumorText: "",
    rumorRadius: Math.round(grid * 3),
    rumorFuzzy: true,
    rumorX: null,
    rumorY: null,
    x: 0,
    y: 0,
    points: [],
    rotation: 0,
    icon: type === "pin" ? defaultIcon() : "",
    color: type === "area" ? "#2e86c1" : "#b03a2e",
    textColor: "#ffffff",
    iconSize: Math.round(grid * 0.6),
    fontSize: Math.round(grid * (type === "label" ? 0.5 : 0.28)),
    fillAlpha: 0.2,
    ...(lastStyle[type] ?? {}),
    ...extra
  };
}
