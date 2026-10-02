import { and, eq, ne } from "drizzle-orm";
import { approvals, products, toolInvocations, type Database } from "@vsos/db";
import type { ActionGateway } from "../actions/gateway.js";
import type { ConnectionService } from "../actions/connections.js";
import type { ToolRegistry } from "../actions/registry.js";
import type { TrailService } from "../actions/trail.js";
import type { GatewayResult } from "../actions/types.js";
import { AppError, NotFoundError } from "../errors.js";
import type { EventBus } from "../services/events.js";
import { probeCreateCapability, verifyRepository, type CreateCapability, type RepoAccessReport } from "./github-access.js";
import { githubNewRepoUrl, normalizeRepoUrl, suggestRepoName } from "./repo-url.js";

export interface RepoSetup {
  repoUrl: string | null;
  report: RepoAccessReport | null;
  capability: CreateCapability;
  actionsMode: "mock" | "live";
  suggestion: { name: string; private: true; newRepoUrl: string };
  /** Other ventures already using this repository (sharing one is allowed but usually a mistake). */
  sharedWith: string[];
}

/**
 * Everything about a venture's repository: verify access with a checklist, connect / disconnect, create one
 * (only when the token can and actions are live), and give an empty repository its first commit.
 * Creating and initializing go through the ActionGateway as CEO-initiated actions: the CEO confirms the exact
 * preview in the dialog, which is recorded as the approval, and every step lands in the audit trail.
 */
export class RepoService {
  constructor(
    private readonly db: Database,
    private readonly connections: ConnectionService,
    private readonly tools: ToolRegistry,
    private readonly actions: ActionGateway,
    private readonly trail: TrailService,
    private readonly events: EventBus,
    private readonly options: { actionsMode: "mock" | "live"; fetchImpl?: typeof fetch },
  ) {}

  private async token(productId: string | null): Promise<string | undefined> {
    return (await this.connections.resolve(this.tools.integration("github"), productId).catch(() => null))?.creds.token;
  }

  private async product(productId: string) {
    const [p] = await this.db.select({ id: products.id, name: products.name, slug: products.slug, description: products.description, tagline: products.tagline, repoUrl: products.repoUrl }).from(products).where(eq(products.id, productId));
    if (!p) throw new NotFoundError("Product", productId);
    return p;
  }

  async setup(productId: string): Promise<RepoSetup> {
    const p = await this.product(productId);
    const token = await this.token(productId);
    const [report, capability] = await Promise.all([p.repoUrl ? verifyRepository(p.repoUrl, token, this.options.fetchImpl) : Promise.resolve(null), probeCreateCapability(token, this.options.fetchImpl)]);
    const name = suggestRepoName(p.slug || p.name);
    return {
      repoUrl: p.repoUrl,
      report,
      capability,
      actionsMode: this.options.actionsMode,
      suggestion: { name, private: true, newRepoUrl: githubNewRepoUrl({ owner: capability.login, name, description: p.tagline ?? p.description, private: true }) },
      sharedWith: p.repoUrl ? await this.sharedWith(productId, p.repoUrl) : [],
    };
  }

  private async sharedWith(productId: string, repoUrl: string): Promise<string[]> {
    const rows = await this.db.select({ name: products.name, repoUrl: products.repoUrl }).from(products).where(ne(products.id, productId));
    return rows.filter((r) => normalizeRepoUrl(r.repoUrl)?.toLowerCase() === repoUrl.toLowerCase()).map((r) => r.name);
  }

  async verify(productId: string, input: string): Promise<RepoAccessReport & { normalized: string; sharedWith: string[] }> {
    const normalized = normalizeRepoUrl(input);
    if (!normalized) throw new AppError("That is not a GitHub repository URL. Use https://github.com/<owner>/<repo> (SSH and owner/repo also work).", "invalid_repo_url", 400);
    const report = await verifyRepository(normalized, await this.token(productId), this.options.fetchImpl);
    return { ...report, normalized, sharedWith: await this.sharedWith(productId, normalized) };
  }

  /** Connects a repository after verifying it. Blocking problems refuse unless the CEO insists (`force`). */
  async connect(productId: string, input: string, opts: { force?: boolean } = {}): Promise<RepoAccessReport & { normalized: string; sharedWith: string[] }> {
    const p = await this.product(productId);
    const report = await this.verify(productId, input);
    if (report.blocked && !opts.force) throw new AppError("The repository cannot be used yet: fix the checks marked as errors, or connect anyway.", "repo_blocked", 409, report);
    if (p.repoUrl === report.normalized) return this.initializeIfEmpty(productId, report);
    // A different repository: the revision history of the old one no longer applies.
    await this.db.update(products).set({ repoUrl: report.normalized, headSha: null, headBranch: null }).where(eq(products.id, productId));
    await this.trail.recordChange({
      productId,
      kind: "config",
      title: p.repoUrl ? `Repository changed to ${report.fullName}` : `Repository connected: ${report.fullName}`,
      summary: `${p.repoUrl ? `Replaced ${p.repoUrl}. ` : ""}Checks: ${report.checks.map((c) => `${c.id}=${c.status}`).join(", ")}.`,
      refs: { repoUrl: report.normalized, previous: p.repoUrl },
      authorizedBy: "ceo",
      rollback: p.repoUrl ? `Reconnect ${p.repoUrl}.` : "Disconnect the repository.",
    });
    return this.initializeIfEmpty(productId, report);
  }

  /**
   * An empty repository cannot be used: there is no base branch to build from or open pull requests against. The
   * CEO is told before connecting that a first commit (README.md) will be added, so connecting one gives it that
   * commit right away, instead of a warning that is easy to miss and a mission that fails hours later. When the
   * commit cannot be made (mock actions, no write access), the report keeps the warning and its one-click fix.
   */
  private async initializeIfEmpty<R extends RepoAccessReport & { normalized: string; sharedWith: string[] }>(productId: string, report: R): Promise<R> {
    const writable = report.checks.find((c) => c.id === "contents_write")?.status === "ok";
    if (!report.repo?.empty || !writable || this.options.actionsMode !== "live") return report;
    try {
      return (await this.initialize(productId)) as R;
    } catch {
      return report;
    }
  }

  async disconnect(productId: string): Promise<void> {
    const p = await this.product(productId);
    if (!p.repoUrl) return;
    await this.db.update(products).set({ repoUrl: null, headSha: null, headBranch: null }).where(eq(products.id, productId));
    await this.trail.recordChange({ productId, kind: "config", title: "Repository disconnected", summary: `${p.repoUrl} is no longer linked. Nothing was changed on GitHub.`, refs: { previous: p.repoUrl }, authorizedBy: "ceo", rollback: `Reconnect ${p.repoUrl}.` });
  }

  private async confirmAndRun(toolId: string, input: unknown, productId: string, rationale: string, note: string): Promise<GatewayResult> {
    const p = await this.product(productId);
    const ctx = { productId, runId: null, taskId: null, agentRole: null, product: { id: p.id, name: p.name, repoUrl: p.repoUrl } };
    const first = await this.actions.request({ toolId, input, rationale, idempotencyKey: `ceo:${toolId}:${productId}:${Date.now()}` }, ctx);
    if (first.state !== "awaiting_approval") return first;
    // The CEO reviewed this exact preview in the dialog and pressed confirm: that is the approval.
    await this.db.update(approvals).set({ status: "approved", decidedAt: new Date(), decisionNote: note }).where(and(eq(approvals.id, first.approvalId), eq(approvals.status, "pending")));
    await this.events.emit({ productId, type: "approval.approved", message: `CEO approved ${toolId} (${note})`, data: { approvalId: first.approvalId } });
    return (await this.actions.executeApproved(first.approvalId)) ?? { state: "denied", invocationId: first.invocationId, reason: "The action could not be executed" };
  }

  /** A denial with the specific reasons (guards / preflight), so the dialog can say what to change. */
  private async denial(res: { invocationId: string; reason: string }): Promise<AppError> {
    const [row] = await this.db.select({ violations: toolInvocations.guardViolations }).from(toolInvocations).where(eq(toolInvocations.id, res.invocationId));
    const details = (row?.violations ?? []).filter(Boolean);
    return new AppError(details.length ? details.join(" ") : res.reason, "action_denied", 409, { reasons: details });
  }

  private requireLive(what: string) {
    if (this.options.actionsMode !== "live") {
      throw new AppError(`Real-world actions are simulated (ACTIONS_MODE=mock), so ${what} would not happen on GitHub. Create it on GitHub and connect it, or set ACTIONS_MODE=live and restart.`, "actions_simulated", 409);
    }
  }

  async create(productId: string, input: { owner: string | null; name: string; description: string | null; private: boolean }): Promise<RepoAccessReport & { normalized: string; sharedWith: string[] }> {
    this.requireLive("a repository");
    const res = await this.confirmAndRun("github.create_repository", input, productId, `Create the repository for this venture (${input.private ? "private" : "public"}).`, "Confirmed in the Create repository dialog");
    if (res.state === "denied") throw await this.denial(res);
    if (res.state !== "executed" || res.status !== "succeeded") throw new AppError(res.state === "executed" ? (res.error ?? "Repository creation failed") : "Repository creation did not run", "action_failed", 502);
    const out = res.output as { repoUrl: string; simulated: boolean };
    if (out.simulated) throw new AppError("The repository was only simulated; nothing was created.", "actions_simulated", 409);
    // A token limited to selected repositories cannot see the new one: connect anyway and show the checklist.
    return this.connect(productId, out.repoUrl, { force: true });
  }

  async initialize(productId: string): Promise<RepoAccessReport & { normalized: string; sharedWith: string[] }> {
    this.requireLive("the first commit");
    const p = await this.product(productId);
    if (!p.repoUrl) throw new AppError("Connect a repository first.", "no_repo", 409);
    const res = await this.confirmAndRun("github.initialize_repository", { repoUrl: p.repoUrl, productName: p.name }, productId, "Give the empty repository its first commit.", "Confirmed in the repository checklist");
    if (res.state === "denied") throw await this.denial(res);
    if (res.state !== "executed" || res.status !== "succeeded") throw new AppError(res.state === "executed" ? (res.error ?? "Initialization failed") : "Initialization did not run", "action_failed", 502);
    return this.verify(productId, p.repoUrl);
  }
}
