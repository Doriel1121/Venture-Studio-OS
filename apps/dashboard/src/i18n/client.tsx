"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { dirOf, type Locale } from "./config";
import { createFormatters, createTranslator, type Formatters, type Translate } from "./translator";

interface I18nValue {
  locale: Locale;
  dir: "ltr" | "rtl";
  t: Translate;
  f: Formatters;
}

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const value = useMemo(() => ({ locale, dir: dirOf(locale), t: createTranslator(locale), f: createFormatters(locale) }), [locale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** Client-component i18n: `const { t, f, dir } = useI18n()`. */
export function useI18n(): I18nValue {
  const v = useContext(I18nContext);
  if (!v) throw new Error("useI18n must be used inside <I18nProvider>");
  return v;
}
