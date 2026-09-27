import type { Metadata } from "next";
import { ServerCrash } from "lucide-react";
import { IntegrationsView } from "@/components/governance/integrations-view";
import type { IntegrationsResponse, KillSwitchState } from "@/components/governance/types";
import { EmptyState } from "@/components/ui/primitives";
import { getI18n } from "@/i18n/server";
import { api, orchestrator, safe } from "@/lib/api";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("nav.integrations") };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<{ venture?: string }> }) {
  const { t } = await getI18n();
  const sp = await searchParams;
  const productId = sp.venture && UUID.test(sp.venture) ? sp.venture : null;

  const [data, products, killSwitch] = await Promise.all([
    safe(orchestrator<IntegrationsResponse>(`/integrations${productId ? `?productId=${productId}` : ""}`)),
    safe(api.products()),
    safe(orchestrator<KillSwitchState>("/kill-switch")),
  ]);
  if (!data) {
    return <EmptyState className="mt-20" icon={<ServerCrash className="h-5 w-5" />} title={t("state.orchestratorDown")} hint={t("state.orchestratorDownHint")} />;
  }

  return <IntegrationsView data={data} productId={productId} ventures={(products ?? []).map((p) => ({ id: p.id, name: p.name }))} killSwitch={killSwitch} />;
}
