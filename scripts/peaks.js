import { MODULE_ID, compat, t, getPeaks, savePeaks } from "./common.js";
import { seededRandom, puffLook, makeBlur, CLOUD_CAST, setGroupAlpha } from "./draw.js";

/*
 * Mountain peaks rising out of the clouds. The map is just an image, so the GM outlines a
 * peak, and the matching piece of the map image is drawn again above the clouds: with a soft
 * edge, a shadow on the clouds and a collar of mist around its foot.
 * A peak only shows as far as clouds lie below it; on a clear map it would match the map
 * exactly anyway, and it must not hide tokens standing on the mountain.
 */

/** Share of the outline's height (from the top) where the foot starts fading into the clouds. */
const FOOT_START = 0.6;
/** Small contact shadow on the clouds (offset and blur in grid squares). */
const SHADOW = { alpha: 0.22, x: 0.18, y: 0.26, blur: 0.18 };
const MASK_MAX_SIZE = 1024;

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

    // Mask: the outline cut hard (summit and flanks stay crisp), its lower part fading out,
    // so the foot of the mountain sinks into the clouds
    const k = Math.min(1, MASK_MAX_SIZE / Math.max(box.width, box.height));
    const rt = PIXI.RenderTexture.create({ width: Math.ceil(box.width * k), height: Math.ceil(box.height * k) });
    const stage = new PIXI.Container();
    stage.scale.set(k);
    stage.position.set(-box.x * k, -box.y * k);
    stage.addChild(new PIXI.Graphics()).beginFill(0xFFFFFF, 1).drawPolygon(pts).endFill();
    const fade = stage.addChild(new PIXI.Sprite(getFootFade()));
    fade.blendMode = PIXI.BLEND_MODES.ERASE;
    fade.position.set(box.x, top + (height * FOOT_START));
    fade.width = box.width;
    fade.height = (bottom - (top + (height * FOOT_START))) + pad;
    canvas.app.renderer.render(stage, { renderTexture: rt, clear: true });
    stage.destroy({ children: true });
    const mask = container.addChild(new PIXI.Sprite(rt));
    mask.position.set(box.x, box.y);
    mask.scale.set(1 / k);
    piece.mask = mask;

    // Small contact shadow on the clouds in the visible shape of the peak, close to it
    const shadow = container.addChildAt(new PIXI.Sprite(rt), 0);
    shadow.position.set(box.x + (grid * SHADOW.x), box.y + (grid * SHADOW.y));
    shadow.scale.set(1 / k);
    shadow.tint = CLOUD_CAST.color;
    shadow.alpha = SHADOW.alpha;
    const blur = makeBlur(grid * SHADOW.blur);
    if ( blur ) shadow.filters = [blur];

    // Mist around the foot only: loose, uneven wisps along the lower part of the outline
    const R = grid * 0.4;
    const footLine = top + (height * (FOOT_START + 0.1));
    const rnd = seededRandom(`peak-${peak.id}`);
    const n = pts.length / 2;
    for ( let i = 0; i < n; i++ ) {
      const j = (i + 1) % n;
      const x0 = pts[i * 2], y0 = pts[(i * 2) + 1], x1 = pts[j * 2], y1 = pts[(j * 2) + 1];
      const len = Math.hypot(x1 - x0, y1 - y0);
      if ( !len ) continue;
      const nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
      for ( let d = rnd() * R; d < len; d += R * (0.5 + (rnd() * 0.9)) ) {
        const skip = rnd() < 0.25;
        const off = (rnd() - 0.5) * R * 1.2;
        const p = {
          x: x0 + (((x1 - x0) * d) / len) + (nx * off), y: y0 + (((y1 - y0) * d) / len) + (ny * off),
          rnd: rnd(), size: R * 2 * (0.5 + (rnd() * 0.9)), stretch: 1.1 + (rnd() * 0.6), rot: rnd() * Math.PI * 2
        };
        if ( skip || (p.y < footLine) ) continue;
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
