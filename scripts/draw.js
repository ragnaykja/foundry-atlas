import { compat, colorToInt, BADGES, pointInPolygon } from "./common.js";

/* -------------------------------------------- */
/*  Lines                                       */
/* -------------------------------------------- */

/** Dashed line along a flat point list (closed polygon or open polyline). */
export function dashedLine(g, pts, dash, gap, { closed = true } = {}) {
  const n = pts.length / 2;
  const segments = closed ? n : n - 1;
  for ( let i = 0; i < segments; i++ ) {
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

/** Dots along an open polyline. */
export function dottedLine(g, pts, radius, spacing, color, alpha = 1) {
  g.lineStyle(0).beginFill(color, alpha);
  let carry = 0;
  for ( let i = 2; i < pts.length; i += 2 ) {
    const x0 = pts[i - 2], y0 = pts[i - 1], x1 = pts[i], y1 = pts[i + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    if ( !len ) continue;
    let d = carry;
    for ( ; d <= len; d += spacing ) g.drawCircle(x0 + (((x1 - x0) * d) / len), y0 + (((y1 - y0) * d) / len), radius);
    carry = d - len;
  }
  g.endFill();
}

export function solidLine(g, pts) {
  g.moveTo(pts[0], pts[1]);
  for ( let i = 2; i < pts.length; i += 2 ) g.lineTo(pts[i], pts[i + 1]);
}

export function circlePoints(cx, cy, r, segments = 72) {
  const pts = [];
  for ( let i = 0; i < segments; i++ ) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(cx + (Math.cos(a) * r), cy + (Math.sin(a) * r));
  }
  return pts;
}

/** Smooth an open polyline through its control points (Catmull-Rom). */
function smoothPath(pts, samples = 12) {
  const n = pts.length / 2;
  if ( n < 3 ) return [...pts];
  const P = i => {
    const k = Math.max(0, Math.min(n - 1, i));
    return [pts[k * 2], pts[(k * 2) + 1]];
  };
  const out = [];
  for ( let i = 0; i < n - 1; i++ ) {
    const [x0, y0] = P(i - 1), [x1, y1] = P(i), [x2, y2] = P(i + 1), [x3, y3] = P(i + 2);
    for ( let s = 0; s < samples; s++ ) {
      const t = s / samples, t2 = t * t, t3 = t2 * t;
      out.push(
        0.5 * ((2 * x1) + ((-x0 + x2) * t) + (((2 * x0) - (5 * x1) + (4 * x2) - x3) * t2) + ((-x0 + (3 * x1) - (3 * x2) + x3) * t3)),
        0.5 * ((2 * y1) + ((-y0 + y2) * t) + (((2 * y0) - (5 * y1) + (4 * y2) - y3) * t2) + ((-y0 + (3 * y1) - (3 * y2) + y3) * t3))
      );
    }
  }
  out.push(pts.at(-2), pts.at(-1));
  return out;
}

/**
 * Hit area for lines: a point counts if it is within the tolerance of any segment,
 * or inside one of the extra rotated boxes (e.g. the route caption).
 * The tolerance never drops below `minScreenPx` screen pixels, so thin lines stay clickable when zoomed out.
 */
export class PolylineHitArea {
  constructor(points, tolerance, { minScreenPx = 10 } = {}) {
    this.points = points;
    this.baseTolerance = tolerance;
    this.minScreenPx = minScreenPx;
    /** @type {{x: number, y: number, angle: number, left: number, right: number, top: number, bottom: number}[]} */
    this.boxes = [];
  }

  get tolerance() {
    const scale = globalThis.canvas?.stage?.scale?.x || 1;
    return Math.max(this.baseTolerance, this.minScreenPx / scale);
  }

  /** Add a rotated box around (x, y), given as extents in the box's own frame. */
  addBox(box) {
    this.boxes.push(box);
    return this;
  }

  contains(x, y) {
    for ( const b of this.boxes ) {
      const cos = Math.cos(-b.angle), sin = Math.sin(-b.angle);
      const dx = x - b.x, dy = y - b.y;
      const lx = (dx * cos) - (dy * sin), ly = (dx * sin) + (dy * cos);
      if ( (lx >= b.left) && (lx <= b.right) && (ly >= b.top) && (ly <= b.bottom) ) return true;
    }
    const tol = this.tolerance;
    const p = this.points;
    for ( let i = 2; i < p.length; i += 2 ) {
      const x0 = p[i - 2], y0 = p[i - 1], dx = p[i] - x0, dy = p[i + 1] - y0;
      const len2 = (dx * dx) + (dy * dy);
      const f = len2 ? Math.max(0, Math.min(1, (((x - x0) * dx) + ((y - y0) * dy)) / len2)) : 0;
      if ( Math.hypot(x - (x0 + (f * dx)), y - (y0 + (f * dy))) <= tol ) return true;
    }
    return false;
  }
}

/* -------------------------------------------- */
/*  Text                                        */
/* -------------------------------------------- */

function makeTextStyle(size, color, { italic = false, font = "", stroke = true, letterSpacing = 0 } = {}) {
  const style = CONFIG.canvasTextStyle.clone();
  style.fontSize = size;
  style.fill = colorToInt(color);
  if ( font ) style.fontFamily = font;
  style.stroke = 0x111111;
  style.strokeThickness = stroke ? Math.max(2, Math.round(size / 7)) : 0;
  if ( !stroke ) style.dropShadow = false;
  style.align = "center";
  style.wordWrap = false;
  style.letterSpacing = letterSpacing;
  if ( italic ) style.fontStyle = "italic";
  return style;
}

export function makeText(text, size, color, options = {}) {
  return new compat.PreciseText(text, makeTextStyle(size, color, options));
}

/**
 * A name label below a pin or in an area, optionally on a parchment banner.
 * @returns {PIXI.Container} centered horizontally at 0, top at 0 (anchorY 0) or centered (anchorY 0.5)
 */
export function makeNameLabel(text, m, { italic = false, anchorY = 0 } = {}) {
  const banner = m.labelStyle === "banner";
  const c = new PIXI.Container();
  const label = makeText(text, m.fontSize, banner ? "#2b2015" : m.textColor, { italic, font: m.font, stroke: !banner });
  label.anchor.set(0.5, 0.5);
  if ( banner ) {
    const padX = m.fontSize * 0.6, padY = m.fontSize * 0.22;
    const w = label.width + (padX * 2), h = label.height + (padY * 2);
    const tail = h * 0.45;
    const g = c.addChild(new PIXI.Graphics());
    const fill = 0xF1E2BC, edge = 0x5A4127;
    // Ribbon tails
    g.lineStyle(Math.max(1, h * 0.05), edge, 1).beginFill(0xD9C595, 1);
    g.drawPolygon([-w / 2, (-h / 2) + (h * 0.25), (-w / 2) - tail, (-h / 2) + (h * 0.25), (-w / 2) - (tail * 0.6), h * 0.38, (-w / 2) - tail, (h / 2) + (h * 0.25), -w / 2, (h / 2) + (h * 0.25)]);
    g.drawPolygon([w / 2, (-h / 2) + (h * 0.25), (w / 2) + tail, (-h / 2) + (h * 0.25), (w / 2) + (tail * 0.6), h * 0.38, (w / 2) + tail, (h / 2) + (h * 0.25), w / 2, (h / 2) + (h * 0.25)]);
    g.endFill();
    // Main band
    g.lineStyle(Math.max(1, h * 0.06), edge, 1).beginFill(fill, 1).drawRect(-w / 2, -h / 2, w, h).endFill();
    // Accent color stripe
    g.lineStyle(0).beginFill(colorToInt(m.color), 1).drawRect(-w / 2, (h / 2) - (h * 0.1), w, h * 0.1).endFill();
  }
  c.addChild(label);
  if ( anchorY === 0 ) c.pivot.y = -c.height / 2;
  return c;
}

/**
 * Text that follows a smoothed path, character by character, always reading left to right.
 * @returns {PIXI.Container}
 */
export function makeCurvedText(text, controlPoints, m, { italic = false } = {}) {
  let path = smoothPath(controlPoints);
  if ( path.at(-2) < path[0] ) {
    const reversed = [];
    for ( let i = path.length - 2; i >= 0; i -= 2 ) reversed.push(path[i], path[i + 1]);
    path = reversed;
  }
  const style = makeTextStyle(m.fontSize, m.textColor, { italic, font: m.font });
  const spacing = Number(m.letterSpacing) || 0;
  const chars = [...text];
  const widths = chars.map(ch => PIXI.TextMetrics.measureText(ch === " " ? " " : ch, style).width + spacing);
  const total = widths.reduce((a, b) => a + b, 0) - spacing;

  // Arc length lookup
  const cum = [0];
  for ( let i = 2; i < path.length; i += 2 ) cum.push(cum.at(-1) + Math.hypot(path[i] - path[i - 2], path[i + 1] - path[i - 1]));
  const length = cum.at(-1);
  const at = d => {
    d = Math.max(0, Math.min(length, d));
    let i = 1;
    while ( (i < cum.length - 1) && (cum[i] < d) ) i++;
    const seg = cum[i] - cum[i - 1] || 1;
    const f = (d - cum[i - 1]) / seg;
    const x0 = path[(i - 1) * 2], y0 = path[((i - 1) * 2) + 1], x1 = path[i * 2], y1 = path[(i * 2) + 1];
    return { x: x0 + ((x1 - x0) * f), y: y0 + ((y1 - y0) * f), angle: Math.atan2(y1 - y0, x1 - x0) };
  };

  const c = new PIXI.Container();
  let d = (length - total) / 2;
  chars.forEach((ch, i) => {
    const w = widths[i];
    if ( ch.trim() ) {
      const p = at(d + ((w - spacing) / 2));
      const glyph = c.addChild(new compat.PreciseText(ch, style));
      glyph.anchor.set(0.5, 0.5);
      glyph.position.set(p.x, p.y);
      glyph.rotation = p.angle;
    }
    d += w;
  });
  return c;
}

/* -------------------------------------------- */
/*  Font Awesome glyphs on the canvas           */
/* -------------------------------------------- */

const glyphCache = new Map();

/** Resolve a Font Awesome class string to its character and font, using the loaded stylesheet. */
/**
 * The icon character from a computed `content` value. Newer Font Awesome versions add alt text
 * for screen readers (`"\f0fc" / ""`), so only the first quoted string counts.
 */
function glyphChar(raw) {
  if ( !raw || (raw === "none") || (raw === "normal") ) return null;
  const quoted = raw.match(/^(["'])((?:\\.|(?!\1).)*)\1/);
  const text = (quoted ? quoted[2] : raw.split(" /")[0])
    .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
  return text.trim() ? text : null;
}

function resolveGlyph(cls) {
  if ( glyphCache.has(cls) ) return glyphCache.get(cls);
  const el = document.createElement("i");
  el.className = cls;
  el.style.position = "absolute";
  el.style.visibility = "hidden";
  document.body.append(el);
  const before = getComputedStyle(el, "::before");
  const content = glyphChar(before.content);
  const result = content
    ? { char: content, family: before.fontFamily || getComputedStyle(el).fontFamily, weight: before.fontWeight || "900" }
    : null;
  el.remove();
  glyphCache.set(cls, result);
  return result;
}

export function makeGlyph(cls, size, color = "#ffffff", { stroke = false } = {}) {
  const glyph = resolveGlyph(cls) ?? resolveGlyph("fa-solid fa-location-dot");
  if ( !glyph ) return null;
  const style = new PIXI.TextStyle({
    fontFamily: glyph.family,
    fontWeight: glyph.weight,
    fontSize: size,
    fill: colorToInt(color),
    stroke: 0x111111,
    strokeThickness: stroke ? Math.max(2, size / 8) : 0,
    padding: size * 0.2
  });
  const text = new compat.PreciseText(glyph.char, style);
  text.anchor.set(0.5);
  return text;
}

/* -------------------------------------------- */
/*  Pin shapes                                  */
/* -------------------------------------------- */

/**
 * Geometry of a pin shape with radius r. The marker position is the origin.
 * "pin" is a classic map pin: the origin is its tip, the icon sits above.
 * @returns {{center: {x: number, y: number}, bottom: number, hit: PIXI.Polygon|PIXI.Circle}}
 */
export function drawPinShape(g, shape, r, fill, { line = 0xFFFFFF, lineAlpha = 1, fillAlpha = 1 } = {}) {
  const lw = Math.max(2, r * 0.12);
  const begin = () => g.lineStyle(lw, line, lineAlpha).beginFill(fill, fillAlpha);
  switch ( shape ) {
    case "none":
      return { center: { x: 0, y: 0 }, bottom: r * 0.7, hit: new PIXI.Circle(0, 0, r) };
    case "square":
      begin().drawRoundedRect(-r, -r, r * 2, r * 2, r * 0.3).endFill();
      return { center: { x: 0, y: 0 }, bottom: r, hit: new PIXI.Rectangle(-r, -r, r * 2, r * 2) };
    case "diamond": {
      const s = r * 1.25;
      const poly = [0, -s, s, 0, 0, s, -s, 0];
      begin().drawPolygon(poly).endFill();
      return { center: { x: 0, y: 0 }, bottom: s, hit: new PIXI.Polygon(poly) };
    }
    case "shield": {
      const poly = [];
      const top = -r * 1.05;
      poly.push(-r, top, r, top, r, -r * 0.1);
      for ( let i = 1; i <= 12; i++ ) {
        const tt = i / 12;
        poly.push(r * (1 - tt) * (1 - (tt * 0.15)), (-r * 0.1) + ((r * 1.35) * Math.sin((tt * Math.PI) / 2)));
      }
      for ( let i = 11; i >= 1; i-- ) {
        const tt = i / 12;
        poly.push(-r * (1 - tt) * (1 - (tt * 0.15)), (-r * 0.1) + ((r * 1.35) * Math.sin((tt * Math.PI) / 2)));
      }
      poly.push(-r, -r * 0.1);
      begin().drawPolygon(poly).endFill();
      return { center: { x: 0, y: -r * 0.12 }, bottom: r * 1.25, hit: new PIXI.Polygon(poly) };
    }
    case "pin": {
      const cy = -r * 1.55;
      const phi = Math.acos(r / Math.abs(cy));
      const poly = [];
      const a0 = (Math.PI / 2) + phi, a1 = (Math.PI / 2) - phi + (Math.PI * 2);
      for ( let i = 0; i <= 40; i++ ) {
        const a = a0 + (((a1 - a0) * i) / 40);
        poly.push(Math.cos(a) * r, cy + (Math.sin(a) * r));
      }
      poly.push(0, 0);
      begin().drawPolygon(poly).endFill();
      return { center: { x: 0, y: cy }, bottom: r * 0.15, hit: new PIXI.Polygon(poly) };
    }
    default:
      begin().drawCircle(0, 0, r).endFill();
      return { center: { x: 0, y: 0 }, bottom: r, hit: new PIXI.Circle(0, 0, r) };
  }
}

/** Small round badge with a glyph, e.g. "!" for open quests. */
export function makeBadge(type, r) {
  const def = BADGES[type];
  if ( !def ) return null;
  const c = new PIXI.Container();
  const br = Math.max(7, r * 0.42);
  const g = c.addChild(new PIXI.Graphics());
  g.lineStyle(Math.max(1.5, br * 0.2), 0xFFFFFF, 1).beginFill(def.color, 1).drawCircle(0, 0, br).endFill();
  const glyph = makeGlyph(def.glyph, br * 1.1);
  if ( glyph ) c.addChild(glyph);
  return c;
}

export function drawVisitedBadge(g, x, y, r) {
  const br = Math.max(6, r * 0.4);
  g.lineStyle(Math.max(1.5, br * 0.22), 0xFFFFFF, 1).beginFill(0x2e9d57, 1).drawCircle(x, y, br).endFill();
  g.lineStyle(Math.max(1.5, br * 0.28), 0xFFFFFF, 1)
    .moveTo(x - (br * 0.45), y + (br * 0.02))
    .lineTo(x - (br * 0.1), y + (br * 0.38))
    .lineTo(x + (br * 0.48), y - (br * 0.35));
}

/* -------------------------------------------- */
/*  Area styles                                 */
/* -------------------------------------------- */

/**
 * Draw an area polygon in one of the cartographic styles into container `c`.
 * - solid: fill + outline
 * - territory: soft inner glow along the border, like a hand-coloured political map
 * - hatched: diagonal hatching + outline
 * - dashed: light fill + dashed border
 */
export function drawArea(c, points, m, { rumor = false } = {}) {
  const color = colorToInt(m.color);
  const alpha = (m.fillAlpha ?? 0.2) * (rumor ? 0.35 : 1);
  const lw = Math.max(2, m.fontSize / 8);
  const style = rumor ? "dashed" : (m.areaStyle ?? "solid");
  const dash = Math.max(6, m.fontSize * 0.6);

  const masked = () => {
    const mask = c.addChild(new PIXI.Graphics());
    mask.beginFill(0xFFFFFF, 1).drawPolygon(points).endFill();
    const g = c.addChild(new PIXI.Graphics());
    g.mask = mask;
    return g;
  };

  switch ( style ) {
    case "territory": {
      const base = c.addChild(new PIXI.Graphics());
      base.beginFill(color, alpha * 0.5).drawPolygon(points).endFill();
      const glow = masked();
      const width = Math.max(lw * 10, (canvas.grid?.size ?? 100) * 0.6);
      for ( const [f, a] of [[1, 0.12], [0.66, 0.16], [0.36, 0.24], [0.14, 0.4]] ) {
        glow.lineStyle(width * f, color, Math.min(1, a * (alpha / 0.2))).drawPolygon(points);
      }
      const edge = c.addChild(new PIXI.Graphics());
      edge.lineStyle(lw, color, 0.95).drawPolygon(points);
      break;
    }
    case "hatched": {
      const base = c.addChild(new PIXI.Graphics());
      base.beginFill(color, alpha * 0.4).drawPolygon(points).endFill();
      const hatch = masked();
      const xs = points.filter((_, i) => i % 2 === 0), ys = points.filter((_, i) => i % 2 === 1);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      const step = Math.max(8, m.fontSize * 0.7);
      hatch.lineStyle(Math.max(1.5, lw * 0.6), color, Math.min(1, 0.35 + alpha));
      for ( let x = minX - (maxY - minY); x < maxX; x += step ) hatch.moveTo(x, maxY).lineTo(x + (maxY - minY), minY);
      const edge = c.addChild(new PIXI.Graphics());
      edge.lineStyle(lw, color, 0.95).drawPolygon(points);
      break;
    }
    case "dashed": {
      const g = c.addChild(new PIXI.Graphics());
      g.beginFill(color, alpha * 0.6).drawPolygon(points).endFill();
      g.lineStyle(lw, color, rumor ? 0.7 : 0.95);
      dashedLine(g, points, dash, dash * 0.8);
      break;
    }
    default: {
      const g = c.addChild(new PIXI.Graphics());
      g.lineStyle(lw, color, 0.9).beginFill(color, alpha).drawPolygon(points).endFill();
    }
  }
}

/* -------------------------------------------- */
/*  Clouds over unknown areas                   */
/* -------------------------------------------- */

const PUFF_VARIANTS = 6;
let puffTextures = null;

/**
 * Cloud flake textures, generated once (a few shape variants).
 * @param {number} [variant]  Which of the shapes (wraps around)
 */
function getPuffTexture(variant = 0) {
  if ( !puffTextures || puffTextures[0].baseTexture?.destroyed ) {
    puffTextures = Array.from({ length: PUFF_VARIANTS }, (_, i) => makePuffTexture(i));
  }
  return puffTextures[Math.abs(Math.floor(variant)) % PUFF_VARIANTS];
}

function makePuffTexture(index) {
  // Soft flakes: a few overlapping, evenly bright blobs with a slightly irregular outline.
  // No lit rim, so thousands of them never read as bubbles; light and shade come from the
  // cloud noise underneath and the flakes' tint.
  const rnd = seededRandom(`atlas-flake-${index}`);
  const size = 128, c = size / 2;
  const cnv = document.createElement("canvas");
  cnv.width = cnv.height = size;
  const ctx = cnv.getContext("2d");
  const blobs = 4 + Math.floor(rnd() * 3);
  for ( let i = 0; i < blobs; i++ ) {
    const angle = rnd() * Math.PI * 2;
    const dist = rnd() * size * 0.15;
    const x = c + (Math.cos(angle) * dist), y = c + (Math.sin(angle) * dist * 0.8);
    const r = size * (0.24 + (rnd() * 0.12));
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, "rgba(255,255,255,0.6)");
    g.addColorStop(0.5, "rgba(255,255,255,0.34)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  return PIXI.Texture.from(cnv);
}

/** Brightest and darkest cloud color. */
/** Neutral cloud colors (brightest top, darkest valley, opaque base), used without a map image. */
const NEUTRAL_PALETTE = { light: [255, 255, 255], dark: [146, 156, 176], base: [218, 222, 229] };
let palette = NEUTRAL_PALETTE;

const toInt = rgb => (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
const mixRGB = (a, b, f) => a.map((v, i) => Math.round(v + ((b[i] - v) * f)));

/** Opaque base color below the cloud puffs. */
function cloudBaseColor() {
  return toInt(palette.base);
}


/**
 * Tune the cloud colors to a map's overall color, so clouds sit in the picture instead of
 * looking like cotton on it: lights get a touch of the map's warmth, valleys turn a cooler,
 * deeper grey that still carries the map's hue.
 * @param {number[]|null} mapRGB  Average color of the map, or null for neutral clouds
 */
export function setCloudPalette(mapRGB) {
  noise = null; // regenerated in the new colors
  if ( !mapRGB ) {
    palette = NEUTRAL_PALETTE;
    return;
  }
  // Only the hue of the map matters, not how dark it is: lift it to a light tone first
  const max = Math.max(...mapRGB, 1);
  const hue = mapRGB.map(v => Math.round(200 + ((v / max) * 55)));
  const light = mixRGB([255, 254, 250], hue, 0.12);
  const dark = mixRGB([146, 156, 176], mixRGB(hue, [70, 80, 100], 0.55), 0.3);
  palette = { light, dark, base: mixRGB(light, dark, 0.3) };
}

/**
 * Average color of the scene's map image (a 16×16 downscale), or null without an image.
 * @returns {number[]|null}
 */
export function sampleMapColor() {
  const bg = canvas.primary?.background;
  const renderer = canvas.app?.renderer;
  if ( !bg?.texture || (bg.texture === PIXI.Texture.EMPTY) || (bg.texture.valid === false) || !renderer?.extract ) return null;
  const size = 16;
  const sprite = new PIXI.Sprite(bg.texture);
  sprite.width = sprite.height = size;
  const rt = PIXI.RenderTexture.create({ width: size, height: size });
  try {
    renderer.render(sprite, { renderTexture: rt, clear: true });
    const px = renderer.extract.pixels(rt);
    let r = 0, g = 0, b = 0, a = 0;
    for ( let i = 0; i < px.length; i += 4 ) {
      r += px[i]; g += px[i + 1]; b += px[i + 2]; a += px[i + 3];
    }
    if ( !a ) return null;
    // Pixels are premultiplied: divide by the summed alpha
    return [r, g, b].map(v => Math.min(255, Math.round((v * 255) / a)));
  }
  catch(err) {
    console.warn("atlas-markers | Could not sample the map color", err);
    return null;
  }
  finally {
    sprite.destroy();
    rt.destroy(true);
  }
}

/**
 * Shadow the clouds cast on the map: light from the upper left, so clouds seem to float.
 * Offset in grid squares; the shadow's opacity follows the cover's base.
 */
export const CLOUD_CAST = { color: 0x1C2431, alpha: 0.36, x: 0.55, y: 0.75, blur: 0.45 };

/**
 * Draw something once into a soft (blurred) texture and return a sprite showing it in place.
 * Much cheaper than a live blur filter, which would run again on every frame.
 * The texture is freed together with the sprite.
 * @param {PIXI.DisplayObject} display  In scene coordinates; consumed
 * @param {{x: number, y: number, width: number, height: number}} bounds  Area it covers
 * @param {number} blur  Blur strength in scene pixels
 * @returns {{sprite: PIXI.Sprite, box: object, k: number}}
 */
export function bakeSoft(display, bounds, blur, maxSize = 512) {
  const pad = blur * 3;
  const box = { x: bounds.x - pad, y: bounds.y - pad, width: bounds.width + (pad * 2), height: bounds.height + (pad * 2) };
  const k = Math.min(1, maxSize / Math.max(box.width, box.height, 1));
  const rt = PIXI.RenderTexture.create({ width: Math.max(1, Math.ceil(box.width * k)), height: Math.max(1, Math.ceil(box.height * k)) });
  const stage = new PIXI.Container();
  stage.scale.set(k);
  stage.position.set(-box.x * k, -box.y * k);
  stage.addChild(display);
  const filter = makeBlur(blur * k);
  if ( filter ) display.filters = [filter];
  canvas.app.renderer.render(stage, { renderTexture: rt, clear: true });
  stage.destroy({ children: true });
  const sprite = new PIXI.Sprite(rt);
  sprite.position.set(box.x, box.y);
  sprite.scale.set(1 / k);
  sprite.once?.("destroyed", () => rt.destroy(true));
  return { sprite, box, k };
}

/** Blur filter in either PIXI namespace, sized in scene pixels. */
export function makeBlur(strength) {
  const BlurFilter = PIXI.BlurFilter ?? PIXI.filters?.BlurFilter;
  if ( !BlurFilter ) return null;
  const blur = new BlurFilter(strength, 3);
  blur.resolution = canvas.app?.renderer?.resolution ?? 1;
  return blur;
}

/* -------------------------------------------- */
/*  Cloud noise                                 */
/* -------------------------------------------- */

const NOISE_SIZE = 256;
/** One noise tile spans this many grid squares. */
const NOISE_TILE = 14;
let noise = null;

/**
 * Tileable cloud texture: several octaves of smooth noise, lit from the upper left (bright
 * billow tops, shaded lower-right slopes), in the cloud palette. Generated once per palette.
 * Fills the inside of every cloud cover, so it reads as one cloud deck instead of single puffs.
 * @returns {{texture: PIXI.Texture, field: Float32Array}}
 */
export function getCloudNoise() {
  if ( noise && !noise.texture.baseTexture?.destroyed ) return noise;
  const size = NOISE_SIZE;
  const rnd = seededRandom("atlas-cloud-noise");
  const octaves = [[3, 0.55], [6, 0.28], [12, 0.12], [24, 0.05]];
  const lattices = octaves.map(([n]) => Float32Array.from({ length: n * n }, () => rnd()));
  const smooth = t => t * t * (3 - (2 * t));
  const height = new Float32Array(size * size);
  for ( let y = 0; y < size; y++ ) {
    for ( let x = 0; x < size; x++ ) {
      let v = 0;
      octaves.forEach(([n, amp], o) => {
        const L = lattices[o];
        const fx = (x / size) * n, fy = (y / size) * n;
        const x0 = Math.floor(fx), y0 = Math.floor(fy);
        const tx = smooth(fx - x0), ty = smooth(fy - y0);
        const at = (i, j) => L[((((j % n) + n) % n) * n) + (((i % n) + n) % n)];
        const a = at(x0, y0) + ((at(x0 + 1, y0) - at(x0, y0)) * tx);
        const b = at(x0, y0 + 1) + ((at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx);
        v += (a + ((b - a) * ty)) * amp;
      });
      height[(y * size) + x] = v;
    }
  }
  const h = (x, y) => height[((((y % size) + size) % size) * size) + (((x % size) + size) % size)];
  const field = new Float32Array(size * size);
  const cnv = document.createElement("canvas");
  cnv.width = cnv.height = size;
  const ctx = cnv.getContext("2d");
  const img = ctx.createImageData(size, size);
  for ( let y = 0; y < size; y++ ) {
    for ( let x = 0; x < size; x++ ) {
      const v = h(x, y);
      const slope = v - h(x + 4, y + 4); // facing the light in the upper left
      const b = Math.pow(Math.max(0, Math.min(1, 0.52 + ((v - 0.5) * 1.5) + (slope * 4))), 0.85);
      const i = (y * size) + x;
      field[i] = b;
      for ( let k = 0; k < 3; k++ ) img.data[(i * 4) + k] = palette.dark[k] + ((palette.light[k] - palette.dark[k]) * b);
      img.data[(i * 4) + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const texture = PIXI.Texture.from(cnv);
  if ( PIXI.WRAP_MODES ) texture.baseTexture.wrapMode = PIXI.WRAP_MODES.REPEAT;
  noise = { texture, field };
  return noise;
}

/** Scale of the noise texture in a scene with this grid size. */
export function cloudNoiseScale(grid = 100) {
  return (grid * NOISE_TILE) / NOISE_SIZE;
}

/** Brightness of the cloud noise at a scene point (0 = shaded valley, 1 = lit top). */
function cloudNoiseAt(x, y, grid = 100) {
  const { field } = getCloudNoise();
  const tile = grid * NOISE_TILE;
  const px = Math.floor((((x / tile) % 1) + 1) % 1 * NOISE_SIZE);
  const py = Math.floor((((y / tile) % 1) + 1) % 1 * NOISE_SIZE);
  return field[(py * NOISE_SIZE) + px];
}

/**
 * A polygon filled with the cloud noise, aligned to the scene (so neighbouring covers match).
 * @param {PIXI.Graphics} g
 */
export function fillWithCloudNoise(g, points, grid = 100, offset = null) {
  const scale = cloudNoiseScale(grid);
  const matrix = new PIXI.Matrix().scale(scale, scale);
  if ( offset ) matrix.translate(offset.x, offset.y); // wind drift
  if ( typeof g.beginTextureFill === "function" ) g.beginTextureFill({ texture: getCloudNoise().texture, matrix });
  else g.beginFill(cloudBaseColor(), 1);
  return g.drawPolygon(points).endFill();
}

/**
 * Shape and color of one cloud puff: a random shape, colored by the brightness field at its
 * place plus a little randomness.
 */
export function puffLook(p, grid = 100) {
  const variant = Math.floor((p.rnd * 9973) % PUFF_VARIANTS);
  return { texture: getPuffTexture(variant), tint: cloudTintAt(p.x, p.y, grid, p.rnd), alpha: 0.8 };
}

/**
 * Cloud color at a point: the cloud noise's brightness there (plus a little per-puff variety)
 * between the palette's darkest and lightest color. Drifting clouds sample it at a moving point.
 */
export function cloudTintAt(x, y, grid = 100, rnd = 0.5) {
  const jitter = (((rnd * 7919) % 1) - 0.5) * 0.2;
  const shade = Math.max(0, Math.min(1, cloudNoiseAt(x, y, grid) + jitter));
  const mix = i => Math.round(palette.dark[i] + ((palette.light[i] - palette.dark[i]) * shade));
  return (mix(0) << 16) | (mix(1) << 8) | mix(2);
}

let brushTexture = null;

/** Round brush with a solid core and a soft edge, used to paint the fog mask. */
export function getBrushTexture() {
  if ( brushTexture && !brushTexture.baseTexture?.destroyed ) return brushTexture;
  const size = 128;
  const cnv = document.createElement("canvas");
  cnv.width = cnv.height = size;
  const ctx = cnv.getContext("2d");
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.55, "rgba(255,255,255,1)");
  g.addColorStop(0.8, "rgba(255,255,255,0.45)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  brushTexture = PIXI.Texture.from(cnv);
  return brushTexture;
}

/** Small deterministic random generator, so every client and every redraw gets the same clouds. */
function seededRandom(seedText) {
  let h = 1779033703 ^ String(seedText).length;
  for ( const ch of String(seedText) ) {
    h = Math.imul(h ^ ch.charCodeAt(0), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let r = Math.imul(a ^ (a >>> 15), 1 | a);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function polygonArea(points) {
  let a = 0;
  const n = points.length / 2;
  for ( let i = 0; i < n; i++ ) {
    const j = (i + 1) % n;
    a += (points[i * 2] * points[(j * 2) + 1]) - (points[j * 2] * points[(i * 2) + 1]);
  }
  return Math.abs(a / 2);
}

/**
 * Where the puffs of a cloud cover go: a jittered grid inside the polygon plus a ring of
 * puffs along the edges, which soften the border. Pure geometry, no PIXI objects.
 * @returns {{radius: number, puffs: {x: number, y: number, size: number, rot: number, stretch: number, phase: number, rnd: number}[]}}
 */
export function cloudLayout(points, { grid = 100, seed = "", maxPuffs = 320, radius: fixedRadius, spacing: spacingFactor = 0.62 } = {}) {
  const rnd = seededRandom(seed);
  const xs = points.filter((_, i) => i % 2 === 0), ys = points.filter((_, i) => i % 2 === 1);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const w = maxX - minX, h = maxY - minY;
  let radius = fixedRadius ?? Math.min(grid * 5, Math.max(grid * 0.8, Math.sqrt(polygonArea(points)) / 5));
  let spacing = radius * spacingFactor;
  while ( ((w / spacing) * (h / spacing)) > maxPuffs * 0.75 ) {
    spacing *= 1.15;
    radius *= 1.15;
  }
  const puff = (x, y, scale = 1) => ({
    x, y,
    size: radius * 2 * scale * (0.9 + (rnd() * 0.5)),
    rot: rnd() * Math.PI * 2,
    stretch: 1 + (rnd() * 0.35),
    phase: rnd() * Math.PI * 2,
    rnd: rnd()
  });

  const puffs = [];
  let row = 0;
  for ( let y = minY; y <= maxY + (spacing / 2); y += spacing * 0.87, row++ ) {
    for ( let x = minX + ((row % 2) * spacing / 2); x <= maxX + (spacing / 2); x += spacing ) {
      const px = x + ((rnd() - 0.5) * spacing * 0.5), py = y + ((rnd() - 0.5) * spacing * 0.5);
      if ( pointInPolygon(px, py, points) ) puffs.push(puff(px, py));
    }
  }
  // Edge ring: smaller puffs centered on the border
  const n = points.length / 2;
  for ( let i = 0; i < n; i++ ) {
    const j = (i + 1) % n;
    const x0 = points[i * 2], y0 = points[(i * 2) + 1], x1 = points[j * 2], y1 = points[(j * 2) + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.round(len / (spacing * 0.7)));
    for ( let s = 0; s < steps; s++ ) {
      const f = s / steps;
      puffs.push(puff(x0 + ((x1 - x0) * f), y0 + ((y1 - y0) * f), 0.7));
    }
  }
  return { radius, puffs };
}


/**
 * Cloud cover over an area polygon.
 * @param {number[]} points
 * @param {number} level  1 = dense, 0.5 = thinned (rumor)
 * @returns {PIXI.Container} with `puffs`, `base`, `center`, `radius` for animation
 */
export function buildClouds(points, level, { grid = 100, seed = "", maxPuffs } = {}) {
  const c = new PIXI.Container();
  c.eventMode = "none";
  const { radius, puffs } = cloudLayout(points, { grid, seed, maxPuffs });
  const cx = points.filter((_, i) => i % 2 === 0), cy = points.filter((_, i) => i % 2 === 1);
  const center = { x: cx.reduce((a, b) => a + b, 0) / cx.length, y: cy.reduce((a, b) => a + b, 0) / cy.length };
  const wind = { x: 0.6, y: -0.15 };

  // Shadow on the map, offset towards the lower right (blurred once, not on every frame)
  const xs = points.filter((_, i) => i % 2 === 0), ys = points.filter((_, i) => i % 2 === 1);
  const bounds = { x: Math.min(...xs), y: Math.min(...ys) };
  bounds.width = Math.max(...xs) - bounds.x;
  bounds.height = Math.max(...ys) - bounds.y;
  const shape = new PIXI.Graphics();
  shape.beginFill(0xFFFFFF, 1).drawPolygon(points).endFill();
  const shadow = c.addChild(bakeSoft(shape, bounds, grid * CLOUD_CAST.blur).sprite);
  shadow.tint = CLOUD_CAST.color;
  // Where it lies without offset; the light (time of day) decides the offset
  shadow.atlasBase = { x: shadow.position.x, y: shadow.position.y };
  shadow.position.x += grid * CLOUD_CAST.x;
  shadow.position.y += grid * CLOUD_CAST.y;

  // Opaque base so nothing shows through between the puffs
  const base = c.addChild(new PIXI.Graphics());
  fillWithCloudNoise(base, points, grid);

  const sprites = [];
  for ( const p of puffs ) {
    const look = puffLook(p, grid);
    const s = c.addChild(new PIXI.Sprite(look.texture));
    s.anchor.set(0.5);
    s.width = p.size * p.stretch;
    s.height = p.size;
    s.rotation = p.rot;
    s.tint = look.tint;
    s.home = { x: p.x, y: p.y };
    s.fullAlpha = look.alpha;
    s.fullScale = { x: s.scale.x, y: s.scale.y };
    s.phase = p.phase;
    s.rnd = p.rnd;
    s.cullable = true; // skipped by the renderer while off screen
    // Where this puff drifts when the cover disappears completely
    let dx = s.home.x - center.x, dy = s.home.y - center.y;
    const len = Math.hypot(dx, dy) || 1;
    const dist = radius * (2.5 + (p.rnd * 2.5));
    s.drift = { x: ((dx / len) + wind.x) * dist, y: ((dy / len) + wind.y) * dist };
    sprites.push(s);
  }
  c.puffs = sprites;
  c.base = base;
  c.points = points; // the deck texture is redrawn as it drifts
  c.shadow = shadow;
  c.radius = radius;
  c.center = center;
  setCloudLevel(c, level);
  return c;
}

/**
 * Put a cloud puff into the look of a cover level (1 = closed, 0.5 = thinned rumor, 0 = gone).
 * The look depends only on the level, so a rebuilt cover matches an animated one exactly.
 */
export function setPuffLevel(s, level) {
  const gone = 1 - level;
  s.rest = { x: s.home.x + (s.drift.x * gone), y: s.home.y + (s.drift.y * gone) };
  s.position.set(s.rest.x, s.rest.y);
  s.alpha = s.fullAlpha * level;
  const grow = 1 + (0.6 * gone);
  s.scale.set(s.fullScale.x * grow, s.fullScale.y * grow);
}

/** Put a whole cloud cover into the look of a level. */
function setCloudLevel(cover, level) {
  cover.level = level;
  cover.base.alpha = level;
  if ( cover.shadow ) cover.shadow.alpha = CLOUD_CAST.alpha * level;
  for ( const s of cover.puffs ) setPuffLevel(s, level);
}

/**
 * Make a whole container translucent as one picture. Plain `alpha` applies to every child on
 * its own, so many overlapping cloud puffs would add up to nearly solid again.
 * Uses an alpha filter only while translucent (players see clouds solid, without the filter).
 */
export function setGroupAlpha(container, alpha) {
  if ( !container || container.destroyed ) return;
  container.groupAlpha = alpha;
  if ( alpha >= 0.999 ) {
    if ( container.alphaFilter ) {
      container.filters = null;
      container.alphaFilter = null;
    }
    container.alpha = 1;
    return;
  }
  const AlphaFilter = PIXI.AlphaFilter ?? PIXI.filters?.AlphaFilter;
  if ( !AlphaFilter ) {
    container.alpha = alpha;
    return;
  }
  if ( !container.alphaFilter ) {
    container.alphaFilter = new AlphaFilter(alpha);
    container.alphaFilter.resolution = canvas.app.renderer.resolution; // stay sharp on HiDPI screens
    container.filters = [container.alphaFilter];
    // Filter the visible screen instead of measuring hundreds of puffs every frame
    container.filterArea = canvas.app.renderer.screen;
  }
  container.alpha = 1;
  container.alphaFilter.alpha = alpha;
}
