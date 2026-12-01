import { MODULE_ID, compat, t, getPeaks, savePeaks } from "./common.js";
import { seededRandom, puffLook, makeBlur, CLOUD_CAST, setGroupAlpha } from "./draw.js";

/*
 * Mountain peaks rising out of the clouds. The map is just an image, so the GM outlines a
 * peak, and the matching piece of the map image is drawn again above the clouds: with a soft
 * edge, a shadow on the clouds and a collar of mist around its foot.
 * A peak only shows as far as clouds lie below it; on a clear map it would match the map
 * exactly anyway, and it must not hide tokens standing on the mountain.
 */

/** Soft edge of the cut-out, in grid squares. */
const FEATHER = 0.25;
/** Peaks stand higher than the clouds, so their shadow falls further. */
const SHADOW_REACH = 1.6;
const MASK_MAX_SIZE = 768;

export class CloudPeaks {

  /** @param {PIXI.Container} root  Container above the clouds */
  constructor(root) {
    this.root = root;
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
    const feather = grid * FEATHER;
    const pad = feather * 3;
    const box = { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad };
    box.width = Math.max(...xs) + pad - box.x;
    box.height = Math.max(...ys) + pad - box.y;

    const container = new PIXI.Container();
    container.eventMode = "none";

    // Shadow on the clouds below
    const shadow = container.addChild(new PIXI.Graphics());
    shadow.beginFill(CLOUD_CAST.color, 1).drawPolygon(pts).endFill();
    shadow.alpha = Math.min(0.5, CLOUD_CAST.alpha * 1.4);
    shadow.position.set(grid * CLOUD_CAST.x * SHADOW_REACH, grid * CLOUD_CAST.y * SHADOW_REACH);
    const blur = makeBlur(grid * 0.35);
    if ( blur ) shadow.filters = [blur];

    // The map piece, placed exactly like the scene background
    const piece = container.addChild(new PIXI.Sprite(bg.texture));
    piece.anchor.set(bg.anchor?.x ?? 0, bg.anchor?.y ?? 0);
    piece.position.set(bg.x, bg.y);
    piece.scale.set(bg.scale.x, bg.scale.y);
    piece.rotation = bg.rotation ?? 0;

    // Soft-edged mask: the outline, shrunk by the feather and blurred, rendered into a texture
    const k = Math.min(1, MASK_MAX_SIZE / Math.max(box.width, box.height));
    const rt = PIXI.RenderTexture.create({ width: Math.ceil(box.width * k), height: Math.ceil(box.height * k) });
    const stage = new PIXI.Container();
    stage.scale.set(k);
    stage.position.set(-box.x * k, -box.y * k);
    const shape = stage.addChild(new PIXI.Graphics());
    shape.beginFill(0xFFFFFF, 1).drawPolygon(pts).endFill();
    const soft = makeBlur(feather * k);
    if ( soft ) shape.filters = [soft];
    canvas.app.renderer.render(stage, { renderTexture: rt, clear: true });
    stage.destroy({ children: true });
    const mask = container.addChild(new PIXI.Sprite(rt));
    mask.position.set(box.x, box.y);
    mask.scale.set(1 / k);
    piece.mask = mask;

    // Mist collar: loose, uneven wisps along the outline (no even row of beads)
    const R = grid * 0.4;
    const rnd = seededRandom(`peak-${peak.id}`);
    const n = pts.length / 2;
    for ( let i = 0; i < n; i++ ) {
      const j = (i + 1) % n;
      const x0 = pts[i * 2], y0 = pts[(i * 2) + 1], x1 = pts[j * 2], y1 = pts[(j * 2) + 1];
      const len = Math.hypot(x1 - x0, y1 - y0);
      if ( !len ) continue;
      const nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
      for ( let d = rnd() * R; d < len; d += R * (0.5 + (rnd() * 0.9)) ) {
        if ( rnd() < 0.3 ) continue;
        const off = (rnd() - 0.5) * R * 1.2;
        const p = {
          x: x0 + (((x1 - x0) * d) / len) + (nx * off), y: y0 + (((y1 - y0) * d) / len) + (ny * off),
          rnd: rnd(), size: R * 2 * (0.5 + (rnd() * 0.9)), stretch: 1.1 + (rnd() * 0.6), rot: rnd() * Math.PI * 2
        };
        const look = puffLook(p, grid);
        const s = container.addChild(new PIXI.Sprite(look.texture));
        s.anchor.set(0.5);
        s.position.set(p.x, p.y);
        s.width = p.size * p.stretch;
        s.height = p.size * 0.75;
        s.rotation = p.rot;
        s.tint = look.tint;
        s.alpha = 0.3 + (rnd() * 0.5);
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
    this.root = this.outline = null;
  }

  /**
   * Fade each peak towards how much of it lies above clouds. Called every frame by the layer;
   * the coverage is sampled every few frames only.
   * @param {(x: number, y: number) => number} coverAt  Cloud cover at a point, 0..1
   * @param {number} alpha  Opacity of the clouds for this user (GM vision)
   */
  update(coverAt, alpha) {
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
    setGroupAlpha(this.root, alpha);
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
    this.outline ??= this.root.parent?.addChild(new PIXI.Graphics());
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
