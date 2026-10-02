export const LOCALES = ["en", "he", "es"] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_COOKIE = "vsos-locale";
export const RTL_LOCALES: readonly Locale[] = ["he"];

export const LOCALE_META: Record<Locale, { label: string; native: string; intl: string }> = {
  en: { label: "English", native: "English", intl: "en-US" },
  he: { label: "Hebrew", native: "עברית", intl: "he-IL" },
  es: { label: "Spanish", native: "Español", intl: "es-ES" },
};

export const isLocale = (v: unknown): v is Locale => typeof v === "string" && (LOCALES as readonly string[]).includes(v);
export const dirOf = (l: Locale): "ltr" | "rtl" => (RTL_LOCALES.includes(l) ? "rtl" : "ltr");

/** Appearance preference (kept under the historical "accent" name): follow the OS, or pin light/dark. */
export const ACCENTS = ["system", "light", "dark"] as const;
export type Accent = (typeof ACCENTS)[number];
export const ACCENT_COOKIE = "vsos-accent";
export const isAccent = (v: unknown): v is Accent => typeof v === "string" && (ACCENTS as readonly string[]).includes(v);

/** Display size: the whole interface scaled (CSS zoom). "auto" = 90% on laptop-width screens, 100% on large ones. */
export const DENSITIES = ["auto", "100", "90", "80"] as const;
export type Density = (typeof DENSITIES)[number];
export const DENSITY_COOKIE = "vsos-density";
export const isDensity = (v: unknown): v is Density => typeof v === "string" && (DENSITIES as readonly string[]).includes(v);
