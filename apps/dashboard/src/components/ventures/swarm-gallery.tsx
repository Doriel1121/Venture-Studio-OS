"use client";

import { Clapperboard, FileStack } from "lucide-react";
import Link from "next/link";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import type { ArtifactMeta } from "@/lib/types";
import { assetUrl, type Asset } from "../media/types";
import { AgentAvatar, RelativeTime } from "../ui/domain";
import { ARTIFACT_ROLE } from "./shared";

export function SwarmGallery({ artifacts, recordings }: { artifacts: ArtifactMeta[]; recordings: Asset[] }) {
  const { t } = useI18n();
  const empty = artifacts.length === 0 && recordings.length === 0;

  return (
    <div className="border-t border-line px-4 py-4 sm:px-6">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="font-display text-[14px] font-medium text-ink-1">{t("ventures:pipeline.gallery")}</h4>
        <p className="text-[12px] text-ink-3">{t("ventures:pipeline.galleryHint")}</p>
      </div>
      {empty ? (
        <p className="flex items-center gap-2 rounded-2xl border border-dashed border-line px-3 py-4 text-[13px] text-ink-3">
          <FileStack className="h-4 w-4" aria-hidden />
          {t("ventures:pipeline.galleryEmpty")}
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {artifacts.map((artifact) => (
            <li key={artifact.id}>
              <Link href={`/artifacts/${artifact.id}`} className="flex h-full gap-3 rounded-2xl border border-line bg-surface-2 p-3 transition-colors hover:border-line-strong">
                <AgentAvatar role={ARTIFACT_ROLE[artifact.type]} size={32} />
                <span className="min-w-0">
                  <span className="block text-[11px] uppercase tracking-wide text-ink-3">{t(`artifact.${artifact.type}` as MessageKey)}</span>
                  <span className="mt-0.5 block truncate text-[13.5px] text-ink-1">{artifact.metadata.summaryTitle ?? artifact.title}</span>
                  {artifact.metadata.summary && <span className="mt-1 line-clamp-2 block text-[12px] leading-relaxed text-ink-3">{artifact.metadata.summary}</span>}
                </span>
              </Link>
            </li>
          ))}
          {recordings.map((asset) => (
            <li key={asset.id} className="overflow-hidden rounded-2xl border border-line bg-surface-2">
              <video src={assetUrl(asset.id)} controls preload="metadata" className="aspect-video w-full bg-black" />
              <div className="flex items-center gap-2 px-3 py-2 text-[12.5px] text-ink-2">
                <Clapperboard className="h-3.5 w-3.5" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{asset.name}</span>
                <RelativeTime date={asset.createdAt} className="text-[11px]" />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
