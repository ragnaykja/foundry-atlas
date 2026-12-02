import {
  compat, t, setting, escapeHTML, displayName,
  STATES, STATE_ICONS, TIERS, SHAPES, AREA_STYLES, LINE_STYLES, LABEL_STYLES, BADGES, GLYPHS, DEFAULT_GLYPH,
  stateOf, tierOf, ensureRumorOffset, getMarkers, categoriesOf, saveMarker, deleteMarker, rememberStyle
} from "./common.js";
import { announceIfRevealed, openFogFor } from "./discovery.js";
import { saveNote, removeNote } from "./notes.js";
import { promptTemplate } from "./templates.js";

/** DialogV2 passes the element (v12) or the dialog instance (v13) to `render`. */
const dialogElement = arg => (arg instanceof HTMLElement ? arg : arg?.element);

/* -------------------------------------------- */
/*  Form building blocks                        */
/* -------------------------------------------- */

const field = (label, input, hint = "", cls = "") => `
  <div class="form-group ${cls}">
    <label>${label}</label>
    <div class="form-fields">${input}</div>
    ${hint ? `<p class="hint">${hint}</p>` : ""}
  </div>`;
const stacked = (label, input, hint = "") => `
  <div class="form-group stacked">
    <label>${label}</label>
    ${input}
    ${hint ? `<p class="hint">${hint}</p>` : ""}
  </div>`;
const num = (name, value, attrs = "") => `<input type="number" name="${name}" value="${escapeHTML(value ?? "")}" ${attrs}>`;
const text = (name, value, attrs = "") => `<input type="text" name="${name}" value="${escapeHTML(value ?? "")}" ${attrs}>`;
const select = (name, values, current, labelKey) => `<select name="${name}">${values.map(v => {
  const label = typeof labelKey === "function" ? labelKey(v) : t(`${labelKey}.${v}`);
  return `<option value="${escapeHTML(v)}" ${String(v) === String(current) ? "selected" : ""}>${escapeHTML(label)}</option>`;
}).join("")}</select>`;
const checkbox = (name, checked) => `<input type="checkbox" name="${name}" ${checked ? "checked" : ""}>`;
const browse = target => `<button type="button" class="atlas-browse" data-target="${target}" data-tooltip="${t("Buttons.Browse")}"><i class="fa-solid fa-file-import"></i></button>`;

function glyphPicker(current) {
  const buttons = GLYPHS.map(g => `
    <button type="button" class="atlas-glyph ${g === current ? "active" : ""}" data-glyph="${g}"><i class="${g}"></i></button>`).join("");
  return `
    <div class="atlas-glyph-grid">${buttons}</div>
    <input type="hidden" name="glyph" value="${escapeHTML(current)}">`;
}

function fontOptions() {
  return ["", ...Object.keys(CONFIG.fontDefinitions ?? {}).sort()];
}

function tabNav(tabs) {
  return `<nav class="atlas-tabs">${tabs.map(([id, icon], i) => `
    <button type="button" class="atlas-tab-button ${i === 0 ? "active" : ""}" data-tab="${id}">
      <i class="fa-solid ${icon}"></i> ${t(`Config.Tabs.${id}`)}
    </button>`).join("")}</nav>`;
}

const tab = (id, content, active = false) => `<section class="atlas-tab ${active ? "active" : ""}" data-tab="${id}">${content}</section>`;

function actorItem(uuid) {
  let doc = null;
  try { doc = fromUuidSync(uuid); } catch { /* deleted or not indexed */ }
  const name = doc?.name ?? uuid;
  const img = doc?.img ?? doc?.thumb ?? "icons/svg/mystery-man.svg";
  return `<li data-uuid="${escapeHTML(uuid)}">
    <img src="${escapeHTML(img)}" alt=""><span>${escapeHTML(name)}</span>
    <a class="atlas-remove" data-tooltip="${t("Buttons.Delete")}"><i class="fa-solid fa-xmark"></i></a>
  </li>`;
}

function questRow(index, q = {}) {
  const status = q.status ?? "open";
  return `<div class="atlas-quest-row">
    ${select(`quests.${index}.status`, ["open", "done", "failed"], status, "Quest")}
    ${text(`quests.${index}.text`, q.text, `placeholder="${t("Config.QuestPlaceholder")}"`)}
    <label class="atlas-quest-secret" data-tooltip="${t("Config.QuestSecret")}">${checkbox(`quests.${index}.secret`, q.secret)}<i class="fa-solid fa-lock"></i></label>
    <a class="atlas-remove" data-tooltip="${t("Buttons.Delete")}"><i class="fa-solid fa-xmark"></i></a>
  </div>`;
}

/* -------------------------------------------- */
/*  GM marker dialog                            */
/* -------------------------------------------- */

function buildConfigForm(m) {
  const state = stateOf(m);
  const categories = categoriesOf(getMarkers());
  const isPin = m.type === "pin";

  // --- General
  const general = [
    field(t("Config.Name"), text("name", m.name, "autofocus")),
    field(t("Config.Category"), `${text("category", m.category, `list="atlas-categories" placeholder="${t("Config.CategoryPlaceholder")}"`)}
      <datalist id="atlas-categories">${categories.map(c => `<option value="${escapeHTML(c.name)}">`).join("")}</datalist>`,
    t("Config.CategoryHint")),
    field(t("Config.Tier"), select("tier", TIERS, tierOf(m), "Tiers"), t("Config.TierHint")),
    stacked(t("Config.Description"), `<textarea name="description" rows="5">${escapeHTML(m.description)}</textarea>`, t("Config.DescriptionHint")),
    field(t("Config.Image"), `<img class="atlas-image-preview" src="${escapeHTML(m.image || "")}" ${m.image ? "" : "hidden"}>
      ${text("image", m.image, `placeholder="${t("Config.ImagePlaceholder")}"`)} ${browse("image")}`, t("Config.ImageHint"))
  ].join("");

  // --- Look
  const look = [];
  if ( isPin ) {
    const iconType = (m.iconType === "image") || (!m.iconType && m.icon) ? "image" : "glyph";
    look.push(field(t("Config.IconType"), select("iconType", ["glyph", "image"], iconType, "IconTypes")));
    look.push(`<div class="atlas-icon-glyph" ${iconType === "glyph" ? "" : "hidden"}>${glyphPicker(m.glyph || DEFAULT_GLYPH)}</div>`);
    look.push(`<div class="atlas-icon-image" ${iconType === "image" ? "" : "hidden"}>
      ${field(t("Config.IconImage"), `${text("icon", m.icon)} ${browse("icon")}`)}</div>`);
    look.push(field(t("Config.Shape"), select("shape", SHAPES, m.shape ?? "circle", "Shapes")));
    look.push(field(t("Config.Badge"), select("badge", ["", ...Object.keys(BADGES)], m.badge ?? "", v => t(`Badges.${v || "auto"}`)), t("Config.BadgeHint")));
    look.push(field(t("Config.IconSize"), num("iconSize", m.iconSize, `min="8" step="1"`)));
  }
  look.push(field(t("Config.Color"), `
    <input type="color" name="color" value="${escapeHTML(m.color)}">
    <label class="atlas-inline">${t("Config.TextColor")}</label>
    <input type="color" name="textColor" value="${escapeHTML(m.textColor)}">`));
  if ( m.type === "area" ) {
    look.push(field(t("Config.AreaStyle"), select("areaStyle", AREA_STYLES, m.areaStyle ?? "solid", "AreaStyles")));
    look.push(field(t("Config.FillAlpha"), `<input type="range" name="fillAlpha" value="${m.fillAlpha}" min="0" max="1" step="0.05">`));
  }
  if ( m.type === "route" ) {
    look.push(field(t("Config.LineStyle"), select("lineStyle", LINE_STYLES, m.lineStyle ?? "dashed", "LineStyles")));
    look.push(field(t("Config.LineWidth"), num("lineWidth", m.lineWidth, `min="1" step="1"`)));
    look.push(field(t("Config.ShowTravel"), checkbox("showTravel", m.showTravel !== false), t("Config.ShowTravelHint", { perDay: setting("travelPerDay") })));
  }
  look.push(field(t("Config.Font"), select("font", fontOptions(), m.font ?? "", v => v || t("Config.FontDefault"))));
  look.push(field(t("Config.FontSize"), num("fontSize", m.fontSize, `min="4" step="1"`)));
  if ( m.type !== "route" ) look.push(field(t("Config.LabelStyle"), select("labelStyle", LABEL_STYLES, m.labelStyle ?? "plain", "LabelStyles")));
  if ( m.type === "label" ) {
    look.push(field(t("Config.LetterSpacing"), num("letterSpacing", m.letterSpacing ?? 0, `step="1"`)));
    if ( !(m.points?.length >= 4) ) look.push(field(t("Config.Rotation"), num("rotation", m.rotation ?? 0, `min="-180" max="180" step="1"`)));
    else look.push(`<p class="hint">${t("Config.CurvedHint")}</p>`);
  }

  // --- Discovery
  const discovery = [
    field(t("Config.State"), select("state", STATES, state, "States"), t("Config.StateHint")),
    m.type === "area" ? field(t("Config.Clouds"), checkbox("clouds", !!m.clouds), t("Config.CloudsHint")) : "",
    field(t("Config.AutoDiscover"), checkbox("autoDiscover", m.autoDiscover !== false), t("Config.AutoDiscoverHint")),
    `<fieldset class="atlas-rumor-fields" ${state === "rumor" ? "" : "hidden"}>
      <legend><i class="fa-solid ${STATE_ICONS.rumor}"></i> ${t("States.rumor")}</legend>
      ${field(t("Config.RumorName"), text("rumorName", m.rumorName, `placeholder="${t("Rumor.Default")}"`))}
      ${stacked(t("Config.RumorText"), `<textarea name="rumorText" rows="3">${escapeHTML(m.rumorText)}</textarea>`)}
      ${isPin ? field(t("Config.RumorFuzzy"), `${checkbox("rumorFuzzy", m.rumorFuzzy !== false)}
        <label class="atlas-inline">${t("Config.RumorRadius")}</label>
        ${num("rumorRadius", m.rumorRadius ?? 300, `min="0" step="10"`)}`, t("Config.RumorFuzzyHint")) : ""}
    </fieldset>`
  ].join("");

  // --- Links
  const quests = Array.isArray(m.quests) ? m.quests : [];
  const links = [
    field(t("Config.Journal"), text("journal", m.journal, `class="atlas-drop" data-accept="JournalEntry,JournalEntryPage" placeholder="${t("Config.DropHere")}"`), t("Config.JournalHint")),
    field(t("Config.Scene"), text("scene", m.scene, `class="atlas-drop" data-accept="Scene" placeholder="${t("Config.DropHere")}"`), t("Config.SceneHint")),
    stacked(t("Config.Actors"), `
      <ul class="atlas-actor-list atlas-drop-zone" data-accept="Actor">${(m.actors ?? []).map(actorItem).join("")}</ul>
      <input type="hidden" name="actorsJSON" value="${escapeHTML(JSON.stringify(m.actors ?? []))}">`, t("Config.ActorsHint")),
    stacked(t("Config.Quests"), `
      <div class="atlas-quest-list" data-next="${quests.length}">${quests.map((q, i) => questRow(i, q)).join("")}</div>
      <button type="button" class="atlas-add-quest"><i class="fa-solid fa-plus"></i> ${t("Config.AddQuest")}</button>`, t("Config.QuestsHint"))
  ].join("");

  return `<div class="atlas-markers-form">
    ${tabNav([["general", "fa-circle-info"], ["look", "fa-palette"], ["discovery", "fa-eye"], ["links", "fa-link"]])}
    ${tab("general", general, true)}
    ${tab("look", look.join(""))}
    ${tab("discovery", discovery)}
    ${tab("links", links)}
  </div>`;
}

function activateConfigListeners(root) {
  const form = root.querySelector("form") ?? root;
  const $ = sel => form.querySelector(sel);

  // Tabs
  form.querySelectorAll(".atlas-tab-button").forEach(button => button.addEventListener("click", () => {
    form.querySelectorAll(".atlas-tab-button").forEach(b => b.classList.toggle("active", b === button));
    form.querySelectorAll(".atlas-tab").forEach(s => s.classList.toggle("active", s.dataset.tab === button.dataset.tab));
  }));

  // Discovery: rumor fields only for rumors
  const stateSelect = $("[name=state]");
  stateSelect?.addEventListener("change", () => { $(".atlas-rumor-fields").hidden = stateSelect.value !== "rumor"; });

  // Icon type + glyph picker
  const iconType = $("[name=iconType]");
  iconType?.addEventListener("change", () => {
    $(".atlas-icon-glyph").hidden = iconType.value !== "glyph";
    $(".atlas-icon-image").hidden = iconType.value !== "image";
  });
  activateGlyphPicker(form);

  // File pickers
  form.querySelectorAll(".atlas-browse").forEach(button => button.addEventListener("click", () => {
    const input = $(`[name=${button.dataset.target}]`);
    new compat.FilePicker({
      type: "image",
      current: input.value,
      callback: path => {
        input.value = path;
        input.dispatchEvent(new Event("change"));
      }
    }).render(true);
  }));
  const image = $("[name=image]"), preview = $(".atlas-image-preview");
  image?.addEventListener("change", () => {
    preview.src = image.value;
    preview.hidden = !image.value;
  });

  // Drop documents onto inputs (journal, scene)
  form.querySelectorAll(".atlas-drop").forEach(input => {
    input.addEventListener("dragover", ev => ev.preventDefault());
    input.addEventListener("drop", ev => {
      ev.preventDefault();
      const data = compat.TextEditor.getDragEventData(ev);
      if ( data?.uuid && input.dataset.accept.split(",").includes(data.type) ) input.value = data.uuid;
    });
  });

  // Actors list
  const actorList = $(".atlas-actor-list");
  const actorsInput = $("[name=actorsJSON]");
  const syncActors = () => {
    actorsInput.value = JSON.stringify([...actorList.querySelectorAll("li")].map(li => li.dataset.uuid));
  };
  actorList?.addEventListener("dragover", ev => {
    ev.preventDefault();
    actorList.classList.add("drag-over");
  });
  actorList?.addEventListener("dragleave", () => actorList.classList.remove("drag-over"));
  actorList?.addEventListener("drop", ev => {
    ev.preventDefault();
    actorList.classList.remove("drag-over");
    const data = compat.TextEditor.getDragEventData(ev);
    if ( (data?.type !== "Actor") || !data.uuid ) return;
    if ( actorList.querySelector(`[data-uuid="${CSS.escape(data.uuid)}"]`) ) return;
    actorList.insertAdjacentHTML("beforeend", actorItem(data.uuid));
    syncActors();
  });
  actorList?.addEventListener("click", ev => {
    const remove = ev.target.closest(".atlas-remove");
    if ( !remove ) return;
    remove.closest("li").remove();
    syncActors();
  });

  // Quests
  const questList = $(".atlas-quest-list");
  $(".atlas-add-quest")?.addEventListener("click", () => {
    const index = Number(questList.dataset.next) || 0;
    questList.dataset.next = index + 1;
    questList.insertAdjacentHTML("beforeend", questRow(index));
    questList.lastElementChild.querySelector("input[type=text]")?.focus();
  });
  questList?.addEventListener("click", ev => {
    const remove = ev.target.closest(".atlas-remove");
    if ( remove ) remove.closest(".atlas-quest-row").remove();
  });
}

function activateGlyphPicker(form) {
  const input = form.querySelector("[name=glyph]");
  form.querySelectorAll(".atlas-glyph").forEach(button => button.addEventListener("click", () => {
    input.value = button.dataset.glyph;
    form.querySelectorAll(".atlas-glyph").forEach(b => b.classList.toggle("active", b === button));
  }));
}

/** Number inputs that must never be saved empty: fallback if the marker has no valid value either. */
const NUMBER_FIELDS = { iconSize: 40, fontSize: 24, lineWidth: 4, letterSpacing: 0, rotation: 0, rumorRadius: 300 };
const NUMBER_MIN = { iconSize: 8, fontSize: 4, lineWidth: 1, rumorRadius: 0 };

/** The marker as currently stored on the scene (or undefined if it was deleted). */
const currentMarker = id => getMarkers().find(m => m.id === id);

/** Read the dialog form into marker fields. */
function readForm(button) {
  const data = foundry.utils.expandObject(new compat.FormDataExtended(button.form).object);
  const quests = Object.values(data.quests ?? {})
    .map(q => ({ text: String(q.text ?? "").trim(), status: q.status ?? "open", secret: !!q.secret }))
    .filter(q => q.text);
  let actors = [];
  try { actors = JSON.parse(data.actorsJSON || "[]"); } catch { /* keep empty */ }
  delete data.quests;
  delete data.actorsJSON;
  return { ...data, quests, actors };
}

/**
 * Open the create/edit dialog for a GM marker. Saves or deletes as chosen.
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
    callback: (event, button) => readForm(button)
  }];
  // Save, and also keep the look as a template (offered next to the creation tools)
  buttons.push({
    action: "template",
    label: t("Buttons.SaveTemplate"),
    icon: "fa-solid fa-stamp",
    callback: (event, button) => ({ ...readForm(button), asTemplate: true })
  });
  if ( !isNew ) buttons.push({ action: "delete", label: t("Buttons.Delete"), icon: "fa-solid fa-trash", callback: () => "delete" });
  buttons.push({ action: "cancel", label: t("Buttons.Cancel"), icon: "fa-solid fa-xmark" });

  const result = await compat.DialogV2.wait({
    window: { title: t(isNew ? "Config.TitleNew" : "Config.TitleEdit", { type: typeLabel }), icon: "fa-solid fa-map-location-dot" },
    classes: ["atlas-markers-config"],
    position: { width: 520 },
    content: buildConfigForm(marker),
    buttons,
    render: (event, arg) => activateConfigListeners(dialogElement(arg)),
    rejectClose: false
  });

  if ( !result || (result === "cancel") ) return;
  if ( result === "delete" ) return confirmDelete(marker);
  const asTemplate = !!result.asTemplate;
  delete result.asTemplate;

  // Merge onto the marker as it is now: it may have been moved or changed while the dialog was open
  const current = isNew ? marker : (currentMarker(marker.id) ?? marker);
  const previousState = stateOf(current);
  for ( const [key, fallback] of Object.entries(NUMBER_FIELDS) ) {
    if ( !(key in result) ) continue;
    const n = Number(result[key]);
    result[key] = (result[key] === null) || (result[key] === "") || !Number.isFinite(n)
      ? (Number.isFinite(Number(current[key])) && (current[key] !== null) ? Number(current[key]) : fallback)
      : n;
    if ( key in NUMBER_MIN ) result[key] = Math.max(NUMBER_MIN[key], result[key]);
  }
  const updated = { ...foundry.utils.deepClone(current), ...result };
  updated.hidden = false; // legacy v0.1 flag, replaced by `state`
  updated.tier = Number(updated.tier);
  if ( marker.type === "pin" ) updated.rumorFuzzy = !!result.rumorFuzzy;
  if ( marker.type === "route" ) updated.showTravel = !!result.showTravel;
  if ( marker.type === "area" ) updated.clouds = !!result.clouds;
  updated.autoDiscover = !!result.autoDiscover;
  if ( (updated.type === "label") && !updated.name?.trim() ) return; // an empty label has nothing to show
  if ( stateOf(updated) === "rumor" ) ensureRumorOffset(updated);
  rememberStyle(updated);
  await saveMarker(updated);
  if ( asTemplate ) await promptTemplate(updated);
  // Newly created markers appear quietly; revealing an existing one is announced and opens the fog
  if ( !isNew ) {
    openFogFor(previousState, updated);
    if ( setting("announceReveal") ) announceIfRevealed(previousState, updated);
  }
}

async function confirmDelete(marker, onDelete = () => deleteMarker(marker.id)) {
  const ok = await compat.DialogV2.confirm({
    window: { title: t("Notify.DeleteTitle") },
    content: `<p>${escapeHTML(t("Notify.DeleteConfirm", { name: displayName(marker) }))}</p>`,
    rejectClose: false
  });
  if ( ok ) await onDelete();
}

/* -------------------------------------------- */
/*  Player note dialog                          */
/* -------------------------------------------- */

export async function editNote(note, { isNew = false } = {}) {
  const content = `<div class="atlas-markers-form">
    ${field(t("Config.Name"), text("name", note.name, "autofocus"))}
    ${stacked(t("Config.Description"), `<textarea name="description" rows="4">${escapeHTML(note.description)}</textarea>`)}
    ${stacked(t("Config.Icon"), glyphPicker(note.glyph || "fa-solid fa-feather"))}
    ${field(t("Config.Color"), `<input type="color" name="color" value="${escapeHTML(note.color)}">`)}
    ${field(t("Config.Shared"), checkbox("shared", note.shared !== false), t("Config.SharedHint"))}
  </div>`;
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
    window: { title: t(isNew ? "Note.TitleNew" : "Note.TitleEdit"), icon: "fa-solid fa-feather" },
    classes: ["atlas-markers-config", "atlas-note-config"],
    position: { width: 420 },
    content,
    buttons,
    render: (event, arg) => activateGlyphPicker(dialogElement(arg).querySelector("form") ?? dialogElement(arg)),
    rejectClose: false
  });
  if ( !result || (result === "cancel") ) return;
  if ( result === "delete" ) return confirmDelete(note, () => removeNote(note));
  const current = isNew ? note : (currentMarker(note.id) ?? note);
  await saveNote({ ...current, ...result, shared: !!result.shared });
}
