import {
  MODULE_ID, LAYER_NAME, compat, t, escapeHTML, displayName,
  getVisibleMarkers, saveMarker, deleteMarker, rememberStyle
} from "./common.js";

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
  const parts = [];

  parts.push(field(t("Config.Name"), `<input type="text" name="name" value="${escapeHTML(m.name)}" autofocus>`));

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

  parts.push(field(t("Config.Hidden"), `<input type="checkbox" name="hidden" ${m.hidden ? "checked" : ""}>`));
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
    position: { width: 460 },
    content: buildConfigForm(marker),
    buttons,
    render: (event, arg) => activateConfigListeners(dialogElement(arg)),
    rejectClose: false
  });

  if ( !result || (result === "cancel") ) return;
  if ( result === "delete" ) return confirmDelete(marker);

  delete result.iconPreset;
  const updated = foundry.utils.mergeObject(foundry.utils.deepClone(marker), result, { inplace: false });
  updated.hidden = !!updated.hidden;
  if ( (updated.type === "label") && !updated.name?.trim() ) return; // an empty label has nothing to show
  rememberStyle(updated);
  await saveMarker(updated);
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

export async function showMarkerInfo(marker) {
  const journal = await resolveJournal(marker.journal);
  let description = "";
  if ( marker.description?.trim() ) {
    const html = escapeHTML(marker.description).replace(/\n/g, "<br>");
    description = await compat.TextEditor.enrichHTML(html, { secrets: game.user.isGM });
  }
  const typeLabel = t(`Types.${marker.type}`);

  const buttons = [];
  if ( journal ) buttons.push({ action: "journal", label: t("Buttons.OpenJournal"), icon: "fa-solid fa-book-open" });
  if ( game.user.isGM ) buttons.push({ action: "edit", label: t("Buttons.Edit"), icon: "fa-solid fa-pen" });
  buttons.push({ action: "close", label: t("Buttons.Close"), icon: "fa-solid fa-xmark", default: true });

  const result = await compat.DialogV2.wait({
    window: { title: displayName(marker), icon: "fa-solid fa-map-location-dot" },
    classes: ["atlas-markers-info"],
    position: { width: 380 },
    content: `
      <div class="atlas-info">
        <div class="atlas-info-type">${typeLabel}${marker.hidden ? ` · <i class="fa-solid fa-eye-slash"></i>` : ""}</div>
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
    position: { width: 300, height: 460 },
    actions: {
      pan: MarkerList.#onPan,
      info: MarkerList.#onInfo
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
    const order = { pin: 0, area: 1, label: 2 };
    const markers = getVisibleMarkers()
      .sort((a, b) => (order[a.type] - order[b.type]) || displayName(a).localeCompare(displayName(b)));
    const root = document.createElement("div");
    root.className = "atlas-list";
    const rows = markers.map(m => `
      <li class="atlas-list-row" data-id="${m.id}" data-name="${escapeHTML(displayName(m).toLowerCase())}">
        <a class="atlas-list-name" data-action="pan" data-id="${m.id}">
          <i class="fa-solid ${TYPE_ICONS[m.type]}" style="color:${escapeHTML(m.color)}"></i>
          ${escapeHTML(displayName(m))}
          ${m.hidden ? `<i class="fa-solid fa-eye-slash atlas-hidden"></i>` : ""}
        </a>
        <a class="atlas-list-info" data-action="info" data-id="${m.id}" data-tooltip="${t("ClickHint")}"><i class="fa-solid fa-circle-info"></i></a>
      </li>`).join("");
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
    await canvas.animatePan({ x: m.x, y: m.y, duration: 500 });
    canvas.ping?.({ x: m.x, y: m.y });
  }

  static #onInfo(event, target) {
    const m = MarkerList.#find(target);
    if ( !m ) return;
    if ( game.user.isGM && canvas[LAYER_NAME]?.active ) return editMarker(m);
    return showMarkerInfo(m);
  }
}
