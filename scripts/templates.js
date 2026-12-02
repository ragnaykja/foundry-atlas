import { MODULE_ID, LAYER_NAME, compat, t, setting, escapeHTML, TYPE_ICONS, createMarkerData, polygonCenter, pointAlong, polylineLength } from "./common.js";

/*
 * Marker templates: the look of a marker (symbol, shape, colors, font, category, tier, …)
 * saved under a name. While a creation tool is active, the template panel lists the matching
 * templates; with one picked, every click places a finished marker (areas, routes and curved
 * labels are drawn first). With "no template" the tool opens the dialog as usual.
 * A library of templates comes with the module, sorted into groups (settlements first);
 * the world's own templates are stored in a world setting.
 */

/** Marker fields a template keeps (everything about the look and the role, nothing about the place). */
const TEMPLATE_KEYS = [
  "color", "textColor", "fontSize", "iconSize", "fillAlpha", "icon", "iconType", "glyph", "shape", "badge",
  "font", "labelStyle", "areaStyle", "lineStyle", "lineWidth", "showTravel", "letterSpacing", "rotation",
  "category", "tier", "state", "clouds"
];

/** Template groups, in the order they matter on a region map. */
export const TEMPLATE_GROUPS = ["settlements", "wilderness", "adventure", "services", "areas", "routes", "custom"];

const pin = (key, group, glyph, color, tier, extra = {}) => ({
  id: `builtin-${key}`, key, group, type: "pin", builtin: true,
  data: { iconType: "glyph", glyph: `fa-solid ${glyph}`, color, tier, shape: "circle", ...extra }
});

/**
 * Templates that come with the module. Size follows importance (capital > city > village >
 * hamlet), and so does the detail tier: services only show when zoomed in.
 * `iconScale`/`fontScale` are relative to the scene's grid.
 */
const BUILTIN_TEMPLATES = [
  pin("capital", "settlements", "fa-crown", "#8e2b2b", 1, { shape: "shield", iconScale: 1.35, fontScale: 1.4, labelStyle: "banner" }),
  pin("city", "settlements", "fa-city", "#9b3b2e", 2, { shape: "shield", iconScale: 1.15, fontScale: 1.2, labelStyle: "banner" }),
  pin("village", "settlements", "fa-house-chimney", "#a0642e", 3, { iconScale: 0.9 }),
  pin("hamlet", "settlements", "fa-wheat-awn", "#8a7a3a", 4, { iconScale: 0.75, fontScale: 0.85 }),
  pin("castle", "settlements", "fa-chess-rook", "#5a5f6e", 2, { shape: "shield", iconScale: 1.05 }),
  pin("port", "settlements", "fa-anchor", "#2e6a9e", 3),
  pin("temple", "settlements", "fa-place-of-worship", "#b8902a", 3),

  pin("mountain", "wilderness", "fa-mountain", "#6b5a4a", 2, { shape: "none", iconScale: 1.1 }),
  pin("forest", "wilderness", "fa-tree", "#2f6b3a", 3, { shape: "none" }),
  pin("lake", "wilderness", "fa-water", "#2e86c1", 3, { shape: "none" }),
  pin("cave", "wilderness", "fa-door-open", "#4a4a4a", 3),
  pin("pass", "wilderness", "fa-signs-post", "#7a5230", 3),

  pin("dungeon", "adventure", "fa-dungeon", "#4b3b5c", 3, { shape: "shield" }),
  pin("ruin", "adventure", "fa-archway", "#6e6a60", 3),
  pin("tower", "adventure", "fa-tower-observation", "#5a5f6e", 3),
  pin("camp", "adventure", "fa-campground", "#7a5230", 4),
  pin("lair", "adventure", "fa-dragon", "#8e2b2b", 3, { shape: "diamond", badge: "danger" }),
  pin("danger", "adventure", "fa-skull", "#b33a3a", 3, { shape: "diamond" }),
  pin("quest", "adventure", "fa-scroll", "#c9892b", 3, { badge: "quest" }),

  pin("tavern", "services", "fa-beer-mug-empty", "#a0642e", 4, { iconScale: 0.8, fontScale: 0.85 }),
  pin("shop", "services", "fa-shop", "#c9892b", 4, { iconScale: 0.8, fontScale: 0.85 }),
  pin("smith", "services", "fa-hammer", "#5a5f6e", 4, { iconScale: 0.8, fontScale: 0.85 }),
  pin("library", "services", "fa-book", "#3d7fc1", 4, { iconScale: 0.8, fontScale: 0.85 }),

  { id: "builtin-realm", key: "realm", group: "areas", type: "area", builtin: true,
    data: { areaStyle: "territory", color: "#8e2b2b", fillAlpha: 0.12, tier: 1, fontScale: 1.4, labelStyle: "banner" } },
  { id: "builtin-woods", key: "woods", group: "areas", type: "area", builtin: true,
    data: { areaStyle: "hatched", color: "#2f6b3a", fillAlpha: 0.2, tier: 2 } },
  { id: "builtin-swamp", key: "swamp", group: "areas", type: "area", builtin: true,
    data: { areaStyle: "hatched", color: "#5b6b3a", fillAlpha: 0.25, tier: 2 } },
  { id: "builtin-dangerzone", key: "dangerzone", group: "areas", type: "area", builtin: true,
    data: { areaStyle: "dashed", color: "#b33a3a", fillAlpha: 0.1, tier: 2 } },
  { id: "builtin-unexplored", key: "unexplored", group: "areas", type: "area", builtin: true,
    data: { areaStyle: "solid", color: "#6e7a8a", fillAlpha: 0.08, tier: 1, state: "unknown", clouds: true } },

  { id: "builtin-road", key: "road", group: "routes", type: "route", builtin: true,
    data: { lineStyle: "solid", color: "#7a5230", lineScale: 1, tier: 2 } },
  { id: "builtin-path", key: "path", group: "routes", type: "route", builtin: true,
    data: { lineStyle: "dashed", color: "#8a6a40", lineScale: 0.7, tier: 3 } },
  { id: "builtin-sea", key: "sea", group: "routes", type: "route", builtin: true,
    data: { lineStyle: "dotted", color: "#2e86c1", lineScale: 0.9, tier: 2 } },
  { id: "builtin-river", key: "river", group: "routes", type: "label", curve: true, builtin: true,
    data: { textColor: "#2e5f8a", fontScale: 0.9, labelStyle: "plain", tier: 2, spacingScale: 1 } },
  { id: "builtin-region", key: "region", group: "routes", type: "label", builtin: true,
    data: { textColor: "#3b2a1a", fontScale: 1.6, labelStyle: "plain", tier: 1, spacingScale: 3 } }
];

/** Armed template per creation tool ("pin", "label", "area", "route", "curve"); null = dialog. */
const armed = {};

/** The creation tool the panel currently shows templates for. */
let panelMode = null;

/** Groups folded away in the panel; the rarely needed services start folded. */
const collapsed = new Set(["services"]);

/** Built-in templates first (with translated names), then the world's own. */
export function getTemplates() {
  const own = setting("templates");
  const builtins = BUILTIN_TEMPLATES.map(tpl => ({ ...tpl, name: t(`Template.Builtin.${tpl.key}`) }));
  const custom = (Array.isArray(own) ? own : []).filter(tpl => tpl?.id && tpl.type && tpl.data)
    .map(tpl => ({ ...tpl, group: TEMPLATE_GROUPS.includes(tpl.group) ? tpl.group : "custom" }));
  return [...builtins, ...custom];
}

/** Only the world's own templates (what is stored). */
function ownTemplates() {
  return getTemplates().filter(tpl => !tpl.builtin);
}

/** The template armed for a creation tool, or null (then the tool opens the dialog as usual). */
export function armedTemplate(mode) {
  const id = armed[mode];
  return id ? (getTemplates().find(tpl => tpl.id === id) ?? null) : null;
}

/** How a template is placed: a click ("pin", "label") or a drawn line ("area", "route", "curve"). */
export function templateMode(tpl) {
  if ( (tpl.type === "label") && tpl.curve ) return "curve";
  return tpl.type;
}

/** Save the look of a marker as a new template. */
export async function saveTemplateFrom(marker, name, group = "custom") {
  const data = Object.fromEntries(TEMPLATE_KEYS.filter(k => k in marker).map(k => [k, foundry.utils.deepClone(marker[k])]));
  const tpl = {
    id: foundry.utils.randomID(),
    name: String(name || "").trim() || t(`Types.${marker.type}`),
    type: marker.type,
    curve: (marker.type === "label") && (marker.points?.length >= 4),
    group: TEMPLATE_GROUPS.includes(group) ? group : "custom",
    data
  };
  await game.settings.set(MODULE_ID, "templates", [...ownTemplates(), tpl]);
  ui.notifications.info(t("Template.Saved", { name: tpl.name }));
  TemplatePanel.refresh();
  return tpl;
}

async function deleteTemplate(id) {
  for ( const mode of Object.keys(armed) ) if ( armed[mode] === id ) armed[mode] = null;
  await game.settings.set(MODULE_ID, "templates", ownTemplates().filter(tpl => tpl.id !== id));
  TemplatePanel.refresh();
}

/** Ask for a name, then save the marker's look as a template. */
export async function promptTemplate(marker) {
  const groups = TEMPLATE_GROUPS.map(g => `<option value="${g}" ${g === "custom" ? "selected" : ""}>${t(`Template.Groups.${g}`)}</option>`).join("");
  const result = await compat.DialogV2.prompt({
    window: { title: t("Template.Save") },
    content: `<div class="form-group"><label>${t("Template.Name")}</label>
      <div class="form-fields"><input type="text" name="templateName" value="${escapeHTML(marker.name || t(`Types.${marker.type}`))}" autofocus></div></div>
      <div class="form-group"><label>${t("Template.Group")}</label>
      <div class="form-fields"><select name="templateGroup">${groups}</select></div></div>`,
    ok: {
      label: t("Buttons.Save"), icon: "fa-solid fa-stamp",
      callback: (event, button) => ({ name: button.form.elements.templateName.value, group: button.form.elements.templateGroup.value })
    },
    rejectClose: false
  });
  if ( result?.name ) await saveTemplateFrom(marker, result.name, result.group);
}

/**
 * A new marker from a template.
 * @param {object} tpl
 * @param {{x: number, y: number}|{points: number[]}} where  Click position, or the drawn line
 */
export function markerFromTemplate(tpl, where) {
  const geometry = { ...where };
  if ( where.points ) {
    const anchor = tpl.type === "area" ? polygonCenter(where.points) : pointAlong(where.points, polylineLength(where.points) / 2);
    geometry.x = Math.round(anchor.x);
    geometry.y = Math.round(anchor.y);
  }
  const { iconScale, fontScale, lineScale, spacingScale, ...data } = foundry.utils.deepClone(tpl.data);
  const grid = canvas.grid?.size ?? 100;
  const sized = {};
  if ( iconScale ) sized.iconSize = Math.round(grid * 0.6 * iconScale);
  if ( fontScale ) sized.fontSize = Math.round(grid * (tpl.type === "label" ? 0.5 : 0.28) * fontScale);
  if ( lineScale ) sized.lineWidth = Math.max(2, Math.round(grid * 0.06 * lineScale));
  if ( spacingScale ) sized.letterSpacing = Math.round(grid * 0.05 * spacingScale);
  // Built-in templates sort into the legend by their group
  const category = tpl.builtin ? t(`Template.Groups.${tpl.group}`) : undefined;
  return createMarkerData(tpl.type, { ...(category ? { category } : {}), ...data, ...sized, name: tpl.name, ...geometry });
}

/* -------------------------------------------- */
/*  Template panel                              */
/* -------------------------------------------- */

/** Small window next to the creation tools: pick a template to place, or none for the dialog. */
export class TemplatePanel extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: `${MODULE_ID}-templates`,
    classes: ["atlas-template-panel"],
    window: { title: "ATLAS.Template.Title", icon: "fa-solid fa-stamp", minimizable: false, resizable: false },
    position: { width: 280, height: "auto", left: 120, top: 90 },
    actions: {
      arm: TemplatePanel.#onArm,
      remove: TemplatePanel.#onRemove
    }
  };

  static #instance;

  /** Show the templates for a creation tool ("pin", "label", "area", "route", "curve"). */
  static show(mode) {
    this.#instance ??= new this();
    const changed = mode !== panelMode;
    panelMode = mode;
    if ( !this.#instance.rendered ) this.#instance.render(true);
    else if ( changed ) this.#instance.render();
  }

  static hide() {
    if ( this.#instance?.rendered ) this.#instance.close({ animate: false });
  }

  static refresh() {
    if ( this.#instance?.rendered ) this.#instance.render();
  }

  async _renderHTML(context, options) {
    const templates = getTemplates().filter(tpl => templateMode(tpl) === panelMode);
    const current = armed[panelMode] ?? null;
    const root = document.createElement("div");
    root.className = "atlas-templates";
    const row = tpl => {
      const icon = tpl.type === "pin" ? (tpl.data.glyph || "fa-solid fa-location-dot") : `fa-solid ${TYPE_ICONS[tpl.type]}`;
      const remove = tpl.builtin ? ""
        : `<a class="atlas-template-remove" data-action="remove" data-id="${tpl.id}" data-tooltip="${t("Buttons.Delete")}"><i class="fa-solid fa-xmark"></i></a>`;
      return `<li class="atlas-template ${tpl.id === current ? "active" : ""}" data-action="arm" data-id="${tpl.id}">
        <i class="${escapeHTML(icon)}" style="color:${escapeHTML(tpl.data.color ?? tpl.data.textColor ?? "#ffffff")}"></i>
        <span class="atlas-template-name">${escapeHTML(tpl.name)}</span>${remove}
      </li>`;
    };
    const none = `<li class="atlas-template atlas-template-none ${current ? "" : "active"}" data-action="arm" data-id="">
        <i class="fa-solid fa-pen-to-square"></i><span class="atlas-template-name">${t("Template.None")}</span></li>`;
    const sections = TEMPLATE_GROUPS.map(group => {
      const list = templates.filter(tpl => tpl.group === group);
      if ( !list.length ) return "";
      const open = !collapsed.has(group);
      return `<details class="atlas-template-group" data-group="${group}" ${open ? "open" : ""}>
        <summary>${t(`Template.Groups.${group}`)} <small>${list.length}</small></summary>
        <ul>${list.map(row).join("")}</ul>
      </details>`;
    }).join("");
    root.innerHTML = `<ul>${none}</ul>${sections}<p class="hint">${t("Template.Hint")}</p>`;
    return root;
  }

  _prepareContext() {
    return {};
  }

  get title() {
    return panelMode ? t("Template.TitleFor", { type: t(`Template.Modes.${panelMode}`) }) : t("Template.Title");
  }

  _replaceHTML(result, content, options) {
    content.replaceChildren(result);
    // Remember which groups are folded away
    for ( const details of result.querySelectorAll("details[data-group]") ) {
      details.addEventListener("toggle", () => {
        if ( details.open ) collapsed.delete(details.dataset.group);
        else collapsed.add(details.dataset.group);
      });
    }
  }

  static #onArm(event, target) {
    if ( event.target.closest("[data-action=remove]") ) return;
    armed[panelMode] = target.dataset.id || null;
    canvas[LAYER_NAME]?.cancelDrawing();
    TemplatePanel.refresh();
  }

  static async #onRemove(event, target) {
    event.stopPropagation();
    await deleteTemplate(target.dataset.id);
  }
}
