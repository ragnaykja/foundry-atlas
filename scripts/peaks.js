import { MODULE_ID, compat, t, getPeaks, savePeaks } from "./common.js";
import { seededRandom, puffLook, getPuffTexture, makeBlur, bakeSoft, cloudLightColor, CLOUD_CAST } from "./draw.js";

/*
 * Mountain peaks rising out of the clouds. The map is just an image, so the GM outlines a
 * peak, and the matching piece of the map image is drawn again above the clouds: crisp along
 * summit and ridges, fading into the real cloud deck at its foot edges (chosen per edge).
 * A peak only shows as far as clouds lie below it; on a clear map it would match the map
 * exactly anyway, and it must not hide tokens standing on the mountain.
 */

/** Shadow on the clouds: offset and blur in grid squares (light from the upper left). */
const SHADOW = { alpha: 0.3, x: 0.3, y: 0.4, blur: 0.3 };
const MASK_MAX_SIZE = 1536;
/** How milky the lower flanks get right above the foot. */
const HAZE_ALPHA = 0.45;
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

/**
 * How much cloud a foot edge carries, from its angle: 1 when level, less on steep edges
 * (45° ≈ 0.65, 60° ≈ 0.48, vertical 0.3) - narrower there, but never a hard cut.
 */
function footWeight(f) {
  return 0.3 + (0.7 * f.level * f.level);
}

/** Cloud height at a foot edge. */
function footDepth(f, depth) {
  return depth * footWeight(f);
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
    // Level edges carry the full cloud height, steep ones much less (1 = horizontal, 0 = vertical)
    const level = Math.abs(x1 - x0) / len;
    out.push({ x0, y0, x1, y1, len, nx, ny, mx, my, level });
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
    const width = Math.max(1, Math.max(...xs) - Math.min(...xs));
    const pad = grid;
    const box = { x: Math.min(...xs) - pad, y: top - pad, width: width + (pad * 2), height: height + (pad * 2) };

    const container = new PIXI.Container();
    container.eventMode = "none";

    // The whole map piece, placed exactly like the scene background, cut crisply along the
    // outline (summit and ridges stay sharp; the foot fades into the clouds, see below)
    const piece = container.addChild(new PIXI.Sprite(bg.texture));
    piece.anchor.set(bg.anchor?.x ?? 0, bg.anchor?.y ?? 0);
    piece.position.set(bg.x, bg.y);
    piece.scale.set(bg.scale.x, bg.scale.y);
    piece.rotation = bg.rotation ?? 0;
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

    const feet = footSegments(peak);
    const rnd = seededRandom(`peak-${peak.id}`);
    // Sized by the peak itself, not the grid: small peaks get a low, fine foot
    const size = Math.min(width, height);
    const R = Math.max(grid * 0.06, Math.min(grid * 0.35, size * 0.09));
    // How far the clouds climb up the mountain, from its foot
    const depth = Math.max(grid * 0.12, Math.min(grid * 1.2, size * 0.25));
    // The foot fades out in a soft gradient, so the real cloud deck below shows through
    this.#fadeFoot(stage, feet, depth, R, rnd, k);
    canvas.app.renderer.render(stage, { renderTexture: rt, clear: true });
    stage.destroy({ children: true });
    const mask = container.addChild(new PIXI.Sprite(rt));
    mask.position.set(box.x, box.y);
    mask.scale.set(1 / k);
    piece.mask = mask;

    // Haze: a thin veil right at the foot softens the cut into the clouds, so the mountain
    // reads as rising out of the deck rather than cut out and pasted on
    if ( feet.length ) container.addChild(this.#haze(feet, depth, box, k, rt));


    // Shadow on the clouds: the peak's shape, a little towards the lower right (light from the
    // upper left), soft - it stays attached to the mountain (blurred once into a texture)
    const shape = new PIXI.Sprite(rt);
    shape.position.set(box.x, box.y);
    shape.scale.set(1 / k);
    const shadow = container.addChildAt(bakeSoft(shape, box, grid * SHADOW.blur, 384).sprite, 0);
    shadow.position.x += grid * SHADOW.x;
    shadow.position.y += grid * SHADOW.y;
    shadow.tint = CLOUD_CAST.color;
    shadow.alpha = SHADOW.alpha;

    // Flakes like the deck's over the faded foot: the clouds wash around the mountain
    for ( const f of feet ) {
      // Steep edges get fewer and smaller flakes
      const weight = footWeight(f);
      for ( let a = rnd() * R; a < f.len; a += R * (0.7 + (rnd() * 0.6)) ) {
        if ( rnd() < 0.25 + (0.6 * (1 - weight)) ) continue;
        const d = footDepth(f, depth) * (rnd() * 0.7);
        const x = f.x0 + (((f.x1 - f.x0) * a) / f.len) + (f.nx * d), y = f.y0 + (((f.y1 - f.y0) * a) / f.len) + (f.ny * d);
        // Not too small, or they read as specks instead of mist
        const size = Math.max(grid * 0.3, R * (1.2 + (rnd() * 0.8)) * (0.45 + (0.55 * weight)));
        const p = { x, y, rnd: rnd(), size, stretch: 1.3 + (rnd() * 0.6), rot: Math.atan2(f.y1 - f.y0, f.x1 - f.x0) };
        const look = puffLook(p, grid);
        const w = container.addChild(new PIXI.Sprite(look.texture));
        w.anchor.set(0.5);
        w.position.set(x, y);
        w.width = p.size * p.stretch;
        w.height = p.size * 0.55;
        w.rotation = p.rot;
        w.tint = look.tint;
        w.alpha = 0.5 + (rnd() * 0.35);
      }
    }

    this.root.addChild(container);
    return { container, points: pts, level: 0, rt };
  }

  /**
   * Fade a peak's foot into the clouds: along each foot edge a thick, blurred stroke is erased
   * from the mask (a smooth gradient, no stamped edge), with a few small cloud shapes making
   * its upper border slightly uneven.
   */
  #fadeFoot(stage, feet, depth, R0, rnd, k) {
    for ( const f of feet ) {
      const w = footDepth(f, depth);
      const stroke = stage.addChild(new PIXI.Graphics());
      stroke.lineStyle({ width: w * 1.6, color: 0xFFFFFF, alpha: 1, cap: PIXI.LINE_CAP?.ROUND ?? "round" });
      stroke.moveTo(f.x0, f.y0).lineTo(f.x1, f.y1);
      const blur = makeBlur(w * 0.45 * k);
      if ( blur ) {
        blur.blendMode = PIXI.BLEND_MODES.ERASE;
        stroke.filters = [blur];
      }
      else stroke.blendMode = PIXI.BLEND_MODES.ERASE;

      // Uneven upper border
      const R = R0 * (0.45 + (0.55 * footWeight(f)));
      const angle = Math.atan2(f.y1 - f.y0, f.x1 - f.x0);
      for ( let a = 0; a <= f.len; a += R * (0.6 + (rnd() * 0.6)) ) {
        if ( rnd() < 0.35 ) continue;
        const d = w * (0.55 + (rnd() * 0.45));
        const e = stage.addChild(new PIXI.Sprite(getPuffTexture(Math.floor(rnd() * 6))));
        e.anchor.set(0.5);
        e.position.set(f.x0 + (((f.x1 - f.x0) * a) / f.len) + (f.nx * d), f.y0 + (((f.y1 - f.y0) * a) / f.len) + (f.ny * d));
        e.width = R * (1.2 + (rnd() * 0.8));
        e.height = e.width * 0.6;
        e.rotation = angle;
        e.alpha = 0.3 + (rnd() * 0.3);
        e.blendMode = PIXI.BLEND_MODES.ERASE;
      }
    }
  }

  /**
   * A thin cloud-colored veil right above the foot edges that softens the cut into the clouds,
   * limited to the visible mountain. Rendered once into its own texture.
   */
  #haze(feet, depth, box, k, maskRT) {
    const rt = PIXI.RenderTexture.create({ width: Math.ceil(box.width * k), height: Math.ceil(box.height * k) });
    const stage = new PIXI.Container();
    stage.scale.set(k);
    stage.position.set(-box.x * k, -box.y * k);
    for ( const f of feet ) {
      // Only softens the cut at the foot: about as high as the fade, and on steep edges
      // narrower still (level edge ≈ 0.8 of the fade, vertical ≈ a sixth)
      const w = footDepth(f, depth) * 0.8 * (0.5 + (0.5 * footWeight(f)));
      const stroke = stage.addChild(new PIXI.Graphics());
      stroke.lineStyle({ width: w * 1.2, color: 0xFFFFFF, alpha: 1, cap: PIXI.LINE_CAP?.ROUND ?? "round" });
      stroke.moveTo(f.x0, f.y0).lineTo(f.x1, f.y1);
      const blur = makeBlur(w * 0.5 * k);
      if ( blur ) stroke.filters = [blur];
    }
    // Keep it only where the mountain is visible
    const clip = stage.addChild(new PIXI.Sprite(maskRT));
    clip.position.set(box.x, box.y);
    clip.scale.set(1 / k);
    clip.blendMode = PIXI.BLEND_MODES.DST_IN ?? PIXI.BLEND_MODES.NORMAL;
    canvas.app.renderer.render(stage, { renderTexture: rt, clear: true });
    clip.texture = PIXI.Texture.EMPTY; // the mask texture stays in use by the peak
    stage.destroy({ children: true });
    const sprite = new PIXI.Sprite(rt);
    sprite.position.set(box.x, box.y);
    sprite.scale.set(1 / k);
    sprite.tint = cloudLightColor();
    sprite.alpha = HAZE_ALPHA;
    sprite.once?.("destroyed", () => rt.destroy(true));
    return sprite;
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
