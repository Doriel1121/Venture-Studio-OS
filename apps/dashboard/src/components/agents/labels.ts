import type { MessageKey, Translate } from "@/i18n/translator";

const PROVIDERS: Record<string, string> = { anthropic: "Anthropic", openai: "OpenAI", xai: "xAI", gemini: "Gemini", cohere: "Cohere", ollama: "Ollama (local)" };

/** Brand names stay as-is; the simulation provider is translated. */
export function providerLabel(t: Translate, provider: string): string {
  if (provider === "mock") return t("agents:provider.mock");
  return PROVIDERS[provider] ?? provider;
}

export function effortLabel(t: Translate, effort: string): string {
  const key = `agents:effort.${effort}` as MessageKey;
  const v = t(key);
  return v === key ? effort : v;
}

/** Translated short label for a rubric criterion id, falling back to a humanized id. */
export function criterionLabel(t: Translate, id: string): string {
  const key = `agents:crit.${id}` as MessageKey;
  const v = t(key);
  if (v !== key) return v;
  const s = id.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}
