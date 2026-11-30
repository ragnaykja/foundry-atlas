import { t, setting, escapeHTML, displayName, STATES, STATE_ICONS, stateOf } from "./common.js";
import { setMarkerState } from "./discovery.js";
import { editMarker } from "./config.js";

/** Remembered for the session: announce reveals from the quick menu? */
let menuAnnounce = null;

/** GM quick menu to change a marker's discovery state (right-click on the map or the list). */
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
