import { setting } from "./common.js";
import { CLOUD_CAST } from "./draw.js";

/*
 * Time of day from Foundry's own clock (game.time.worldTime): the color of the light on clouds
 * and peaks, and where their shadows fall. Without it, the light is neutral and shadows fall
 * to the lower right as before.
 */

/** Light color over the day: [hour, color]. Night blue, dawn peach, neutral day, orange dusk. */
const LIGHT_KEYS = [
  [0, 0x5C6889], [4.5, 0x66729A], [6, 0xF2C2AA], [7.5, 0xFFE8D4], [10, 0xFFFFFF],
  [15, 0xFFFFFF], [17.5, 0xFFE6CC], [19, 0xF2B898], [20.5, 0x7A84AC], [24, 0x5C6889]
];

const NEUTRAL = { tint: 0xFFFFFF, shadow: { x: CLOUD_CAST.x, y: CLOUD_CAST.y, alpha: 1 }, hour: null };

const lerp = (a, b, t) => a + ((b - a) * t);

function mixColor(a, b, t) {
  const ch = (c, s) => (c >> s) & 0xFF;
  return [16, 8, 0].reduce((out, s) => out | (Math.round(lerp(ch(a, s), ch(b, s), t)) << s), 0);
}

/** Multiply two colors (a tint over a tint). */
export function multiplyColor(a, b) {
  const ch = (c, s) => (c >> s) & 0xFF;
  return [16, 8, 0].reduce((out, s) => out | (Math.round((ch(a, s) * ch(b, s)) / 255) << s), 0);
}

/** Seconds per day of the world's calendar (Foundry v13+), else 24 hours. */
function secondsPerDay() {
  const days = game.time?.calendar?.days;
  const h = Number(days?.hoursPerDay) || 24, m = Number(days?.minutesPerHour) || 60, s = Number(days?.secondsPerMinute) || 60;
  return h * m * s;
}

/** Hour of the day (0–24, fractional) from Foundry's world time. */
export function dayHour() {
  const day = secondsPerDay();
  const t = ((Number(game.time?.worldTime) || 0) % day + day) % day;
  return (t / day) * 24;
}

/**
 * The current light: a tint for clouds and peaks, and the shadow offset (in grid squares) and
 * strength. Shadows point away from the sun: west in the morning, east in the evening, longer
 * when the sun is low, faint at night.
 */
export function currentLight() {
  if ( !setting("timeOfDay") ) return NEUTRAL;
  const hour = dayHour();
  let tint = LIGHT_KEYS[0][1];
  for ( let i = 1; i < LIGHT_KEYS.length; i++ ) {
    const [h1, c1] = LIGHT_KEYS[i], [h0, c0] = LIGHT_KEYS[i - 1];
    if ( hour <= h1 ) {
      tint = mixColor(c0, c1, (hour - h0) / (h1 - h0));
      break;
    }
  }
  // Sun path: rises at 6 in the east (right), highest at 12, sets at 18 in the west (left)
  const arc = (Math.PI * (hour - 6)) / 12;
  const elevation = Math.sin(arc);
  const day = Math.max(0, elevation);
  const length = 0.6 + (1.4 * (1 - day));
  const dir = elevation > 0 ? -Math.cos(arc) : 0.3;
  return {
    tint,
    hour,
    shadow: {
      x: dir * length,
      y: 0.55 * length,
      alpha: elevation > 0 ? 0.55 + (0.45 * Math.min(1, elevation * 2)) : 0.25
    }
  };
}
