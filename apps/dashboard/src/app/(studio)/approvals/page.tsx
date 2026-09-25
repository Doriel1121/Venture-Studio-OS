import type { Metadata } from "next";
import { ServerCrash } from "lucide-react";
import { ApprovalInbox, type InboxItem } from "@/components/approvals/approval-inbox";
import { EmptyState } from "@/components/ui/primitives";
import { getI18n } from "@/i18n/server";
import { api, safe } from "@/lib/api";
import type { Approval, Task } from "@/lib/types";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("nav.approvals") };
}

type Status = "pending" | "decided";

const byDecidedDesc = (a: Approval, b: Approval) => new Date(b.decidedAt ?? b.createdAt).getTime() - new Date(a.decidedAt ?? a.createdAt).getTime();

/** Loads the full record for one approval; a missing id (decided elsewhere, deleted) resolves to null. */
async function loadApproval(id: string): Promise<Approval | null> {
  try {
    return await api.approval(id);
  } catch {
    return null;
  }
}

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ id?: string; status?: string }> }) {
  const { t } = await getI18n();
  const sp = await searchParams;
  const status: Status = sp.status === "decided" ? "decided" : "pending";

  const [pending, approved, rejected, expired, agents] = await Promise.all([
    safe(api.approvals({ status: "pending", limit: 200 })),
    safe(api.approvals({ status: "approved", limit: 200 })),
    safe(api.approvals({ status: "rejected", limit: 200 })),
    safe(api.approvals({ status: "expired", limit: 200 })).catch(() => []),
    safe(api.agents()),
  ]);

  if (!pending || !approved || !rejected) {
    return <EmptyState className="mt-20" icon={<ServerCrash className="h-5 w-5" />} title={t("state.orchestratorDown")} hint={t("state.orchestratorDownHint")} />;
  }

  const decided = [...approved, ...rejected, ...(expired ?? [])].sort(byDecidedDesc);
  const list = status === "pending" ? pending : decided;

  // The list endpoint omits the CEO's note; fetch the recent decided records so history can show it.
  let items: InboxItem[] = list;
  if (status === "decided") {
    const recent = await Promise.all(list.slice(0, 60).map((a) => loadApproval(a.id)));
    const notes = new Map(recent.filter((a): a is Approval => !!a).map((a) => [a.id, a.decisionNote ?? null]));
    items = list.map((a) => ({ ...a, decisionNote: notes.get(a.id) ?? null }));
  }

  const explicit = !!sp.id;
  const selectedId = sp.id || list[0]?.id || null;
  const record = selectedId ? await loadApproval(selectedId) : null;
  // The single-approval endpoint has no venture name; the list row carries it.
  const selected = record ? { ...record, productName: record.productName ?? [...pending, ...decided].find((a) => a.id === record.id)?.productName } : null;

  // The run gives the task behind the request: attempt count and every critic verdict (rubric breakdown).
  let task: Task | null = null;
  if (selected?.runId && selected.taskId) {
    const run = await safe(api.run(selected.runId)).catch(() => null);
    task = run?.tasks.find((x) => x.id === selected.taskId) ?? null;
  }

  return (
    <ApprovalInbox
      key={status}
      status={status}
      items={items}
      pendingCount={pending.length}
      decidedCount={decided.length}
      selectedId={selectedId}
      explicit={explicit}
      selected={selected}
      task={task}
      agents={agents ?? []}
    />
  );
}
