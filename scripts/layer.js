import {
  LAYER_NAME, compat, t, colorToInt, displayName, polygonCenter,
  getVisibleMarkers, saveMarker, createMarkerData
} from "./common.js";
import { editMarker, showMarkerInfo } from "./apps.js";

const BaseLayer = foundry.canvas?.layers?.InteractionLayer ?? globalThis.InteractionLayer;

/**
 * Canvas layer that renders all map markers (pins, areas, labels) of the current scene
 * and handles the GM drawing tools.
 *
 * Markers stay visible and pins stay clickable on every layer, so players can
 * hover/click locations without switching tools.
 */
export class AtlasMarkerLayer extends BaseLayer {

  static get layerOptions() {
    return foundry.utils.mergeObject(super.layerOptions, { name: LAYER_NAME, zIndex: 150 });
  }

  /** Increments on every refresh so outdated async renders are discarded. */
  #renderId = 0;

  /** Polygon currently being drawn: flat [x,y,...] array, or null. */
  #drawing = null;

  /** Active drag of an existing marker. */
  #drag = null;

  #tooltip = null;

  get currentTool() {
    return ui.controls?.tool?.name ?? ui.controls?.activeTool;
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  async _draw(options) {
    this.areas = this.addChild(new PIXI.Container());
    this.labels = this.addChild(new PIXI.Container());
    this.pins = this.addChild(new PIXI.Container());
    this.preview = this.addChild(new PIXI.Graphics());
    this.interactiveChildren = true;
    await this.refreshMarkers();
  }

  async _tearDown(options) {
    this.cancelDrawing();
    this.#endDrag();
    this.#hideTooltip();
    this.areas = this.labels = this.pins = this.preview = null;
    return super._tearDown(options);
  }

  _activate() {
    this.#applyInteractivity();
  }

  _deactivate() {
    // Keep children interactive so pins can be hovered and clicked from any layer.
    this.interactiveChildren = true;
    this.cancelDrawing();
    this.#applyInteractivity();
  }

  /** Rebuild all marker display objects from the scene flags. */
  async refreshMarkers() {
    if ( !this.pins ) return;
    const renderId = ++this.#renderId;
    const markers = getVisibleMarkers();

    // Preload pin icons
    const textures = new Map();
    const sources = new Set(markers.filter(m => (m.type === "pin") && m.icon).map(m => m.icon));
    await Promise.all([...sources].map(async src => {
      try { textures.set(src, await compat.loadTexture(src)); }
      catch(err) { console.warn(`atlas-markers | Could not load icon ${src}`, err); }
    }));
    if ( (renderId !== this.#renderId) || !this.pins || this.destroyed ) return;

    for ( const container of [this.areas, this.labels, this.pins] ) {
      for ( const child of container.removeChildren() ) child.destroy({ children: true });
    }

    for ( const m of markers ) {
      let obj;
      switch ( m.type ) {
        case "pin": obj = this.pins.addChild(this.#buildPin(m, textures.get(m.icon))); break;
        case "area": if ( m.points?.length >= 6 ) obj = this.areas.addChild(this.#buildArea(m)); break;
        case "label": if ( m.name ) obj = this.labels.addChild(this.#buildLabel(m)); break;
      }
      if ( !obj ) continue;
      obj.marker = m;
      if ( m.hidden ) obj.alpha = 0.5;
      obj.on("pointerover", ev => this.#showTooltip(ev, m));
      obj.on("pointermove", ev => this.#moveTooltip(ev));
      obj.on("pointerout", () => this.#hideTooltip());
      obj.on("pointerdown", ev => this.#onMarkerPointerDown(ev, obj));
    }
    this.pins.children.sort((a, b) => a.y - b.y);
    this.#applyInteractivity();
  }

  #makeText(text, size, color) {
    const style = CONFIG.canvasTextStyle.clone();
    style.fontSize = size;
    style.fill = colorToInt(color);
    style.stroke = 0x111111;
    style.strokeThickness = Math.max(2, Math.round(size / 7));
    style.align = "center";
    style.wordWrap = false;
    return new compat.PreciseText(text, style);
  }

  #buildPin(m, texture) {
    const c = new PIXI.Container();
    c.position.set(m.x, m.y);
    const r = m.iconSize / 2;
    const g = c.addChild(new PIXI.Graphics());
    g.lineStyle(Math.max(2, r * 0.12), 0xFFFFFF, 1)
      .beginFill(colorToInt(m.color), 1)
      .drawCircle(0, 0, r)
      .endFill();
    if ( texture ) {
      const icon = c.addChild(new PIXI.Sprite(texture));
      icon.anchor.set(0.5);
      icon.width = icon.height = m.iconSize * 0.62;
    }
    if ( m.name ) {
      const text = c.addChild(this.#makeText(m.name, m.fontSize, m.textColor));
      text.anchor.set(0.5, 0);
      text.position.set(0, r + 4);
    }
    c.hitArea = new PIXI.Circle(0, 0, r);
    return c;
  }

  #buildArea(m) {
    const c = new PIXI.Container();
    const color = colorToInt(m.color);
    const g = c.addChild(new PIXI.Graphics());
    g.lineStyle(Math.max(2, m.fontSize / 8), color, 0.9)
      .beginFill(color, m.fillAlpha ?? 0.2)
      .drawPolygon(m.points)
      .endFill();
    if ( m.name ) {
      const center = polygonCenter(m.points);
      const text = c.addChild(this.#makeText(m.name, m.fontSize, m.textColor));
      text.anchor.set(0.5);
      text.position.set(center.x, center.y);
    }
    c.hitArea = new PIXI.Polygon(m.points);
    return c;
  }

  #buildLabel(m) {
    const text = this.#makeText(m.name, m.fontSize, m.textColor);
    text.anchor.set(0.5);
    text.position.set(m.x, m.y);
    text.angle = m.rotation ?? 0;
    return text;
  }

  /**
   * Pins are always interactive (hover + click for info).
   * Areas and labels only while this layer is active, so they don't block tokens.
   */
  #applyInteractivity() {
    if ( !this.pins ) return;
    for ( const pin of this.pins.children ) {
      pin.eventMode = "static";
      pin.cursor = "pointer";
    }
    for ( const obj of [...this.areas.children, ...this.labels.children] ) {
      obj.eventMode = this.active ? "static" : "none";
      obj.cursor = "pointer";
    }
  }

  /* -------------------------------------------- */
  /*  Tooltip                                     */
  /* -------------------------------------------- */

  #showTooltip(event, marker) {
    if ( this.#drag || this.#drawing ) return;
    this.#tooltip ??= document.body.appendChild(Object.assign(document.createElement("div"), { id: "atlas-markers-tooltip" }));
    const name = document.createElement("strong");
    name.textContent = displayName(marker);
    const hint = document.createElement("small");
    hint.textContent = t("ClickHint");
    this.#tooltip.replaceChildren(name, hint);
    this.#tooltip.classList.add("active");
    this.#moveTooltip(event);
  }

  #moveTooltip(event) {
    if ( !this.#tooltip ) return;
    this.#tooltip.style.left = `${event.clientX + 16}px`;
    this.#tooltip.style.top = `${event.clientY + 16}px`;
  }

  #hideTooltip() {
    this.#tooltip?.classList.remove("active");
  }

  /* -------------------------------------------- */
  /*  Clicking / dragging existing markers        */
  /* -------------------------------------------- */

  #onMarkerPointerDown(event, obj) {
    if ( event.button !== 0 ) return;
    if ( this.#drawing ) return; // let the click fall through to place a polygon point
    event.stopPropagation();
    this.#hideTooltip();
    const marker = obj.marker;
    const canEdit = game.user.isGM && this.active;
    if ( canEdit && (this.currentTool === "select") ) return this.#startDrag(event, obj);
    if ( canEdit ) return editMarker(marker);
    return showMarkerInfo(marker);
  }

  #startDrag(event, obj) {
    this.#drag = {
      obj,
      origin: canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY }),
      start: { x: obj.x, y: obj.y },
      moved: false
    };
    window.addEventListener("pointermove", this.#onDragMove);
    window.addEventListener("pointerup", this.#onDragEnd);
  }

  #onDragMove = event => {
    const drag = this.#drag;
    if ( !drag || drag.obj.destroyed ) return this.#endDrag();
    const p = canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY });
    const dx = p.x - drag.origin.x, dy = p.y - drag.origin.y;
    if ( !drag.moved && (Math.hypot(dx, dy) * canvas.stage.scale.x < 5) ) return;
    drag.moved = true;
    drag.delta = { dx, dy };
    drag.obj.position.set(drag.start.x + dx, drag.start.y + dy);
  };

  #onDragEnd = async () => {
    const drag = this.#drag;
    this.#endDrag();
    if ( !drag || drag.obj.destroyed ) return;
    const marker = drag.obj.marker;
    if ( !drag.moved ) return editMarker(marker);
    const { dx, dy } = drag.delta;
    const updated = foundry.utils.deepClone(marker);
    updated.x += dx;
    updated.y += dy;
    if ( updated.points?.length ) updated.points = updated.points.map((v, i) => v + (i % 2 === 0 ? dx : dy));
    await saveMarker(updated);
  };

  #endDrag() {
    this.#drag = null;
    window.removeEventListener("pointermove", this.#onDragMove);
    window.removeEventListener("pointerup", this.#onDragEnd);
  }

  /* -------------------------------------------- */
  /*  Creating markers (GM tools)                 */
  /* -------------------------------------------- */

  _onClickLeft(event) {
    if ( !game.user.isGM ) return;
    const origin = event.interactionData?.origin ?? event.getLocalPosition(canvas.stage);
    const pos = { x: Math.round(origin.x), y: Math.round(origin.y) };
    switch ( this.currentTool ) {
      case "pin":
      case "label":
        return editMarker(createMarkerData(this.currentTool, pos), { isNew: true });
      case "area":
        return this.#addPoint(pos);
    }
  }

  _onClickLeft2(event) {
    if ( this.#drawing ) this.#finishArea();
  }

  _onClickRight(event) {
    if ( this.#drawing ) this.#removeLastPoint();
  }

  #addPoint(pos) {
    if ( !this.#drawing ) {
      this.#drawing = [];
      window.addEventListener("pointermove", this.#onDrawMove);
      window.addEventListener("keydown", this.#onDrawKey, { capture: true });
      ui.notifications.info(t("Notify.AreaHint"));
    }
    const pts = this.#drawing;
    // Clicking near the first point closes the polygon
    const closeDist = 12 / canvas.stage.scale.x;
    if ( (pts.length >= 6) && (Math.hypot(pos.x - pts[0], pos.y - pts[1]) < closeDist) ) return this.#finishArea();
    pts.push(pos.x, pos.y);
    this.#drawPreview(pos);
  }

  #removeLastPoint() {
    this.#drawing.splice(-2, 2);
    if ( !this.#drawing.length ) return this.cancelDrawing();
    this.#drawPreview(canvas.mousePosition);
  }

  #onDrawMove = event => {
    if ( !this.#drawing ) return;
    this.#drawPreview(canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY }));
  };

  #onDrawKey = event => {
    if ( !this.#drawing ) return;
    const handled = { Escape: () => this.cancelDrawing(), Enter: () => this.#finishArea(), Backspace: () => this.#removeLastPoint() }[event.key];
    if ( !handled ) return;
    if ( document.activeElement?.matches("input, textarea, [contenteditable]") ) return;
    event.preventDefault();
    event.stopPropagation();
    handled();
  };

  #drawPreview(cursor) {
    const g = this.preview;
    const pts = this.#drawing;
    if ( !g || !pts ) return;
    const scale = canvas.stage.scale.x;
    g.clear();
    g.lineStyle(2 / scale, 0xFFAA00, 1).beginFill(0xFFAA00, 0.15);
    g.moveTo(pts[0], pts[1]);
    for ( let i = 2; i < pts.length; i += 2 ) g.lineTo(pts[i], pts[i + 1]);
    if ( cursor ) g.lineTo(cursor.x, cursor.y);
    g.closePath().endFill();
    g.lineStyle(0);
    for ( let i = 0; i < pts.length; i += 2 ) {
      g.beginFill(i === 0 ? 0x00DD55 : 0xFFAA00, 1).drawCircle(pts[i], pts[i + 1], (i === 0 ? 7 : 5) / scale).endFill();
    }
  }

  #finishArea() {
    const pts = this.#drawing;
    if ( !pts ) return;
    // A double-click may leave a duplicate trailing point
    while ( (pts.length >= 4) && (Math.hypot(pts.at(-2) - pts.at(-4), pts.at(-1) - pts.at(-3)) < 2) ) pts.splice(-2, 2);
    if ( pts.length < 6 ) {
      ui.notifications.warn(t("Notify.AreaTooFew"));
      return;
    }
    const points = [...pts];
    this.cancelDrawing();
    const center = polygonCenter(points);
    editMarker(createMarkerData("area", { points, x: Math.round(center.x), y: Math.round(center.y) }), { isNew: true });
  }

  cancelDrawing() {
    this.#drawing = null;
    this.preview?.clear();
    window.removeEventListener("pointermove", this.#onDrawMove);
    window.removeEventListener("keydown", this.#onDrawKey, { capture: true });
  }
}
