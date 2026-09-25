import { ServerCrash } from "lucide-react";
import type { Metadata } from "next";
import { MemoryExplorer } from "@/components/memory/memory-explorer";
import { EmptyState } from "@/components/ui/primitives";
import { getI18n } from "@/i18n/server";
import { api, safe } from "@/lib/api";
import type { AgentRole, MemoryScope } from "@/lib/types";

const SCOPES: MemoryScope[] = ["studio", "product"];
const ROLES: AgentRole[] = ["researcher", "cpo", "cdo", "cto", "dev", "cmo", "critic"];

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("nav.memory") };
}

export default async function MemoryPage({ searchParams }: { searchParams: Promise<{ scope?: string; venture?: string; agent?: string; q?: string }> }) {
  const { t } = await getI18n();
  const sp = await searchParams;
  const scope = SCOPES.includes(sp.scope as MemoryScope) ? (sp.scope as MemoryScope) : undefined;
  const agent = ROLES.includes(sp.agent as AgentRole) ? (sp.agent as AgentRole) : undefined;
  const venture = sp.venture && /^[0-9a-f-]{36}$/i.test(sp.venture) ? sp.venture : undefined;
  const q = sp.q && sp.q.trim().length >= 2 ? sp.q.trim().slice(0, 500) : undefined;
  const semantic = !!(q && venture && agent);

  const [memories, all, products] = await Promise.all([
    safe(api.memories({ scope: semantic ? undefined : scope, productId: venture, agentRole: agent, q, limit: semantic ? 30 : 300 })),
    safe(api.memories({ limit: 500 })),
    safe(api.products()),
  ]);
  if (!memories || !all) {
    return <EmptyState className="mt-20" icon={<ServerCrash className="h-5 w-5" />} title={t("state.orchestratorDown")} hint={t("state.orchestratorDownHint")} />;
  }

  return (
    <MemoryExplorer
      memories={memories}
      all={all}
      products={(products ?? []).map((p) => ({ id: p.id, name: p.name }))}
      filters={{ scope: scope ?? "all", venture: venture ?? "", agent: agent ?? "", q: sp.q ?? "" }}
      semantic={semantic}
    />
  );
}
