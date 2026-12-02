import { MODULE_ID, LAYER_NAME, SOCKET, STATES, gmVisionOn, setGmVision, privateNotesOn, setPrivateNotes } from "./common.js";
import { AtlasMarkerLayer } from "./layer.js";
import { MarkerList } from "./list.js";
import { handleReveal, enhanceRevealChat } from "./discovery.js";
import { handleNoteRequest } from "./notes.js";
import { showFogDialog } from "./fog.js";
import { initExploration } from "./explore.js";

const refreshVisibility = () => {
  canvas?.[LAYER_NAME]?.updateVisibility();
  MarkerList.refresh();
};

Hooks.once("init", () => {
  CONFIG.Canvas.layers[LAYER_NAME] = { layerClass: AtlasMarkerLayer, group: "interface" };

  const register = (key, type, defaultValue, extra = {}) => game.settings.register(MODULE_ID, key, {
    name: `ATLAS.Settings.${key}.Name`,
    hint: `ATLAS.Settings.${key}.Hint`,
    scope: "world",
    config: true,
    type,
    default: defaultValue,
    ...extra
  });

  // Discovery
  register("defaultState", String, "known", {
    choices: Object.fromEntries(STATES.map(s => [s, `ATLAS.States.${s}`]))
  });
  register("announceReveal", Boolean, true);
  register("panOnReveal", Boolean, false);
  register("chatOnReveal", Boolean, false);

  // Cartography
  register("lodEnabled", Boolean, true, { onChange: refreshVisibility });
  register("lodScale", Number, 1, { range: { min: 0.2, max: 3, step: 0.1 }, onChange: refreshVisibility });
  register("travelPerDay", Number, 24, { onChange: () => canvas?.[LAYER_NAME]?.refreshMarkers() });

  // Discovery and the cloud fog working together
  register("revealOpensFog", Boolean, true);
  register("discoverByProximity", Boolean, true);

  // Players
  register("allowPlayerNotes", Boolean, true, { requiresReload: true });

  // GM vision: clouds translucent for the GM (or exactly as players see them).
  // The toggle is per client, the opacity is one world setting for all GMs.
  game.settings.register(MODULE_ID, "gmVision", { scope: "client", config: false, type: Boolean, default: true });
  game.settings.register(MODULE_ID, "gmCloudOpacity", {
    name: "ATLAS.Settings.gmCloudOpacity.Name",
    hint: "ATLAS.Settings.gmCloudOpacity.Hint",
    scope: "world",
    config: true,
    type: Number,
    default: 0.3,
    range: { min: 0.05, max: 1, step: 0.05 }
  });

  // GM: players' private notes, shown translucent in the player's color (toggle + opacity per client)
  const refreshNotes = () => {
    canvas?.[LAYER_NAME]?.refreshMarkers();
    MarkerList.refresh();
  };
  game.settings.register(MODULE_ID, "showPrivateNotes", { scope: "client", config: false, type: Boolean, default: true });
  game.settings.register(MODULE_ID, "privateNoteOpacity", {
    name: "ATLAS.Settings.privateNoteOpacity.Name",
    hint: "ATLAS.Settings.privateNoteOpacity.Hint",
    scope: "client",
    config: true,
    type: Number,
    default: 0.5,
    range: { min: 0.1, max: 1, step: 0.05 },
    onChange: refreshNotes
  });

  // Marker templates (one list for the world)
  game.settings.register(MODULE_ID, "templates", { scope: "world", config: false, type: Array, default: [] });

  // Weather: drifting cloud pattern (grid squares per second, 0 = still) and time-of-day light
  const relight = () => canvas?.[LAYER_NAME]?.markLightDirty();
  register("cloudDrift", Number, 0.5, { range: { min: 0, max: 3, step: 0.1 }, onChange: relight });
  register("timeOfDay", Boolean, true, { onChange: relight });

  // Per viewer: categories hidden via the legend
  game.settings.register(MODULE_ID, "hiddenCategories", {
    scope: "client",
    config: false,
    type: Array,
    default: [],
    onChange: refreshVisibility
  });

  initExploration();

  // Reveal messages in chat pan to the place when clicked
  const chatHook = (game.release?.generation ?? 12) >= 13 ? "renderChatMessageHTML" : "renderChatMessage";
  Hooks.on(chatHook, enhanceRevealChat);
});

Hooks.once("ready", () => {
  game.socket.on(SOCKET, (payload, senderId) => {
    if ( payload?.action === "reveal" ) handleReveal(payload);
    else if ( payload?.action === "note" ) handleNoteRequest(payload, typeof senderId === "string" ? senderId : undefined);
  });
});

/* -------------------------------------------- */
/*  Scene controls (v12 array format / v13 object format)  */
/* -------------------------------------------- */

Hooks.on("getSceneControlButtons", controls => {
  const isGM = game.user.isGM;
  const notes = isGM || game.settings.get(MODULE_ID, "allowPlayerNotes");
  const tools = [
    { name: "select", title: "ATLAS.Tools.Select", icon: "fa-solid fa-arrow-pointer", visible: true },
    { name: "pin", title: "ATLAS.Tools.Pin", icon: "fa-solid fa-location-dot", visible: isGM },
    { name: "area", title: "ATLAS.Tools.Area", icon: "fa-solid fa-draw-polygon", visible: isGM },
    { name: "peak", title: "ATLAS.Tools.Peak", icon: "fa-solid fa-mountain", visible: isGM },
    { name: "route", title: "ATLAS.Tools.Route", icon: "fa-solid fa-route", visible: isGM },
    { name: "label", title: "ATLAS.Tools.Label", icon: "fa-solid fa-font", visible: isGM },
    { name: "curve", title: "ATLAS.Tools.Curve", icon: "fa-solid fa-bezier-curve", visible: isGM },
    { name: "fogReveal", title: "ATLAS.Tools.FogReveal", icon: "fa-solid fa-wind", visible: isGM },
    { name: "fogCover", title: "ATLAS.Tools.FogCover", icon: "fa-solid fa-cloud", visible: isGM },
    { name: "fog", title: "ATLAS.Tools.Fog", icon: "fa-solid fa-cloud-sun", visible: isGM, button: true, onClick: () => showFogDialog() },
    { name: "gmVision", title: "ATLAS.Tools.GmVision", icon: "fa-solid fa-eye", visible: isGM, toggle: true,
      active: isGM && gmVisionOn(), onToggle: active => setGmVision(active) },
    { name: "privateNotes", title: "ATLAS.Tools.PrivateNotes", icon: "fa-solid fa-user-secret", visible: isGM, toggle: true,
      active: isGM && privateNotesOn(), onToggle: active => {
        setPrivateNotes(active);
        canvas?.[LAYER_NAME]?.refreshMarkers();
        MarkerList.refresh();
      } },
    { name: "note", title: "ATLAS.Tools.Note", icon: "fa-solid fa-feather", visible: notes },
    { name: "list", title: "ATLAS.Tools.List", icon: "fa-solid fa-map", visible: true, button: true, onClick: () => MarkerList.show() }
  ];
  const control = {
    name: LAYER_NAME,
    title: "ATLAS.Control",
    icon: "fa-solid fa-map-location-dot",
    layer: LAYER_NAME,
    activeTool: "select",
    visible: true
  };

  // Foundry v12: array of controls, tools as array
  if ( Array.isArray(controls) ) {
    controls.push({ ...control, tools: tools.filter(tool => tool.visible).map(({ onToggle, ...tool }) => (
      onToggle ? { ...tool, onClick: toggled => onToggle(toggled) } : tool)) });
    return;
  }

  // Foundry v13+: record of controls, tools as record
  controls[LAYER_NAME] = {
    ...control,
    order: Object.keys(controls).length,
    onChange: (event, active) => { if ( active ) canvas[LAYER_NAME]?.activate(); },
    tools: Object.fromEntries(tools.map((tool, order) => [tool.name, {
      name: tool.name,
      title: tool.title,
      icon: tool.icon,
      visible: tool.visible,
      order,
      ...(tool.button ? { button: true, onChange: () => tool.onClick() } : {}),
      ...(tool.toggle ? { toggle: true, active: tool.active, onChange: (event, active) => tool.onToggle(active) } : {})
    }]))
  };
});

// On tool change: abort an unfinished polyline and update which markers catch clicks
Hooks.on("renderSceneControls", () => {
  const layer = canvas?.[LAYER_NAME];
  if ( !layer ) return;
  const tool = ui.controls?.tool?.name ?? ui.controls?.activeTool;
  if ( !["area", "peak", "curve", "route"].includes(tool) ) layer.cancelDrawing();
  layer.applyInteractivity();
  layer.updateVisibility();
});

// Time of day follows Foundry's world clock
Hooks.on("updateWorldTime", () => canvas?.[LAYER_NAME]?.markLightDirty());

// Detail tiers depend on the zoom level
Hooks.on("canvasPan", () => canvas?.[LAYER_NAME]?.updateVisibility());

/* -------------------------------------------- */
/*  Live sync: markers are stored in scene flags  */
/* -------------------------------------------- */

Hooks.on("updateScene", (scene, changes) => {
  if ( scene !== canvas.scene ) return;
  const layer = canvas[LAYER_NAME];
  if ( foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.fog`) ) layer?.refreshFog();
  if ( foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.peaks`) ) layer?.refreshPeaks();
  if ( !foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.markers`) ) return;
  layer?.refreshMarkers();
  MarkerList.refresh();
});

Hooks.on("canvasReady", () => MarkerList.refresh());
