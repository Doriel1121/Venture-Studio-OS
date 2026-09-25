import { LOCALE_META, type Locale } from "./config";
import { NAMESPACES, type Namespaces } from "./messages";

type StripPlural<K extends string> = K extends `${infer B}_one` ? B : K extends `${infer B}_other` ? B : K;
type NsKeys<N extends keyof Namespaces> = StripPlural<keyof Namespaces[N]["en"] & string>;

/** Typed message key: bare for `common`, "ns:key" for feature namespaces. */
export type MessageKey = {
  [N in keyof Namespaces]: N extends "common" ? NsKeys<N> : `${N & string}:${NsKeys<N>}`;
}[keyof Namespaces];

export type Vars = Record<string, string | number>;
export type Translate = (key: MessageKey, vars?: Vars) => string;

function lookup(locale: Locale, ns: keyof Namespaces, key: string): string | undefined {
  const table = NAMESPACES[ns] as unknown as Record<Locale, Record<string, string>>;
  return table[locale]?.[key] ?? table.en?.[key];
}

export function createTranslator(locale: Locale): Translate {
  const plural = new Intl.PluralRules(LOCALE_META[locale].intl);
  return (key, vars) => {
    const [ns, k] = key.includes(":") ? (key.split(":", 2) as [keyof Namespaces, string]) : (["common", key] as const);
    let msg: string | undefined;
    if (vars && typeof vars.count === "number") {
      const form = plural.select(vars.count) === "one" ? "one" : "other";
      msg = lookup(locale, ns, `${k}_${form}`) ?? lookup(locale, ns, `${k}_other`);
    }
    msg ??= lookup(locale, ns, k);
    if (msg === undefined) return key;
    return vars ? msg.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? `{${name}}`)) : msg;
  };
}

/** Locale-aware formatting. Money is USD everywhere (the studio's accounting currency). */
export function createFormatters(locale: Locale) {
  const tag = LOCALE_META[locale].intl;
  const usd = new Intl.NumberFormat(tag, { style: "currency", currency: "USD", maximumFractionDigits: 2 });
  const usdCompact = new Intl.NumberFormat(tag, { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
  const usdPrecise = new Intl.NumberFormat(tag, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const num = new Intl.NumberFormat(tag, { maximumFractionDigits: 1 });
  const compact = new Intl.NumberFormat(tag, { notation: "compact", maximumFractionDigits: 1 });
  const pct = new Intl.NumberFormat(tag, { style: "percent", maximumFractionDigits: 0 });
  const rel = new Intl.RelativeTimeFormat(tag, { numeric: "auto", style: "short" });
  const date = new Intl.DateTimeFormat(tag, { month: "short", day: "numeric" });
  const dateTime = new Intl.DateTimeFormat(tag, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const time = new Intl.DateTimeFormat(tag, { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  return {
    locale,
    usd: (v: number) => (Math.abs(v) > 0 && Math.abs(v) < 1 ? usdPrecise.format(v) : usd.format(v)),
    usdCompact: (v: number) => (Math.abs(v) >= 10_000 ? usdCompact.format(v) : usd.format(v)),
    number: (v: number) => num.format(v),
    compact: (v: number) => compact.format(v),
    percent: (v: number) => pct.format(v),
    date: (d: string | Date) => date.format(new Date(d)),
    dateTime: (d: string | Date) => dateTime.format(new Date(d)),
    time: (d: string | Date) => time.format(new Date(d)),
    relative: (d: string | Date, now = Date.now()) => {
      const diff = (new Date(d).getTime() - now) / 1000;
      const abs = Math.abs(diff);
      if (abs < 45) return rel.format(0, "second");
      if (abs < 3600) return rel.format(Math.round(diff / 60), "minute");
      if (abs < 86_400) return rel.format(Math.round(diff / 3600), "hour");
      if (abs < 86_400 * 30) return rel.format(Math.round(diff / 86_400), "day");
      return date.format(new Date(d));
    },
  };
}
export type Formatters = ReturnType<typeof createFormatters>;
