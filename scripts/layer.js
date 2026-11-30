import {
  LAYER_NAME, compat, t, colorToInt, polygonCenter, viewName, playerName,
  STATE_RANK, stateOf, isFuzzy, getVisibleMarkers, saveMarker, createMarkerData
} from "./common.js";
import { editMarker, showMarkerInfo, showStateMenu } from "./apps.js";

const BaseLayer = foundry.canvas?.layers?.InteractionLayer ?? globalThis.InteractionLayer;

/* -------------------------------------------- */
/*  Drawing helpers                             */
/* -------------------------------------------- */

/** Dashed outline of a closed flat-point polygon (PIXI v7 has no native dashes). */
function dashedPolygon(g, pts, dash, gap) {
  const n = pts.length / 2;
  for ( let i = 0; i < n; i++ ) {
    const x0 = pts[i * 2], y0 = pts[(i * 2) + 1];
    const x1 = pts[((i + 1) % n) * 2], y1 = pts[(((i + 1) % n) * 2) + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    if ( !len ) continue;
    const ux = (x1 - x0) / len, uy = (y1 - y0) / len;
    for ( let d = 0; d < len; d += dash + gap ) {
      const e = Math.min(d + dash, len);
      g.moveTo(x0 + (ux * d), y0 + (uy * d)).lineTo(x0 + (ux * e), y0 + (uy * e));
    }
  }
}

function circlePoints(cx, cy, r, segments = 72) {
  const pts = [];
  for ( let i = 0; i < segments; i++ ) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(cx + (Math.cos(a) * r), cy + (Math.sin(a) * r));
  }
  return pts;
}

const easeOutBack = p => 1 + (2.70158 * Math.pow(p - 1, 3)) + (1.70158 * Math.pow(p - 1, 2));
const easeOutCubic = p => 1 - Math.pow(1 - p, 3);

/**
 * Canvas layer that renders all map markers (pins, areas, labels) of the current scene
 * according to their discovery state, and handles the GM drawing tools.
 *
 * Pins stay visible and clickable on every layer, so players can hover/click
 * locations without switching tools.
 */
export class AtlasMarkerLayer extends BaseLayer {

  static get layerOptions() {
    return foundry.utils.mergeObject(super.layerOptions, { name: LAYER_NAME, zIndex: 150 });
  }

  /** Increments on every refresh so outdated async renders are discarded. */
  #renderId = 0;

  /** Discovery rank per marker id from the previous render, to detect reveals. */
  #ranks = null;

  /** Markers of the last render, by id. */
  #markers = new Map();

  /** Running reveal animations. */
  #animations = new Set();

  /** Polygon currently being drawn: flat [x,y,...] array, or null. */
  #drawing = null;

  /** Active drag of an existing marker. */
  #drag = null;

  #tooltip = null;

  get currentTool() {
    return ui.controls?.tool?.name ?? ui.controls?.activeTool;
  }

  markerById(id) {
    return this.#markers.get(id);
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  async _draw(options) {
    this.#ranks = null;
    this.areas = this.addChild(new PIXI.Container());
    this.labels = this.addChild(new PIXI.Container());
    this.pins = this.addChild(new PIXI.Container());
    this.fx = this.addChild(new PIXI.Container());
    this.preview = this.addChild(new PIXI.Graphics());
    this.interactiveChildren = true;
    await this.refreshMarkers();
  }

  async _tearDown(options) {
    this.cancelDrawing();
    this.#endDrag();
    this.#hideTooltip();
    this.#stopAnimations();
    this.#markers.clear();
    this.areas = this.labels = this.pins = this.fx = this.preview = null;
    return super._tearDown(options);
  }

  _activate() {
    this.applyInteractivity();
  }

  _deactivate() {
    // Keep children interactive so pins can be hovered and clicked from any layer.
    this.interactiveChildren = true;
    this.cancelDrawing();
    this.applyInteractivity();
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

    this.#stopAnimations();
    for ( const container of [this.areas, this.labels, this.pins, this.fx] ) {
      for ( const child of container.removeChildren() ) child.destroy({ children: true });
    }

    const previousRanks = this.#ranks;
    this.#ranks = new Map();
    this.#markers = new Map(markers.map(m => [m.id, m]));

    for ( const m of markers ) {
      const state = stateOf(m);
      const rank = STATE_RANK[state];
      this.#ranks.set(m.id, rank);
      const objects = this.#buildMarker(m, state, textures);
      if ( !objects.length ) continue;

      // Something became more known since the last render → play the reveal animation
      const before = previousRanks ? (previousRanks.get(m.id) ?? 0) : rank;
      if ( (rank > before) && (rank >= 1) ) {
        for ( const obj of objects ) this.#animateReveal(obj, m);
      }
    }
    this.pins.children.sort((a, b) => a.y - b.y);
    this.applyInteractivity();
  }

  /**
   * Build the display objects for one marker. Players see the state-dependent version;
   * the GM sees the real marker (faded if not public) plus what players see of a rumor.
   * @returns {PIXI.DisplayObject[]}
   */
  #buildMarker(m, state, textures) {
    const isGM = game.user.isGM;
    const objects = [];
    const add = (container, obj, { passive = false, alpha = 1 } = {}) => {
      if ( !obj ) return;
      obj.marker = m;
      obj.atlasPassive = passive;
      obj.alpha = alpha;
      container.addChild(obj);
      if ( !passive ) this.#bindEvents(obj, m);
      objects.push(obj);
    };
    const container = { pin: this.pins, area: this.areas, label: this.labels }[m.type];

    if ( state === "rumor" ) {
      // What players see. For the GM it is a non-interactive overlay over the real marker.
      add(container, this.#buildRumor(m), { passive: isGM, alpha: isGM ? 0.8 : 1 });
      if ( isGM ) add(container, this.#buildReal(m, textures, state), { alpha: 0.5 });
    }
    else add(container, this.#buildReal(m, textures, state), { alpha: (state === "unknown") ? 0.35 : 1 });
    return objects;
  }

  #buildReal(m, textures, state) {
    switch ( m.type ) {
      case "pin": return this.#buildPin(m, textures.get(m.icon), { visited: state === "visited" });
      case "area": return (m.points?.length >= 6) ? this.#buildArea(m) : null;
      case "label": return m.name ? this.#buildLabel(m) : null;
    }
  }

  #makeText(text, size, color, { italic = false } = {}) {
    const style = CONFIG.canvasTextStyle.clone();
    style.fontSize = size;
    style.fill = colorToInt(color);
    style.stroke = 0x111111;
    style.strokeThickness = Math.max(2, Math.round(size / 7));
    style.align = "center";
    style.wordWrap = false;
    if ( italic ) style.fontStyle = "italic";
    return new compat.PreciseText(text, style);
  }

  #buildPin(m, texture, { visited = false } = {}) {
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
    if ( visited ) this.#drawVisitedBadge(c.addChild(new PIXI.Graphics()), r);
    if ( m.name ) {
      const text = c.addChild(this.#makeText(m.name, m.fontSize, m.textColor));
      text.anchor.set(0.5, 0);
      text.position.set(0, r + 4);
    }
    c.hitArea = new PIXI.Circle(0, 0, r);
    return c;
  }

  /** Small green check badge at the top right of a visited pin. */
  #drawVisitedBadge(g, r) {
    const br = Math.max(6, r * 0.4);
    const bx = r * 0.72, by = -r * 0.72;
    g.lineStyle(Math.max(1.5, br * 0.22), 0xFFFFFF, 1).beginFill(0x2e9d57, 1).drawCircle(bx, by, br).endFill();
    g.lineStyle(Math.max(1.5, br * 0.28), 0xFFFFFF, 1)
      .moveTo(bx - (br * 0.45), by + (br * 0.02))
      .lineTo(bx - (br * 0.1), by + (br * 0.38))
      .lineTo(bx + (br * 0.48), by - (br * 0.35));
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

  /** The vague version players see of a rumored marker. */
  #buildRumor(m) {
    const name = playerName(m);
    const color = colorToInt(m.color);
    const dash = Math.max(6, m.fontSize * 0.6);

    if ( m.type === "pin" ) {
      const fuzzy = isFuzzy(m);
      const c = new PIXI.Container();
      c.position.set(fuzzy ? m.rumorX : m.x, fuzzy ? m.rumorY : m.y);
      const r = m.iconSize / 2;
      const g = c.addChild(new PIXI.Graphics());
      if ( fuzzy ) {
        const R = Number(m.rumorRadius) || (r * 4);
        g.beginFill(color, 0.08).drawCircle(0, 0, R).endFill();
        g.lineStyle(Math.max(2, r * 0.08), color, 0.7);
        dashedPolygon(g, circlePoints(0, 0, R), dash, dash * 0.8);
      }
      g.lineStyle(Math.max(2, r * 0.1), 0xFFFFFF, 0.8).beginFill(color, 0.55).drawCircle(0, 0, r * 0.8).endFill();
      const q = c.addChild(this.#makeText("?", r * 1.1, "#ffffff"));
      q.anchor.set(0.5);
      const text = c.addChild(this.#makeText(name, m.fontSize, m.textColor, { italic: true }));
      text.anchor.set(0.5, 0);
      text.position.set(0, (r * 0.8) + 4);
      text.alpha = 0.85;
      c.hitArea = new PIXI.Circle(0, 0, r);
      return c;
    }

    if ( m.type === "area" ) {
      if ( !(m.points?.length >= 6) ) return null;
      const c = new PIXI.Container();
      const g = c.addChild(new PIXI.Graphics());
      g.beginFill(color, (m.fillAlpha ?? 0.2) * 0.35).drawPolygon(m.points).endFill();
      g.lineStyle(Math.max(2, m.fontSize / 8), color, 0.7);
      dashedPolygon(g, m.points, dash, dash * 0.8);
      const center = polygonCenter(m.points);
      const text = c.addChild(this.#makeText(`${name} ?`, m.fontSize, m.textColor, { italic: true }));
      text.anchor.set(0.5);
      text.position.set(center.x, center.y);
      c.hitArea = new PIXI.Polygon(m.points);
      return c;
    }

    const text = this.#makeText(`${name} ?`, m.fontSize, m.textColor, { italic: true });
    text.anchor.set(0.5);
    text.position.set(m.x, m.y);
    text.angle = m.rotation ?? 0;
    text.alpha = 0.75;
    return text;
  }

  /**
   * Who can click what:
   * - Pins: always (hover + click for info), on every layer.
   * - Areas and labels: only with this layer active, and for the GM only with the
   *   select tool, so new pins/labels/areas can be placed on top of an existing area.
   */
  applyInteractivity() {
    if ( !this.pins ) return;
    const creating = game.user.isGM && ["pin", "area", "label"].includes(this.currentTool);
    for ( const pin of this.pins.children ) {
      pin.eventMode = (pin.atlasPassive || (creating && this.active && (this.currentTool === "area"))) ? "none" : "static";
      pin.cursor = "pointer";
    }
    for ( const obj of [...this.areas.children, ...this.labels.children] ) {
      obj.eventMode = (!obj.atlasPassive && this.active && !creating) ? "static" : "none";
      obj.cursor = "pointer";
    }
  }

  /* -------------------------------------------- */
  /*  Reveal animation                            */
  /* -------------------------------------------- */

  #animateReveal(obj, m) {
    const targetAlpha = obj.alpha;
    const isPin = m.type === "pin";
    let ring = null;
    if ( isPin ) {
      ring = this.fx.addChild(new PIXI.Graphics());
      ring.position.copyFrom(obj.position);
      ring.lineStyle(Math.max(3, m.iconSize * 0.08), 0xF5D76E, 1).drawCircle(0, 0, m.iconSize / 2);
    }
    const duration = isPin ? 1100 : 1400;
    const start = performance.now();
    obj.alpha = 0;
    const tick = () => {
      if ( obj.destroyed ) return this.#stopAnimation(tick);
      const p = Math.min(1, (performance.now() - start) / duration);
      obj.alpha = targetAlpha * easeOutCubic(Math.min(1, p * 1.6));
      if ( isPin ) {
        obj.scale.set(Math.max(0.01, easeOutBack(Math.min(1, p * 1.4))));
        if ( ring && !ring.destroyed ) {
          ring.scale.set(1 + (p * 2.5));
          ring.alpha = 1 - p;
        }
      }
      if ( p >= 1 ) {
        obj.alpha = targetAlpha;
        obj.scale.set(1);
        ring?.destroy();
        this.#stopAnimation(tick);
      }
    };
    this.#animations.add(tick);
    canvas.app.ticker.add(tick);
  }

  #stopAnimation(tick) {
    canvas.app?.ticker.remove(tick);
    this.#animations.delete(tick);
  }

  #stopAnimations() {
    for ( const tick of this.#animations ) canvas.app?.ticker.remove(tick);
    this.#animations.clear();
  }

  /* -------------------------------------------- */
  /*  Tooltip                                     */
  /* -------------------------------------------- */

  #showTooltip(event, marker) {
    if ( this.#drag || this.#drawing ) return;
    this.#tooltip ??= document.body.appendChild(Object.assign(document.createElement("div"), { id: "atlas-markers-tooltip" }));
    const name = document.createElement("strong");
    name.textContent = viewName(marker);
    const hint = document.createElement("small");
    hint.textContent = game.user.isGM
      ? `${t(`States.${stateOf(marker)}`)} · ${t("ClickHintGM")}`
      : t("ClickHint");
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

  #bindEvents(obj, m) {
    obj.on("pointerover", ev => this.#showTooltip(ev, m));
    obj.on("pointermove", ev => this.#moveTooltip(ev));
    obj.on("pointerout", () => this.#hideTooltip());
    obj.on("pointerdown", ev => this.#onMarkerPointerDown(ev, obj));
  }

  #onMarkerPointerDown(event, obj) {
    if ( this.#drawing ) return; // let the click fall through to place a polygon point
    const marker = obj.marker;

    // GM right-click: quick discovery menu
    if ( event.button === 2 ) {
      if ( !game.user.isGM ) return;
      event.stopPropagation();
      this.#hideTooltip();
      return showStateMenu(marker, event.clientX, event.clientY);
    }
    if ( event.button !== 0 ) return;
    event.stopPropagation();
    this.#hideTooltip();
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
    // The rumor circle travels with the marker
    if ( Number.isFinite(updated.rumorX) ) { updated.rumorX += dx; updated.rumorY += dy; }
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
