import {
  MODULE_ID, LAYER_NAME, compat, t, setting, escapeHTML, displayName, viewName, playerName,
  STATES, STATE_ICONS, stateOf, isRumor, anchorOf, ensureRumorOffset,
  getVisibleMarkers, saveMarker, deleteMarker, rememberStyle
} from "./common.js";
import { setMarkerState, announceIfRevealed } from "./discovery.js";

/** DialogV2 passes the element (v12) or the dialog instance (v13) to `render`. */
const dialogElement = arg => (arg instanceof HTMLElement ? arg : arg?.element);

/* -------------------------------------------- */
/*  GM: create / edit dialog                    */
/* -------------------------------------------- */

function iconOptions(current) {
  const icons = CONFIG.JournalEntry?.noteIcons ?? {};
  let found = false;
  const opts = Object.entries(icons).map(([label, src]) => {
    const selected = src === current;
    found ||= selected;
    return `<option value="${escapeHTML(src)}" ${selected ? "selected" : ""}>${escapeHTML(game.i18n.localize(label))}</option>`;
  });
  opts.push(`<option value="" ${found ? "" : "selected"}>${t("Config.IconCustom")}</option>`);
  return opts.join("");
}

function buildConfigForm(m) {
  const field = (label, input, hint = "") => `
    <div class="form-group">
      <label>${label}</label>
      <div class="form-fields">${input}</div>
      ${hint ? `<p class="hint">${hint}</p>` : ""}
    </div>`;
  const num = (name, value, attrs = "") => `<input type="number" name="${name}" value="${value}" ${attrs}>`;
  const state = stateOf(m);
  const parts = [];

  parts.push(field(t("Config.Name"), `<input type="text" name="name" value="${escapeHTML(m.name)}" autofocus>`));

  // Discovery
  const stateOptions = STATES.map(s => `<option value="${s}" ${s === state ? "selected" : ""}>${t(`States.${s}`)}</option>`).join("");
  parts.push(field(t("Config.State"), `<select name="state">${stateOptions}</select>`, t("Config.StateHint")));
  parts.push(`
    <fieldset class="atlas-rumor-fields" ${state === "rumor" ? "" : "hidden"}>
      <legend><i class="fa-solid ${STATE_ICONS.rumor}"></i> ${t("States.rumor")}</legend>
      ${field(t("Config.RumorName"), `<input type="text" name="rumorName" value="${escapeHTML(m.rumorName)}" placeholder="${t("Rumor.Default")}">`)}
      <div class="form-group stacked">
        <label>${t("Config.RumorText")}</label>
        <textarea name="rumorText" rows="3">${escapeHTML(m.rumorText)}</textarea>
      </div>
      ${m.type === "pin" ? field(t("Config.RumorFuzzy"), `
        <input type="checkbox" name="rumorFuzzy" ${m.rumorFuzzy !== false ? "checked" : ""}>
        <label class="atlas-inline">${t("Config.RumorRadius")}</label>
        ${num("rumorRadius", m.rumorRadius ?? 300, `min="0" step="10"`)}`, t("Config.RumorFuzzyHint")) : ""}
    </fieldset>`);

  if ( m.type === "pin" ) {
    parts.push(field(t("Config.Icon"), `
      <img class="atlas-icon-preview" src="${escapeHTML(m.icon)}" style="background:${escapeHTML(m.color)}">
      <select name="iconPreset">${iconOptions(m.icon)}</select>`));
    parts.push(field("", `
      <input type="text" name="icon" value="${escapeHTML(m.icon)}">
      <button type="button" class="atlas-browse" data-tooltip="${t("Buttons.Browse")}"><i class="fa-solid fa-file-import"></i></button>`));
    parts.push(field(t("Config.IconSize"), num("iconSize", m.iconSize, `min="8" step="1"`)));
  }

  parts.push(field(t("Config.Color"), `
    <input type="color" name="color" value="${escapeHTML(m.color)}">
    <label class="atlas-inline">${t("Config.TextColor")}</label>
    <input type="color" name="textColor" value="${escapeHTML(m.textColor)}">`));
  parts.push(field(t("Config.FontSize"), num("fontSize", m.fontSize, `min="4" step="1"`)));

  if ( m.type === "area" ) {
    parts.push(field(t("Config.FillAlpha"), `<input type="range" name="fillAlpha" value="${m.fillAlpha}" min="0" max="1" step="0.05">`));
  }
  if ( m.type === "label" ) {
    parts.push(field(t("Config.Rotation"), num("rotation", m.rotation ?? 0, `min="-180" max="180" step="1"`)));
  }

  parts.push(`
    <div class="form-group stacked">
      <label>${t("Config.Description")}</label>
      <textarea name="description" rows="5">${escapeHTML(m.description)}</textarea>
      <p class="hint">${t("Config.DescriptionHint")}</p>
    </div>`);
  parts.push(field(t("Config.Journal"),
    `<input type="text" name="journal" class="atlas-journal-drop" value="${escapeHTML(m.journal)}" placeholder="JournalEntry.…">`,
    t("Config.JournalHint")));

  return `<div class="atlas-markers-form">${parts.join("")}</div>`;
}

function activateConfigListeners(root) {
  const form = root.querySelector("form") ?? root;
  const preset = form.querySelector("[name=iconPreset]");
  const iconInput = form.querySelector("[name=icon]");
  const preview = form.querySelector(".atlas-icon-preview");
  const colorInput = form.querySelector("[name=color]");

  const stateSelect = form.querySelector("[name=state]");
  const rumorFields = form.querySelector(".atlas-rumor-fields");
  stateSelect?.addEventListener("change", () => { rumorFields.hidden = stateSelect.value !== "rumor"; });

  const updatePreview = () => {
    if ( !preview ) return;
    preview.src = iconInput.value;
    preview.style.background = colorInput.value;
  };
  preset?.addEventListener("change", () => {
    if ( preset.value ) iconInput.value = preset.value;
    updatePreview();
  });
  iconInput?.addEventListener("change", updatePreview);
  colorInput?.addEventListener("input", updatePreview);

  form.querySelector(".atlas-browse")?.addEventListener("click", () => {
    new compat.FilePicker({
      type: "image",
      current: iconInput.value,
      callback: path => {
        iconInput.value = path;
        preset.value = "";
        updatePreview();
      }
    }).render(true);
  });

  // Accept dropped JournalEntry / JournalEntryPage
  const journal = form.querySelector(".atlas-journal-drop");
  journal?.addEventListener("dragover", ev => ev.preventDefault());
  journal?.addEventListener("drop", ev => {
    ev.preventDefault();
    const data = compat.TextEditor.getDragEventData(ev);
    if ( data?.uuid && ["JournalEntry", "JournalEntryPage"].includes(data.type) ) journal.value = data.uuid;
  });
}

/**
 * Open the create/edit dialog for a marker. Saves or deletes as chosen.
 * @param {object} marker
 * @param {{isNew?: boolean}} options
 */
export async function editMarker(marker, { isNew = false } = {}) {
  const typeLabel = t(`Types.${marker.type}`);
  const buttons = [{
    action: "save",
    label: t("Buttons.Save"),
    icon: "fa-solid fa-floppy-disk",
    default: true,
    callback: (event, button) => new compat.FormDataExtended(button.form).object
  }];
  if ( !isNew ) buttons.push({ action: "delete", label: t("Buttons.Delete"), icon: "fa-solid fa-trash", callback: () => "delete" });
  buttons.push({ action: "cancel", label: t("Buttons.Cancel"), icon: "fa-solid fa-xmark" });

  const result = await compat.DialogV2.wait({
    window: { title: t(isNew ? "Config.TitleNew" : "Config.TitleEdit", { type: typeLabel }), icon: "fa-solid fa-map-location-dot" },
    classes: ["atlas-markers-config"],
    position: { width: 480 },
    content: buildConfigForm(marker),
    buttons,
    render: (event, arg) => activateConfigListeners(dialogElement(arg)),
    rejectClose: false
  });

  if ( !result || (result === "cancel") ) return;
  if ( result === "delete" ) return confirmDelete(marker);

  delete result.iconPreset;
  const previousState = stateOf(marker);
  const updated = foundry.utils.mergeObject(foundry.utils.deepClone(marker), result, { inplace: false });
  updated.hidden = false; // legacy v0.1 flag, replaced by `state`
  if ( marker.type === "pin" ) updated.rumorFuzzy = !!result.rumorFuzzy;
  if ( (updated.type === "label") && !updated.name?.trim() ) return; // an empty label has nothing to show
  if ( stateOf(updated) === "rumor" ) ensureRumorOffset(updated);
  rememberStyle(updated);
  await saveMarker(updated);
  // Newly created markers appear quietly; revealing an existing one is announced
  if ( !isNew && setting("announceReveal") ) announceIfRevealed(previousState, updated);
}

async function confirmDelete(marker) {
  const ok = await compat.DialogV2.confirm({
    window: { title: t("Notify.DeleteTitle") },
    content: `<p>${escapeHTML(t("Notify.DeleteConfirm", { name: displayName(marker) }))}</p>`,
    rejectClose: false
  });
  if ( ok ) await deleteMarker(marker.id);
}

/* -------------------------------------------- */
/*  GM: quick discovery menu (right-click)      */
/* -------------------------------------------- */

/** Remembered for the session: announce reveals from the quick menu? */
let menuAnnounce = null;

export function showStateMenu(marker, clientX, clientY) {
  closeStateMenu();
  menuAnnounce ??= setting("announceReveal");
  const current = stateOf(marker);
  const menu = document.createElement("div");
  menu.id = "atlas-state-menu";
  menu.innerHTML = `
    <header>${escapeHTML(displayName(marker))}</header>
    ${STATES.map(s => `
      <button type="button" data-state="${s}" class="${s === current ? "active" : ""}">
        <i class="fa-solid ${STATE_ICONS[s]}"></i> ${t(`States.${s}`)}
      </button>`).join("")}
    <label class="atlas-menu-announce">
      <input type="checkbox" ${menuAnnounce ? "checked" : ""}> ${t("Menu.Announce")}
    </label>
    <hr>
    <button type="button" data-action="edit"><i class="fa-solid fa-pen"></i> ${t("Buttons.Edit")}</button>`;
  document.body.append(menu);

  // Keep the menu on screen
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(clientX, window.innerWidth - width - 8)}px`;
  menu.style.top = `${Math.min(clientY, window.innerHeight - height - 8)}px`;

  menu.querySelector(".atlas-menu-announce input").addEventListener("change", ev => { menuAnnounce = ev.target.checked; });
  menu.addEventListener("click", ev => {
    const button = ev.target.closest("button");
    if ( !button ) return;
    closeStateMenu();
    if ( button.dataset.action === "edit" ) return editMarker(marker);
    setMarkerState(marker, button.dataset.state, { announce: menuAnnounce });
  });
  menu.addEventListener("contextmenu", ev => ev.preventDefault());
  setTimeout(() => {
    document.addEventListener("pointerdown", onOutsidePointer, { capture: true });
    document.addEventListener("keydown", onMenuKey, { capture: true });
    document.addEventListener("wheel", closeStateMenu, { capture: true, once: true });
  });
}

function onOutsidePointer(ev) {
  if ( !ev.target.closest?.("#atlas-state-menu") ) closeStateMenu();
}

function onMenuKey(ev) {
  if ( ev.key === "Escape" ) closeStateMenu();
}

function closeStateMenu() {
  document.getElementById("atlas-state-menu")?.remove();
  document.removeEventListener("pointerdown", onOutsidePointer, { capture: true });
  document.removeEventListener("keydown", onMenuKey, { capture: true });
  document.removeEventListener("wheel", closeStateMenu, { capture: true });
}

/* -------------------------------------------- */
/*  Everyone: info popup                        */
/* -------------------------------------------- */

async function resolveJournal(uuid) {
  if ( !uuid ) return null;
  try {
    const doc = await fromUuid(uuid);
    if ( !doc ) return null;
    const entry = doc.documentName === "JournalEntryPage" ? doc.parent : doc;
    if ( !entry.testUserPermission(game.user, "LIMITED") ) return null;
    return doc;
  } catch {
    return null;
  }
}

function openJournal(doc) {
  if ( doc.documentName === "JournalEntryPage" ) return doc.parent.sheet.render(true, { pageId: doc.id });
  return doc.sheet.render(true);
}

async function enrich(text) {
  if ( !text?.trim() ) return "";
  const html = escapeHTML(text).replace(/\n/g, "<br>");
  return compat.TextEditor.enrichHTML(html, { secrets: game.user.isGM });
}

export async function showMarkerInfo(marker) {
  const isGM = game.user.isGM;
  const state = stateOf(marker);
  // Players only learn the rumor, never the real name, description or journal
  const asRumor = !isGM && isRumor(marker);
  const journal = asRumor ? null : await resolveJournal(marker.journal);
  const rumor = isRumor(marker) ? await enrich(marker.rumorText) : "";
  const description = asRumor ? "" : await enrich(marker.description);

  const typeLabel = t(`Types.${marker.type}`);
  const stateBadge = (state === "known") ? ""
    : `<span class="atlas-state-badge atlas-state-${state}"><i class="fa-solid ${STATE_ICONS[state]}"></i> ${t(`States.${state}`)}</span>`;

  const buttons = [];
  if ( journal ) buttons.push({ action: "journal", label: t("Buttons.OpenJournal"), icon: "fa-solid fa-book-open" });
  if ( isGM ) buttons.push({ action: "edit", label: t("Buttons.Edit"), icon: "fa-solid fa-pen" });
  buttons.push({ action: "close", label: t("Buttons.Close"), icon: "fa-solid fa-xmark", default: true });

  const result = await compat.DialogV2.wait({
    window: { title: asRumor ? playerName(marker) : displayName(marker), icon: "fa-solid fa-map-location-dot" },
    classes: ["atlas-markers-info"],
    position: { width: 380 },
    content: `
      <div class="atlas-info">
        <div class="atlas-info-type">${typeLabel} ${stateBadge}</div>
        ${rumor ? `<blockquote class="atlas-info-rumor">${isGM ? `<strong>${escapeHTML(playerName(marker))}</strong><br>` : ""}${rumor}</blockquote>` : ""}
        ${description ? `<div class="atlas-info-description">${description}</div>` : ""}
      </div>`,
    buttons,
    rejectClose: false
  });

  if ( result === "journal" ) openJournal(journal);
  else if ( result === "edit" ) editMarker(marker);
}

/* -------------------------------------------- */
/*  Everyone: marker list (pan + ping)          */
/* -------------------------------------------- */

const TYPE_ICONS = { pin: "fa-location-dot", area: "fa-draw-polygon", label: "fa-font" };

export class MarkerList extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: `${MODULE_ID}-list`,
    classes: ["atlas-markers-list"],
    window: { title: "ATLAS.List.Title", icon: "fa-solid fa-list", resizable: true },
    position: { width: 320, height: 480 },
    actions: {
      pan: MarkerList.#onPan,
      info: MarkerList.#onInfo,
      state: MarkerList.#onState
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
    const order = { pin: 0, area: 1, label: 2 };
    const markers = getVisibleMarkers()
      .sort((a, b) => (order[a.type] - order[b.type]) || viewName(a).localeCompare(viewName(b)));
    const root = document.createElement("div");
    root.className = "atlas-list";
    const rows = markers.map(m => {
      const state = stateOf(m);
      const showState = isGM || (state !== "known");
      const stateIcon = showState ? `
        <a class="atlas-list-state atlas-state-${state}" ${isGM ? `data-action="state"` : ""} data-id="${m.id}"
           data-tooltip="${t(`States.${state}`)}"><i class="fa-solid ${STATE_ICONS[state]}"></i></a>` : "";
      return `
      <li class="atlas-list-row atlas-state-${state}" data-id="${m.id}" data-name="${escapeHTML(viewName(m).toLowerCase())}">
        <a class="atlas-list-name" data-action="pan" data-id="${m.id}">
          <i class="fa-solid ${TYPE_ICONS[m.type]}" style="color:${escapeHTML(m.color)}"></i>
          <span>${escapeHTML(viewName(m))}</span>
        </a>
        ${stateIcon}
        <a class="atlas-list-info" data-action="info" data-id="${m.id}" data-tooltip="${t("ClickHint")}"><i class="fa-solid fa-circle-info"></i></a>
      </li>`;
    }).join("");
    root.innerHTML = `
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
    return getVisibleMarkers().find(m => m.id === target.dataset.id);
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
    if ( game.user.isGM && canvas[LAYER_NAME]?.active ) return editMarker(m);
    return showMarkerInfo(m);
  }

  static #onState(event, target) {
    const m = MarkerList.#find(target);
    if ( !m || !game.user.isGM ) return;
    const rect = target.getBoundingClientRect();
    showStateMenu(m, rect.left, rect.bottom + 4);
  }
}
