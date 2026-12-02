import { MODULE_ID, compat, t, getFog, saveFog, LAYER_NAME, getExploreRadius, setExploreRadius, pointInPolygon } from "./common.js";
import { getBrushTexture, cloudLayout, puffLook, getCloudNoise, cloudNoiseScale, CLOUD_CAST } from "./draw.js";

/*
 * Cloud fog: a cloud cover over the whole scene, made of single cloud puffs like the cloud
 * cover of unknown areas. The GM paints clouds away (or back) with a brush. Every puff whose
 * center the brush touches drifts away (or rolls in), so the border is always made of clouds.
 * An opaque base below the puffs keeps the map hidden between them; it is cut out with a
 * mask that reaches a bit further than the brush, so the edge stays fluffy.
 * The strokes are stored in the scene flags; new strokes animate on every client.
 */

/** Tools of the fog brush, and the stroke mode they paint. */
export const BRUSH_TOOLS = { fogReveal: "reveal", fogCover: "cover" };

/** Mask texture never gets larger than this on its longest side (it only shapes the base). */
const MASK_MAX_SIZE = 2048;
/** Puff radius in grid squares: small enough to paint precisely. */
const PUFF_RADIUS = 0.55;
/** Most puffs a scene gets; only very large scenes get larger puffs. */
const MAX_PUFFS = 12000;
const PUFF_TIME = 1500;
/** Exploring tokens walk about this fast (grid squares per second, Foundry's default animation). */
const WALK_SPEED = 6;
const BASE_FADE = 1200;
const WIND = { x: 0.6, y: -0.15 };

/** Brush radius in scene pixels; remembered for the session. */
let brushRadius = null;

const gridSize = () => canvas.grid?.size ?? 100;

export function getBrushRadius() {
  brushRadius ??= gridSize() * 2;
  return brushRadius;
}

export function setBrushRadius(r) {
  brushRadius = Math.min(gridSize() * 15, Math.max(gridSize() * 0.5, Number(r) || gridSize() * 2));
  canvas[LAYER_NAME]?.fog?.redrawCursor();
  FogBrushPanel.refresh();
}

/* -------------------------------------------- */
/*  Grid cells (hex crawl brush)                */
/* -------------------------------------------- */

/** Brush shape: "free" circles or whole grid "cells"; remembered for the session. */
let brushShape = "free";

/** Whether the scene's grid has cells the brush can snap to (v12+ grid API, not gridless). */
function gridCellsSupported() {
  const g = canvas.grid;
  return !!g && !g.isGridless && (typeof g.getOffset === "function") && (typeof g.getVertices === "function");
}

export const getBrushShape = () => (gridCellsSupported() ? brushShape : "free");

export function setBrushShape(shape) {
  brushShape = shape === "cells" ? "cells" : "free";
  canvas[LAYER_NAME]?.fog?.redrawCursor();
  FogBrushPanel.refresh();
}

/** The grid cell at a scene point: a key and its outline as a flat point list. */
function cellAt(pos) {
  if ( !gridCellsSupported() ) return null;
  const offset = canvas.grid.getOffset({ x: pos.x, y: pos.y });
  const vertices = canvas.grid.getVertices(offset);
  if ( !vertices?.length ) return null;
  return { key: `${offset.i},${offset.j}`, pts: vertices.flatMap(v => [Math.round(v.x), Math.round(v.y)]) };
}

/** Center, outer and inner radius of a cell outline. */
function cellInfo(pts) {
  const n = pts.length / 2;
  let x = 0, y = 0;
  for ( let i = 0; i < n; i++ ) {
    x += pts[i * 2] / n;
    y += pts[(i * 2) + 1] / n;
  }
  let outer = 0;
  for ( let i = 0; i < n; i++ ) outer = Math.max(outer, Math.hypot(pts[i * 2] - x, pts[(i * 2) + 1] - y));
  return { x, y, outer, inner: outer * Math.cos(Math.PI / n) };
}

/* -------------------------------------------- */
/*  Saving strokes                              */
/* -------------------------------------------- */

/** Fog changes run one after another, so quick moves and brushing never overwrite each other. */
let fogQueue = Promise.resolve();

function queueFog(task) {
  fogQueue = fogQueue.then(task).catch(err => console.error(`${MODULE_ID} | Could not save the cloud fog`, err));
  return fogQueue;
}

/**
 * Append strokes to a scene's fog.
 * @param {object[]} strokes
 * @param {Scene} scene
 * @param {"full"|"empty"|null} startAs  Turn the fog on with this initial state if it is off;
 *                                       null leaves a scene without fog alone
 */
export function appendFogStrokes(strokes, scene = canvas.scene, startAs = null) {
  return queueFog(async () => {
    const fog = getFog(scene);
    if ( !fog.enabled ) {
      if ( !startAs ) return;
      Object.assign(fog, { enabled: true, initial: startAs, strokes: [] });
    }
    fog.strokes.push(...strokes);
    await saveFog(fog, scene);
  });
}

const ease = q => 1 - Math.pow(1 - q, 2.2);
const lerp = (a, b, q) => a + ((b - a) * q);

/** Distance from a point to a segment, and the nearest point on it. */
function segmentDistance(px, py, x0, y0, x1, y1) {
  const dx = x1 - x0, dy = y1 - y0;
  const len2 = (dx * dx) + (dy * dy);
  const f = len2 ? Math.max(0, Math.min(1, (((px - x0) * dx) + ((py - y0) * dy)) / len2)) : 0;
  const nx = x0 + (f * dx), ny = y0 + (f * dy);
  return { d: Math.hypot(px - nx, py - ny), nx, ny };
}

/** Distance along a polyline to the point nearest to (x, y). */
function pathPosition(pts, x, y) {
  let best = Infinity, pos = 0, acc = 0;
  for ( let i = 2; i < pts.length; i += 2 ) {
    const x0 = pts[i - 2], y0 = pts[i - 1], x1 = pts[i], y1 = pts[i + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    const { d, nx, ny } = segmentDistance(x, y, x0, y0, x1, y1);
    if ( d < best ) {
      best = d;
      pos = acc + Math.hypot(nx - x0, ny - y0);
    }
    acc += len;
  }
  return pos;
}

export class CloudFog {

  /**
   * @param {PIXI.Container} root   Container the fog lives in (below the markers)
   * @param {PIXI.Graphics} cursor  Graphics for the brush outline (above everything)
   */
  constructor(root, cursor) {
    this.root = root;
    this.cursor = cursor;
    /** @type {PIXI.Container|null} Has `puffs` (sprites) and `radius`, for the idle drift of the layer. */
    this.cover = null;
    this.base = null;
    this.mask = null;
    this.cast = null;
    this.initial = null;
    /** Cloud puffs: {x, y, sprites, on, target, ox, oy, a, g, anim, dx, dy, rnd} */
    this.puffs = [];
    this.buckets = new Map();
    this.cell = 100;
    this.R = 100;
    /** Ids of the strokes applied, in order. */
    this.shown = [];
    /** Stroke being painted right now (GM only, not saved yet). */
    this.active = null;
    this.animations = new Set();
    this.moving = new Set();
    this.dissolving = false;
    this.brushActive = false;
  }

  get grid() {
    return canvas.grid?.size ?? 100;
  }

  get radius() {
    return getBrushRadius();
  }

  /* -------------------------------------------- */
  /*  Refresh from the scene flags                */
  /* -------------------------------------------- */

  /**
   * Bring the fog in line with the stored state.
   * @param {{enabled: boolean, initial: string, strokes: object[]}} fog
   * @param {{animate?: boolean}} options
   */
  refresh(fog, { animate = true } = {}) {
    if ( !this.root || this.root.destroyed ) return;
    if ( !fog.enabled && !this.active ) {
      if ( this.cover && !this.dissolving ) {
        if ( animate ) this.#dissolve();
        else this.#clear();
      }
      return;
    }
    // The stroke being painted isn't saved yet, but must stay visible
    const strokes = [...fog.strokes];
    if ( this.active && !strokes.some(s => s.id === this.active.id) ) strokes.push(this.active);

    if ( !this.cover || this.dissolving ) {
      this.#build(fog.initial);
      this.#applyAll(strokes);
      if ( animate ) this.#rollIn();
      else this.#sync({ animate: false });
      return;
    }

    // Strokes are only ever appended, unless something was undone or reset
    const prefix = strokes.slice(0, this.shown.length).map(s => s.id);
    const appended = (this.initial === fog.initial) && (prefix.length === this.shown.length)
      && prefix.every((id, i) => id === this.shown[i]);
    if ( appended ) {
      for ( const stroke of strokes.slice(this.shown.length) ) {
        const stamps = this.#addStamps(stroke);
        // A token's way opens step by step as it walks, not all at once
        const walk = animate && stroke.explore && (stroke.pts?.length >= 4);
        if ( walk ) this.#fadeStampsAlong(stamps, stroke);
        else if ( animate ) this.#fadeStamps(stamps);
        this.#applyStroke(stroke, 0, { walk });
        this.shown.push(stroke.id);
      }
    }
    else {
      // Undo or reset: replay everything. When clouds come back, cut the base in only after
      // the puffs have mostly rolled in, so no bare base shows up first.
      const before = this.puffs.filter(p => p.on).length;
      this.#setBase(fog.initial);
      this.#applyAll(strokes, { render: false });
      const growing = this.puffs.filter(p => p.target).length > before;
      this.#sync({ animate });
      if ( animate && growing ) this.#animate(PUFF_TIME * 0.6, () => {}, () => this.#renderMask());
      else this.#renderMask();
      return;
    }
    this.#sync({ animate });
    this.#renderMask();
  }

  /* -------------------------------------------- */
  /*  Building                                    */
  /* -------------------------------------------- */

  #build(initial) {
    this.#clear();
    const rect = canvas.dimensions.sceneRect;
    const points = [rect.x, rect.y, rect.x + rect.width, rect.y, rect.x + rect.width, rect.y + rect.height, rect.x, rect.y + rect.height];
    const { radius, puffs } = cloudLayout(points, { grid: this.grid, seed: `${canvas.scene.id}-fog`, maxPuffs: MAX_PUFFS, radius: this.grid * PUFF_RADIUS, spacing: 0.8 });
    this.R = radius;
    this.cell = radius * 2;

    const cover = new PIXI.Container();
    cover.eventMode = "none";
    cover.radius = radius;
    this.root.addChild(cover);
    this.cover = cover;

    const margin = radius * 2;
    const box = { x: rect.x - margin, y: rect.y - margin, width: rect.width + (margin * 2), height: rect.height + (margin * 2) };
    const k = Math.min(1, MASK_MAX_SIZE / Math.max(box.width, box.height));

    // Shadow the clouds cast on the map (light from the upper left). It has its own texture that
    // follows the visible cloud edge; a very low resolution makes it soft without a blur filter.
    this.cast = this.#makeMask(box, k * 0.15);
    const cast = this.cast.sprite;
    cast.atlasBase = { x: cast.position.x, y: cast.position.y };
    cast.position.x += this.grid * CLOUD_CAST.x;
    cast.position.y += this.grid * CLOUD_CAST.y;
    cast.tint = CLOUD_CAST.color;
    cast.alpha = CLOUD_CAST.alpha;
    cover.addChild(cast);
    cover.shadow = cast;

    // Where the deck is: the brush texture (white = covered). It masks the cloud texture above,
    // so that texture can drift with the wind while the cover itself stays in place.
    this.mask = this.#makeMask(box, k);
    const base = this.mask.sprite;
    cover.addChild(base);
    this.base = base;
    cover.base = base; // the layer fades the cast shadow with the base

    // The cloud deck: the scene-aligned cloud texture, shown where the brush strokes leave cover
    const deck = cover.addChild(new PIXI.TilingSprite(getCloudNoise().texture, box.width, box.height));
    deck.position.set(box.x, box.y);
    deck.tileScale.set(cloudNoiseScale(this.grid));
    deck.atlasOrigin = { x: -box.x, y: -box.y };
    deck.tilePosition.set(deck.atlasOrigin.x, deck.atlasOrigin.y);
    deck.mask = base;
    cover.deck = deck;
    cover.still = true; // thousands of puffs: no per-frame float (the deck texture drifts instead)

    // Puffs: one sprite each, bright and grey parts follow a smooth brightness field
    const layer = cover.addChild(new PIXI.Container());
    const sprites = [];
    this.puffs = puffs.map(p => {
      const puff = { x: p.x, y: p.y, rnd: p.rnd, on: false, target: false, ox: 0, oy: 0, a: 0, g: 1, anim: null, dx: 0, dy: 0, sprites: [] };
      const look = puffLook(p, this.grid);
      const s = layer.addChild(new PIXI.Sprite(look.texture));
      s.anchor.set(0.5);
      // Mix of large billows and smaller puffs instead of an even pattern
      const scale = 0.8 + (((p.phase * 7.3) % 1) * 0.55);
      s.width = p.size * p.stretch * scale;
      s.height = p.size * scale;
      s.rotation = p.rot;
      s.tint = look.tint;
      s.rnd = p.rnd;
      s.home = { x: p.x, y: p.y };
      s.rest = { ...s.home };
      s.fullAlpha = look.alpha;
      s.fullScale = { x: s.scale.x, y: s.scale.y };
      s.phase = p.phase;
      s.cullable = true; // skipped by the renderer while off screen
      puff.sprites.push(s);
      sprites.push(s);
      this.#applyPuff(puff);
      const key = this.#cellKey(p.x, p.y);
      if ( !this.buckets.has(key) ) this.buckets.set(key, []);
      this.buckets.get(key).push(puff);
      return puff;
    });
    cover.puffs = sprites;
    canvas.app.ticker.add(this.#puffTick);
    this.#setBase(initial);
  }

  /** A render texture painted with brush stamps, and a sprite showing it in scene coordinates. */
  #makeMask(box, k) {
    const rt = PIXI.RenderTexture.create({ width: Math.ceil(box.width * k), height: Math.ceil(box.height * k) });
    const stage = new PIXI.Container();
    stage.scale.set(k);
    stage.position.set(-box.x * k, -box.y * k);
    const fill = stage.addChild(new PIXI.Graphics());
    const stamps = stage.addChild(new PIXI.Container());
    const sprite = new PIXI.Sprite(rt);
    sprite.position.set(box.x, box.y);
    sprite.scale.set(1 / k);
    return { rt, stage, fill, stamps, sprite, box };
  }

  /** Base fill of the masks: everything covered ("full") or nothing ("empty"). Clears all strokes. */
  #setBase(initial) {
    const rect = canvas.dimensions.sceneRect;
    for ( const m of [this.mask, this.cast] ) {
      m.fill.clear();
      // Both cover the scene itself; puffs on the border reach a little beyond it
      if ( initial === "full" ) m.fill.beginFill(0xFFFFFF, 1).drawRect(rect.x, rect.y, rect.width, rect.height).endFill();
      for ( const s of m.stamps.removeChildren() ) s.destroy();
    }
    this.initial = initial;
    this.shown = [];
  }

  /** Re-apply all strokes from the initial state (puffs then animate to the result). */
  #applyAll(strokes, { render = true } = {}) {
    for ( const p of this.puffs ) p.target = this.initial === "full";
    for ( const stroke of strokes ) {
      this.#addStamps(stroke);
      this.#applyStroke(stroke);
      this.shown.push(stroke.id);
    }
    if ( render ) this.#renderMask();
  }

  #clear() {
    this.#stopAnimations();
    canvas.app?.ticker.remove(this.#puffTick);
    this.moving.clear();
    for ( const m of [this.mask, this.cast] ) {
      if ( !m ) continue;
      m.stage.destroy({ children: true });
      m.rt.destroy(true);
    }
    this.cover?.destroy({ children: true });
    this.cover = this.base = this.mask = this.cast = null;
    this.puffs = [];
    this.buckets = new Map();
    this.initial = null;
    this.shown = [];
    this.dissolving = false;
  }

  destroy() {
    this.setBrushActive(false);
    this.#endStroke({ save: false });
    this.#clear();
    this.root = this.cursor = null;
  }

  /** Whether the cloud cover (as it is meant to be, ignoring running animations) hides a point. */
  isCovered(x, y) {
    if ( !this.cover || this.dissolving ) return false;
    const r = this.R;
    const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell);
    for ( let i = cx - 1; i <= cx + 1; i++ ) {
      for ( let j = cy - 1; j <= cy + 1; j++ ) {
        for ( const p of this.buckets.get(`${i},${j}`) ?? [] ) {
          if ( p.target && (Math.hypot(p.x - x, p.y - y) <= r) ) return true;
        }
      }
    }
    return false;
  }

  /* -------------------------------------------- */
  /*  Which puffs a stroke touches                */
  /* -------------------------------------------- */

  #cellKey(x, y) {
    return `${Math.floor(x / this.cell)},${Math.floor(y / this.cell)}`;
  }

  /** Mark the puffs a stroke touches as covered or cleared (from point index `from` on). */
  #applyStroke(stroke, from = 0, { walk = false } = {}) {
    if ( stroke.cells ) return this.#applyCells(stroke, from);
    const cover = stroke.mode === "cover";
    const r = stroke.r;
    const pts = stroke.pts;
    const segment = (x0, y0, x1, y1) => {
      const cx0 = Math.floor((Math.min(x0, x1) - r) / this.cell), cx1 = Math.floor((Math.max(x0, x1) + r) / this.cell);
      const cy0 = Math.floor((Math.min(y0, y1) - r) / this.cell), cy1 = Math.floor((Math.max(y0, y1) + r) / this.cell);
      for ( let cx = cx0; cx <= cx1; cx++ ) {
        for ( let cy = cy0; cy <= cy1; cy++ ) {
          for ( const p of this.buckets.get(`${cx},${cy}`) ?? [] ) {
            const { d, nx, ny } = segmentDistance(p.x, p.y, x0, y0, x1, y1);
            // Also puffs that reach well into the brush, so the gap is as large as the brush
            if ( d > r + (this.R * 0.25) ) continue;
            p.target = cover;
            // Following a walking token: clear shortly before it gets there
            if ( walk ) p.delayMs = this.#walkDelay(pathPosition(pts, p.x, p.y), r);
            // Cleared puffs drift away from the brush, with the wind
            const len = d || 1;
            p.dx = (d ? (p.x - nx) / len : (Math.random() - 0.5)) + WIND.x;
            p.dy = (d ? (p.y - ny) / len : (Math.random() - 0.5)) + WIND.y;
          }
        }
      }
    };
    if ( (from === 0) && (pts.length >= 2) ) segment(pts[0], pts[1], pts[0], pts[1]);
    for ( let i = Math.max(2, from); i < pts.length; i += 2 ) segment(pts[i - 2], pts[i - 1], pts[i], pts[i + 1]);
  }

  /** Mark the puffs inside whole grid cells (from cell index `from` on). */
  #applyCells(stroke, from = 0) {
    const cover = stroke.mode === "cover";
    for ( const pts of stroke.cells.slice(from) ) {
      const info = cellInfo(pts);
      const reach = info.outer + this.R;
      const cx0 = Math.floor((info.x - reach) / this.cell), cx1 = Math.floor((info.x + reach) / this.cell);
      const cy0 = Math.floor((info.y - reach) / this.cell), cy1 = Math.floor((info.y + reach) / this.cell);
      for ( let cx = cx0; cx <= cx1; cx++ ) {
        for ( let cy = cy0; cy <= cy1; cy++ ) {
          for ( const p of this.buckets.get(`${cx},${cy}`) ?? [] ) {
            if ( !pointInPolygon(p.x, p.y, pts) ) continue;
            p.target = cover;
            const d = Math.hypot(p.x - info.x, p.y - info.y) || 1;
            p.dx = ((p.x - info.x) / d) + WIND.x;
            p.dy = ((p.y - info.y) / d) + WIND.y;
          }
        }
      }
    }
  }

  /* -------------------------------------------- */
  /*  Puff animation                              */
  /* -------------------------------------------- */

  /** Let every puff whose target changed drift away or roll in. */
  #sync({ animate = true, spread = 300 } = {}) {
    const now = performance.now();
    for ( const p of this.puffs ) {
      const walkDelay = p.delayMs;
      delete p.delayMs;
      if ( p.target === p.on ) continue;
      if ( walkDelay !== undefined ) p.delayMs = walkDelay;
      p.on = p.target;
      if ( !animate ) {
        Object.assign(p, p.on ? { ox: 0, oy: 0, a: 1, g: 1 } : { ox: 0, oy: 0, a: 0, g: 1 });
        p.anim = null;
        this.moving.delete(p);
        this.#applyPuff(p, { rest: true });
        continue;
      }
      if ( p.on && (p.a <= 0.01) ) {
        // Roll in from a little way off
        const angle = p.rnd * Math.PI * 2;
        Object.assign(p, { ox: Math.cos(angle) * this.R * 1.5, oy: Math.sin(angle) * this.R * 1.5, a: 0, g: 1.5 });
      }
      const dist = this.R * (1.6 + (p.rnd * 2));
      p.anim = {
        start: now,
        delay: p.delayMs ?? (p.rnd * spread),
        duration: PUFF_TIME * (0.8 + (p.rnd * 0.4)),
        from: { ox: p.ox, oy: p.oy, a: p.a, g: p.g },
        to: p.on ? { ox: 0, oy: 0, a: 1, g: 1 } : { ox: p.dx * dist, oy: p.dy * dist, a: 0, g: 1.6 }
      };
      delete p.delayMs;
      for ( const s of p.sprites ) s.animating = true;
      this.moving.add(p);
    }
  }

  #puffTick = () => {
    if ( !this.moving.size ) return;
    const now = performance.now();
    for ( const p of this.moving ) {
      const { start, delay, duration, from, to } = p.anim;
      const q = Math.max(0, Math.min(1, (now - start - delay) / duration));
      const e = ease(q);
      p.ox = lerp(from.ox, to.ox, e);
      p.oy = lerp(from.oy, to.oy, e);
      p.a = lerp(from.a, to.a, e);
      p.g = lerp(from.g, to.g, e);
      const done = q >= 1;
      this.#applyPuff(p, { rest: done });
      if ( !done ) continue;
      p.anim = null;
      this.moving.delete(p);
    }
  };

  #applyPuff(p, { rest = false } = {}) {
    for ( const s of p.sprites ) {
      s.position.set(s.home.x + p.ox, s.home.y + p.oy);
      s.alpha = s.fullAlpha * p.a;
      s.scale.set(s.fullScale.x * p.g, s.fullScale.y * p.g);
      s.visible = p.a > 0.005;
      if ( rest ) {
        s.rest = { x: s.position.x, y: s.position.y };
        s.animating = false;
      }
    }
  }

  /* -------------------------------------------- */
  /*  Mask of the base                            */
  /* -------------------------------------------- */

  /**
   * Brush stamps along a stroke path. Clearing cuts the base out a bit wider than the brush,
   * so the puffs left at the border lie over the map (fluffy edge); covering fills it a bit
   * narrower, so the new puffs hide the base's edge.
   */
  #addStamps(stroke, from = 0) {
    if ( !this.mask ) return [];
    const reveal = stroke.mode === "reveal";
    if ( stroke.cells ) {
      // Whole shapes (grid cells, revealed areas) in their real outline: cleared, the base
      // reaches a bit past the shape (puffs left at its border lie over the map) and the shadow
      // stays inside; covered, the base stays inside and the shadow reaches a little beyond
      const out = [];
      for ( const pts of stroke.cells.slice(from) ) {
        out.push(
          this.#stampPolygon(this.mask, pts, reveal ? this.R * 1.2 : 0, reveal),
          this.#stampPolygon(this.cast, pts, reveal ? 0 : this.R * 0.4, reveal)
        );
      }
      return out;
    }
    // Base: cut wider / fill narrower than the brush. Shadow: follows the visible cloud edge
    // (cleared: the remaining puffs reach about 0.6 puff radii into the brush; painted: the
    // new puffs reach about one puff radius beyond it).
    const baseR = reveal ? stroke.r + (this.R * 1.2) : Math.max(this.R * 0.3, stroke.r - (this.R * 0.3));
    const castR = reveal ? Math.max(this.R * 0.5, stroke.r - (this.R * 0.4)) : stroke.r + (this.R * 0.6);
    return [...this.#stampPath(this.mask, stroke, baseR, from), ...this.#stampPath(this.cast, stroke, castR, from)];
  }

  /** A shape stamped into a mask, grown by `grow` on all sides (a thick outline around it). */
  #stampPolygon(mask, pts, grow, erase) {
    const g = mask.stamps.addChild(new PIXI.Graphics());
    if ( grow > 0 ) g.lineStyle({ width: grow * 2, color: 0xFFFFFF, alpha: 1, join: PIXI.LINE_JOIN?.ROUND ?? "round" });
    g.beginFill(0xFFFFFF, 1).drawPolygon(pts).endFill();
    g.blendMode = erase ? PIXI.BLEND_MODES.ERASE : PIXI.BLEND_MODES.NORMAL;
    return g;
  }

  #stampPath(mask, stroke, r, from) {
    const texture = getBrushTexture();
    const blend = stroke.mode === "reveal" ? PIXI.BLEND_MODES.ERASE : PIXI.BLEND_MODES.NORMAL;
    const out = [];
    const add = (x, y) => {
      const s = mask.stamps.addChild(new PIXI.Sprite(texture));
      s.anchor.set(0.5);
      s.position.set(x, y);
      s.width = s.height = r * 2;
      s.blendMode = blend;
      out.push(s);
    };
    const p = stroke.pts;
    const step = Math.max(2, r * 0.3);
    if ( from === 0 ) add(p[0], p[1]);
    for ( let i = Math.max(2, from); i < p.length; i += 2 ) {
      const x0 = p[i - 2], y0 = p[i - 1], dx = p[i] - x0, dy = p[i + 1] - y0;
      const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / step));
      for ( let j = 1; j <= n; j++ ) add(x0 + ((dx * j) / n), y0 + ((dy * j) / n));
    }
    return out;
  }

  #renderMask() {
    if ( !this.mask ) return;
    for ( const m of [this.mask, this.cast] ) canvas.app.renderer.render(m.stage, { renderTexture: m.rt, clear: true });
  }

  /* -------------------------------------------- */
  /*  Whole-cover animations                      */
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

  /** Base stamps of strokes from another client fade in. */
  /** Milliseconds until a walking token is `radius` away from a point `pos` along its way. */
  #walkDelay(pos, radius) {
    const pxPerMs = (this.grid * WALK_SPEED) / 1000;
    return Math.max(0, pos - (radius * 0.8)) / pxPerMs;
  }

  /** Base and shadow stamps of a token's way fade in one after another, as the token walks. */
  #fadeStampsAlong(stamps, stroke) {
    const delays = stamps.map(s => this.#walkDelay(pathPosition(stroke.pts, s.x, s.y), stroke.r));
    const total = Math.max(...delays, 0) + BASE_FADE;
    for ( const s of stamps ) s.alpha = 0;
    this.#animate(total, p => {
      const elapsed = p * total;
      stamps.forEach((s, i) => {
        if ( !s.destroyed ) s.alpha = ease(Math.max(0, Math.min(1, (elapsed - delays[i]) / BASE_FADE)));
      });
      this.#renderMask();
    });
  }

  #fadeStamps(stamps) {
    for ( const s of stamps ) s.alpha = 0;
    this.#animate(BASE_FADE, p => {
      for ( const s of stamps ) if ( !s.destroyed ) s.alpha = ease(p);
      this.#renderMask();
    });
  }

  /** The cover appears: clouds roll in, the base follows once they are mostly there. */
  #rollIn() {
    const base = this.base;
    base.alpha = 0;
    this.#sync({ animate: true, spread: 900 });
    this.#animate(PUFF_TIME + 900, p => {
      if ( !base.destroyed ) base.alpha = Math.max(0, (p - 0.4) / 0.6);
    });
  }

  /** The whole cover drifts away from the middle, then the fog is removed. */
  #dissolve() {
    this.dissolving = true;
    const rect = canvas.dimensions.sceneRect;
    const cx = rect.x + (rect.width / 2), cy = rect.y + (rect.height / 2);
    for ( const p of this.puffs ) {
      const len = Math.hypot(p.x - cx, p.y - cy) || 1;
      p.dx = ((p.x - cx) / len) + WIND.x;
      p.dy = ((p.y - cy) / len) + WIND.y;
      p.target = false;
    }
    this.#sync({ animate: true, spread: 900 });
    const base = this.base;
    this.#animate(PUFF_TIME * 1.2 + 900, p => {
      if ( !base.destroyed ) base.alpha = Math.max(0, 1 - (p / 0.35));
    }, () => {
      if ( this.dissolving ) this.#clear();
    });
  }

  /* -------------------------------------------- */
  /*  Painting (GM)                               */
  /* -------------------------------------------- */

  /** Start a brush stroke at a scene position. */
  beginStroke(mode, pos) {
    if ( !game.user.isGM || !this.root ) return;
    this.#endStroke({ save: false });
    const fog = getFog();
    // Without fog there is nothing to clear; painting clouds starts the fog on a clear map
    if ( !fog.enabled && (mode === "reveal") ) return ui.notifications.info(t("Notify.FogNone"));
    this.pendingInitial = fog.enabled ? null : "empty";
    if ( this.pendingInitial && (!this.cover || this.dissolving || (this.initial !== this.pendingInitial)) ) {
      this.#build(this.pendingInitial);
      this.#applyAll([]);
    }
    if ( !this.cover ) return;
    if ( getBrushShape() === "cells" ) {
      const cell = cellAt(pos);
      if ( !cell ) return;
      this.active = { id: foundry.utils.randomID(), mode, r: 1, pts: [], cells: [cell.pts] };
      this.activeCells = new Set([cell.key]);
    }
    else {
      const r = Math.round(this.radius);
      this.active = { id: foundry.utils.randomID(), mode, r, pts: [Math.round(pos.x), Math.round(pos.y)] };
    }
    this.#addStamps(this.active);
    this.#applyStroke(this.active);
    this.shown.push(this.active.id);
    this.#sync();
    this.#renderMask();
    window.addEventListener("pointermove", this.#onStrokeMove);
    window.addEventListener("pointerup", this.#onStrokeUp);
  }

  #onStrokeMove = event => {
    const stroke = this.active;
    if ( !stroke || !this.cover ) return;
    const p = canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY });
    this.#drawCursor(p);
    if ( stroke.cells ) {
      const cell = cellAt(p);
      if ( !cell || this.activeCells.has(cell.key) ) return;
      this.activeCells.add(cell.key);
      const index = stroke.cells.length;
      stroke.cells.push(cell.pts);
      this.#addStamps(stroke, index);
      this.#applyStroke(stroke, index);
      this.#sync();
      this.#renderMask();
      return;
    }
    const pts = stroke.pts;
    if ( Math.hypot(p.x - pts.at(-2), p.y - pts.at(-1)) < Math.max(2, stroke.r * 0.25) ) return;
    const from = pts.length;
    pts.push(Math.round(p.x), Math.round(p.y));
    this.#addStamps(stroke, from);
    this.#applyStroke(stroke, from);
    this.#sync();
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
    this.active = null;
    await appendFogStrokes([stroke], canvas.scene, this.pendingInitial ?? "empty");
  }

  /** Remove the last stroke (Ctrl+Z). */
  undo() {
    const scene = canvas.scene;
    return queueFog(async () => {
      const fog = getFog(scene);
      if ( !fog.enabled || !fog.strokes.length ) return;
      fog.strokes.pop();
      await saveFog(fog, scene);
    });
  }

  /* -------------------------------------------- */
  /*  Brush cursor + keys                         */
  /* -------------------------------------------- */

  /**
   * Turn the brush (cursor, keys, panel) on or off.
   * @param {boolean} active
   * @param {"reveal"|"cover"} [mode]
   */
  setBrushActive(active, mode) {
    if ( active && (mode !== this.brushMode) ) {
      this.brushMode = mode;
      FogBrushPanel.refresh();
    }
    // Turning off always clears the outline, even if the brush already counted as off
    if ( !active ) this.cursor?.clear();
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
    }
    // The panel last: if opening or closing it fails, cursor and keys are already right
    try {
      if ( active ) FogBrushPanel.show();
      else FogBrushPanel.hide();
    }
    catch(err) { console.error(`${MODULE_ID} | Brush panel`, err); }
  }

  redrawCursor() {
    this.#drawCursor(canvas.mousePosition);
  }

  #onCursorMove = event => {
    this.#drawCursor(canvas.canvasCoordinatesFromClient({ x: event.clientX, y: event.clientY }));
  };

  #drawCursor(p) {
    const g = this.cursor;
    if ( !g || g.destroyed || !this.brushActive || !p ) return;
    const scale = canvas.stage.scale.x;
    g.clear();
    if ( getBrushShape() === "cells" ) {
      const cell = cellAt(p);
      if ( !cell ) return;
      g.lineStyle(3 / scale, 0x000000, 0.5).drawPolygon(cell.pts);
      g.lineStyle(1.5 / scale, 0xFFFFFF, 0.95).drawPolygon(cell.pts);
      return;
    }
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
    setBrushRadius(this.radius * grow);
  };
}

/** Cover the whole scene with clouds (clouds roll in for everyone). */
function coverAll() {
  return saveFog({ enabled: true, initial: "full", strokes: [] });
}

/** Let all clouds drift away and remove the fog. */
function clearAll() {
  if ( !getFog().enabled ) return;
  return saveFog({ enabled: false, initial: "full", strokes: [] });
}

/** Input for this scene's exploring sight range (saved as soon as it changes). */
function exploreFieldHTML() {
  return `<div class="form-group atlas-explore">
    <label>${t("Explore.Radius")}</label>
    <div class="form-fields">
      <input type="number" name="exploreRadius" min="0" max="50" step="0.5" value="${getExploreRadius()}">
    </div>
    <p class="hint">${t("Explore.Hint")}</p>
  </div>`;
}

function activateExploreField(root) {
  const input = root?.querySelector("[name=exploreRadius]");
  input?.addEventListener("change", () => setExploreRadius(input.value));
}

/** GM dialog: cover the whole scene, or let all clouds drift away. */
export async function showFogDialog() {
  const fog = getFog();
  const choice = await compat.DialogV2.wait({
    window: { title: t("Fog.Title"), icon: "fa-solid fa-cloud-sun" },
    classes: ["atlas-markers-fog"],
    position: { width: 420 },
    content: `<p>${t(fog.enabled ? "Fog.StatusOn" : "Fog.StatusOff")}</p><p class="hint">${t("Fog.Help")}</p>
      ${exploreFieldHTML()}`,
    render: (event, arg) => activateExploreField(arg instanceof HTMLElement ? arg : arg?.element),
    buttons: [
      { action: "cover", label: t("Fog.CoverAll"), icon: "fa-solid fa-cloud", default: !fog.enabled },
      { action: "clear", label: t("Fog.ClearAll"), icon: "fa-solid fa-wind", default: fog.enabled },
      { action: "cancel", label: t("Buttons.Cancel"), icon: "fa-solid fa-xmark" }
    ],
    rejectClose: false
  });
  if ( choice === "cover" ) return coverAll();
  if ( choice === "clear" ) return clearAll();
}

/* -------------------------------------------- */
/*  Brush panel                                 */
/* -------------------------------------------- */

/**
 * Small window shown while a fog brush is active: brush size, undo and the whole-scene actions.
 * The GM cloud opacity lives only in the module settings.
 */
class FogBrushPanel extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: `${MODULE_ID}-brush`,
    classes: ["atlas-brush-panel"],
    window: { title: "ATLAS.Brush.Title", icon: "fa-solid fa-paintbrush", minimizable: false, resizable: false },
    position: { width: 280, height: "auto", left: 120, top: 90 },
    actions: {
      undo: () => canvas[LAYER_NAME]?.fog?.undo(),
      shape: (event, target) => setBrushShape(target.dataset.shape),
      cover: FogBrushPanel.#onCover,
      clear: FogBrushPanel.#onClear
    }
  };

  static #instance;

  static show() {
    this.#instance ??= new this();
    if ( !this.#instance.rendered ) this.#instance.render(true);
  }

  static hide() {
    if ( this.#instance?.rendered ) this.#instance.close({ animate: false });
  }

  /** Update the fields in place (keeps a slider smooth while it is dragged). */
  static refresh() {
    const el = this.#instance?.rendered ? this.#instance.element : null;
    if ( !el ) return;
    const size = el.querySelector("[name=size]");
    if ( size && (document.activeElement !== size) ) size.value = FogBrushPanel.#sizeValue();
    const cells = getBrushShape() === "cells";
    if ( size ) size.disabled = cells;
    el.querySelector(".atlas-brush-size")?.classList.toggle("disabled", cells);
    for ( const b of el.querySelectorAll("[data-action=shape]") ) b.classList.toggle("active", b.dataset.shape === getBrushShape());
    el.querySelector(".atlas-brush-size-value").textContent = FogBrushPanel.#sizeLabel();
    const mode = el.querySelector(".atlas-brush-mode");
    if ( mode ) mode.innerHTML = FogBrushPanel.#modeHTML();
  }

  /** Brush diameter in grid squares. */
  static #sizeValue() {
    return Math.round((getBrushRadius() * 2 / gridSize()) * 2) / 2;
  }

  static #sizeLabel() {
    return t("Brush.SizeValue", { n: FogBrushPanel.#sizeValue() });
  }

  static #modeHTML() {
    const mode = canvas[LAYER_NAME]?.fog?.brushMode ?? "reveal";
    const icon = mode === "reveal" ? "fa-wind" : "fa-cloud";
    return `<i class="fa-solid ${icon}"></i> ${t(mode === "reveal" ? "Tools.FogReveal" : "Tools.FogCover")}`;
  }

  async _renderHTML(context, options) {
    const root = document.createElement("div");
    root.className = "atlas-brush";
    root.innerHTML = `
      <div class="atlas-brush-mode">${FogBrushPanel.#modeHTML()}</div>
      ${gridCellsSupported() ? `<div class="atlas-brush-shapes">
        <button type="button" data-action="shape" data-shape="free" class="${getBrushShape() === "free" ? "active" : ""}">
          <i class="fa-solid fa-paintbrush"></i> ${t("Brush.ShapeFree")}</button>
        <button type="button" data-action="shape" data-shape="cells" class="${getBrushShape() === "cells" ? "active" : ""}">
          <i class="fa-solid fa-table-cells"></i> ${t(canvas.grid?.isHexagonal ? "Brush.ShapeHex" : "Brush.ShapeSquare")}</button>
      </div>` : ""}
      <label class="atlas-brush-row atlas-brush-size ${getBrushShape() === "cells" ? "disabled" : ""}">
        <span>${t("Brush.Size")}</span>
        <input type="range" name="size" min="1" max="30" step="0.5" value="${FogBrushPanel.#sizeValue()}" ${getBrushShape() === "cells" ? "disabled" : ""}>
        <output class="atlas-brush-size-value">${FogBrushPanel.#sizeLabel()}</output>
      </label>
      <p class="hint">${t("Brush.Keys")}</p>
      ${exploreFieldHTML()}
      <div class="atlas-brush-buttons">
        <button type="button" data-action="undo"><i class="fa-solid fa-rotate-left"></i> ${t("Brush.Undo")}</button>
        <button type="button" data-action="cover"><i class="fa-solid fa-cloud"></i> ${t("Fog.CoverAll")}</button>
        <button type="button" data-action="clear"><i class="fa-solid fa-wind"></i> ${t("Fog.ClearAll")}</button>
      </div>`;
    return root;
  }

  _replaceHTML(result, content, options) {
    content.replaceChildren(result);
    const size = result.querySelector("[name=size]");
    size.addEventListener("input", () => setBrushRadius((Number(size.value) * gridSize()) / 2));
    activateExploreField(result);
  }

  static async #onCover() {
    const ok = await compat.DialogV2.confirm({
      window: { title: t("Fog.CoverAll") }, content: `<p>${t("Brush.ConfirmCover")}</p>`, rejectClose: false
    });
    if ( ok ) await coverAll();
  }

  static async #onClear() {
    const ok = await compat.DialogV2.confirm({
      window: { title: t("Fog.ClearAll") }, content: `<p>${t("Brush.ConfirmClear")}</p>`, rejectClose: false
    });
    if ( ok ) await clearAll();
  }
}
