import type { Metadata } from "next";
import { ServerCrash } from "lucide-react";
import { TrailView, type TrailTab } from "@/components/governance/trail-view";
import type { ActionRow, AutonomyResponse, ChangeRow, IncidentRow, KillSwitchState } from "@/components/governance/types";
import { EmptyState } from "@/components/ui/primitives";
import { getI18n } from "@/i18n/server";
import { api, orchestrator, safe } from "@/lib/api";
import { ACTION_STATUSES, INCIDENT_STATUSES } from "@vsos/shared";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("nav.trail") };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TABS: TrailTab[] = ["actions", "changes", "incidents"];

const qs = (p: Record<string, string | null | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v) s.set(k, v);
  const str = s.toString();
  return str ? `?${str}` : "";
};

export default async function TrailPage({ searchParams }: { searchParams: Promise<{ tab?: string; venture?: string; status?: string; tool?: string; istatus?: string }> }) {
  const { t } = await getI18n();
  const sp = await searchParams;
  const tab: TrailTab = TABS.includes(sp.tab as TrailTab) ? (sp.tab as TrailTab) : "actions";
  const productId = sp.venture && UUID.test(sp.venture) ? sp.venture : null;
  const status = (ACTION_STATUSES as readonly string[]).includes(sp.status ?? "") ? sp.status! : null;
  const tool = sp.tool && /^[a-z]+\.[a-z_]+$/.test(sp.tool) ? sp.tool : null;
  const istatus = (INCIDENT_STATUSES as readonly string[]).includes(sp.istatus ?? "") ? sp.istatus! : null;

  const [actions, changes, incidents, products, autonomy, killSwitch] = await Promise.all([
    safe(orchestrator<ActionRow[]>(`/actions${qs({ productId, status, toolId: tool, limit: "300" })}`)),
    safe(orchestrator<ChangeRow[]>(`/changes${qs({ productId, limit: "200" })}`)),
    safe(orchestrator<IncidentRow[]>(`/incidents${qs({ productId, status: istatus, limit: "200" })}`)),
    safe(api.products()),
    safe(orchestrator<AutonomyResponse>("/autonomy")),
    safe(orchestrator<KillSwitchState>("/kill-switch")),
  ]);
  if (!actions || !changes || !incidents) {
    return <EmptyState className="mt-20" icon={<ServerCrash className="h-5 w-5" />} title={t("state.orchestratorDown")} hint={t("state.orchestratorDownHint")} />;
  }

  return (
    <TrailView
      tab={tab}
      actions={actions}
      changes={changes}
      incidents={incidents}
      ventures={(products ?? []).map((p) => ({ id: p.id, name: p.name }))}
      tools={(autonomy?.tools ?? []).map((x) => ({ id: x.toolId, title: x.title }))}
      filters={{ venture: productId ?? "", status: status ?? "", tool: tool ?? "", istatus: istatus ?? "" }}
      killSwitch={killSwitch}
    />
  );
}
