import { MODULE_ID, compat, t, getPeaks, savePeaks } from "./common.js";
import { seededRandom, puffLook, getPuffTexture, makeBlur, bakeSoft, CLOUD_CAST } from "./draw.js";

/*
 * Mountain peaks rising out of the clouds. The map is just an image, so the GM outlines a
 * peak, and the matching piece of the map image is drawn again above the clouds: with a soft
 * edge, a shadow on the clouds and a collar of mist around its foot.
 * A peak only shows as far as clouds lie below it; on a clear map it would match the map
 * exactly anyway, and it must not hide tokens standing on the mountain.
 */

/** Share of the outline's height (from the top) where the foot starts fading into the clouds. */
const FOOT_START = 0.6;
/** Shadow cast onto the clouds: offset/blur in grid squares, flattened and leaning away from the light. */
const SHADOW = { alpha: 0.38, x: 0.45, y: 0.05, blur: 0.2, flatten: 0.6, lean: -1.1 };
const MASK_MAX_SIZE = 1536;
/** Softness of the summit and flank edge, in grid squares. */
const EDGE_SOFT = 0.05;

let footFade = null;

/** Vertical ramp: transparent at the top, opaque at the bottom (erases the foot gradually). */
function getFootFade() {
  if ( footFade && !footFade.baseTexture?.destroyed ) return footFade;
  const cnv = document.createElement("canvas");
  cnv.width = 4;
  cnv.height = 256;
  const ctx = cnv.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "rgba(255,255,255,0)");
  g.addColorStop(0.55, "rgba(255,255,255,0.55)");
  g.addColorStop(1, "rgba(255,255,255,1)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 256);
  footFade = PIXI.Texture.from(cnv);
  return footFade;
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
    const rnd = seededRandom(`peak-${peak.id}`);
    const R = grid * 0.4;
    const footTop = top + (height * FOOT_START);
    const left = Math.min(...xs), right = Math.max(...xs);
    for ( let y = footTop; y <= bottom + R; y += R * 0.45 ) {
      const depth = Math.min(1, (y - footTop) / Math.max(1, bottom - footTop));
      for ( let x = left - R; x <= right + R; x += R * (0.5 + (rnd() * 0.5)) ) {
        if ( rnd() > (0.35 + (depth * 0.65)) ) continue;
        const e = stage.addChild(new PIXI.Sprite(getPuffTexture(Math.floor(rnd() * 6))));
        e.anchor.set(0.5);
        e.position.set(x + ((rnd() - 0.5) * R), y + ((rnd() - 0.5) * R * 0.6));
        e.width = R * (1.4 + (rnd() * 1.4));
        e.height = e.width * (0.6 + (rnd() * 0.3));
        e.alpha = 0.25 + (depth * 0.75);
        e.blendMode = PIXI.BLEND_MODES.ERASE;
      }
    }
    // Below the outline nothing remains
    const fade = stage.addChild(new PIXI.Sprite(getFootFade()));
    fade.blendMode = PIXI.BLEND_MODES.ERASE;
    fade.position.set(box.x, top + (height * 0.85));
    fade.width = box.width;
    fade.height = (bottom - (top + (height * 0.85))) + pad;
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
    const footX = (left + right) / 2;
    shadow.pivot.set((footX - baked.box.x) * baked.k, (bottom - baked.box.y) * baked.k);
    shadow.position.set(footX + (grid * SHADOW.x), bottom - (height * 0.3) + (grid * SHADOW.y));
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
    const across = Math.max(2, Math.round((right - left) / (R * 1.1)));
    for ( let i = 0; i <= across; i++ ) {
      if ( rnd() < 0.3 ) continue;
      const x = left + (((right - left) * i) / across) + ((rnd() - 0.5) * R);
      const y = top + (height * (0.82 + (rnd() * 0.2)));
      wisp(x, y, R * 2 * (0.7 + (rnd() * 0.8)), 0.45 + (rnd() * 0.4));
    }
    const climbers = 2 + Math.floor(rnd() * 2);
    for ( let i = 0; i < climbers; i++ ) {
      const y = top + (height * (0.45 + (rnd() * 0.3)));
      const side = rnd() < 0.5 ? left : right;
      const x = side + ((footX - side) * (0.15 + (rnd() * 0.35)));
      wisp(x, y, R * 2 * (0.4 + (rnd() * 0.4)), 0.25 + (rnd() * 0.3));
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
    for ( const p of this.peaks.size ? [...this.peaks.values()].map(p => p.points) : getPeaks().map(p => p.points) ) {
      g.lineStyle(2 / scale, 0x000000, 0.5).drawPolygon(p);
      g.lineStyle(1 / scale, 0xFFE08A, 1).drawPolygon(p);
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
