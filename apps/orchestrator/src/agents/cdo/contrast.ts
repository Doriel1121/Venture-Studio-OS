/** WCAG 2.x relative luminance and contrast ratio, computed from '#RRGGBB' hex values. */

export const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function isHex(value: string): boolean {
  return HEX_RE.test(value);
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 0xff;
  const g = (n >> 8) & 0xff;
  const b = n & 0xff;
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Contrast ratio (1-21), rounded to 2 decimals. Returns null for invalid hex input. */
export function contrastRatio(fg: string, bg: string): number | null {
  if (!isHex(fg) || !isHex(bg)) return null;
  const a = relativeLuminance(fg);
  const b = relativeLuminance(bg);
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

export const CONTRAST_MINIMUM = { text_4_5: 4.5, large_text_3: 3, ui_3: 3, none: 0 } as const;
