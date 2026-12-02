import { MODULE_ID, compat, t, getPeaks, savePeaks } from "./common.js";
import { seededRandom, puffLook, getPuffTexture, getBrushTexture, makeBlur, bakeSoft, CLOUD_CAST } from "./draw.js";

/*
 * Mountain peaks rising out of the clouds. The map is just an image, so the GM outlines a
 * peak, and the matching piece of the map image is drawn again above the clouds: with a soft
 * edge, a shadow on the clouds and mist around its foot. Which edges are the foot is chosen per edge.
 * A peak only shows as far as clouds lie below it; on a clear map it would match the map
 * exactly anyway, and it must not hide tokens standing on the mountain.
 */

/** Shadow cast onto the clouds: offset/blur in grid squares, flattened and leaning away from the light. */
const SHADOW = { alpha: 0.38, x: 0.45, y: 0.05, blur: 0.2, flatten: 0.6, lean: -1.1 };
const MASK_MAX_SIZE = 1536;
/** Softness of the summit and flank edge, in grid squares. */
const EDGE_SOFT = 0.05;

/* -------------------------------------------- */
/*  Foot edges                                  */
/* -------------------------------------------- */

/**
 * Which edges of a peak are its foot (edge i runs from point i to point i+1): there the
 * mountain sinks into the clouds; all other edges (summit, ridges) stay crisp.
 * Peaks without a choice yet use their lower edges.
 * @returns {boolean[]}
 */
export function footEdges(peak) {
  const pts = peak.points;
  const n = pts.length / 2;
  if ( Array.isArray(peak.foot) && (peak.foot.length === n) ) return peak.foot.map(Boolean);
  const ys = pts.filter((_, i) => i % 2 === 1);
  const top = Math.min(...ys), height = Math.max(...ys) - top;
  const mids = Array.from({ length: n }, (_, i) => (pts[(i * 2) + 1] + pts[(((i + 1) % n) * 2) + 1]) / 2);
  const flags = mids.map(y => y >= top + (height * 0.6));
  if ( !flags.some(Boolean) ) flags[mids.indexOf(Math.max(...mids))] = true;
  return flags;
}

/** Foot flags after inserting a point at `index` (the split edge's halves keep its flag). */
export function footAfterInsert(foot, index) {
  const out = [...foot];
  out.splice(index, 0, foot[(index - 1 + foot.length) % foot.length]);
  return out;
}

/** Foot flags after removing point `index` (the two merged edges: foot if either was). */
export function footAfterRemove(foot, index) {
  const n = foot.length;
  const prev = (index - 1 + n) % n;
  const out = [...foot];
  out[prev] = foot[prev] || foot[index];
  out.splice(index, 1);
  return out;
}

/** The edge of an outline near a scene point (within `tolerance`), or -1. */
export function edgeAt(pts, x, y, tolerance) {
  const n = pts.length / 2;
  let best = -1, bestD = tolerance;
  for ( let i = 0; i < n; i++ ) {
    const j = (i + 1) % n;
    const x0 = pts[i * 2], y0 = pts[(i * 2) + 1], dx = pts[j * 2] - x0, dy = pts[(j * 2) + 1] - y0;
    const len2 = (dx * dx) + (dy * dy);
    const f = len2 ? Math.max(0, Math.min(1, (((x - x0) * dx) + ((y - y0) * dy)) / len2)) : 0;
    const d = Math.hypot(x - (x0 + (f * dx)), y - (y0 + (f * dy)));
    if ( d <= bestD ) {
      best = i;
      bestD = d;
    }
  }
  return best;
}

/** Switch one edge of a peak between foot and crisp. */
export function toggleFootEdge(peak, index) {
  const foot = footEdges(peak);
  foot[index] = !foot[index];
  return savePeaks(getPeaks().map(p => (p.id === peak.id ? { ...p, foot } : p)));
}

function insidePolygon(x, y, pts) {
  let inside = false;
  for ( let i = 0, j = (pts.length / 2) - 1; i < pts.length / 2; j = i++ ) {
    const xi = pts[i * 2], yi = pts[(i * 2) + 1], xj = pts[j * 2], yj = pts[(j * 2) + 1];
    if ( ((yi > y) !== (yj > y)) && (x < ((((xj - xi) * (y - yi)) / (yj - yi)) + xi)) ) inside = !inside;
  }
  return inside;
}

/** The foot edges as segments with their inward normal. */
function footSegments(peak) {
  const pts = peak.points;
  const n = pts.length / 2;
  const foot = footEdges(peak);
  const out = [];
  for ( let i = 0; i < n; i++ ) {
    if ( !foot[i] ) continue;
    const j = (i + 1) % n;
    const x0 = pts[i * 2], y0 = pts[(i * 2) + 1], x1 = pts[j * 2], y1 = pts[(j * 2) + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    if ( !len ) continue;
    let nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    if ( !insidePolygon(mx + (nx * 2), my + (ny * 2), pts) ) {
      nx = -nx;
      ny = -ny;
    }
    out.push({ x0, y0, x1, y1, len, nx, ny, mx, my });
  }
  return out;
}

export class CloudPeaks {

  /**
   * @param {PIXI.Container} root     Container above the clouds
   * @param {PIXI.Container} overlay  Container for the GM's outlines (not made translucent)
   */
  constructor(root, overlay) {
    this.root = root;
    this.overlay = overlay ?? root.parent;
    /** @type {Map<string, {container: PIXI.Container, points: number[], level: number, rt: PIXI.RenderTexture}>} */
    this.peaks = new Map();
    this.outline = null;
    this.frame = 0;
  }

  get grid() {
    return canvas.grid?.size ?? 100;
  }

  /** The scene's background image as drawn on the canvas, or null if the scene has none. */
  get background() {
    const bg = canvas.primary?.background;
    return (bg?.texture && bg.texture !== PIXI.Texture.EMPTY && bg.texture.valid !== false) ? bg : null;
  }

  /** Rebuild the peaks from the scene flags. */
  refresh(peaks = getPeaks()) {
    if ( !this.root || this.root.destroyed ) return;
    const levels = new Map([...this.peaks].map(([id, p]) => [id, p.level]));
    this.#clear();
    const bg = this.background;
    if ( !bg ) return;
    for ( const peak of peaks ) {
      try {
        const built = this.#build(peak, bg);
        built.level = levels.get(peak.id) ?? 0;
        built.container.alpha = built.level;
        built.container.visible = built.level > 0.005;
        this.peaks.set(peak.id, built);
      }
      catch(err) { console.error(`${MODULE_ID} | Could not draw peak ${peak.id}`, err); }
    }
    this.drawOutlines(this.outlinesShown);
  }

  #build(peak, bg) {
    const grid = this.grid;
    const pts = peak.points;
    const xs = pts.filter((_, i) => i % 2 === 0), ys = pts.filter((_, i) => i % 2 === 1);
    const top = Math.min(...ys), bottom = Math.max(...ys);
    const height = Math.max(1, bottom - top);
    const pad = grid * 0.5;
    const box = { x: Math.min(...xs) - pad, y: top - pad };
    box.width = Math.max(...xs) + pad - box.x;
    box.height = bottom + pad - box.y;

    const container = new PIXI.Container();
    container.eventMode = "none";

    // The map piece, placed exactly like the scene background
    const piece = container.addChild(new PIXI.Sprite(bg.texture));
    piece.anchor.set(bg.anchor?.x ?? 0, bg.anchor?.y ?? 0);
    piece.position.set(bg.x, bg.y);
    piece.scale.set(bg.scale.x, bg.scale.y);
    piece.rotation = bg.rotation ?? 0;

    // Mask: the outline cut hard (summit and flanks stay crisp); the foot is eaten away by
    // cloud shapes, denser towards the bottom, so it sinks unevenly into the clouds
    // Small peaks get a finer mask (up to 3×), so the edge stays smooth when zoomed in
    const k = Math.min(3, MASK_MAX_SIZE / Math.max(box.width, box.height));
    const rt = PIXI.RenderTexture.create({ width: Math.ceil(box.width * k), height: Math.ceil(box.height * k) });
    const stage = new PIXI.Container();
    stage.scale.set(k);
    stage.position.set(-box.x * k, -box.y * k);
    const outline = stage.addChild(new PIXI.Graphics());
    outline.beginFill(0xFFFFFF, 1).drawPolygon(pts).endFill();
    // A slight blur takes the hard pixel step off the edge without blurring the summit away
    const edge = makeBlur(grid * EDGE_SOFT * k);
    if ( edge ) outline.filters = [edge];
    // The foot edges are eaten away by cloud shapes, densest right at the edge and thinning
    // towards the inside, so the mountain sinks unevenly into the clouds there
    const rnd = seededRandom(`peak-${peak.id}`);
    const R = grid * 0.4;
    const size = Math.min(Math.max(...xs) - Math.min(...xs), height);
    const depth = Math.max(grid * 0.6, Math.min(grid * 2, size * 0.4));
    const feet = footSegments(peak);
    for ( const f of feet ) {
      for ( let d = -R * 0.5; d <= depth; d += R * 0.45 ) {
        const strength = 1 - Math.max(0, d / depth);
        for ( let a = -R * 0.5; a <= f.len + (R * 0.5); a += R * (0.5 + (rnd() * 0.5)) ) {
          if ( (d > 0) && (rnd() > (0.35 + (strength * 0.65))) ) continue;
          const along = a / f.len;
          // Right at the edge a solid brush, further in soft cloud flakes
          const e = stage.addChild(new PIXI.Sprite(d <= 0 ? getBrushTexture() : getPuffTexture(Math.floor(rnd() * 6))));
          e.anchor.set(0.5);
          e.position.set(
            f.x0 + ((f.x1 - f.x0) * along) + (f.nx * d) + ((rnd() - 0.5) * R * 0.6),
            f.y0 + ((f.y1 - f.y0) * along) + (f.ny * d) + ((rnd() - 0.5) * R * 0.6)
          );
          e.width = R * (1.4 + (rnd() * 1.4));
          e.height = e.width * (0.6 + (rnd() * 0.3));
          e.rotation = Math.atan2(f.y1 - f.y0, f.x1 - f.x0);
          e.alpha = d <= 0 ? 1 : 0.25 + (strength * 0.75);
          e.blendMode = PIXI.BLEND_MODES.ERASE;
        }
      }
    }
    canvas.app.renderer.render(stage, { renderTexture: rt, clear: true });
    stage.destroy({ children: true });
    const mask = container.addChild(new PIXI.Sprite(rt));
    mask.position.set(box.x, box.y);
    mask.scale.set(1 / k);
    piece.mask = mask;

    // Cast shadow: the visible peak laid flat onto the clouds towards the lower right,
    // leaning away from a low sun in the upper left
    // (blurred once into its own texture, not on every frame)
    const shape = new PIXI.Sprite(rt);
    shape.position.set(box.x, box.y);
    shape.scale.set(1 / k);
    const baked = bakeSoft(shape, box, grid * SHADOW.blur, 384);
    const shadow = container.addChildAt(baked.sprite, 0);
    // Anchored at the foot (the middle of the foot edges)
    const footX = feet.length ? feet.reduce((sum, f) => sum + f.mx, 0) / feet.length : (Math.min(...xs) + Math.max(...xs)) / 2;
    const footY = feet.length ? feet.reduce((sum, f) => sum + f.my, 0) / feet.length : bottom;
    shadow.pivot.set((footX - baked.box.x) * baked.k, (footY - baked.box.y) * baked.k);
    shadow.position.set(footX + (grid * SHADOW.x), footY - (height * 0.3) + (grid * SHADOW.y));
    shadow.scale.set(1 / baked.k, (1 / baked.k) * SHADOW.flatten);
    shadow.skew.x = SHADOW.lean;
    shadow.tint = CLOUD_CAST.color;
    shadow.alpha = SHADOW.alpha;

    // Wisps: some across the foot, a few climbing the flanks at different heights
    const wisp = (x, y, size, alpha) => {
      const p = { x, y, rnd: rnd(), size, stretch: 1.3 + (rnd() * 0.7), rot: (rnd() - 0.5) * 0.6 };
      const look = puffLook(p, grid);
      const s = container.addChild(new PIXI.Sprite(look.texture));
      s.anchor.set(0.5);
      s.position.set(x, y);
      s.width = size * p.stretch;
      s.height = size * 0.6;
      s.rotation = p.rot;
      s.tint = look.tint;
      s.alpha = alpha;
    };
    // Mist along the foot edges, plus a few wisps a little further up the mountain
    for ( const f of feet ) {
      for ( let a = rnd() * R; a < f.len; a += R * (0.8 + (rnd() * 0.6)) ) {
        if ( rnd() < 0.3 ) continue;
        const d = (rnd() - 0.2) * depth * 0.5;
        wisp(f.x0 + (((f.x1 - f.x0) * a) / f.len) + (f.nx * d), f.y0 + (((f.y1 - f.y0) * a) / f.len) + (f.ny * d),
          R * 2 * (0.7 + (rnd() * 0.8)), 0.45 + (rnd() * 0.4));
      }
    }
    if ( feet.length ) {
      const climbers = 2 + Math.floor(rnd() * 2);
      for ( let i = 0; i < climbers; i++ ) {
        const f = feet[Math.floor(rnd() * feet.length)];
        const a = rnd() * f.len, d = depth * (0.8 + (rnd() * 0.6));
        const x = f.x0 + (((f.x1 - f.x0) * a) / f.len) + (f.nx * d), y = f.y0 + (((f.y1 - f.y0) * a) / f.len) + (f.ny * d);
        if ( insidePolygon(x, y, pts) ) wisp(x, y, R * 2 * (0.4 + (rnd() * 0.4)), 0.25 + (rnd() * 0.3));
      }
    }

    this.root.addChild(container);
    return { container, points: pts, level: 0, rt };
  }

  #clear() {
    for ( const p of this.peaks.values() ) {
      p.container.destroy({ children: true });
      p.rt.destroy(true);
    }
    this.peaks.clear();
  }

  destroy() {
    this.#clear();
    this.outline?.destroy();
    this.root = this.outline = this.overlay = null;
  }

  /**
   * Fade each peak towards how much of it lies above clouds. Called every frame by the layer;
   * the coverage is sampled every few frames only.
   * @param {(x: number, y: number) => number} coverAt  Cloud cover at a point, 0..1
   */
  update(coverAt) {
    if ( !this.peaks.size ) return;
    if ( (this.frame++ % 8) === 0 ) {
      for ( const p of this.peaks.values() ) p.target = this.#coverage(p.points, coverAt);
    }
    for ( const p of this.peaks.values() ) {
      const target = p.target ?? 0;
      if ( Math.abs(p.level - target) > 0.002 ) p.level += (target - p.level) * 0.06;
      else p.level = target;
      p.container.alpha = p.level;
      p.container.visible = p.level > 0.005;
    }
    if ( this.outlinesShown && ((this.frame % 8) === 1) ) this.drawOutlines(true); // line width follows the zoom
  }

  /** Share of a peak's outline and middle that lies under clouds. */
  #coverage(pts, coverAt) {
    const n = pts.length / 2;
    let sum = 0, count = 0, cx = 0, cy = 0;
    for ( let i = 0; i < n; i++ ) {
      const x = pts[i * 2], y = pts[(i * 2) + 1];
      cx += x / n;
      cy += y / n;
      sum += coverAt(x, y);
      count++;
    }
    sum += coverAt(cx, cy) * 2;
    count += 2;
    return Math.min(1, (sum / count) * 1.15);
  }

  /** The GM sees dashed outlines of all peaks while the peak tool is active. */
  drawOutlines(show) {
    this.outlinesShown = show;
    if ( !this.root ) return;
    this.outline ??= this.overlay?.addChild(new PIXI.Graphics());
    const g = this.outline;
    if ( !g ) return;
    g.clear();
    if ( !show ) return;
    const scale = canvas.stage.scale.x;
    // Foot edges light blue and thick (they sink into the clouds), crisp edges thin gold
    for ( const peak of getPeaks() ) {
      const pts = peak.points;
      const n = pts.length / 2;
      const foot = footEdges(peak);
      for ( let i = 0; i < n; i++ ) {
        const j = (i + 1) % n;
        const [x0, y0, x1, y1] = [pts[i * 2], pts[(i * 2) + 1], pts[j * 2], pts[(j * 2) + 1]];
        g.lineStyle((foot[i] ? 5 : 3) / scale, 0x000000, 0.45).moveTo(x0, y0).lineTo(x1, y1);
        g.lineStyle((foot[i] ? 3 : 1.5) / scale, foot[i] ? 0x8FD8FF : 0xFFE08A, 1).moveTo(x0, y0).lineTo(x1, y1);
      }
    }
  }

  /** The peak under a scene point, if any. */
  peakAt(x, y) {
    return getPeaks().find(p => new PIXI.Polygon(p.points).contains(x, y)) ?? null;
  }
}

/** Store a new peak outline. */
export function addPeak(points) {
  return savePeaks([...getPeaks(), { id: foundry.utils.randomID(), points: points.map(Math.round) }]);
}

/** Ask, then remove a peak. */
export async function removePeak(peak) {
  const ok = await compat.DialogV2.confirm({
    window: { title: t("Peak.DeleteTitle") }, content: `<p>${t("Peak.DeleteConfirm")}</p>`, rejectClose: false
  });
  if ( ok ) await savePeaks(getPeaks().filter(p => p.id !== peak.id));
}
