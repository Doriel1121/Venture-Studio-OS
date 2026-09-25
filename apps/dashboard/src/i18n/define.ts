/**
 * Declares one message namespace. English is the source of truth: every other locale must provide
 * exactly the same keys (enforced by the type), so a missing translation is a compile error.
 *
 * Interpolation: "Hello {name}". Plurals: provide `key_one` and `key_other` and pass `{ count }`.
 */
export function defineMessages<const T extends Record<string, string>>(m: {
  en: T;
  he: { [K in keyof T]: string };
  es: { [K in keyof T]: string };
}) {
  return m;
}
