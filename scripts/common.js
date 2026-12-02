export const MODULE_ID = "wayfinders-atlas";
/** The module's id before it was renamed to Wayfinder's Atlas (its data is moved over once). */
export const LEGACY_ID = "atlas-markers";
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

/**
 * GM vision on/off. Kept in memory so the toolbar button and the clouds react at once;
 * the client setting only remembers it for the next session.
 */
let gmVision = null;
export function gmVisionOn() {
  gmVision ??= !!game.settings.get(MODULE_ID, "gmVision");
  return gmVision;
}
export function setGmVision(on) {
  gmVision = !!on;
  game.settings.set(MODULE_ID, "gmVision", gmVision);
}

/** GM only: show players' private notes too (in the player's color, translucent). Per client. */
let privateNotes = null;
export function privateNotesOn() {
  privateNotes ??= !!game.settings.get(MODULE_ID, "showPrivateNotes");
  return privateNotes;
}
export function setPrivateNotes(on) {
  privateNotes = !!on;
  game.settings.set(MODULE_ID, "showPrivateNotes", privateNotes);
}

/** A player's note that is not shared and not the viewer's own. */
export const isForeignPrivateNote = marker => !!marker.owner && !marker.shared && (marker.owner !== game.user.id);

/** The color of the player who owns a note (CSS string), if known. */
export function ownerColor(marker) {
  const color = game.users.get(marker.owner)?.color;
  if ( !color ) return null;
  return color.css ?? String(color);
}

export function escapeHTML(str) {
  return String(str ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]);
}

export function colorToInt(color, fallback = 0xFFFFFF) {
  const n = parseInt(String(color ?? "").replace("#", ""), 16);
  return Number.isFinite(n) ? n : fallback;
}

/** Plain-text excerpt of a description (strips @UUID syntax and HTML). */
export function excerpt(text, max = 160) {
  const plain = String(text ?? "")
    .replace(/@\w+\[[^\]]*\](?:\{([^}]*)\})?/g, (_, label) => label ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1)}…` : plain;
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

/** Whether a point lies inside a polygon given as a flat [x0,y0,x1,y1,...] list (even-odd rule). */
export function pointInPolygon(x, y, pts) {
  let inside = false;
  const n = pts.length / 2;
  for ( let i = 0, j = n - 1; i < n; j = i++ ) {
    const xi = pts[i * 2], yi = pts[(i * 2) + 1], xj = pts[j * 2], yj = pts[(j * 2) + 1];
    if ( ((yi > y) !== (yj > y)) && (x < ((((xj - xi) * (y - yi)) / (yj - yi)) + xi)) ) inside = !inside;
  }
  return inside;
}

/** Length of an open polyline. */
export function polylineLength(points) {
  let len = 0;
  for ( let i = 2; i < points.length; i += 2 ) len += Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]);
  return len;
}

/** Point and direction at distance `d` along an open polyline. */
export function pointAlong(points, d) {
  for ( let i = 2; i < points.length; i += 2 ) {
    const x0 = points[i - 2], y0 = points[i - 1], x1 = points[i], y1 = points[i + 1];
    const seg = Math.hypot(x1 - x0, y1 - y0);
    if ( (d <= seg) || (i === points.length - 2) ) {
      const f = seg ? Math.min(1, Math.max(0, d / seg)) : 0;
      return { x: x0 + ((x1 - x0) * f), y: y0 + ((y1 - y0) * f), angle: Math.atan2(y1 - y0, x1 - x0) };
    }
    d -= seg;
  }
  return { x: points[0] ?? 0, y: points[1] ?? 0, angle: 0 };
}

/* -------------------------------------------- */
/*  Marker vocabulary                           */
/* -------------------------------------------- */

const TYPES = ["pin", "area", "label", "route"];
export const TYPE_ICONS = { pin: "fa-location-dot", area: "fa-draw-polygon", label: "fa-font", route: "fa-route" };

/** Detail tiers: 1 is always shown, higher tiers appear when zooming in. */
export const TIERS = [1, 2, 3, 4];
const DEFAULT_TIER = { pin: 3, area: 1, label: 1, route: 2 };

export const SHAPES = ["circle", "pin", "shield", "diamond", "square", "none"];
export const AREA_STYLES = ["solid", "territory", "hatched", "dashed"];
export const LINE_STYLES = ["solid", "dashed", "dotted"];
export const LABEL_STYLES = ["plain", "banner"];

export const BADGES = {
  quest: { glyph: "fa-solid fa-exclamation", color: 0xE0A82E },
  danger: { glyph: "fa-solid fa-skull", color: 0xB33A3A },
  shop: { glyph: "fa-solid fa-coins", color: 0xC9892B },
  info: { glyph: "fa-solid fa-info", color: 0x3D7FC1 },
  star: { glyph: "fa-solid fa-star", color: 0x8E5BC7 }
};

/** Curated Font Awesome icons for map places (all exist in Font Awesome 6). */
export const GLYPHS = [
  "fa-solid fa-chess-rook", "fa-solid fa-crown", "fa-solid fa-city", "fa-solid fa-house-chimney",
  "fa-solid fa-tower-observation", "fa-solid fa-dungeon", "fa-solid fa-archway", "fa-solid fa-place-of-worship",
  "fa-solid fa-landmark", "fa-solid fa-monument", "fa-solid fa-anchor", "fa-solid fa-ship",
  "fa-solid fa-beer-mug-empty", "fa-solid fa-shop", "fa-solid fa-hammer", "fa-solid fa-coins",
  "fa-solid fa-wheat-awn", "fa-solid fa-campground", "fa-solid fa-tents", "fa-solid fa-fire",
  "fa-solid fa-mountain", "fa-solid fa-mountain-sun", "fa-solid fa-volcano", "fa-solid fa-tree",
  "fa-solid fa-water", "fa-solid fa-bridge", "fa-solid fa-signs-post", "fa-solid fa-door-open",
  "fa-solid fa-gem", "fa-solid fa-hat-wizard", "fa-solid fa-book", "fa-solid fa-scroll",
  "fa-solid fa-dragon", "fa-solid fa-skull", "fa-solid fa-ghost", "fa-solid fa-paw",
  "fa-solid fa-shield-halved", "fa-solid fa-khanda", "fa-solid fa-flag", "fa-solid fa-star",
  "fa-solid fa-compass", "fa-solid fa-circle-question", "fa-solid fa-location-dot", "fa-solid fa-feather"
];
export const DEFAULT_GLYPH = "fa-solid fa-chess-rook";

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

/** Current state; markers from v0.1 only had a `hidden` boolean. Player notes are always known. */
export function stateOf(marker) {
  if ( marker.owner ) return "known";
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
  if ( ["route", "label"].includes(marker.type) && (marker.points?.length >= 4) ) {
    const p = pointAlong(marker.points, polylineLength(marker.points) / 2);
    return { x: p.x, y: p.y };
  }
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

/** Quests players may see: GM sees all, players only non-secret ones of non-rumor markers. */
export function visibleQuests(marker) {
  const quests = Array.isArray(marker.quests) ? marker.quests : [];
  if ( game.user.isGM ) return quests;
  if ( isRumor(marker) ) return [];
  return quests.filter(q => !q.secret);
}

/** Badge shown on a pin: explicit badge, or "quest" when an open quest is visible. */
export function badgeOf(marker) {
  if ( marker.badge && BADGES[marker.badge] ) return marker.badge;
  if ( visibleQuests(marker).some(q => (q.status ?? "open") === "open") ) return "quest";
  return null;
}

/**
 * How thick the cloud cover over an area is: 1 while unknown, 0.5 as a rumor, 0 once known.
 * Only for areas with the "clouds" option.
 */
export function cloudLevel(marker) {
  if ( (marker.type !== "area") || !marker.clouds || !(marker.points?.length >= 6) ) return 0;
  return { unknown: 1, rumor: 0.5 }[stateOf(marker)] ?? 0;
}

/** Markers from before v0.3 have no tier and stay always visible, so existing maps don't change. */
export const tierOf = marker => (TIERS.includes(Number(marker.tier)) ? Number(marker.tier) : 1);

export const isOwnNote = marker => !!marker.owner && (marker.owner === game.user.id);

/* -------------------------------------------- */
/*  Storage: markers live in a scene flag, keyed by id  */
/* -------------------------------------------- */

export function getMarkers(scene = canvas.scene) {
  const raw = scene?.getFlag(MODULE_ID, FLAG_KEY) ?? {};
  return Object.values(raw).filter(m => m?.id && TYPES.includes(m.type));
}

/** Markers this user may see (ignores zoom level and category filters). */
export function getVisibleMarkers(scene = canvas.scene) {
  return getMarkers(scene).filter(m => {
    if ( m.owner ) return (m.owner === game.user.id) || m.shared || (game.user.isGM && privateNotesOn());
    return game.user.isGM || (stateOf(m) !== "unknown");
  });
}

export function saveMarker(marker, scene = canvas.scene) {
  return scene.update({ [`flags.${MODULE_ID}.${FLAG_KEY}.${marker.id}`]: marker });
}

export function deleteMarker(id, scene = canvas.scene) {
  return scene.update({ [`flags.${MODULE_ID}.${FLAG_KEY}.-=${id}`]: null });
}

/* -------------------------------------------- */
/*  Cloud fog: a cloud cover over the whole scene, painted away with a brush  */
/* -------------------------------------------- */

/**
 * @typedef {object} FogStroke
 * @property {string} id
 * @property {"reveal"|"cover"} mode
 * @property {number} r     Brush radius in scene pixels
 * @property {number[]} pts Flat [x0,y0,x1,y1,...] path
 * @property {number[][]} [cells]  Whole grid cells instead of a path: one flat outline each
 */

/** @returns {{enabled: boolean, initial: "full"|"empty", strokes: FogStroke[]}} */
export function getFog(scene = canvas.scene) {
  const fog = scene?.getFlag(MODULE_ID, "fog") ?? {};
  return {
    enabled: !!fog.enabled,
    initial: fog.initial === "empty" ? "empty" : "full",
    strokes: Array.isArray(fog.strokes)
      ? fog.strokes.filter(s => s?.id && (Array.isArray(s.cells) || (Array.isArray(s.pts) && (s.pts.length >= 2) && (s.r > 0))))
      : []
  };
}

export function saveFog(fog, scene = canvas.scene) {
  return scene.update({ [`flags.${MODULE_ID}.fog`]: { enabled: !!fog.enabled, initial: fog.initial, strokes: fog.strokes } });
}

/**
 * Sight range of exploring tokens on a scene, in grid squares (0 = off). Stored per scene,
 * because a hex map and a region map need very different ranges.
 */
export function getExploreRadius(scene = canvas.scene) {
  const r = Number(scene?.getFlag(MODULE_ID, "exploreRadius"));
  return Number.isFinite(r) && (r > 0) ? r : 0;
}

export function setExploreRadius(radius, scene = canvas.scene) {
  const r = Math.max(0, Math.min(50, Number(radius) || 0));
  return scene.update({ [`flags.${MODULE_ID}.exploreRadius`]: r });
}

/** Peaks rising out of the clouds: outlines of map pieces drawn above the clouds. */
export function getPeaks(scene = canvas.scene) {
  const peaks = scene?.getFlag(MODULE_ID, "peaks");
  return Array.isArray(peaks) ? peaks.filter(p => p?.id && Array.isArray(p.points) && (p.points.length >= 6)) : [];
}

export function savePeaks(peaks, scene = canvas.scene) {
  return scene.update({ [`flags.${MODULE_ID}.peaks`]: peaks });
}

/** Categories in use on a scene, for datalists and the legend. */
export function categoriesOf(markers) {
  const map = new Map();
  for ( const m of markers ) {
    const name = m.category?.trim();
    if ( !name ) continue;
    const entry = map.get(name) ?? { name, color: m.color, glyph: m.glyph, type: m.type, count: 0 };
    entry.count++;
    map.set(name, entry);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/* -------------------------------------------- */
/*  Defaults                                    */
/* -------------------------------------------- */

/** Last style used per marker type, so consecutive markers look alike. */
const lastStyle = {};
const STYLE_KEYS = ["color", "textColor", "fontSize", "iconSize", "fillAlpha", "icon", "iconType", "glyph", "shape",
  "font", "labelStyle", "areaStyle", "lineStyle", "lineWidth", "category", "tier", "letterSpacing"];

export function rememberStyle(marker) {
  if ( marker.owner ) return;
  lastStyle[marker.type] = Object.fromEntries(STYLE_KEYS.filter(k => k in marker).map(k => [k, marker[k]]));
}

export function createMarkerData(type, extra = {}) {
  const grid = canvas.grid?.size ?? 100;
  return {
    id: foundry.utils.randomID(),
    type,
    name: "",
    category: "",
    tier: DEFAULT_TIER[type],
    description: "",
    image: "",
    journal: "",
    scene: "",
    actors: [],
    quests: [],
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
    iconType: "glyph",
    glyph: DEFAULT_GLYPH,
    icon: "",
    shape: "circle",
    badge: "",
    color: { area: "#2e86c1", route: "#7a5230" }[type] ?? "#b03a2e",
    textColor: "#ffffff",
    font: "",
    labelStyle: "plain",
    letterSpacing: type === "label" ? Math.round(grid * 0.05) : 0,
    iconSize: Math.round(grid * 0.6),
    fontSize: Math.round(grid * (type === "label" ? 0.5 : 0.28)),
    fillAlpha: 0.2,
    areaStyle: "territory",
    lineStyle: "dashed",
    lineWidth: Math.max(3, Math.round(grid * 0.06)),
    showTravel: true,
    ...(lastStyle[type] ?? {}),
    ...extra
  };
}

/** A player's own note (a simple pin that only the owner, or the whole party, can see). */
export function createNoteData(extra = {}) {
  const grid = canvas.grid?.size ?? 100;
  return {
    id: foundry.utils.randomID(),
    type: "pin",
    owner: game.user.id,
    shared: !game.user.isGM, // a GM's own note stays private unless shared on purpose
    name: "",
    description: "",
    x: 0,
    y: 0,
    iconType: "glyph",
    glyph: "fa-solid fa-feather",
    shape: "pin",
    color: game.user.color?.css ?? String(game.user.color ?? "#6a8caf"),
    textColor: "#ffffff",
    iconSize: Math.round(grid * 0.45),
    fontSize: Math.round(grid * 0.22),
    tier: 3,
    ...extra
  };
}

/** Distance of a route in scene units, plus travel time in days. */
export function routeStats(marker, scene = canvas.scene) {
  const px = polylineLength(marker.points ?? []);
  const d = canvas.dimensions;
  const distance = d ? (px / d.size) * d.distance : 0;
  const units = scene?.grid?.units ?? d?.units ?? "";
  const perDay = Number(setting("travelPerDay")) || 0;
  return { distance, units, days: perDay ? distance / perDay : null };
}
