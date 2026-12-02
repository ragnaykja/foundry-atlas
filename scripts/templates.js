import { MODULE_ID, LAYER_NAME, compat, t, setting, escapeHTML, TYPE_ICONS, createMarkerData, polygonCenter, pointAlong, polylineLength } from "./common.js";

/*
 * Marker templates: the look of a marker (symbol, shape, colors, font, category, tier, …)
 * saved under a name. With the stamp tool, every click places a finished marker from the
 * armed template - for areas, routes and curved labels the GM draws the line first.
 * Templates belong to the world (one list for all scenes).
 */

/** Marker fields a template keeps (everything about the look and the role, nothing about the place). */
const TEMPLATE_KEYS = [
  "color", "textColor", "fontSize", "iconSize", "fillAlpha", "icon", "iconType", "glyph", "shape", "badge",
  "font", "labelStyle", "areaStyle", "lineStyle", "lineWidth", "showTravel", "letterSpacing", "rotation",
  "category", "tier", "state", "clouds"
];

/** The template armed in the panel; remembered for the session. */
let armedId = null;

export function getTemplates() {
  const list = setting("templates");
  return Array.isArray(list) ? list.filter(tpl => tpl?.id && tpl.type && tpl.data) : [];
}

export function armedTemplate() {
  return getTemplates().find(tpl => tpl.id === armedId) ?? null;
}

/** How a template is placed: a click ("pin", "label") or a drawn line ("area", "route", "curve"). */
export function templateMode(tpl) {
  if ( (tpl.type === "label") && tpl.curve ) return "curve";
  return tpl.type;
}

/** Save the look of a marker as a new template. */
export async function saveTemplateFrom(marker, name) {
  const data = Object.fromEntries(TEMPLATE_KEYS.filter(k => k in marker).map(k => [k, foundry.utils.deepClone(marker[k])]));
  const tpl = {
    id: foundry.utils.randomID(),
    name: String(name || "").trim() || t(`Types.${marker.type}`),
    type: marker.type,
    curve: (marker.type === "label") && (marker.points?.length >= 4),
    data
  };
  await game.settings.set(MODULE_ID, "templates", [...getTemplates(), tpl]);
  ui.notifications.info(t("Template.Saved", { name: tpl.name }));
  TemplatePanel.refresh();
  return tpl;
}

async function deleteTemplate(id) {
  if ( armedId === id ) armedId = null;
  await game.settings.set(MODULE_ID, "templates", getTemplates().filter(tpl => tpl.id !== id));
  TemplatePanel.refresh();
}

/** Ask for a name, then save the marker's look as a template. */
export async function promptTemplate(marker) {
  const name = await compat.DialogV2.prompt({
    window: { title: t("Template.Save") },
    content: `<div class="form-group"><label>${t("Template.Name")}</label>
      <div class="form-fields"><input type="text" name="templateName" value="${escapeHTML(marker.name || t(`Types.${marker.type}`))}" autofocus></div></div>`,
    ok: { label: t("Buttons.Save"), icon: "fa-solid fa-stamp", callback: (event, button) => button.form.elements.templateName.value },
    rejectClose: false
  });
  if ( name ) await saveTemplateFrom(marker, name);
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
  return createMarkerData(tpl.type, { ...foundry.utils.deepClone(tpl.data), name: tpl.name, ...geometry });
}

/* -------------------------------------------- */
/*  Template panel                              */
/* -------------------------------------------- */

/** Small window shown while the stamp tool is active: pick the template to place. */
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

  static show() {
    this.#instance ??= new this();
    if ( !this.#instance.rendered ) this.#instance.render(true);
  }

  static hide() {
    if ( this.#instance?.rendered ) this.#instance.close({ animate: false });
  }

  static refresh() {
    if ( this.#instance?.rendered ) this.#instance.render();
  }

  async _renderHTML(context, options) {
    const templates = getTemplates();
    if ( !templates.some(tpl => tpl.id === armedId) ) armedId = templates[0]?.id ?? null;
    const root = document.createElement("div");
    root.className = "atlas-templates";
    const rows = templates.map(tpl => {
      const icon = tpl.type === "pin" ? (tpl.data.glyph || "fa-solid fa-location-dot") : `fa-solid ${TYPE_ICONS[tpl.type]}`;
      const kind = t(`Types.${tpl.type}`) + (tpl.curve ? " ⌒" : "");
      return `<li class="atlas-template ${tpl.id === armedId ? "active" : ""}" data-action="arm" data-id="${tpl.id}">
        <i class="${escapeHTML(icon)}" style="color:${escapeHTML(tpl.data.color ?? "#ffffff")}"></i>
        <span class="atlas-template-name">${escapeHTML(tpl.name)}</span>
        <small>${escapeHTML(kind)}</small>
        <a class="atlas-template-remove" data-action="remove" data-id="${tpl.id}" data-tooltip="${t("Buttons.Delete")}"><i class="fa-solid fa-xmark"></i></a>
      </li>`;
    }).join("");
    root.innerHTML = templates.length
      ? `<ul>${rows}</ul><p class="hint">${t("Template.Hint")}</p>`
      : `<p class="hint">${t("Template.Empty")}</p>`;
    return root;
  }

  _replaceHTML(result, content, options) {
    content.replaceChildren(result);
  }

  static #onArm(event, target) {
    if ( event.target.closest("[data-action=remove]") ) return;
    armedId = target.dataset.id;
    canvas[LAYER_NAME]?.cancelDrawing();
    TemplatePanel.refresh();
  }

  static async #onRemove(event, target) {
    event.stopPropagation();
    await deleteTemplate(target.dataset.id);
  }
}
