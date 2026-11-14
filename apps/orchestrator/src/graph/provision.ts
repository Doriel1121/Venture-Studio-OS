import { interrupt } from "@langchain/langgraph";
import { eq } from "drizzle-orm";
import type { AgentRole } from "@vsos/shared";
import { approvals, products, type Database } from "@vsos/db";
import type { ActionGateway } from "../actions/gateway.js";
import { figmaFileKey } from "../integrations/catalog/figma-live.js";
import { normalizeRepoUrl, suggestRepoName } from "../repo/repo-url.js";
import type { EventBus } from "../services/events.js";
import type { TaskRow, WorkflowStore } from "../services/workflow-store.js";
import type { WorkflowStateType } from "./state.js";

export interface ProvisionDeps {
  db: Database;
  actions?: ActionGateway;
}

/**
 * Before the model runs, make the integrations this stage needs explicit.
 *
 * - CDO: Figma cannot create a file. If none is linked, the CEO pastes a figma.com/design link or skips.
 * - First Dev work item: if GitHub is connected and the venture has no repository, the CEO approves
 *   creating a private one, or rejects with an existing URL to connect that instead.
 * - DevOps: if Vercel is not connected, the CEO is told before previews are attempted.
 *
 * Automated tests (NODE_ENV=test) approve every gate and ship no file or repository. Pausing there
 * would replace the gates those tests assert. A development or production run still asks.
 */
export async function ensureStageIntegrations(
  deps: ProvisionDeps,
  store: WorkflowStore,
  events: EventBus,
  s: WorkflowStateType,
  task: TaskRow,
  role: AgentRole,
): Promise<void> {
  if (process.env.NODE_ENV === "test") return;
  if (role === "cdo") await ensureFigma(deps, store, events, s, task);
  if (role === "dev" && s.devIndex === 0) await ensureGithub(deps, store, events, s, task);
  if (role === "devops") await ensureVercel(deps, store, events, s, task);
}

function notes(task: TaskRow): Record<string, unknown> {
  return { ...task.input };
}

async function remember(store: WorkflowStore, task: TaskRow, input: Record<string, unknown>, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
  const next = { ...input, ...patch };
  await store.updateTask(task.id, { input: next });
  return next;
}

async function hold(store: WorkflowStore, s: WorkflowStateType, role: AgentRole, approvalId: string): Promise<void> {
  await store.updateRun(s.runId, { status: "paused", currentNode: `${role}:await_integration` });
  interrupt({ approvalId });
}

async function loadProduct(deps: ProvisionDeps, productId: string) {
  const [product] = await deps.db
    .select({
      name: products.name,
      slug: products.slug,
      repoUrl: products.repoUrl,
      tagline: products.tagline,
      description: products.description,
      settings: products.settings,
    })
    .from(products)
    .where(eq(products.id, productId));
  return product ?? null;
}

async function ensureFigma(deps: ProvisionDeps, store: WorkflowStore, events: EventBus, s: WorkflowStateType, task: TaskRow): Promise<void> {
  let input = notes(task);
  if (input.figmaSettled === true) return;
  const product = await loadProduct(deps, s.productId);
  if (!product) return;
  const linked = (product.settings as { figma?: { fileKey?: string } } | null)?.figma?.fileKey;
  if (linked) {
    await remember(store, task, input, { figmaSettled: true });
    return;
  }
  const connected = deps.actions ? await deps.actions.integrationConnected("figma", s.productId) : false;
  const approval = await store.createApproval({
    dedupeKey: `${task.id}:figma-link`,
    productId: s.productId,
    runId: s.runId,
    taskId: task.id,
    type: "other",
    requestedBy: "cdo",
    title: "Link a Figma file before design",
    summary: connected
      ? "Figma is connected, but this venture has no file. The Figma API cannot create one. Paste a figma.com/design/<key>/… link in the note and approve, so the design uses that file. Reject to design without Figma."
      : "Figma is not connected, and this venture has no file. The Figma API cannot create one. Paste a figma.com/design/<key>/… link in the note and approve to save it (tokens are read once Figma is connected). Reject to design without Figma.",
    payload: {
      markdown: "## Figma comes before design\n\nNothing is created in Figma unless you link a file. Without one, the CDO invents a visual system and later stages have no design source.",
    },
  });
  if (approval.status === "pending") await hold(store, s, "cdo", approval.id);
  const key = approval.status === "approved" ? figmaFileKey(approval.decisionNote) : null;
  if (key) {
    const settings = { ...((product.settings ?? {}) as Record<string, unknown>) };
    settings.figma = { fileKey: key, fileUrl: (approval.decisionNote ?? "").trim(), source: "styles", pushTokens: false };
    await deps.db.update(products).set({ settings }).where(eq(products.id, s.productId));
    await events.emit({
      productId: s.productId,
      runId: s.runId,
      taskId: task.id,
      agentRole: "cdo",
      type: "figma.linked",
      message: `Figma file linked before design (${key}).`,
      data: { fileKey: key },
    });
  } else {
    await events.emit({
      productId: s.productId,
      runId: s.runId,
      taskId: task.id,
      agentRole: "cdo",
      type: "figma.skipped",
      message:
        approval.status === "approved"
          ? "No Figma link was in the note. The CDO designs without a file."
          : "Design continues without a Figma file.",
      data: {},
    });
  }
  input = await remember(store, task, input, { figmaSettled: true });
}

async function ensureGithub(deps: ProvisionDeps, store: WorkflowStore, events: EventBus, s: WorkflowStateType, task: TaskRow): Promise<void> {
  let input = notes(task);
  if (input.repoSettled === true) return;
  const product = await loadProduct(deps, s.productId);
  if (!product) return;
  if (product.repoUrl) {
    await remember(store, task, input, { repoSettled: true });
    return;
  }
  const connected = deps.actions ? await deps.actions.integrationConnected("github", s.productId) : false;
  if (connected && deps.actions && input.repoCreateTried !== true) {
    const name = suggestRepoName(product.slug || product.name);
    const description = (product.tagline || product.description || "").trim().slice(0, 350) || null;
    const res = await deps.actions.request(
      {
        toolId: "github.create_repository",
        input: { owner: null, name, description, private: true },
        rationale:
          "Create a private GitHub repository before Dev writes code, so each work item can open a draft pull request and Vercel can build a preview. Reject this and paste https://github.com/owner/repo in the note to connect a repository that already exists. Reject with no URL to continue with files only: no pull requests and no preview.",
        idempotencyKey: `${s.runId}:github-create`,
      },
      { productId: s.productId, runId: s.runId, taskId: task.id, agentRole: null, product: { id: s.productId, name: product.name, repoUrl: null } },
    );
    if (res.state === "awaiting_approval") {
      // The tool allows no agent role, so the gateway would attribute the ask to the critic. It is Dev's prerequisite.
      await deps.db.update(approvals).set({ requestedBy: "dev" }).where(eq(approvals.id, res.approvalId));
      await hold(store, s, "dev", res.approvalId);
    }
    input = await remember(store, task, input, { repoCreateTried: true });
    if (res.state === "executed" && res.status === "succeeded") {
      const out = res.output as { repoUrl?: string; simulated?: boolean } | null;
      if (out?.repoUrl && out.simulated !== true) {
        await deps.db.update(products).set({ repoUrl: out.repoUrl }).where(eq(products.id, s.productId));
        await events.emit({
          productId: s.productId,
          runId: s.runId,
          taskId: task.id,
          agentRole: "dev",
          type: "github.connected",
          message: `Repository created and connected: ${out.repoUrl}`,
          data: { repoUrl: out.repoUrl },
        });
        await remember(store, task, input, { repoSettled: true });
        return;
      }
    }
    if (res.state === "denied") {
      const url = normalizeRepoUrl(res.reason.replace(/^CEO rejected:\s*/i, ""));
      if (url) {
        await deps.db.update(products).set({ repoUrl: url, headSha: null, headBranch: null }).where(eq(products.id, s.productId));
        await events.emit({
          productId: s.productId,
          runId: s.runId,
          taskId: task.id,
          agentRole: "dev",
          type: "github.connected",
          message: `Existing repository connected: ${url}`,
          data: { repoUrl: url },
        });
        await remember(store, task, input, { repoSettled: true });
        return;
      }
      if (/^CEO rejected/i.test(res.reason)) {
        await events.emit({
          productId: s.productId,
          runId: s.runId,
          taskId: task.id,
          agentRole: "dev",
          type: "github.skipped",
          message: "Dev continues without a repository: no pull requests and no Vercel preview.",
          data: { reason: res.reason },
        });
        await remember(store, task, input, { repoSettled: true });
        return;
      }
    }
  }

  const approval = await store.createApproval({
    dedupeKey: `${task.id}:connect-repo`,
    productId: s.productId,
    runId: s.runId,
    taskId: task.id,
    type: "other",
    requestedBy: "dev",
    title: "Connect a GitHub repository before Dev writes code",
    summary: connected
      ? "No repository was created. Paste https://github.com/owner/repo in the note and approve to connect one that already exists. Reject to continue with files only: no pull requests and no preview."
      : "GitHub is not connected, so a repository cannot be created from here. Paste https://github.com/owner/repo in the note and approve to link one. Reject to continue with files only: no pull requests and no preview.",
    payload: {
      markdown: "## GitHub comes before code\n\nDev can still write files without a repository. Those files never become a pull request, and Vercel has nothing to preview.",
    },
  });
  if (approval.status === "pending") await hold(store, s, "dev", approval.id);
  const url = approval.status === "approved" ? normalizeRepoUrl(approval.decisionNote) : null;
  if (url) {
    await deps.db.update(products).set({ repoUrl: url, headSha: null, headBranch: null }).where(eq(products.id, s.productId));
    await events.emit({
      productId: s.productId,
      runId: s.runId,
      taskId: task.id,
      agentRole: "dev",
      type: "github.connected",
      message: `Repository connected before Dev: ${url}`,
      data: { repoUrl: url },
    });
  } else {
    await events.emit({
      productId: s.productId,
      runId: s.runId,
      taskId: task.id,
      agentRole: "dev",
      type: "github.skipped",
      message: "Dev continues without a repository: no pull requests and no Vercel preview.",
      data: {},
    });
  }
  await remember(store, task, input, { repoSettled: true });
}

async function ensureVercel(deps: ProvisionDeps, store: WorkflowStore, events: EventBus, s: WorkflowStateType, task: TaskRow): Promise<void> {
  let input = notes(task);
  if (input.vercelSettled === true) return;
  const connected = deps.actions ? await deps.actions.integrationConnected("vercel", s.productId) : false;
  if (connected) {
    await remember(store, task, input, { vercelSettled: true });
    return;
  }
  const approval = await store.createApproval({
    dedupeKey: `${task.id}:vercel-connect`,
    productId: s.productId,
    runId: s.runId,
    taskId: task.id,
    type: "other",
    requestedBy: "devops",
    title: "Connect Vercel before preview deploys",
    summary:
      "Vercel is not connected, so this stage cannot build a preview. Add VERCEL_TOKEN (Integrations → Vercel), then approve to continue and deploy previews. Reject to finish this stage without previews. Production is never deployed from here.",
    payload: {
      markdown: "## Vercel comes after the pull requests\n\nPreviews deploy each real pull request. Without a Vercel token they are skipped, and the CEO has no URL to try.",
    },
  });
  if (approval.status === "pending") await hold(store, s, "devops", approval.id);
  const now = deps.actions ? await deps.actions.integrationConnected("vercel", s.productId) : false;
  const skip = approval.status !== "approved" || !now;
  if (skip) {
    await events.emit({
      productId: s.productId,
      runId: s.runId,
      taskId: task.id,
      agentRole: "devops",
      type: "vercel.skipped",
      message: "Preview deploys are skipped: Vercel is not connected.",
      data: {},
    });
  }
  input = await remember(store, task, input, { vercelSettled: true, ...(skip ? { skipPreviews: true } : {}) });
}
