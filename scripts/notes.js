import { SOCKET, GLYPHS, t, setting, getMarkers, saveMarker, deleteMarker } from "./common.js";

/*
 * Player notes are pins owned by a player. Players may not update scenes, so their
 * changes go over the module socket to the active GM, who validates and saves them.
 */

const clampNum = (v, min, max, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const isColor = v => /^#[0-9a-f]{6}$/i.test(String(v ?? ""));

/** Whitelist the fields a player may set on their own note. */
/** Note ids must be plain Foundry ids; anything else is rejected instead of rewritten. */
const validId = id => (typeof id === "string") && /^[A-Za-z0-9]{1,16}$/.test(id);

function sanitizeNote(input, ownerId) {
  const grid = canvas.grid?.size ?? 100;
  return {
    id: input.id,
    type: "pin",
    owner: ownerId,
    shared: !!input.shared,
    name: String(input.name ?? "").slice(0, 120),
    description: String(input.description ?? "").slice(0, 4000),
    x: clampNum(input.x, -1e6, 1e6, 0),
    y: clampNum(input.y, -1e6, 1e6, 0),
    iconType: "glyph",
    glyph: GLYPHS.includes(input.glyph) ? input.glyph : "fa-solid fa-feather",
    shape: "pin",
    color: isColor(input.color) ? input.color : "#6a8caf",
    textColor: "#ffffff",
    iconSize: clampNum(input.iconSize, 8, grid * 3, Math.round(grid * 0.45)),
    fontSize: clampNum(input.fontSize, 6, grid * 2, Math.round(grid * 0.22)),
    tier: 3
  };
}

function hasActiveGM() {
  return !!(game.users.activeGM ?? game.users.find(u => u.isGM && u.active));
}

export async function saveNote(note, scene = canvas.scene) {
  if ( game.user.isGM ) return saveMarker(note, scene);
  if ( !hasActiveGM() ) return ui.notifications.warn(t("Notify.NeedGM"));
  game.socket.emit(SOCKET, { action: "note", op: "save", sceneId: scene.id, userId: game.user.id, note });
}

export async function removeNote(note, scene = canvas.scene) {
  if ( game.user.isGM ) return deleteMarker(note.id, scene);
  if ( !hasActiveGM() ) return ui.notifications.warn(t("Notify.NeedGM"));
  game.socket.emit(SOCKET, { action: "note", op: "delete", sceneId: scene.id, userId: game.user.id, note: { id: note.id } });
}

/** Runs on the active GM only. */
export async function handleNoteRequest(payload, senderId) {
  const activeGM = game.users.activeGM ?? game.users.find(u => u.isGM && u.active);
  if ( !activeGM?.isSelf ) return;
  if ( !setting("allowPlayerNotes") ) return;
  const userId = senderId ?? payload.userId;
  const user = game.users.get(userId);
  const scene = game.scenes.get(payload.sceneId);
  // The id is checked and saved exactly as sent, so the ownership check below covers the saved key
  if ( !user || !scene || !validId(payload.note?.id) ) return;

  const existing = getMarkers(scene).find(m => m.id === payload.note.id);
  // Players may only touch their own notes, never GM markers
  if ( existing && (existing.owner !== user.id) ) return;

  if ( payload.op === "delete" ) {
    if ( existing ) await deleteMarker(existing.id, scene);
    return;
  }
  if ( payload.op === "save" ) await saveMarker(sanitizeNote(payload.note, user.id), scene);
}
