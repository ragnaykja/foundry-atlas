import {
  MODULE_ID, LAYER_NAME, compat, t, setting, colorToInt, polygonCenter, pointAlong, polylineLength,
  playerName, STATE_RANK, stateOf, isFuzzy, isOwnNote, badgeOf, tierOf, routeStats, DEFAULT_GLYPH, cloudLevel,
  getMarkers, getVisibleMarkers, saveMarker, createMarkerData, createNoteData, getFog, gmVisionOn, anchorOf, getPeaks, savePeaks, isForeignPrivateNote, ownerColor
} from "./common.js";
import {
  dashedLine, dottedLine, solidLine, circlePoints, PolylineHitArea, makeText, makeNameLabel,
  makeCurvedText, makeGlyph, drawPinShape, makeBadge, drawVisitedBadge, drawArea, buildClouds, setPuffLevel, setGroupAlpha, CLOUD_CAST, setCloudPalette, sampleMapColor, cloudTintAt
} from "./draw.js";
import { editMarker, editNote } from "./config.js";
import { showMarkerInfo, hoverCardHTML } from "./info.js";
import { showStateMenu } from "./menu.js";
import { saveNote } from "./notes.js";
import { CloudFog, BRUSH_TOOLS } from "./fog.js";
import { MarkerList } from "./list.js";
import { currentLight, multiplyColor } from "./light.js";
import { TemplatePanel, armedTemplate, markerFromTemplate } from "./templates.js";
import { CloudPeaks, addPeak, removePeak, footEdges, footAfterInsert, footAfterRemove, edgeAt, toggleFootEdge } from "./peaks.js";

const BaseLayer = foundry.canvas?.layers?.InteractionLayer ?? globalThis.InteractionLayer;

/** Clouds sit above tokens (200), notes (800) and lighting (900), below the controls (1000). */
const SKY_Z_INDEX = 990;

/** Direction the cloud pattern drifts in (to the right, slightly up). */
const WIND_DIR = { x: 0.97, y: -0.24 };

const easeOutBack = p => 1 + (2.70158 * Math.pow(p - 1, 3)) + (1.70158 * Math.pow(p - 1, 2));
const easeOutCubic = p => 1 - Math.pow(1 - p, 3);

/** Tools that place something by clicking on the map. */
const CREATE_TOOLS = ["pin", "area", "peak", "label", "curve", "route", "note", ...Object.keys(BRUSH_TOOLS)];

/** Creation tools that can place markers from templates. */
const TEMPLATE_TOOLS = ["pin", "label", "area", "route", "curve"];
/** Tools that draw a polyline point by point. */
const POLY_TOOLS = {
  area: { closed: true, min: 3 }, peak: { closed: true, min: 3 }, curve: { closed: false, min: 2 }, route: { closed: false, min: 2 }
};

/**
 * Canvas layer that renders all map markers of the current scene according to their
 * discovery state, zoom level (detail tier) and the viewer's category filter,
 * and handles the drawing tools.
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

  /** Polyline being drawn: {mode, pts} or null. */
  #drawing = null;

  /** Active drag of an existing marker. */
  #drag = null;

  #tooltip = null;

  /**
   * Re-apply click handling whenever the tool or the active layer changes.
   * Checked every frame because Foundry doesn't reliably re-render the scene controls
   * (and fire its hooks) on every tool switch.
   */
  #watchTool = () => this.syncTool();

  /**
   * Set everything up for the active tool: cancel drawing, selection, click handling, brush,
   * peak outlines, template panel. Runs when the tool or the active layer changes (checked every
   * frame, and when the scene controls render). Each step is guarded on its own: one failing
   * step must not leave the others undone (e.g. the brush outline still showing).
   * @param {boolean} [force]  Run even if nothing seems to have changed
   */
  syncTool(force = false) {
    const tool = this.currentTool;
    const key = `${this.active}|${tool}`;
    if ( !force && (key === this.#toolKey) ) return;
    this.#toolKey = key;
    const gm = game.user.isGM && this.active;
    const step = (name, fn) => {
      try { fn(); }
      catch(err) { console.error(`${MODULE_ID} | Tool change: ${name} failed`, err); }
    };
    step("drawing", () => { if ( !(tool in POLY_TOOLS) ) this.cancelDrawing(); });
    step("selection", () => { if ( !this.active || (tool !== "select") ) this.deselect(); });
    step("peak selection", () => { if ( !this.active || (tool !== "peak") ) this.deselectPeak(); });
    step("brush", () => this.fog?.setBrushActive(gm && (tool in BRUSH_TOOLS), BRUSH_TOOLS[tool]));
    step("peak outlines", () => this.peaks?.drawOutlines(gm && (tool === "peak")));
    step("templates", () => {
      if ( gm && TEMPLATE_TOOLS.includes(tool) ) TemplatePanel.show(tool);
      else TemplatePanel.hide();
    });
    step("click handling", () => this.applyInteractivity());
    step("visibility", () => this.updateVisibility());
  }

  /** "active|tool" the tool setup last ran for. */
  #toolKey = null;

  /** Marker whose points are being edited (routes, areas, curved labels). */
  #selectedId = null;

  /** Peak whose outline is being edited (with the peak tool). */
  #selectedPeakId = null;

  /** Dragging a whole peak: {id, origin, moved, delta}. */
  #peakMove = null;

  #peakHintShown = false;

  /** Active drag of a single point: {marker, pts, index}. */
  #vertexDrag = null;

  /** Show the "how to edit points" hint only once per session. */
  #vertexHintShown = false;

  /** Cloud level per area id from the previous render, to animate clouds drifting away. */
  #cloudLevels = null;

  /** Gentle drift of all resting clouds. */
  #cloudTick = () => {
    this.peaks?.update((x, y) => this.cloudCoverAt(x, y));
    // GM vision: ease all weather (fog, area clouds, peaks) toward the wanted opacity, as one
    // picture with a single filter instead of one per cloud cover
    const weather = this.weather;
    if ( weather ) {
      const target = this.cloudAlpha;
      const current = weather.groupAlpha ?? 1;
      if ( current !== target ) {
        const a = current + ((target - current) * 0.15);
        setGroupAlpha(weather, Math.abs(a - target) < 0.005 ? target : a);
      }
    }
    const covers = [...(this.clouds?.children ?? []), this.fog?.cover].filter(Boolean);
    const time = performance.now() / 1000;
    this.#updateWeather(covers, time);
    if ( !covers.length ) return;
    const shadowStrength = CLOUD_CAST.alpha * this.#light.shadow.alpha;
    for ( const cover of covers ) {
      // The cast shadow fades with the cover's base (reveal, dissolve, roll-in)
      if ( cover.shadow && cover.base && !cover.shadow.destroyed ) cover.shadow.alpha = shadowStrength * cover.base.alpha;
    }
    for ( const cover of covers ) {
      if ( cover.dissolving || cover.still || !cover.puffs ) continue;
      const r = cover.radius;
      for ( const s of cover.puffs ) {
        if ( s.animating || (s.visible === false) ) continue;
        s.x = s.rest.x + (Math.sin((time * 0.13) + s.phase) * r * 0.07);
        s.y = s.rest.y + (Math.cos((time * 0.1) + (s.phase * 1.3)) * r * 0.05);
      }
    }
  };

  /** Current time-of-day light; computed on the first weather update, then when marked dirty. */
  #light = { tint: 0xFFFFFF, shadow: { x: 0, y: 0, alpha: 1 } };

  /** The light has to be applied again (world time or settings changed, clouds rebuilt). */
  #lightDirty = true;

  markLightDirty() {
    this.#lightDirty = true;
  }

  /**
   * Wind and light. The cloud pattern (which puff is bright, which grey) slides with the wind,
   * so the deck seems to drift while the cover itself, and what it hides, stays in place.
   * The time-of-day light tints clouds and peaks and moves their shadows.
   */
  #updateWeather(covers, time) {
    const drift = Math.max(0, Number(setting("cloudDrift")) || 0);
    const relight = this.#lightDirty;
    if ( relight ) {
      this.#lightDirty = false;
      this.#light = currentLight();
    }
    const light = this.#light;
    const grid = canvas.grid?.size ?? 100;
    const travel = drift * grid * time; // grid squares per second
    const ox = WIND_DIR.x * travel, oy = WIND_DIR.y * travel;

    // Only the deck texture drifts: moving its tile offset every frame is nearly free and smooth
    for ( const cover of covers ) {
      const deck = cover.deck;
      if ( !deck || deck.destroyed ) continue;
      if ( drift || relight ) deck.tilePosition.set(deck.atlasOrigin.x + ox, deck.atlasOrigin.y + oy);
      if ( relight ) deck.tint = light.tint;
    }
    // Puffs take the drifting pattern too - but only those on screen (cheap enough per frame)
    if ( drift && !relight ) {
      const view = this.#viewRect(grid);
      for ( const cover of covers ) {
        for ( const s of cover.puffs ?? [] ) {
          if ( (s.visible === false) || (s.home.x < view.x0) || (s.home.x > view.x1) || (s.home.y < view.y0) || (s.home.y > view.y1) ) continue;
          s.tint = multiplyColor(cloudTintAt(s.home.x - ox, s.home.y - oy, grid, s.rnd), light.tint);
        }
      }
      return;
    }
    if ( !relight ) return;

    // New light (time of day, settings, rebuilt clouds): recolor all puffs, move shadows
    for ( const cover of covers ) {
      for ( const s of cover.puffs ?? [] ) s.tint = multiplyColor(cloudTintAt(s.home.x - ox, s.home.y - oy, grid, s.rnd), light.tint);
      const shadow = cover.shadow;
      if ( shadow?.atlasBase && !shadow.destroyed ) {
        shadow.position.set(shadow.atlasBase.x + (grid * light.shadow.x), shadow.atlasBase.y + (grid * light.shadow.y));
      }
    }
    if ( relight ) this.peaks?.applyLight(light);
  }

  /** The part of the scene on screen (with a margin), in scene coordinates. */
  #viewRect(margin) {
    const screen = canvas.app.renderer.screen;
    const wt = canvas.stage.worldTransform;
    const a = wt.applyInverse({ x: screen.x, y: screen.y }), b = wt.applyInverse({ x: screen.x + screen.width, y: screen.y + screen.height });
    return { x0: Math.min(a.x, b.x) - margin, y0: Math.min(a.y, b.y) - margin, x1: Math.max(a.x, b.x) + margin, y1: Math.max(a.y, b.y) + margin };
  }

  /** How opaque clouds are for this user: players always see them solid, the GM per GM vision. */
  get cloudAlpha() {
    if ( !game.user.isGM ) return 1;
    return gmVisionOn() ? (Number(setting("gmCloudOpacity")) || 0.3) : 1;
  }

  get currentTool() {
    const tool = ui.controls?.tool;
    return (typeof tool === "string" ? tool : tool?.name) ?? ui.controls?.activeTool ?? game.activeTool;
  }

  markerById(id) {
    return this.#markers.get(id);
  }

  get #containers() {
    return [this.areas, this.routes, this.labels, this.pins].filter(Boolean);
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  async _draw(options) {
    this.#ranks = null;
    this.#buildSky();
    this.areas = this.addChild(new PIXI.Container());
    this.routes = this.addChild(new PIXI.Container());
    this.labels = this.addChild(new PIXI.Container());
    this.pins = this.addChild(new PIXI.Container());
    this.fx = this.addChild(new PIXI.Container());
    this.preview = this.addChild(new PIXI.Graphics());
    this.#selectedId = null;
    this.interactiveChildren = true;
    this.#toolKey = null;
    this.#cloudLevels = null;
    canvas.app.ticker.add(this.#watchTool);
    canvas.app.ticker.add(this.#cloudTick);
    // Clouds take on a touch of this map's colors
    setCloudPalette(sampleMapColor());
    this.fog = new CloudFog(this.fogRoot, this.brushCursor);
    this.peaks = new CloudPeaks(this.peaksRoot, this.sky);
    this.refreshFog({ animate: false });
    this.refreshPeaks();
    await this.refreshMarkers();
  }

  /**
   * The sky: cloud fog and area clouds, high up in the interface group so they hide tokens,
   * markers and notes from players. Only the controls (ruler, pings, cursors) stay above.
   * Clouds are not interactive, so the GM can still click through to what lies below.
   */
  #buildSky() {
    const sky = new PIXI.Container();
    // Passive: the sky itself catches nothing, only the point handles in it do
    sky.eventMode = "passive";
    sky.zIndex = SKY_Z_INDEX;
    // Weather: everything cloudy, made translucent for the GM as one picture
    const weather = this.weather = sky.addChild(new PIXI.Container());
    weather.eventMode = "none";
    this.fogRoot = weather.addChild(new PIXI.Container());
    this.clouds = weather.addChild(new PIXI.Container());
    this.peaksRoot = weather.addChild(new PIXI.Container());
    for ( const c of [this.fogRoot, this.clouds, this.peaksRoot] ) c.eventMode = "none";
    setGroupAlpha(weather, this.cloudAlpha);
    // Point handles above the clouds, so shapes and peaks stay editable under a cloud cover
    this.handles = sky.addChild(new PIXI.Container());
    this.brushCursor = sky.addChild(new PIXI.Graphics());
    this.brushCursor.eventMode = "none";
    const parent = canvas.interface ?? this;
    parent.addChild(sky);
    if ( parent.sortableChildren ) parent.sortDirty = true;
    else parent.sortChildren?.();
    this.sky = sky;
  }

  /** Rebuild the peaks rising out of the clouds from the scene flags. */
  refreshPeaks() {
    this.markLightDirty();
    try { this.peaks?.refresh(); }
    catch(err) { console.error(`${MODULE_ID} | Could not draw the peaks`, err); }
    if ( !this.#vertexDrag && !this.#peakMove ) this.#drawHandles();
  }

  /** Drag a whole peak outline (handles follow; the peak is redrawn once saved). */
  #startPeakMove(peak, origin) {
    this.#peakMove = { id: peak.id, origin, moved: false, delta: { dx: 0, dy: 0 } };
    window.addEventListener("pointermove", this.#onPeakMove);
    window.addEventListener("pointerup", this.#onPeakUp);
  }

  #onPeakMove = event => {
    const move = this.#peakMove;
    if ( !move ) return;
    const p = canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY });
    const dx = p.x - move.origin.x, dy = p.y - move.origin.y;
    if ( !move.moved && (Math.hypot(dx, dy) * canvas.stage.scale.x < 5) ) return;
    move.moved = true;
    move.delta = { dx, dy };
    this.handles?.position.set(dx, dy);
  };

  #onPeakUp = async () => {
    const move = this.#peakMove;
    this.#endPeakMove();
    if ( !move?.moved ) return;
    const { dx, dy } = move.delta;
    await savePeaks(getPeaks().map(p => (p.id === move.id
      ? { ...p, points: p.points.map((v, i) => Math.round(v + (i % 2 === 0 ? dx : dy))) } : p)));
  };

  #endPeakMove() {
    this.#peakMove = null;
    this.handles?.position.set(0, 0);
    window.removeEventListener("pointermove", this.#onPeakMove);
    window.removeEventListener("pointerup", this.#onPeakUp);
  }

  /** Cloud cover at a scene point (0..1): cloud fog, or the clouds of an unknown/rumored area. */
  cloudCoverAt(x, y) {
    if ( this.fog?.isCovered(x, y) ) return 1;
    let cover = 0;
    for ( const a of getMarkers() ) {
      const level = cloudLevel(a);
      if ( (level > cover) && new PIXI.Polygon(a.points).contains(x, y) ) cover = level;
    }
    return cover;
  }

  /** Bring the cloud fog in line with the scene flags. */
  refreshFog({ animate = true } = {}) {
    this.markLightDirty();
    try { this.fog?.refresh(getFog(), { animate }); }
    catch(err) { console.error(`${MODULE_ID} | Could not draw the cloud fog`, err); }
    MarkerList.refresh();
  }

  /**
   * Whether players can't see this marker because clouds lie over it: the cloud fog, or the
   * clouds of an unknown area. Such markers ignore hover and clicks and are left out of the list.
   */
  isClouded(marker) {
    if ( game.user.isGM || !marker || isOwnNote(marker) ) return false;
    const { x, y } = anchorOf(marker);
    if ( this.fog?.isCovered(x, y) ) return true;
    return getMarkers().some(a => (a.id !== marker.id) && (cloudLevel(a) >= 1) && new PIXI.Polygon(a.points).contains(x, y));
  }

  async _tearDown(options) {
    canvas.app?.ticker.remove(this.#watchTool);
    canvas.app?.ticker.remove(this.#cloudTick);
    this.cancelDrawing();
    this.#endDrag();
    this.#endVertexDrag();
    this.#endPeakMove();
    this.#selectedId = this.#selectedPeakId = null;
    this.#hideTooltip();
    this.#stopAnimations();
    this.#markers.clear();
    this.fog?.destroy();
    this.peaks?.destroy();
    this.sky?.destroy({ children: true });
    this.fog = this.peaks = this.fogRoot = this.peaksRoot = this.brushCursor = this.sky = this.weather = null;
    this.areas = this.routes = this.clouds = this.labels = this.pins = this.fx = this.preview = this.handles = null;
    return super._tearDown(options);
  }

  _activate() {
    this.syncTool(true);
  }

  _deactivate() {
    // Keep children interactive so pins can be hovered and clicked from any layer.
    this.interactiveChildren = true;
    this.syncTool(true);
  }

  /** Rebuild all marker display objects from the scene flags. */
  async refreshMarkers() {
    if ( !this.pins ) return;
    const renderId = ++this.#renderId;
    const markers = getVisibleMarkers();

    // Preload image icons (Font Awesome glyphs need no loading)
    const textures = new Map();
    const sources = new Set(markers.filter(m => (m.type === "pin") && this.#usesImage(m)).map(m => m.icon));
    await Promise.all([...sources].map(async src => {
      try { textures.set(src, await compat.loadTexture(src)); }
      catch(err) { console.warn(`${MODULE_ID} | Could not load icon ${src}`, err); }
    }));
    if ( (renderId !== this.#renderId) || !this.pins || this.destroyed ) return;

    this.#stopAnimations();
    for ( const container of [...this.#containers, this.fx, this.clouds] ) {
      for ( const child of container.removeChildren() ) child.destroy({ children: true });
    }

    const previousRanks = this.#ranks;
    this.#ranks = new Map();
    this.#markers = new Map(markers.map(m => [m.id, m]));

    for ( const m of markers ) {
      const state = stateOf(m);
      const rank = STATE_RANK[state];
      this.#ranks.set(m.id, rank);
      let objects = [];
      try { objects = this.#buildMarker(m, state, textures); }
      catch(err) { console.error(`${MODULE_ID} | Could not draw marker ${m.id}`, err); }
      if ( !objects.length ) continue;

      // Something became more known since the last render → play the reveal animation
      const before = previousRanks ? (previousRanks.get(m.id) ?? 0) : rank;
      if ( (rank > before) && (rank >= 1) ) {
        for ( const obj of objects ) this.#animateReveal(obj, m);
      }
    }
    this.pins.children.sort((a, b) => a.y - b.y);
    this.#renderClouds();
    this.markLightDirty();
    this.applyInteractivity();
    this.updateVisibility();
    // Keep the selection (and its handles) across saves
    if ( !this.#vertexDrag ) this.#drawHandles();
  }

  /* -------------------------------------------- */
  /*  Point editing (routes, areas, curved labels)  */
  /* -------------------------------------------- */

  /** Whether a marker has editable points. */
  #hasPoints(m) {
    return !!m && (["route", "area"].includes(m.type) || ((m.type === "label") && (m.points?.length >= 4)))
      && (m.points?.length >= 4);
  }

  #minPoints(m) {
    return m.type === "area" ? 3 : 2;
  }

  get selectedMarker() {
    return this.#selectedId ? this.#markers.get(this.#selectedId) : null;
  }

  select(id) {
    this.#selectedId = id;
    this.#drawHandles();
    if ( !this.#vertexHintShown ) {
      this.#vertexHintShown = true;
      ui.notifications.info(t("Notify.VertexHint"));
    }
  }

  deselect() {
    if ( !this.#selectedId ) return;
    this.#selectedId = null;
    this.#drawHandles();
  }

  selectPeak(id) {
    this.#selectedId = null;
    this.#selectedPeakId = id;
    this.#drawHandles();
    if ( !this.#peakHintShown ) {
      this.#peakHintShown = true;
      ui.notifications.info(t("Notify.PeakEditHint"));
    }
  }

  deselectPeak() {
    if ( !this.#selectedPeakId ) return;
    this.#selectedPeakId = null;
    this.#drawHandles();
  }

  /** What the handles edit: a peak outline or a marker's points. */
  get #editTarget() {
    if ( this.#selectedPeakId ) {
      const peak = getPeaks().find(p => p.id === this.#selectedPeakId);
      if ( !peak ) {
        this.#selectedPeakId = null;
        return null;
      }
      return { kind: "peak", id: peak.id, points: peak.points, closed: true, min: 3, foot: footEdges(peak) };
    }
    const m = this.selectedMarker;
    if ( !m || !this.#hasPoints(m) ) return null;
    return { kind: "marker", id: m.id, points: m.points, closed: m.type === "area", min: this.#minPoints(m), marker: m };
  }

  /** Save edited points of a peak or marker. */
  async #saveTarget(target, pts, foot) {
    if ( target.kind === "peak" ) {
      return savePeaks(getPeaks().map(p => (p.id === target.id
        ? { ...p, points: pts.map(Math.round), ...(foot ? { foot } : {}) } : p)));
    }
    return this.#savePoints(target.marker, pts);
  }

  /**
   * Draw the handles of the selected marker: a big handle per point, a small one in the
   * middle of each edge (drag it to insert a point). Optional `pts` draws a temporary state while dragging.
   */
  #drawHandles(pts) {
    const c = this.handles;
    if ( !c ) return;
    for ( const child of c.removeChildren() ) child.destroy({ children: true });
    const target = this.#editTarget;
    if ( !target || !game.user.isGM || !this.active ) {
      if ( this.#selectedId && !this.selectedMarker ) this.#selectedId = null;
      return;
    }
    pts ??= target.points;
    const closed = target.closed;
    const n = pts.length / 2;

    // Outline of the selected shape (1px, independent of zoom)
    const outline = c.addChild(new PIXI.Graphics());
    outline.eventMode = "none";
    outline.lineStyle({ width: 1, color: 0xFFAA00, alpha: 1, native: true });
    solidLine(outline, pts);
    if ( closed ) outline.lineTo(pts[0], pts[1]);

    const makeHandle = (x, y, { mid = false } = {}) => {
      const h = c.addChild(new PIXI.Graphics());
      if ( mid ) {
        h.lineStyle(1.5, 0x222222, 0.8).beginFill(0xFFFFFF, 0.6).drawCircle(0, 0, 5).endFill();
        h.lineStyle(1.5, 0x222222, 0.9).moveTo(-2.5, 0).lineTo(2.5, 0).moveTo(0, -2.5).lineTo(0, 2.5);
      }
      else h.lineStyle(2, 0x222222, 1).beginFill(0xFFAA00, 1).drawCircle(0, 0, 7).endFill();
      h.position.set(x, y);
      h.hitArea = new PIXI.Circle(0, 0, mid ? 8 : 10);
      h.eventMode = "static";
      h.cursor = mid ? "copy" : "move";
      h.atlasHandle = true;
      return h;
    };

    // Midpoints first, so point handles sit on top
    const edges = closed ? n : n - 1;
    for ( let i = 0; i < edges; i++ ) {
      const j = (i + 1) % n;
      const h = makeHandle((pts[i * 2] + pts[j * 2]) / 2, (pts[(i * 2) + 1] + pts[(j * 2) + 1]) / 2, { mid: true });
      h.on("pointerdown", ev => this.#onHandleDown(ev, i + 1, true));
    }
    for ( let i = 0; i < n; i++ ) {
      const h = makeHandle(pts[i * 2], pts[(i * 2) + 1]);
      h.on("pointerdown", ev => this.#onHandleDown(ev, i, false));
    }
    this.#scaleHandles();
  }

  /** Keep handles the same size on screen at every zoom level. */
  #scaleHandles() {
    const s = 1 / (canvas.stage?.scale.x || 1);
    for ( const h of this.handles?.children ?? [] ) if ( h.atlasHandle ) h.scale.set(s);
  }

  #onHandleDown(event, index, insert) {
    event.stopPropagation();
    this.#hideTooltip();
    const target = this.#editTarget;
    if ( !target ) return;
    const pts = [...target.points];

    // Right-click on a point removes it
    if ( event.button === 2 ) {
      if ( insert ) return;
      if ( pts.length / 2 <= target.min ) return ui.notifications.warn(t(target.closed ? "Notify.AreaTooFew" : "Notify.LineTooFew"));
      pts.splice(index * 2, 2);
      // A peak's foot markings follow the removed point
      return this.#saveTarget(target, pts, target.foot && footAfterRemove(target.foot, index));
    }
    if ( event.button !== 0 ) return;

    if ( insert ) {
      const n = pts.length / 2;
      const a = index - 1, b = index % n;
      pts.splice(index * 2, 0, (pts[a * 2] + pts[b * 2]) / 2, (pts[(a * 2) + 1] + pts[(b * 2) + 1]) / 2);
    }
    this.#vertexDrag = { target, pts, index, insert, moved: false,
      start: { x: event.clientX, y: event.clientY },
      foot: (insert && target.foot) ? footAfterInsert(target.foot, index) : null };
    // Fade the real shape while its preview is dragged
    if ( target.marker ) for ( const obj of this.#objectsOf(target.marker) ) obj.alpha *= 0.35;
    window.addEventListener("pointermove", this.#onVertexMove);
    window.addEventListener("pointerup", this.#onVertexUp);
  }

  #objectsOf(m) {
    return this.#containers.flatMap(c => c.children).filter(obj => obj.marker?.id === m.id);
  }

  #onVertexMove = event => {
    const drag = this.#vertexDrag;
    if ( !drag ) return;
    // A little jitter while clicking is not a drag
    if ( !drag.moved && (Math.hypot(event.clientX - drag.start.x, event.clientY - drag.start.y) < 4) ) return;
    const p = canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY });
    drag.pts[drag.index * 2] = Math.round(p.x);
    drag.pts[(drag.index * 2) + 1] = Math.round(p.y);
    drag.moved = true;
    this.#drawHandles(drag.pts);
  };

  #onVertexUp = async () => {
    const drag = this.#vertexDrag;
    this.#endVertexDrag();
    if ( !drag ) return;
    // Compare with (and merge onto) the current state: another client may have changed it
    const target = drag.target;
    const peak = target.kind === "peak";
    const current = peak ? getPeaks().find(p => p.id === target.id) : (this.#markers.get(target.id) ?? target.marker);
    if ( !current ) return this.#drawHandles();
    // Peaks: a click on an edge's "+" switches that edge between foot and ridge; only
    // dragging the "+" inserts a point
    if ( peak && drag.insert && !drag.moved ) return toggleFootEdge(current, drag.index - 1);
    const pts = drag.pts.map(Math.round);
    const unchanged = (pts.length === current.points?.length) && pts.every((v, i) => v === current.points[i]);
    // A plain click on a point, or dropping it where it was, changes nothing and triggers
    // no scene update, so restore the shape and handles here
    if ( unchanged ) return peak ? this.#drawHandles() : this.refreshMarkers();
    await this.#saveTarget(peak ? target : { ...target, marker: current }, pts, drag.foot);
  };

  #endVertexDrag() {
    this.#vertexDrag = null;
    window.removeEventListener("pointermove", this.#onVertexMove);
    window.removeEventListener("pointerup", this.#onVertexUp);
  }

  /** Save new points and move the marker's anchor along (area center / middle of the line). */
  async #savePoints(m, pts) {
    const updated = foundry.utils.deepClone(m);
    updated.points = pts.map(Math.round);
    const anchor = m.type === "area" ? polygonCenter(updated.points) : pointAlong(updated.points, polylineLength(updated.points) / 2);
    updated.x = Math.round(anchor.x);
    updated.y = Math.round(anchor.y);
    await saveMarker(updated);
  }

  /* -------------------------------------------- */
  /*  Clouds over unknown areas                   */
  /* -------------------------------------------- */

  /**
   * Cover areas with the "clouds" option while they are unknown (thinner as a rumor).
   * Uses all markers, because players must see clouds over areas they don't know yet.
   * When the cover gets thinner since the last render, the clouds drift away.
   */
  #renderClouds() {
    const previous = this.#cloudLevels;
    this.#cloudLevels = new Map();
    const grid = canvas.grid?.size ?? 100;
    for ( const m of getMarkers() ) {
      if ( m.type !== "area" ) continue;
      const level = cloudLevel(m);
      const before = previous ? (previous.get(m.id) ?? 0) : level;
      if ( level > 0 ) this.#cloudLevels.set(m.id, level);
      const start = Math.max(level, before);
      if ( start <= 0 ) continue;
      let cover;
      try { cover = buildClouds(m.points, start, { grid, seed: m.id }); }
      catch(err) {
        console.error(`${MODULE_ID} | Could not draw clouds for ${m.id}`, err);
        continue;
      }
      this.clouds.addChild(cover);
      cover.markerId = m.id;
      if ( before > level ) this.#dissolveClouds(cover, before, level);
    }
  }

  /** Clouds drift outward and fade, from `from` to `to` cover (0 = fully gone). */
  #dissolveClouds(cover, from, to) {
    cover.dissolving = true;
    const duration = 3200 * Math.max(0.6, from - to);
    const start = performance.now();
    const levelAt = q => from + ((to - from) * (1 - Math.pow(1 - q, 2.2)));
    const tick = () => {
      if ( cover.destroyed ) return this.#stopAnimation(tick);
      const p = Math.min(1, (performance.now() - start) / duration);
      // The opaque base clears first, so the map shows between the drifting puffs
      cover.base.alpha = from + ((to - from) * Math.min(1, p / 0.35));
      for ( const s of cover.puffs ) {
        const delay = s.rnd * 0.25;
        const q = Math.max(0, Math.min(1, (p - delay) / (1 - delay)));
        setPuffLevel(s, levelAt(q));
      }
      // Remember the visible level, so a re-render mid-animation continues from here
      cover.level = levelAt(Math.min(1, p / 0.9));
      if ( cover.level > 0 ) this.#cloudLevels?.set(cover.markerId, cover.level);
      else this.#cloudLevels?.delete(cover.markerId);
      if ( p < 1 ) return;
      this.#stopAnimation(tick);
      if ( to <= 0 ) {
        this.#cloudLevels?.delete(cover.markerId);
        cover.destroy({ children: true });
        return;
      }
      cover.level = to;
      this.#cloudLevels?.set(cover.markerId, to);
      cover.dissolving = false;
    };
    this.#animations.add(tick);
    canvas.app.ticker.add(tick);
  }

  #usesImage(m) {
    return (m.iconType === "image") || (!m.iconType && !!m.icon);
  }

  /**
   * Build the display objects for one marker. Players see the state-dependent version;
   * the GM sees the real marker (faded if not public) plus what players see of a rumor.
   * @returns {PIXI.DisplayObject[]}
   */
  #buildMarker(m, state, textures) {
    const isGM = game.user.isGM;
    const objects = [];
    const add = (obj, { passive = false, alpha = 1 } = {}) => {
      if ( !obj ) return;
      obj.marker = m;
      obj.atlasPassive = passive;
      obj.alpha = alpha;
      this.#containerFor(m).addChild(obj);
      if ( !passive ) this.#bindEvents(obj, m);
      objects.push(obj);
    };

    // A player's private note, seen by the GM: in the player's color, translucent
    if ( isForeignPrivateNote(m) ) {
      const look = { ...m, color: ownerColor(m) ?? m.color };
      add(this.#buildReal(look, textures, state), { alpha: Number(setting("privateNoteOpacity")) || 0.5 });
      return objects;
    }

    if ( state === "rumor" ) {
      // What players see. For the GM it is a non-interactive overlay over the real marker.
      add(this.#buildRumor(m), { passive: isGM, alpha: isGM ? 0.8 : 1 });
      if ( isGM ) add(this.#buildReal(m, textures, state), { alpha: 0.5 });
    }
    else add(this.#buildReal(m, textures, state), { alpha: (state === "unknown") ? 0.35 : 1 });
    return objects;
  }

  #containerFor(m) {
    return { pin: this.pins, area: this.areas, label: this.labels, route: this.routes }[m.type];
  }

  #buildReal(m, textures, state) {
    switch ( m.type ) {
      case "pin": return this.#buildPin(m, textures.get(m.icon), { visited: state === "visited" });
      case "area": return (m.points?.length >= 6) ? this.#buildArea(m) : null;
      case "label": return m.name ? this.#buildLabel(m, m.name) : null;
      case "route": return (m.points?.length >= 4) ? this.#buildRoute(m) : null;
    }
  }

  #buildPin(m, texture, { visited = false } = {}) {
    const c = new PIXI.Container();
    c.position.set(m.x, m.y);
    const r = m.iconSize / 2;
    const shape = m.shape ?? "circle";
    const geo = drawPinShape(c.addChild(new PIXI.Graphics()), shape, r, colorToInt(m.color));
    const { x: cx, y: cy } = geo.center;

    if ( this.#usesImage(m) ) {
      if ( texture ) {
        const icon = c.addChild(new PIXI.Sprite(texture));
        icon.anchor.set(0.5);
        icon.position.set(cx, cy);
        icon.width = icon.height = m.iconSize * (shape === "none" ? 1 : 0.62);
      }
    }
    else {
      const bare = shape === "none";
      const glyph = makeGlyph(m.glyph || DEFAULT_GLYPH, r * (bare ? 1.8 : 1.05), bare ? m.color : "#ffffff", { stroke: bare });
      if ( glyph ) {
        glyph.position.set(cx, cy);
        c.addChild(glyph);
      }
    }

    const badge = badgeOf(m);
    if ( badge ) {
      const b = c.addChild(makeBadge(badge, r));
      b?.position.set(cx - (r * 0.78), cy - (r * 0.78));
    }
    if ( visited ) drawVisitedBadge(c.addChild(new PIXI.Graphics()), cx + (r * 0.78), cy - (r * 0.78), r);
    if ( m.name ) {
      const label = c.addChild(makeNameLabel(m.name, m));
      label.position.set(0, geo.bottom + 4);
    }
    c.hitArea = geo.hit;
    return c;
  }

  #buildArea(m, { rumor = false, name = m.name } = {}) {
    const c = new PIXI.Container();
    drawArea(c, m.points, m, { rumor });
    if ( name ) {
      const center = polygonCenter(m.points);
      const label = c.addChild(makeNameLabel(rumor ? `${name} ?` : name, m, { anchorY: 0.5, italic: rumor }));
      label.position.set(center.x, center.y);
    }
    c.hitArea = new PIXI.Polygon(m.points);
    return c;
  }

  #buildLabel(m, text, { italic = false } = {}) {
    if ( m.points?.length >= 4 ) return makeCurvedText(text, m.points, m, { italic });
    const label = makeNameLabel(text, { ...m, letterSpacing: m.letterSpacing }, { anchorY: 0.5, italic });
    if ( m.labelStyle !== "banner" ) {
      // Plain labels honour letter spacing
      label.removeChildren().forEach(ch => ch.destroy());
      const txt = label.addChild(makeText(text, m.fontSize, m.textColor, { italic, font: m.font, letterSpacing: Number(m.letterSpacing) || 0 }));
      txt.anchor.set(0.5);
    }
    label.position.set(m.x, m.y);
    label.angle = m.rotation ?? 0;
    return label;
  }

  #buildRoute(m, { rumor = false, name = m.name } = {}) {
    const c = new PIXI.Container();
    const pts = m.points;
    const color = colorToInt(m.color);
    const w = Number(m.lineWidth) || 4;
    const g = c.addChild(new PIXI.Graphics());
    const style = rumor ? "dashed" : (m.lineStyle ?? "dashed");
    if ( style === "dotted" ) dottedLine(g, pts, w * 0.6, w * 2.4, color, 0.95);
    else {
      g.lineStyle({ width: w, color, alpha: rumor ? 0.55 : 0.95, cap: PIXI.LINE_CAP.ROUND, join: PIXI.LINE_JOIN.ROUND });
      if ( style === "dashed" ) dashedLine(g, pts, w * 3, w * 2, { closed: false });
      else solidLine(g, pts);
    }
    // End points
    g.lineStyle(Math.max(1, w * 0.4), 0xFFFFFF, 0.9).beginFill(color, 1);
    g.drawCircle(pts[0], pts[1], w * 1.1).drawCircle(pts.at(-2), pts.at(-1), w * 1.1).endFill();

    const hitArea = new PolylineHitArea(pts, Math.max(w * 2, 12));

    // Caption along the middle of the route
    let caption = rumor ? `${name} ?` : (name ?? "");
    if ( !rumor && (m.showTravel !== false) ) {
      const stats = routeStats(m);
      const fmt = new Intl.NumberFormat(game.i18n.lang, { maximumFractionDigits: stats.distance < 10 ? 1 : 0 });
      const parts = [`${fmt.format(stats.distance)} ${stats.units}`.trim()];
      if ( stats.days !== null ) {
        const days = new Intl.NumberFormat(game.i18n.lang, { maximumFractionDigits: 1 }).format(stats.days);
        parts.push(t(stats.days === 1 ? "Route.Day" : "Route.Days", { days }));
      }
      caption = [caption, parts.join(" · ")].filter(Boolean).join(" · ");
    }
    if ( caption ) {
      const mid = pointAlong(pts, polylineLength(pts) / 2);
      let angle = mid.angle;
      if ( Math.abs(angle) > Math.PI / 2 ) angle += Math.PI;
      const label = c.addChild(makeText(caption, m.fontSize, m.textColor, { italic: rumor, font: m.font }));
      label.anchor.set(0.5, 1);
      label.rotation = angle;
      const off = w + 4;
      label.position.set(mid.x + (Math.sin(angle) * off), mid.y - (Math.cos(angle) * off));
      // The caption is clickable too (anchor 0.5 / 1: centered horizontally, above its position)
      hitArea.addBox({ x: label.x, y: label.y, angle, left: -label.width / 2, right: label.width / 2, top: -label.height, bottom: 0 });
    }
    c.hitArea = hitArea;
    return c;
  }

  /** The vague version players see of a rumored marker. */
  #buildRumor(m) {
    const name = playerName(m);
    const color = colorToInt(m.color);
    const dash = Math.max(6, m.fontSize * 0.6);

    switch ( m.type ) {
      case "pin": {
        const fuzzy = isFuzzy(m);
        const c = new PIXI.Container();
        c.position.set(fuzzy ? m.rumorX : m.x, fuzzy ? m.rumorY : m.y);
        const r = m.iconSize / 2;
        const g = c.addChild(new PIXI.Graphics());
        if ( fuzzy ) {
          const R = Number(m.rumorRadius) || (r * 4);
          g.beginFill(color, 0.08).drawCircle(0, 0, R).endFill();
          g.lineStyle(Math.max(2, r * 0.08), color, 0.7);
          dashedLine(g, circlePoints(0, 0, R), dash, dash * 0.8);
        }
        g.lineStyle(Math.max(2, r * 0.1), 0xFFFFFF, 0.8).beginFill(color, 0.55).drawCircle(0, 0, r * 0.8).endFill();
        const q = c.addChild(makeText("?", r * 1.1, "#ffffff"));
        q.anchor.set(0.5);
        const label = c.addChild(makeNameLabel(name, m, { italic: true }));
        label.position.set(0, (r * 0.8) + 4);
        label.alpha = 0.85;
        c.hitArea = new PIXI.Circle(0, 0, r);
        return c;
      }
      case "area":
        return (m.points?.length >= 6) ? this.#buildArea(m, { rumor: true, name }) : null;
      case "route":
        return (m.points?.length >= 4) ? this.#buildRoute(m, { rumor: true, name }) : null;
      case "label": {
        const label = this.#buildLabel(m, `${name} ?`, { italic: true });
        label.alpha = 0.75;
        return label;
      }
    }
    return null;
  }

  /* -------------------------------------------- */
  /*  Visibility: detail tiers + category filter  */
  /* -------------------------------------------- */

  /** Highest detail tier visible at the current zoom. */
  #maxTier() {
    const s = canvas.stage.scale.x / (Number(setting("lodScale")) || 1);
    if ( s >= 0.8 ) return 4;
    if ( s >= 0.5 ) return 3;
    if ( s >= 0.3 ) return 2;
    return 1;
  }

  /** Show or hide markers by zoom level and the viewer's hidden categories. Cheap; runs on every zoom. */
  updateVisibility() {
    if ( !this.pins ) return;
    this.#scaleHandles();
    const editing = game.user.isGM && this.active;
    const lod = setting("lodEnabled");
    const maxTier = this.#maxTier();
    const hidden = new Set(setting("hiddenCategories") ?? []);
    for ( const container of this.#containers ) {
      for ( const obj of container.children ) {
        const m = obj.marker;
        if ( !m ) continue;
        let shown = true;
        if ( !editing ) {
          if ( m.category && hidden.has(m.category.trim()) ) shown = false;
          else if ( lod && !isOwnNote(m) && (tierOf(m) > maxTier) ) shown = false;
        }
        obj.visible = shown;
      }
    }
  }

  /**
   * Who can click what:
   * - Pins: always (hover + click for info), on every layer, except while drawing a polyline.
   * - Areas, labels, routes: only with this layer active and the select tool, so new markers
   *   can be placed on top of them.
   */
  applyInteractivity() {
    if ( !this.pins ) return;
    const tool = this.currentTool;
    const creating = this.active && CREATE_TOOLS.includes(tool);
    const polyline = this.active && ((tool in POLY_TOOLS) || (tool in BRUSH_TOOLS));
    for ( const pin of this.pins.children ) {
      pin.eventMode = (pin.atlasPassive || polyline) ? "none" : "static";
      pin.cursor = "pointer";
    }
    for ( const obj of [...this.areas.children, ...this.labels.children, ...this.routes.children] ) {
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
  /*  Hover card                                  */
  /* -------------------------------------------- */

  #showTooltip(event, marker) {
    if ( this.#drag || this.#drawing || this.isClouded(marker) ) return;
    this.#tooltip ??= document.body.appendChild(Object.assign(document.createElement("div"), { id: "atlas-markers-tooltip" }));
    this.#tooltip.innerHTML = hoverCardHTML(marker);
    this.#tooltip.classList.add("active");
    this.#moveTooltip(event);
  }

  #moveTooltip(event) {
    const tip = this.#tooltip;
    if ( !tip?.classList.contains("active") ) return;
    const { width, height } = tip.getBoundingClientRect();
    let x = event.clientX + 18, y = event.clientY + 18;
    if ( x + width > window.innerWidth - 8 ) x = event.clientX - width - 18;
    if ( y + height > window.innerHeight - 8 ) y = event.clientY - height - 18;
    tip.style.left = `${Math.max(8, x)}px`;
    tip.style.top = `${Math.max(8, y)}px`;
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
    if ( this.#drawing ) return; // let the click fall through to place a point
    const marker = obj.marker;
    if ( this.isClouded(marker) ) return; // players can't see it

    // GM right-click: quick discovery menu (player notes have no discovery state)
    if ( event.button === 2 ) {
      if ( !game.user.isGM || marker.owner ) return;
      event.stopPropagation();
      this.#hideTooltip();
      return showStateMenu(marker, event.clientX, event.clientY);
    }
    if ( event.button !== 0 ) return;
    event.stopPropagation();
    this.#hideTooltip();
    const canEdit = this.active && (game.user.isGM || isOwnNote(marker));
    if ( canEdit && (this.currentTool === "select") ) return this.#startDrag(event, obj);
    if ( canEdit ) return this.#openEditor(marker);
    return showMarkerInfo(marker);
  }

  #openEditor(marker) {
    return marker.owner ? editNote(marker) : editMarker(marker);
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
    // Handles of the selected shape travel with it
    if ( drag.obj.marker?.id === this.#selectedId ) this.handles?.position.set(dx, dy);
  };

  #onDragEnd = async () => {
    const drag = this.#drag;
    this.#endDrag();
    if ( !drag || drag.obj.destroyed ) return;
    const marker = drag.obj.marker;
    if ( !drag.moved ) {
      // Shapes with points: first click selects (handles), a click on the selected shape opens its settings
      if ( game.user.isGM && this.#hasPoints(marker) && (this.#selectedId !== marker.id) ) return this.select(marker.id);
      return this.#openEditor(marker);
    }
    const { dx, dy } = drag.delta;
    const updated = foundry.utils.deepClone(marker);
    updated.x = Math.round(updated.x + dx);
    updated.y = Math.round(updated.y + dy);
    if ( updated.points?.length ) updated.points = updated.points.map((v, i) => Math.round(v + (i % 2 === 0 ? dx : dy)));
    // The rumor circle travels with the marker
    if ( Number.isFinite(updated.rumorX) ) { updated.rumorX += dx; updated.rumorY += dy; }
    if ( updated.owner && !game.user.isGM ) await saveNote(updated);
    else await saveMarker(updated);
  };

  #endDrag() {
    this.#drag = null;
    this.handles?.position.set(0, 0);
    window.removeEventListener("pointermove", this.#onDragMove);
    window.removeEventListener("pointerup", this.#onDragEnd);
  }

  /* -------------------------------------------- */
  /*  Creating markers                            */
  /* -------------------------------------------- */

  _onClickLeft(event) {
    const tool = this.currentTool;
    const origin = event.interactionData?.origin ?? event.getLocalPosition(canvas.stage);
    const pos = { x: Math.round(origin.x), y: Math.round(origin.y) };
    if ( tool === "select" ) return this.deselect(); // click on empty map
    if ( tool === "note" ) {
      if ( !game.user.isGM && !setting("allowPlayerNotes") ) return;
      return editNote(createNoteData(pos), { isNew: true });
    }
    if ( !game.user.isGM ) return;
    if ( tool in BRUSH_TOOLS ) return this.fog?.beginStroke(BRUSH_TOOLS[tool], pos);
    // With a template picked in the panel, a click places a finished marker (no dialog)
    const tpl = TEMPLATE_TOOLS.includes(tool) ? armedTemplate(tool) : null;
    if ( tpl && !(tool in POLY_TOOLS) ) return saveMarker(markerFromTemplate(tpl, pos));
    if ( (tool === "pin") || (tool === "label") ) return editMarker(createMarkerData(tool, pos), { isNew: true });
    // Peak tool: a click into a peak selects it (and drags it); a click beside a selected
    // peak only deselects it; otherwise a new outline begins
    if ( (tool === "peak") && !this.#drawing ) {
      // A click on an edge of the selected peak switches it between foot and crisp
      const selected = this.#selectedPeakId && getPeaks().find(p => p.id === this.#selectedPeakId);
      if ( selected ) {
        const edge = edgeAt(selected.points, pos.x, pos.y, 8 / canvas.stage.scale.x);
        if ( edge >= 0 ) return toggleFootEdge(selected, edge);
      }
      const peak = this.peaks?.peakAt(pos.x, pos.y);
      if ( peak ) {
        if ( this.#selectedPeakId !== peak.id ) this.selectPeak(peak.id);
        return this.#startPeakMove(peak, pos);
      }
      if ( this.#selectedPeakId ) return this.deselectPeak();
    }
    if ( tool in POLY_TOOLS ) return this.#addPoint(tool, pos, tpl);
  }

  _onClickLeft2(event) {
    if ( this.#drawing ) this.#finishDrawing();
  }

  _onClickRight(event) {
    if ( this.#drawing ) return this.#removeLastPoint();
    // Peak tool: right-click on a peak removes it
    if ( game.user.isGM && (this.currentTool === "peak") ) {
      const origin = event.interactionData?.origin ?? event.getLocalPosition(canvas.stage);
      const peak = this.peaks?.peakAt(origin.x, origin.y);
      if ( peak ) return removePeak(peak);
    }
  }

  #addPoint(mode, pos, template = null) {
    if ( this.#drawing && ((this.#drawing.mode !== mode) || (this.#drawing.template !== template)) ) this.cancelDrawing();
    if ( !this.#drawing ) {
      this.#drawing = { mode, pts: [], template };
      window.addEventListener("pointermove", this.#onDrawMove);
      window.addEventListener("keydown", this.#onDrawKey, { capture: true });
      ui.notifications.info(t(mode === "peak" ? "Notify.PeakHint" : (POLY_TOOLS[mode].closed ? "Notify.AreaHint" : "Notify.LineHint")));
    }
    const { pts } = this.#drawing;
    // Clicking near the first point closes an area
    const closeDist = 12 / canvas.stage.scale.x;
    if ( POLY_TOOLS[mode].closed && (pts.length >= 6) && (Math.hypot(pos.x - pts[0], pos.y - pts[1]) < closeDist) ) {
      return this.#finishDrawing();
    }
    pts.push(pos.x, pos.y);
    this.#drawPreview(pos);
  }

  #removeLastPoint() {
    this.#drawing.pts.splice(-2, 2);
    if ( !this.#drawing.pts.length ) return this.cancelDrawing();
    this.#drawPreview(canvas.mousePosition);
  }

  #onDrawMove = event => {
    if ( !this.#drawing ) return;
    this.#drawPreview(canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY }));
  };

  #onDrawKey = event => {
    if ( !this.#drawing ) return;
    const handled = { Escape: () => this.cancelDrawing(), Enter: () => this.#finishDrawing(), Backspace: () => this.#removeLastPoint() }[event.key];
    if ( !handled ) return;
    if ( document.activeElement?.matches("input, textarea, [contenteditable]") ) return;
    event.preventDefault();
    event.stopPropagation();
    handled();
  };

  #drawPreview(cursor) {
    const g = this.preview;
    if ( !g || !this.#drawing ) return;
    const { mode, pts } = this.#drawing;
    const closed = POLY_TOOLS[mode].closed;
    const scale = canvas.stage.scale.x;
    const all = cursor ? [...pts, cursor.x, cursor.y] : pts;
    g.clear();
    g.lineStyle(2 / scale, 0xFFAA00, 1);
    if ( closed ) {
      g.beginFill(0xFFAA00, 0.15);
      solidLine(g, all);
      g.closePath().endFill();
    }
    else solidLine(g, all);
    g.lineStyle(0);
    for ( let i = 0; i < pts.length; i += 2 ) {
      g.beginFill(i === 0 ? 0x00DD55 : 0xFFAA00, 1).drawCircle(pts[i], pts[i + 1], (i === 0 ? 7 : 5) / scale).endFill();
    }
  }

  #finishDrawing() {
    const drawing = this.#drawing;
    if ( !drawing ) return;
    const { mode, pts } = drawing;
    // A double-click may leave a duplicate trailing point
    while ( (pts.length >= 4) && (Math.hypot(pts.at(-2) - pts.at(-4), pts.at(-1) - pts.at(-3)) < 2) ) pts.splice(-2, 2);
    const { min } = POLY_TOOLS[mode];
    if ( pts.length < min * 2 ) {
      ui.notifications.warn(t(POLY_TOOLS[mode].closed ? "Notify.AreaTooFew" : "Notify.LineTooFew"));
      return;
    }
    const points = pts.map(Math.round);
    this.cancelDrawing();
    // Drawn with a template picked: the template gives everything else, no dialog
    if ( drawing.template ) return saveMarker(markerFromTemplate(drawing.template, { points }));
    if ( mode === "peak" ) {
      if ( !this.peaks?.background ) return ui.notifications.warn(t("Peak.NoBackground"));
      return addPeak(points);
    }
    if ( mode === "area" ) {
      const center = polygonCenter(points);
      return editMarker(createMarkerData("area", { points, x: Math.round(center.x), y: Math.round(center.y) }), { isNew: true });
    }
    const mid = pointAlong(points, polylineLength(points) / 2);
    const type = mode === "curve" ? "label" : "route";
    return editMarker(createMarkerData(type, { points, x: Math.round(mid.x), y: Math.round(mid.y) }), { isNew: true });
  }

  cancelDrawing() {
    this.#drawing = null;
    this.preview?.clear();
    window.removeEventListener("pointermove", this.#onDrawMove);
    window.removeEventListener("keydown", this.#onDrawKey, { capture: true });
  }
}
