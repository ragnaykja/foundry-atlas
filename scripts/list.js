import {
  MODULE_ID, LAYER_NAME, t, setting, escapeHTML, viewName,
  STATE_ICONS, TYPE_ICONS, stateOf, isRumor, anchorOf, getVisibleMarkers, categoriesOf
} from "./common.js";
import { showMarkerInfo } from "./info.js";
import { editMarker, editNote } from "./config.js";
import { showStateMenu } from "./menu.js";

/**
 * Legend + marker list. The legend shows the categories on this scene;
 * clicking one hides or shows it on this viewer's map.
 */
export class MarkerList extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: `${MODULE_ID}-list`,
    classes: ["atlas-markers-list"],
    window: { title: "ATLAS.List.Title", icon: "fa-solid fa-map", resizable: true },
    position: { width: 340, height: 540 },
    actions: {
      pan: MarkerList.#onPan,
      info: MarkerList.#onInfo,
      state: MarkerList.#onState,
      category: MarkerList.#onCategory
    }
  };

  static #instance;

  static show() {
    this.#instance ??= new this();
    return this.#instance.render(true);
  }

  static refresh() {
    if ( this.#instance?.rendered ) this.#instance.render();
  }

  #filter = "";

  async _renderHTML(context, options) {
    const isGM = game.user.isGM;
    const order = { pin: 0, area: 1, route: 2, label: 3 };
    // Players don't see markers hidden under clouds
    const layer = canvas[LAYER_NAME];
    const markers = getVisibleMarkers()
      .filter(m => !layer?.isClouded?.(m))
      .sort((a, b) => (order[a.type] - order[b.type]) || viewName(a).localeCompare(viewName(b)));
    const hidden = new Set(setting("hiddenCategories") ?? []);
    // Players don't learn categories of rumors
    const categories = categoriesOf(markers.filter(m => isGM || !isRumor(m)));

    const legend = categories.length ? `
      <section class="atlas-legend">
        <h4><i class="fa-solid fa-layer-group"></i> ${t("List.Legend")}</h4>
        <div class="atlas-legend-items">${categories.map(c => `
          <a class="atlas-legend-item ${hidden.has(c.name) ? "off" : ""}" data-action="category" data-category="${escapeHTML(c.name)}"
             data-tooltip="${t(hidden.has(c.name) ? "List.ShowCategory" : "List.HideCategory")}">
            <span class="atlas-legend-swatch" style="background:${escapeHTML(c.color)}">
              ${c.type === "pin" && c.glyph ? `<i class="${escapeHTML(c.glyph)}"></i>` : ""}
            </span>
            ${escapeHTML(c.name)} <small>${c.count}</small>
          </a>`).join("")}</div>
      </section>` : "";

    const rows = markers.map(m => {
      const state = stateOf(m);
      const showState = !m.owner && (isGM || (state !== "known"));
      const stateIcon = showState ? `
        <a class="atlas-list-state atlas-state-${state}" ${isGM ? `data-action="state"` : ""} data-id="${m.id}"
           data-tooltip="${t(`States.${state}`)}"><i class="fa-solid ${STATE_ICONS[state]}"></i></a>` : "";
      const icon = m.owner ? "fa-feather" : TYPE_ICONS[m.type];
      const category = (m.category && (isGM || !isRumor(m))) ? m.category : "";
      const off = category && hidden.has(category.trim());
      return `
      <li class="atlas-list-row atlas-state-${state} ${off ? "off" : ""}" data-id="${m.id}"
          data-name="${escapeHTML(`${viewName(m)} ${category}`.toLowerCase())}">
        <a class="atlas-list-name" data-action="pan" data-id="${m.id}">
          <i class="fa-solid ${icon}" style="color:${escapeHTML(m.color)}"></i>
          <span>${escapeHTML(viewName(m))}</span>
          ${category ? `<small>${escapeHTML(category)}</small>` : ""}
        </a>
        ${stateIcon}
        <a class="atlas-list-info" data-action="info" data-id="${m.id}" data-tooltip="${t("ClickHint")}"><i class="fa-solid fa-circle-info"></i></a>
      </li>`;
    }).join("");

    const root = document.createElement("div");
    root.className = "atlas-list";
    root.innerHTML = `
      ${legend}
      <input type="search" class="atlas-list-search" placeholder="${t("List.Search")}" value="${escapeHTML(this.#filter)}">
      ${markers.length ? `<ul>${rows}</ul>` : `<p class="atlas-list-empty">${t("List.Empty")}</p>`}`;
    return root;
  }

  _replaceHTML(result, content, options) {
    content.replaceChildren(result);
    const search = result.querySelector(".atlas-list-search");
    const apply = () => {
      this.#filter = search.value;
      const q = search.value.trim().toLowerCase();
      for ( const row of result.querySelectorAll(".atlas-list-row") ) row.hidden = !!q && !row.dataset.name.includes(q);
    };
    search.addEventListener("input", apply);
    apply();
  }

  static #find(target) {
    const m = getVisibleMarkers().find(m => m.id === target.dataset.id);
    return canvas[LAYER_NAME]?.isClouded?.(m) ? null : m;
  }

  static async #onPan(event, target) {
    const m = MarkerList.#find(target);
    if ( !m ) return;
    const { x, y } = anchorOf(m);
    await canvas.animatePan({ x, y, duration: 500 });
    canvas.ping?.({ x, y });
  }

  static #onInfo(event, target) {
    const m = MarkerList.#find(target);
    if ( !m ) return;
    if ( canvas[LAYER_NAME]?.active ) {
      if ( m.owner && (m.owner === game.user.id) ) return editNote(m);
      if ( game.user.isGM && !m.owner ) return editMarker(m);
    }
    return showMarkerInfo(m);
  }

  static #onState(event, target) {
    const m = MarkerList.#find(target);
    if ( !m || !game.user.isGM ) return;
    const rect = target.getBoundingClientRect();
    showStateMenu(m, rect.left, rect.bottom + 4);
  }

  static async #onCategory(event, target) {
    const name = target.dataset.category;
    const hidden = new Set(setting("hiddenCategories") ?? []);
    if ( hidden.has(name) ) hidden.delete(name);
    else hidden.add(name);
    await game.settings.set(MODULE_ID, "hiddenCategories", [...hidden]);
  }
}
