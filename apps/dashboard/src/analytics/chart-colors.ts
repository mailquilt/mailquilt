import { Predicate } from "effect";

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/iu;

const CLASSIC_RGB_COLOR =
  /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/iu;

const MODERN_RGB_COLOR =
  /^rgba?\(\s*(?<r>\d{1,3})\s+(?<g>\d{1,3})\s+(?<b>\d{1,3})(?:\s*\/\s*(?<a>\d{1,3}%|0|1|0?\.\d+))?\s*\)$/iu;

let cachedColorCtx: CanvasRenderingContext2D | null | undefined;
const canvasColorCache = new Map<string, string | null>();

const clampByte = (value: number) =>
  Math.max(0, Math.min(255, Math.round(value)));

const hexByte = (value: number) =>
  clampByte(value).toString(16).padStart(2, "0");

const parseModernRgb = (value: string) => {
  const match = MODERN_RGB_COLOR.exec(value);

  if (match?.groups === undefined) {
    return null;
  }

  const r = clampByte(Number(match.groups.r));
  const g = clampByte(Number(match.groups.g));
  const b = clampByte(Number(match.groups.b));
  const rawAlpha = match.groups.a;

  if (rawAlpha === undefined) {
    return `rgb(${r}, ${g}, ${b})`;
  }

  const numericAlpha = rawAlpha.endsWith("%")
    ? Number(rawAlpha.slice(0, -1)) / 100
    : Number(rawAlpha);

  if (!Number.isFinite(numericAlpha)) {
    return null;
  }

  const clampedAlpha = Math.max(0, Math.min(1, numericAlpha));

  return `rgba(${r}, ${g}, ${b}, ${Number(clampedAlpha.toFixed(4))})`;
};

const getColorContext = () => {
  if (cachedColorCtx !== undefined) {
    return cachedColorCtx;
  }

  if (typeof document === "undefined") {
    cachedColorCtx = null;

    return null;
  }

  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    cachedColorCtx = Predicate.isFunction(canvas.getContext)
      ? canvas.getContext("2d", { willReadFrequently: true })
      : null;
  } catch {
    cachedColorCtx = null;
  }

  return cachedColorCtx;
};

const resolveWithCanvas = (color: string) => {
  const cached = canvasColorCache.get(color);

  if (cached !== undefined) {
    return cached;
  }

  const ctx = getColorContext();

  if (ctx === null) {
    return null;
  }

  let resolved: string | null = null;

  try {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "rgba(0, 0, 0, 0)";
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data;

    if (a === 255) {
      resolved = `#${hexByte(r)}${hexByte(g)}${hexByte(b)}`;
    } else if (a > 0) {
      resolved = `rgba(${r}, ${g}, ${b}, ${Number((a / 255).toFixed(3))})`;
    }
  } catch {
    resolved = null;
  }

  canvasColorCache.set(color, resolved);

  return resolved;
};

/**
 * Normalizes any CSS Color 4 token (such as `oklch(...)` or space-separated
 * `rgb(r g b / a)`) into a ZRender-compatible `#rrggbb` or comma-separated
 * `rgb()`/`rgba()` string so ECharts hover emphasis (`liftColor`) never fails
 * to parse the color and erase fills.
 */
export const toZRenderColor = (raw: string, fallback: string) => {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return fallback;
  }

  if (trimmed.toLowerCase() === "transparent") {
    return "rgba(0, 0, 0, 0)";
  }

  if (HEX_COLOR.test(trimmed) || CLASSIC_RGB_COLOR.test(trimmed)) {
    return trimmed;
  }

  const modernRgb = parseModernRgb(trimmed);

  if (modernRgb !== null) {
    return modernRgb;
  }

  return resolveWithCanvas(trimmed) ?? fallback;
};

/**
 * Reads a CSS custom property from `CSSStyleDeclaration` and normalizes it to
 * a ZRender-safe `#hex`/`rgb()`/`rgba()` color, falling back to `fallback`.
 */
export const readChartColorVar = (
  style: CSSStyleDeclaration | null,
  name: string,
  fallback: string
) => toZRenderColor(style?.getPropertyValue(name) ?? "", fallback);
