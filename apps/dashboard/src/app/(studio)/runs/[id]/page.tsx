import type { Metadata } from "next";
import { SearchX, ServerCrash } from "lucide-react";
import { listAssets } from "@/components/media/assets-server";
import { MissionDetail } from "@/components/runs/mission-detail";
import { ButtonLink, EmptyState } from "@/components/ui/primitives";
import { getI18n } from "@/i18n/server";
import { ApiError, api, safe } from "@/lib/api";
import type { RunDetail } from "@/lib/types";

async function load(id: string): Promise<RunDetail | null | "missing"> {
  try {
    return await safe(api.run(id));
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) return "missing";
    throw err;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { t } = await getI18n();
  const run = await load((await params).id).catch(() => null);
  return { title: run && run !== "missing" ? run.goal : t("runs:detail.eyebrow") };
}

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { t } = await getI18n();
  const [run, agents, events, recordings] = await Promise.all([
    load(id),
    safe(api.agents()).catch(() => null),
    safe(api.events({ runId: id, limit: 200 })).catch(() => null),
    /^[0-9a-f-]{36}$/i.test(id) ? listAssets({ runId: id, kind: "video", limit: 100 }) : Promise.resolve([]),
  ]);
  if (run === null) {
    return <EmptyState className="mt-20" icon={<ServerCrash className="h-5 w-5" />} title={t("state.orchestratorDown")} hint={t("state.orchestratorDownHint")} />;
  }
  if (run === "missing") {
    return (
      <EmptyState
        className="mt-20"
        icon={<SearchX className="h-5 w-5" />}
        title={t("runs:detail.notFound")}
        hint={t("runs:detail.notFoundHint")}
        action={
          <ButtonLink href="/runs" size="sm">
            {t("runs:detail.back")}
          </ButtonLink>
        }
      />
    );
  }
  return <MissionDetail run={run} agents={agents ?? []} events={events ?? []} recordings={recordings} renderedAt={Date.now()} />;
}
