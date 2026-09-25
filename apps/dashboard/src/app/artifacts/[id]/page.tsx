import type { Metadata } from "next";
import { SearchX, ServerCrash } from "lucide-react";
import { ArtifactViewer } from "@/components/artifacts/artifact-viewer";
import { ButtonLink, EmptyState } from "@/components/ui/primitives";
import { getI18n } from "@/i18n/server";
import { ApiError, api, safe } from "@/lib/api";
import type { Artifact } from "@/lib/types";

async function load(id: string): Promise<Artifact | null | "missing"> {
  try {
    return await safe(api.artifact(id));
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) return "missing";
    throw err;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { t } = await getI18n();
  const a = await load((await params).id).catch(() => null);
  return { title: a && a !== "missing" ? (a.metadata?.summaryTitle ?? a.title) : t("runs:artifact.eyebrow") };
}

export default async function ArtifactPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { t } = await getI18n();
  const artifact = await load(id);
  if (artifact === null) {
    return <EmptyState className="mt-20" icon={<ServerCrash className="h-5 w-5" />} title={t("state.orchestratorDown")} hint={t("state.orchestratorDownHint")} />;
  }
  if (artifact === "missing") {
    return (
      <EmptyState
        className="mt-20"
        icon={<SearchX className="h-5 w-5" />}
        title={t("runs:artifact.notFound")}
        hint={t("runs:artifact.notFoundHint")}
        action={
          <ButtonLink href="/runs" size="sm">
            {t("runs:detail.back")}
          </ButtonLink>
        }
      />
    );
  }
  const siblings = (await safe(api.artifacts({ productId: artifact.productId, type: artifact.type, limit: 50 })).catch(() => null)) ?? [];
  const versions = siblings.filter((s) => s.title === artifact.title).sort((a, b) => b.version - a.version);
  return <ArtifactViewer artifact={artifact} versions={versions} />;
}
