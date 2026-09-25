import type { Metadata } from "next";
import { ServerCrash } from "lucide-react";
import { RunsBoard } from "@/components/runs/runs-board";
import { RUN_FILTERS, type RunFilter } from "@/components/runs/run-model";
import { EmptyState } from "@/components/ui/primitives";
import { getI18n } from "@/i18n/server";
import { api, safe } from "@/lib/api";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("runs:list.title") };
}

export default async function RunsPage({ searchParams }: { searchParams: Promise<{ status?: string; venture?: string }> }) {
  const [{ t }, sp] = await Promise.all([getI18n(), searchParams]);
  const [runs, ventures] = await Promise.all([safe(api.runs({ limit: 100 })), safe(api.products())]);
  if (!runs) {
    return <EmptyState className="mt-20" icon={<ServerCrash className="h-5 w-5" />} title={t("state.orchestratorDown")} hint={t("state.orchestratorDownHint")} />;
  }
  const filter = (RUN_FILTERS as string[]).includes(sp.status ?? "") ? (sp.status as RunFilter) : "all";
  const venture = ventures?.some((v) => v.id === sp.venture) ? sp.venture! : "";
  return <RunsBoard runs={runs} ventures={ventures ?? []} initialFilter={filter} initialVenture={venture} />;
}
