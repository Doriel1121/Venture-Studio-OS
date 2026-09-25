import { ServerCrash } from "lucide-react";
import type { Metadata } from "next";
import { AgentsView } from "@/components/agents/agents-view";
import { EmptyState } from "@/components/ui/primitives";
import { getI18n } from "@/i18n/server";
import { api, safe } from "@/lib/api";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("nav.agents") };
}

export default async function AgentsPage() {
  const { t } = await getI18n();
  const [agents, stats] = await Promise.all([safe(api.agents()), safe(api.agentStats())]);
  if (!agents) {
    return <EmptyState className="mt-20" icon={<ServerCrash className="h-5 w-5" />} title={t("state.orchestratorDown")} hint={t("state.orchestratorDownHint")} />;
  }
  return <AgentsView agents={agents} stats={stats ?? []} />;
}
