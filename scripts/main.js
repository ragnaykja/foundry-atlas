import { MODULE_ID, LAYER_NAME, SOCKET, STATES } from "./common.js";
import { AtlasMarkerLayer } from "./layer.js";
import { MarkerList } from "./apps.js";
import { handleReveal, enhanceRevealChat } from "./discovery.js";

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
  register("defaultState", String, "known", {
    choices: Object.fromEntries(STATES.map(s => [s, `ATLAS.States.${s}`]))
  });
  register("announceReveal", Boolean, true);
  register("panOnReveal", Boolean, false);
  register("chatOnReveal", Boolean, false);

  // Reveal messages in chat pan to the place when clicked
  const chatHook = (game.release?.generation ?? 12) >= 13 ? "renderChatMessageHTML" : "renderChatMessage";
  Hooks.on(chatHook, enhanceRevealChat);
});

Hooks.once("ready", () => {
  game.socket.on(SOCKET, payload => {
    if ( payload?.action === "reveal" ) handleReveal(payload);
  });
});

/* -------------------------------------------- */
/*  Scene controls (v12 array format / v13 object format)  */
/* -------------------------------------------- */

Hooks.on("getSceneControlButtons", controls => {
  const isGM = game.user.isGM;
  const tools = [
    { name: "select", title: "ATLAS.Tools.Select", icon: "fa-solid fa-arrow-pointer", visible: true },
    { name: "pin", title: "ATLAS.Tools.Pin", icon: "fa-solid fa-location-dot", visible: isGM },
    { name: "area", title: "ATLAS.Tools.Area", icon: "fa-solid fa-draw-polygon", visible: isGM },
    { name: "label", title: "ATLAS.Tools.Label", icon: "fa-solid fa-font", visible: isGM },
    { name: "list", title: "ATLAS.Tools.List", icon: "fa-solid fa-list", visible: true, button: true, onClick: () => MarkerList.show() }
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
    controls.push({ ...control, tools: tools.filter(tool => tool.visible) });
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
      ...(tool.button ? { button: true, onChange: () => tool.onClick() } : {})
    }]))
  };
});

// On tool change: abort an unfinished polygon and update which markers catch clicks
Hooks.on("renderSceneControls", () => {
  const layer = canvas?.[LAYER_NAME];
  if ( !layer ) return;
  const tool = ui.controls?.tool?.name ?? ui.controls?.activeTool;
  if ( tool !== "area" ) layer.cancelDrawing();
  layer.applyInteractivity();
});

/* -------------------------------------------- */
/*  Live sync: markers are stored in scene flags  */
/* -------------------------------------------- */

Hooks.on("updateScene", (scene, changes) => {
  if ( scene !== canvas.scene ) return;
  if ( !foundry.utils.hasProperty(changes, `flags.${MODULE_ID}`) ) return;
  canvas[LAYER_NAME]?.refreshMarkers();
  MarkerList.refresh();
});

Hooks.on("canvasReady", () => MarkerList.refresh());
