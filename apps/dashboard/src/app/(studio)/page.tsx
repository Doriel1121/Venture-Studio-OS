import { ServerCrash } from "lucide-react";
import { CommandCenter } from "@/components/command/command-center";
import { EmptyState } from "@/components/ui/primitives";
import { getI18n } from "@/i18n/server";
import { api, safe } from "@/lib/api";

export default async function CommandPage() {
  const { t } = await getI18n();
  const [overview, ventures, approvals] = await Promise.all([safe(api.overview()), safe(api.products()), safe(api.approvals({ status: "pending", limit: 10 }))]);
  if (!overview) {
    return <EmptyState className="mt-20" icon={<ServerCrash className="h-5 w-5" />} title={t("state.orchestratorDown")} hint={t("state.orchestratorDownHint")} />;
  }
  return <CommandCenter overview={overview} ventures={ventures ?? []} approvals={approvals ?? []} />;
}
