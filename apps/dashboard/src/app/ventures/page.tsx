import { ServerCrash } from "lucide-react";
import { Portfolio, type PortfolioVenture } from "@/components/ventures/portfolio";
import { EmptyState } from "@/components/ui/primitives";
import { getI18n } from "@/i18n/server";
import { api, safe } from "@/lib/api";

export default async function VenturesPage() {
  const { t } = await getI18n();
  const products = await safe(api.products());
  if (!products) {
    return <EmptyState className="mt-20" icon={<ServerCrash className="h-5 w-5" />} title={t("state.orchestratorDown")} hint={t("state.orchestratorDownHint")} />;
  }

  const ventures: PortfolioVenture[] = await Promise.all(
    products.map(async (p) => {
      const [history, events] = await Promise.all([safe(api.productMetrics(p.id, 30)).catch(() => null), safe(api.events({ productId: p.id, limit: 1 })).catch(() => null)]);
      return { ...p, history: history ?? [], lastActivityAt: events?.[0]?.createdAt ?? null };
    }),
  );

  return <Portfolio ventures={ventures} />;
}
