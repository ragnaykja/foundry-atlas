export const MODULE_ID = "atlas-markers";
export const LAYER_NAME = "atlasMarkers";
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

export function escapeHTML(str) {
  return String(str ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]);
}

export function colorToInt(color, fallback = 0xFFFFFF) {
  const n = parseInt(String(color ?? "").replace("#", ""), 16);
  return Number.isFinite(n) ? n : fallback;
}

export function displayName(marker) {
  return marker.name?.trim() || t("Unnamed");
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
/*  Storage: markers live in a scene flag, keyed by id  */
/* -------------------------------------------- */

export function getMarkers(scene = canvas.scene) {
  const raw = scene?.getFlag(MODULE_ID, FLAG_KEY) ?? {};
  return Object.values(raw).filter(m => m?.id);
}

export function getVisibleMarkers(scene = canvas.scene) {
  return getMarkers(scene).filter(m => game.user.isGM || !m.hidden);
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
    hidden: false,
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
