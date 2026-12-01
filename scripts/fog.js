import { compat, t, getFog, saveFog } from "./common.js";
import { buildClouds, getBrushTexture, getPuffTexture, setCloudLevel, setPuffLevel } from "./draw.js";

/*
 * Cloud fog: a cloud cover over the whole scene. The GM paints clouds away (or back) with a
 * soft brush. The strokes are stored in the scene flags and replayed into a mask texture;
 * new strokes fade in on every client, and revealing brushes blow little cloud wisps away.
 */

/** Tools of the fog brush, and the stroke mode they paint. */
export const BRUSH_TOOLS = { fogReveal: "reveal", fogCover: "cover" };

/** Mask texture never gets larger than this on its longest side (it is soft anyway). */
const MASK_MAX_SIZE = 2048;
const STROKE_FADE = 1200;
const WISP_TIME = 1700;

/** Brush radius in scene pixels; remembered for the session. */
let brushRadius = null;

export class CloudFog {

  /**
   * @param {PIXI.Container} root   Container the fog lives in (below the markers)
   * @param {PIXI.Graphics} cursor  Graphics for the brush outline (above everything)
   */
  constructor(root, cursor) {
    this.root = root;
    this.cursor = cursor;
    /** @type {PIXI.Container|null} */
    this.cover = null;
    this.wisps = null;
    this.mask = null;
    this.initial = null;
    /** Ids of the strokes painted into the mask. */
    this.shown = new Set();
    this.strokes = [];
    /** Stroke being painted right now (GM only, not saved yet). */
    this.active = null;
    this.animations = new Set();
    this.brushActive = false;
  }

  get grid() {
    return canvas.grid?.size ?? 100;
  }

  get radius() {
    brushRadius ??= this.grid * 1.5;
    return brushRadius;
  }

  /* -------------------------------------------- */
  /*  Building                                    */
  /* -------------------------------------------- */

  /**
   * Bring the fog in line with the stored state.
   * @param {{enabled: boolean, initial: string, strokes: object[]}} fog
   * @param {{animate?: boolean}} options
   */
  refresh(fog, { animate = true } = {}) {
    if ( !this.root || this.root.destroyed ) return;
    if ( !fog.enabled && !this.active ) {
      if ( this.cover && !this.cover.dissolving ) {
        if ( animate ) this.#dissolve();
        else this.#clear();
      }
      return;
    }
    // The stroke being painted isn't saved yet, but must stay visible
    const strokes = [...fog.strokes];
    if ( this.active && !strokes.some(s => s.id === this.active.id) ) strokes.push(this.active);

    const rebuild = !this.cover || this.cover.dissolving || (this.initial !== fog.initial)
      || [...this.shown].some(id => !strokes.some(s => s.id === id));
    if ( rebuild ) {
      const fadeIn = animate && (!this.cover || this.cover.dissolving);
      this.#build(fog.initial, strokes);
      if ( fadeIn ) this.#fadeIn();
      return;
    }
    const added = strokes.filter(s => !this.shown.has(s.id));
    this.strokes = strokes;
    for ( const stroke of added ) {
      const stamps = this.#addStamps(stroke);
      this.shown.add(stroke.id);
      if ( !animate ) continue;
      for ( const s of stamps ) s.alpha = 0;
      this.#fadeStamps(stamps);
      this.wispCarry = 0;
      if ( stroke.mode === "reveal" ) this.#blowWisps(stroke.pts, stroke.r);
    }
    this.#renderMask();
  }

  #build(initial, strokes) {
    this.#clear();
    const r = canvas.dimensions.sceneRect;
    const rect = [r.x, r.y, r.x + r.width, r.y, r.x + r.width, r.y + r.height, r.x, r.y + r.height];
    const cover = buildClouds(rect, 1, { grid: this.grid, seed: `${canvas.scene.id}-fog`, maxPuffs: 700 });
    cover.alpha = game.user.isGM ? 0.4 : 1;
    cover.isFog = true;
    this.root.addChild(cover);
    this.cover = cover;

    // Mask: white = clouds, transparent = clear. Covers the scene plus the puffs reaching over its edge.
    const margin = cover.radius * 1.6;
    const box = { x: r.x - margin, y: r.y - margin, width: r.width + (margin * 2), height: r.height + (margin * 2) };
    const k = Math.min(1, MASK_MAX_SIZE / Math.max(box.width, box.height));
    const rt = PIXI.RenderTexture.create({ width: Math.ceil(box.width * k), height: Math.ceil(box.height * k) });
    const stage = new PIXI.Container();
    stage.scale.set(k);
    stage.position.set(-box.x * k, -box.y * k);
    const base = stage.addChild(new PIXI.Graphics());
    if ( initial === "full" ) base.beginFill(0xFFFFFF, 1).drawRect(box.x, box.y, box.width, box.height).endFill();
    const stamps = stage.addChild(new PIXI.Container());
    const sprite = this.root.addChild(new PIXI.Sprite(rt));
    sprite.position.set(box.x, box.y);
    sprite.scale.set(1 / k);
    cover.mask = sprite;
    this.mask = { rt, stage, stamps, sprite };

    this.wisps = this.root.addChild(new PIXI.Container());
    this.initial = initial;
    this.strokes = strokes;
    this.shown = new Set();
    for ( const stroke of strokes ) {
      this.#addStamps(stroke);
      this.shown.add(stroke.id);
    }
    this.#renderMask();
  }

  #clear() {
    this.#stopAnimations();
    this.cover?.destroy({ children: true });
    this.wisps?.destroy({ children: true });
    if ( this.mask ) {
      this.mask.sprite.destroy();
      this.mask.stage.destroy({ children: true });
      this.mask.rt.destroy(true);
    }
    this.cover = this.wisps = this.mask = null;
    this.initial = null;
    this.shown = new Set();
    this.strokes = [];
  }

  destroy() {
    this.setBrushActive(false);
    this.#endStroke({ save: false });
    this.#clear();
    this.root = this.cursor = null;
  }

  /* -------------------------------------------- */
  /*  Mask                                        */
  /* -------------------------------------------- */

  /** Brush stamps along a stroke path. */
  #addStamps(stroke, from = 0) {
    if ( !this.mask ) return [];
    const texture = getBrushTexture();
    const out = [];
    const add = (x, y) => {
      const s = this.mask.stamps.addChild(new PIXI.Sprite(texture));
      s.anchor.set(0.5);
      s.position.set(x, y);
      s.width = s.height = stroke.r * 2;
      s.blendMode = stroke.mode === "reveal" ? PIXI.BLEND_MODES.ERASE : PIXI.BLEND_MODES.NORMAL;
      s.strokeId = stroke.id;
      out.push(s);
    };
    const p = stroke.pts;
    const step = Math.max(2, stroke.r * 0.3);
    if ( from === 0 ) add(p[0], p[1]);
    for ( let i = Math.max(2, from); i < p.length; i += 2 ) {
      const x0 = p[i - 2], y0 = p[i - 1], dx = p[i] - x0, dy = p[i + 1] - y0;
      const len = Math.hypot(dx, dy);
      const n = Math.max(1, Math.ceil(len / step));
      for ( let j = 1; j <= n; j++ ) add(x0 + ((dx * j) / n), y0 + ((dy * j) / n));
    }
    return out;
  }

  #renderMask() {
    if ( !this.mask ) return;
    canvas.app.renderer.render(this.mask.stage, { renderTexture: this.mask.rt, clear: true });
  }

  /* -------------------------------------------- */
  /*  Animations                                  */
  /* -------------------------------------------- */

  #animate(duration, step, done) {
    const start = performance.now();
    const tick = () => {
      const p = Math.min(1, (performance.now() - start) / duration);
      step(p);
      if ( p < 1 ) return;
      this.#stopAnimation(tick);
      done?.();
    };
    this.animations.add(tick);
    canvas.app.ticker.add(tick);
  }

  #stopAnimation(tick) {
    canvas.app?.ticker.remove(tick);
    this.animations.delete(tick);
  }

  #stopAnimations() {
    for ( const tick of this.animations ) canvas.app?.ticker.remove(tick);
    this.animations.clear();
  }

  /** New strokes from another client fade into the mask. */
  #fadeStamps(stamps) {
    this.#animate(STROKE_FADE, p => {
      const a = 1 - Math.pow(1 - p, 2);
      for ( const s of stamps ) if ( !s.destroyed ) s.alpha = a;
      this.#renderMask();
    });
  }

  /** The cover appears: clouds roll in from the outside. */
  #fadeIn() {
    const cover = this.cover;
    if ( !cover ) return;
    const target = cover.alpha;
    cover.dissolving = true;
    setCloudLevel(cover, 0);
    this.#animate(2400, p => {
      if ( cover.destroyed ) return;
      cover.alpha = target * Math.min(1, p * 2);
      cover.base.alpha = Math.max(0, (p - 0.5) * 2);
      for ( const s of cover.puffs ) {
        const delay = s.rnd * 0.25;
        const q = Math.max(0, Math.min(1, (p - delay) / (1 - delay)));
        setPuffLevel(s, 1 - Math.pow(1 - q, 2.2));
      }
    }, () => {
      if ( cover.destroyed ) return;
      setCloudLevel(cover, 1);
      cover.dissolving = false;
    });
  }

  /** The whole cover drifts away, then the fog is removed. */
  #dissolve() {
    const cover = this.cover;
    cover.dissolving = true;
    this.#animate(3600, p => {
      if ( cover.destroyed ) return;
      cover.base.alpha = 1 - Math.min(1, p / 0.35);
      for ( const s of cover.puffs ) {
        const delay = s.rnd * 0.25;
        const q = Math.max(0, Math.min(1, (p - delay) / (1 - delay)));
        setPuffLevel(s, 1 - (1 - Math.pow(1 - q, 2.2)));
      }
    }, () => {
      if ( this.cover === cover ) this.#clear();
    });
  }

  /** Little cloud wisps blown away along a revealing stroke. */
  #blowWisps(pts, r, from = 0) {
    if ( !this.wisps || (this.initial === "empty") ) return;
    const texture = getPuffTexture();
    const alpha = game.user.isGM ? 0.45 : 0.9;
    const spacing = r * 0.9;
    let carry = this.wispCarry ?? 0;
    const spawn = (x, y) => {
      const w = this.wisps.addChild(new PIXI.Sprite(texture));
      w.anchor.set(0.5);
      const size = r * (1.2 + (Math.random() * 0.8));
      w.width = size * (1 + (Math.random() * 0.4));
      w.height = size;
      w.rotation = Math.random() * Math.PI * 2;
      w.position.set(x, y);
      const angle = Math.random() * Math.PI * 2;
      const dist = r * (1.2 + (Math.random() * 1.6));
      const dx = (Math.cos(angle) * dist) + (r * 1.2), dy = (Math.sin(angle) * dist) - (r * 0.3);
      const sx = w.scale.x, sy = w.scale.y;
      this.#animate(WISP_TIME * (0.8 + (Math.random() * 0.4)), p => {
        if ( w.destroyed ) return;
        const e = 1 - Math.pow(1 - p, 2);
        w.position.set(x + (dx * e), y + (dy * e));
        w.alpha = alpha * (1 - p) * Math.min(1, p * 6);
        w.scale.set(sx * (1 + (0.7 * e)), sy * (1 + (0.7 * e)));
      }, () => w.destroy());
    };
    if ( (from === 0) && (pts.length >= 2) ) spawn(pts[0], pts[1]);
    for ( let i = Math.max(2, from); i < pts.length; i += 2 ) {
      const x0 = pts[i - 2], y0 = pts[i - 1], dx = pts[i] - x0, dy = pts[i + 1] - y0;
      const len = Math.hypot(dx, dy);
      let d = spacing - carry;
      for ( ; d <= len; d += spacing ) spawn(x0 + ((dx * d) / len), y0 + ((dy * d) / len));
      carry = len - (d - spacing);
    }
    this.wispCarry = carry;
  }

  /* -------------------------------------------- */
  /*  Painting (GM)                               */
  /* -------------------------------------------- */

  /** Start a brush stroke at a scene position. */
  beginStroke(mode, pos) {
    if ( !game.user.isGM || !this.root ) return;
    this.#endStroke({ save: false });
    const fog = getFog();
    // The first stroke switches the fog on: revealing starts from a full cover, painting from a clear map
    this.pendingInitial = fog.enabled ? null : (mode === "reveal" ? "full" : "empty");
    if ( this.pendingInitial && (!this.cover || this.cover.dissolving || (this.initial !== this.pendingInitial)) ) {
      this.#build(this.pendingInitial, []);
    }
    const r = Math.round(this.radius);
    this.active = { id: foundry.utils.randomID(), mode, r, pts: [Math.round(pos.x), Math.round(pos.y)] };
    this.wispCarry = 0;
    this.#addStamps(this.active);
    this.shown.add(this.active.id);
    this.strokes.push(this.active);
    if ( mode === "reveal" ) this.#blowWisps(this.active.pts, r);
    this.#renderMask();
    window.addEventListener("pointermove", this.#onStrokeMove);
    window.addEventListener("pointerup", this.#onStrokeUp);
  }

  #onStrokeMove = event => {
    const stroke = this.active;
    if ( !stroke ) return;
    const p = canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY });
    this.#drawCursor(p);
    const pts = stroke.pts;
    if ( Math.hypot(p.x - pts.at(-2), p.y - pts.at(-1)) < Math.max(2, stroke.r * 0.25) ) return;
    const from = pts.length;
    pts.push(Math.round(p.x), Math.round(p.y));
    this.#addStamps(stroke, from);
    if ( stroke.mode === "reveal" ) this.#blowWisps(pts, stroke.r, from);
    this.#renderMask();
  };

  #onStrokeUp = () => this.#endStroke({ save: true });

  async #endStroke({ save }) {
    window.removeEventListener("pointermove", this.#onStrokeMove);
    window.removeEventListener("pointerup", this.#onStrokeUp);
    const stroke = this.active;
    if ( !stroke ) return;
    if ( !save ) {
      this.active = null;
      return;
    }
    const fog = getFog();
    if ( !fog.enabled ) {
      fog.enabled = true;
      fog.initial = this.pendingInitial ?? "full";
      fog.strokes = [];
    }
    fog.strokes.push(stroke);
    this.active = null;
    await saveFog(fog);
  }

  /** Remove the last stroke (Ctrl+Z). */
  async undo() {
    const fog = getFog();
    if ( !fog.enabled || !fog.strokes.length ) return;
    fog.strokes.pop();
    await saveFog(fog);
  }

  /* -------------------------------------------- */
  /*  Brush cursor + keys                         */
  /* -------------------------------------------- */

  setBrushActive(active) {
    if ( active === this.brushActive ) return;
    this.brushActive = active;
    if ( active ) {
      window.addEventListener("pointermove", this.#onCursorMove);
      window.addEventListener("keydown", this.#onKey, { capture: true });
      this.#drawCursor(canvas.mousePosition);
      if ( !this.hintShown ) {
        this.hintShown = true;
        ui.notifications.info(t("Notify.FogHint"));
      }
    }
    else {
      window.removeEventListener("pointermove", this.#onCursorMove);
      window.removeEventListener("keydown", this.#onKey, { capture: true });
      this.cursor?.clear();
    }
  }

  #onCursorMove = event => {
    this.#drawCursor(canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY }));
  };

  #drawCursor(p) {
    const g = this.cursor;
    if ( !g || g.destroyed || !this.brushActive || !p ) return;
    const scale = canvas.stage.scale.x;
    g.clear();
    g.lineStyle(2 / scale, 0x000000, 0.5).drawCircle(p.x, p.y, this.radius);
    g.lineStyle(1 / scale, 0xFFFFFF, 0.95).drawCircle(p.x, p.y, this.radius);
  }

  #onKey = event => {
    if ( document.activeElement?.matches("input, textarea, select, [contenteditable]") ) return;
    const undo = (event.key?.toLowerCase() === "z") && (event.ctrlKey || event.metaKey) && !event.shiftKey;
    if ( undo ) {
      event.preventDefault();
      event.stopPropagation();
      this.undo();
      return;
    }
    const grow = { "]": 1.25, "+": 1.25, "[": 0.8, "-": 0.8 }[event.key];
    if ( !grow ) return;
    event.preventDefault();
    event.stopPropagation();
    brushRadius = Math.min(this.grid * 15, Math.max(this.grid * 0.2, this.radius * grow));
    this.#drawCursor(canvas.mousePosition);
  };
}

/** GM dialog: cover the whole scene, or let all clouds drift away. */
export async function showFogDialog() {
  const fog = getFog();
  const choice = await compat.DialogV2.wait({
    window: { title: t("Fog.Title"), icon: "fa-solid fa-cloud-sun" },
    classes: ["atlas-markers-fog"],
    position: { width: 420 },
    content: `<p>${t(fog.enabled ? "Fog.StatusOn" : "Fog.StatusOff")}</p><p class="hint">${t("Fog.Help")}</p>`,
    buttons: [
      { action: "cover", label: t("Fog.CoverAll"), icon: "fa-solid fa-cloud", default: !fog.enabled },
      { action: "clear", label: t("Fog.ClearAll"), icon: "fa-solid fa-wind", default: fog.enabled },
      { action: "cancel", label: t("Buttons.Cancel"), icon: "fa-solid fa-xmark" }
    ],
    rejectClose: false
  });
  if ( choice === "cover" ) return saveFog({ enabled: true, initial: "full", strokes: [] });
  if ( (choice === "clear") && fog.enabled ) return saveFog({ enabled: false, initial: "full", strokes: [] });
}
