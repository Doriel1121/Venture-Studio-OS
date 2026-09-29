import type { Metadata } from "next";
import { SettingsView } from "@/components/settings/settings-view";
import { getAccent, getI18n } from "@/i18n/server";
import { api, safe } from "@/lib/api";
import pkg from "../../../../package.json";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("nav.settings") };
}

export default async function SettingsPage() {
  const [{ locale }, accent, health, agents, models] = await Promise.all([getI18n(), getAccent(), safe(api.health()), safe(api.agents()), safe(api.systemModels())]);
  return <SettingsView locale={locale} accent={accent} health={health} agents={agents} models={models} version={pkg.version} />;
}
