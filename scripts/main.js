import { MODULE_ID, LAYER_NAME } from "./common.js";
import { AtlasMarkerLayer } from "./layer.js";
import { MarkerList } from "./apps.js";

Hooks.once("init", () => {
  CONFIG.Canvas.layers[LAYER_NAME] = { layerClass: AtlasMarkerLayer, group: "interface" };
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

// Abort an unfinished polygon when switching tools
Hooks.on("renderSceneControls", () => {
  const layer = canvas?.[LAYER_NAME];
  const tool = ui.controls?.tool?.name ?? ui.controls?.activeTool;
  if ( layer && (tool !== "area") ) layer.cancelDrawing();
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
