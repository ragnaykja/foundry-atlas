import {
  compat, t, escapeHTML, excerpt, displayName, playerName, viewName,
  STATE_ICONS, TYPE_ICONS, stateOf, isRumor, isOwnNote, visibleQuests, routeStats
} from "./common.js";
import { editMarker, editNote } from "./config.js";

const QUEST_ICONS = { open: "fa-circle-exclamation", done: "fa-circle-check", failed: "fa-circle-xmark" };

/* -------------------------------------------- */
/*  Linked documents                            */
/* -------------------------------------------- */

function syncDoc(uuid) {
  if ( !uuid ) return null;
  try { return fromUuidSync(uuid); } catch { return null; }
}

async function resolveDoc(uuid) {
  if ( !uuid ) return null;
  try { return await fromUuid(uuid); } catch { return null; }
}

function canSee(doc) {
  if ( !doc ) return false;
  if ( game.user.isGM ) return true;
  const root = doc.documentName === "JournalEntryPage" ? doc.parent : doc;
  return root?.testUserPermission?.(game.user, "LIMITED") ?? false;
}

/** Actors linked to the marker that this user may know about. */
async function visibleActors(marker) {
  if ( !game.user.isGM && isRumor(marker) ) return [];
  const docs = await Promise.all((marker.actors ?? []).map(resolveDoc));
  return docs.filter(canSee);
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

/* -------------------------------------------- */
/*  Hover card (sync, built on every hover)     */
/* -------------------------------------------- */

export function hoverCardHTML(marker) {
  const isGM = game.user.isGM;
  const state = stateOf(marker);
  const asRumor = !isGM && isRumor(marker);
  const name = viewName(marker);
  const meta = [t(`Types.${marker.type}`)];
  if ( marker.category && !asRumor ) meta.unshift(marker.category);
  if ( marker.owner ) meta.push(game.users.get(marker.owner)?.name ?? "");
  if ( marker.owner && !marker.shared ) meta.push(t("Note.Private"));
  const stateBadge = (isGM || state !== "known") && !marker.owner
    ? `<span class="atlas-state-badge atlas-state-${state}"><i class="fa-solid ${STATE_ICONS[state]}"></i> ${t(`States.${state}`)}</span>` : "";

  const body = asRumor ? excerpt(marker.rumorText) : excerpt(marker.description);
  const image = (!asRumor && marker.image) ? `<img class="atlas-card-image" src="${escapeHTML(marker.image)}" alt="">` : "";

  const facts = [];
  if ( marker.type === "route" && !asRumor ) {
    const s = routeStats(marker);
    const fmt = new Intl.NumberFormat(game.i18n.lang, { maximumFractionDigits: 1 });
    facts.push(`<span><i class="fa-solid fa-ruler"></i> ${fmt.format(s.distance)} ${escapeHTML(s.units)}</span>`);
    if ( s.days !== null ) facts.push(`<span><i class="fa-solid fa-hourglass-half"></i> ${t(s.days === 1 ? "Route.Day" : "Route.Days", { days: fmt.format(s.days) })}</span>`);
  }
  if ( !asRumor ) {
    const quests = visibleQuests(marker);
    const open = quests.filter(q => (q.status ?? "open") === "open").length;
    if ( open ) facts.push(`<span class="atlas-fact-quest"><i class="fa-solid fa-exclamation"></i> ${t("Card.OpenQuests", { n: open })}</span>`);
    const actors = (marker.actors ?? []).map(syncDoc).filter(canSee);
    if ( actors.length ) facts.push(`<span><i class="fa-solid fa-users"></i> ${actors.slice(0, 3).map(a => escapeHTML(a.name)).join(", ")}${actors.length > 3 ? " …" : ""}</span>`);
    const scene = syncDoc(marker.scene);
    if ( scene && (isGM || canSee(scene)) ) facts.push(`<span><i class="fa-solid fa-map"></i> ${escapeHTML(scene.name)}</span>`);
  }

  const hint = isGM && !marker.owner ? t("ClickHintGM") : t("ClickHint");
  return `
    ${image}
    <div class="atlas-card-body">
      <div class="atlas-card-meta"><i class="fa-solid ${TYPE_ICONS[marker.type]}"></i> ${escapeHTML(meta.filter(Boolean).join(" · "))} ${stateBadge}</div>
      <strong class="atlas-card-name ${asRumor ? "rumor" : ""}">${escapeHTML(name)}</strong>
      ${body ? `<p class="atlas-card-text">${escapeHTML(body)}</p>` : ""}
      ${facts.length ? `<div class="atlas-card-facts">${facts.join("")}</div>` : ""}
      <small class="atlas-card-hint">${hint}</small>
    </div>`;
}

/* -------------------------------------------- */
/*  Info popup                                  */
/* -------------------------------------------- */

export async function showMarkerInfo(marker) {
  const isGM = game.user.isGM;
  const state = stateOf(marker);
  // Players only learn the rumor, never the real name, description or links
  const asRumor = !isGM && isRumor(marker);

  const journal = asRumor ? null : await resolveDoc(marker.journal);
  const scene = asRumor ? null : await resolveDoc(marker.scene);
  const actors = await visibleActors(marker);
  const quests = visibleQuests(marker);
  const rumor = isRumor(marker) ? await enrich(marker.rumorText) : "";
  const description = asRumor ? "" : await enrich(marker.description);

  const typeLabel = t(`Types.${marker.type}`);
  const meta = [marker.category && !asRumor ? escapeHTML(marker.category) : "", typeLabel].filter(Boolean).join(" · ");
  const stateBadge = ((state === "known") || marker.owner) ? ""
    : `<span class="atlas-state-badge atlas-state-${state}"><i class="fa-solid ${STATE_ICONS[state]}"></i> ${t(`States.${state}`)}</span>`;

  const actorHTML = actors.length ? `
    <h4>${t("Config.Actors")}</h4>
    <ul class="atlas-info-actors">${actors.map(a => `
      <li data-uuid="${escapeHTML(a.uuid)}" class="${a.testUserPermission?.(game.user, "LIMITED") ? "clickable" : ""}">
        <img src="${escapeHTML(a.img)}" alt=""><span>${escapeHTML(a.name)}</span>
      </li>`).join("")}</ul>` : "";
  const questHTML = quests.length ? `
    <h4>${t("Config.Quests")}</h4>
    <ul class="atlas-info-quests">${quests.map(q => `
      <li class="atlas-quest-${q.status ?? "open"}">
        <i class="fa-solid ${QUEST_ICONS[q.status ?? "open"]}"></i>
        <span>${escapeHTML(q.text)}</span>
        ${q.secret ? `<i class="fa-solid fa-lock atlas-quest-lock" data-tooltip="${t("Config.QuestSecret")}"></i>` : ""}
      </li>`).join("")}</ul>` : "";

  const buttons = [];
  if ( journal && canSee(journal) ) buttons.push({ action: "journal", label: t("Buttons.OpenJournal"), icon: "fa-solid fa-book-open" });
  if ( scene && (isGM || canSee(scene)) ) buttons.push({ action: "scene", label: t("Buttons.ViewScene"), icon: "fa-solid fa-map" });
  if ( scene && isGM ) buttons.push({ action: "activate", label: t("Buttons.ActivateScene"), icon: "fa-solid fa-bullseye" });
  if ( isGM || isOwnNote(marker) ) buttons.push({ action: "edit", label: t("Buttons.Edit"), icon: "fa-solid fa-pen" });
  buttons.push({ action: "close", label: t("Buttons.Close"), icon: "fa-solid fa-xmark", default: true });

  const result = await compat.DialogV2.wait({
    window: { title: asRumor ? playerName(marker) : displayName(marker), icon: `fa-solid ${TYPE_ICONS[marker.type]}` },
    classes: ["atlas-markers-info"],
    position: { width: 420 },
    content: `
      <div class="atlas-info">
        ${(!asRumor && marker.image) ? `<img class="atlas-info-image" src="${escapeHTML(marker.image)}" alt="">` : ""}
        <div class="atlas-info-type">${meta} ${stateBadge}</div>
        ${rumor ? `<blockquote class="atlas-info-rumor">${isGM ? `<strong>${escapeHTML(playerName(marker))}</strong><br>` : ""}${rumor}</blockquote>` : ""}
        ${description ? `<div class="atlas-info-description">${description}</div>` : ""}
        ${questHTML}
        ${actorHTML}
      </div>`,
    buttons,
    render: (event, arg) => {
      const el = arg instanceof HTMLElement ? arg : arg?.element;
      el?.querySelectorAll(".atlas-info-actors li.clickable").forEach(li => li.addEventListener("click", async () => {
        (await resolveDoc(li.dataset.uuid))?.sheet?.render(true);
      }));
    },
    rejectClose: false
  });

  switch ( result ) {
    case "journal": return openJournal(journal);
    case "scene": return scene.view();
    case "activate": return scene.activate();
    case "edit": return marker.owner ? editNote(marker) : editMarker(marker);
  }
}
