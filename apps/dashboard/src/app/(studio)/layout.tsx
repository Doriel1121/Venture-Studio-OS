import { AppShell } from "@/components/shell/app-shell";
import { api, safe } from "@/lib/api";
import { authConfigured } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function StudioLayout({ children }: { children: React.ReactNode }) {
  const [ventures, pending, health, events] = await Promise.all([
    safe(api.products()),
    safe(api.approvals({ status: "pending", limit: 200 })),
    safe(api.health()),
    safe(api.events({ limit: 40 })),
  ]);

  return (
    <AppShell
      ventures={ventures ?? []}
      pendingApprovals={pending?.length ?? 0}
      llmMode={health?.llmMode ?? null}
      orchestratorUp={health !== null}
      canSignOut={authConfigured()}
      initialEvents={events ?? []}
    >
      {children}
    </AppShell>
  );
}
