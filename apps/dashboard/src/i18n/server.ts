import "server-only";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { ACCENT_COOKIE, DEFAULT_LOCALE, DENSITY_COOKIE, LOCALE_COOKIE, LOCALES, dirOf, isAccent, isDensity, isLocale, type Accent, type Density, type Locale } from "./config";
import { createFormatters, createTranslator } from "./translator";

/** Cookie first, then the browser's Accept-Language, then English. */
export const getLocale = cache(async (): Promise<Locale> => {
  const fromCookie = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(fromCookie)) return fromCookie;
  const accept = (await headers()).get("accept-language") ?? "";
  for (const part of accept.split(",")) {
    const tag = part.trim().slice(0, 2).toLowerCase();
    if ((LOCALES as readonly string[]).includes(tag)) return tag as Locale;
    if (tag === "iw") return "he";
  }
  return DEFAULT_LOCALE;
});

export const getAccent = cache(async (): Promise<Accent> => {
  const v = (await cookies()).get(ACCENT_COOKIE)?.value;
  return isAccent(v) ? v : "system";
});

export const getDensity = cache(async (): Promise<Density> => {
  const v = (await cookies()).get(DENSITY_COOKIE)?.value;
  return isDensity(v) ? v : "auto";
});

/** Server-component i18n: `const { t, f } = await getI18n()`. */
export const getI18n = cache(async () => {
  const locale = await getLocale();
  return { locale, dir: dirOf(locale), t: createTranslator(locale), f: createFormatters(locale) };
});
