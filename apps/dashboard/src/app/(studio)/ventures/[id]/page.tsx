import { ServerCrash } from "lucide-react";
import { notFound } from "next/navigation";
import { listAssets } from "@/components/media/assets-server";
import { ControlCenter } from "@/components/ventures/control-center";
import { isTab } from "@/components/ventures/tabs";
import { EmptyState } from "@/components/ui/primitives";
import { getI18n } from "@/i18n/server";
import { ApiError, api, safe } from "@/lib/api";
import type { RunDetail } from "@/lib/types";

export default async function VenturePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);
  const { t } = await getI18n();

  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  let product;
  try {
    product = await safe(api.product(id));
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) notFound();
    throw err;
  }
  if (!product) {
    return <EmptyState className="mt-20" icon={<ServerCrash className="h-5 w-5" />} title={t("state.orchestratorDown")} hint={t("state.orchestratorDownHint")} />;
  }

  const [metrics, spend, usage, runs, approvals, memories, recordings] = await Promise.all([
    safe(api.productMetrics(id)),
    safe(api.productSpend(id, 30)),
    safe(api.productUsage(id)),
    safe(api.runs({ productId: id, limit: 50 })),
    safe(api.approvals({ productId: id, status: "pending" })),
    safe(api.memories({ productId: id, scope: "product", limit: 200 })),
    listAssets({ productId: id, kind: "video", limit: 60 }),
  ]);

  // Per-run detail (spend + task states) for the pipeline tracks; the most recent missions only.
  const details = await Promise.all((runs ?? []).slice(0, 20).map((r) => safe(api.run(r.id)).catch(() => null)));
  const runDetails = details.filter((d): d is RunDetail => d !== null);

  const initialTab = isTab(tab) ? tab : "overview";

  return (
    <ControlCenter
      product={product}
      metrics={metrics ?? []}
      spend={spend ?? []}
      usage={usage ?? []}
      runs={runs ?? []}
      runDetails={runDetails}
      approvals={approvals ?? []}
      memories={memories ?? []}
      recordings={recordings}
      initialTab={initialTab}
    />
  );
}
