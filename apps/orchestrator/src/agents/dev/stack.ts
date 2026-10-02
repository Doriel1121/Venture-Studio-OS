import { z } from "zod";
import { codeChanges } from "../devops/context.js";
import type { AgentContext } from "../types.js";

/**
 * Work items of one mission build on each other (the schema before the API, the API before the redirect), but each
 * used to be checked and proposed against the base branch alone, so every item after the first could not build and,
 * with nothing merged yet, its pull request lacked what it depends on. Change sets are now STACKED:
 *
 *  - the sandbox applies every earlier work item's approved files, then this one's;
 *  - the pull request branches off the most recent earlier item that has an open pull request and contains only this
 *    item's changes, plus those of earlier items whose pull request was never opened (so nothing is lost);
 *  - the pull request says what it is stacked on, so the reviewer merges in order.
 */

const FileSchema = z.object({ path: z.string(), action: z.enum(["create", "modify", "delete"]), content: z.string().nullable() }).passthrough();
const ChangeSetSchema = z
  .object({
    workItemId: z.string(),
    files: z.array(FileSchema),
    tests: z.array(z.object({ path: z.string(), content: z.string() }).passthrough()),
    pullRequest: z.object({ baseBranch: z.string(), branch: z.string(), title: z.string() }).passthrough(),
  })
  .passthrough();
export type ChangeSet = z.infer<typeof ChangeSetSchema>;

export interface StackFile {
  path: string;
  action: "create" | "modify" | "delete";
  content: string | null;
}

/**
 * Earlier change sets, one per work item (its latest version), in the order they were made: this run's only by
 * default (stacking), or the venture's too (`venture`: what the Dev agent is shown of the code it builds on).
 */
export function earlierChangeSets(ctx: AgentContext, currentWorkItemId: string, opts: { venture?: boolean } = {}): ChangeSet[] {
  const byItem = new Map<string, ChangeSet>();
  for (const a of ctx.devChanges) {
    if (a.origin !== "run" && !opts.venture) continue;
    const parsed = ChangeSetSchema.safeParse(a.output);
    if (!parsed.success || parsed.data.workItemId === currentWorkItemId) continue;
    byItem.delete(parsed.data.workItemId); // re-insert: keeps creation order of the latest version
    byItem.set(parsed.data.workItemId, parsed.data);
  }
  return [...byItem.values()];
}

/** Files of change sets applied in order (later wins on the same path). */
export function mergeFiles(sets: Array<Pick<ChangeSet, "files" | "tests">>): StackFile[] {
  const out = new Map<string, StackFile>();
  for (const s of sets) {
    for (const f of s.files) out.set(f.path, { path: f.path, action: f.action, content: f.action === "delete" ? null : (f.content ?? "") });
    for (const t of s.tests) out.set(t.path, { path: t.path, action: "create", content: t.content });
  }
  return [...out.values()];
}

export interface Stack {
  /** Everything the sandbox applies: earlier work items, then this one. */
  sandboxFiles: StackFile[];
  /** What the pull request contains relative to its base. */
  prFiles: StackFile[];
  /** Base branch of the pull request: the earlier item's branch when stacked, else the requested base (null = default). */
  baseBranch: string | null;
  stackedOn: { workItemId: string; branch: string; prNumber: number | null; prUrl: string | null } | null;
  /** Earlier work items whose pull request was never opened: carried in this one. */
  carried: string[];
}

export function stackFor(ctx: AgentContext, current: Pick<ChangeSet, "workItemId" | "files" | "tests"> & { pullRequest: { baseBranch: string } }): Stack {
  const earlier = earlierChangeSets(ctx, current.workItemId);
  const ids = new Set(earlier.map((c) => c.workItemId));
  // Pull requests opened by this run for earlier work items (latest per item).
  const prs = new Map(codeChanges(ctx).filter((c) => c.workItemId && ids.has(c.workItemId)).map((c) => [c.workItemId!, c]));
  let last = -1;
  earlier.forEach((c, i) => {
    if (prs.has(c.workItemId)) last = i;
  });
  let anchor = last >= 0 ? prs.get(earlier[last]!.workItemId)! : null;
  let anchorItem = last >= 0 ? earlier[last]!.workItemId : null;
  // A follow-up mission ("continue building") starts on top of the venture's still-open stack of agent pull
  // requests (not yet merged), so its first work item sees the code it depends on.
  if (!anchor) {
    const open = codeChanges(ctx).filter((c) => c.workItemId && !c.simulated && c.workItemId !== current.workItemId && !ids.has(c.workItemId));
    const unmerged = open.filter((c) => ctx.runChanges.some((r) => r.kind === "code" && r.refs.branch === c.branch && r.status === "proposed"));
    // The tip is the open pull request nothing else is stacked on (list order is not creation order here).
    const tip = unmerged.find((c) => !unmerged.some((o) => o.baseBranch === c.branch));
    if (tip) {
      anchor = tip;
      anchorItem = tip.workItemId;
    }
  }
  const carriedSets = earlier.slice(last + 1);
  const prFiles = mergeFiles([...carriedSets, current]);
  return {
    // The stacked branch already holds everything before it, so the sandbox starts there too.
    sandboxFiles: anchor ? prFiles : mergeFiles([...earlier, current]),
    prFiles,
    baseBranch: anchor ? anchor.branch : current.pullRequest.baseBranch || null,
    stackedOn: anchor ? { workItemId: anchorItem!, branch: anchor.branch, prNumber: anchor.prNumber, prUrl: anchor.prUrl } : null,
    carried: carriedSets.map((c) => c.workItemId),
  };
}

/** For the Dev prompt: the code earlier work items of this mission wrote, so the next one builds on it consistently. */
export function renderEarlierWork(ctx: AgentContext, currentWorkItemId: string, maxChars = 60_000): string | null {
  const earlier = earlierChangeSets(ctx, currentWorkItemId, { venture: true });
  if (!earlier.length) return null;
  const lines: string[] = [
    "Code written by earlier work items of this mission. It is part of the project you are extending: import from it, reuse its",
    "names, do not re-create these files unless your work item changes them (then return the complete new version).",
  ];
  let budget = maxChars;
  for (const c of earlier) {
    lines.push(`\n## ${c.workItemId}: ${c.pullRequest.title}`);
    for (const f of [...c.files.map((x) => ({ path: x.path, content: x.content ?? "" })), ...c.tests.map((t) => ({ path: t.path, content: t.content }))]) {
      const body = f.content.length > 6_000 ? `${f.content.slice(0, 6_000)}\n… (truncated)` : f.content;
      if (budget - body.length < 0) {
        lines.push(`### ${f.path} (content omitted: context budget)`);
        continue;
      }
      budget -= body.length;
      lines.push(`### ${f.path}\n\`\`\`\n${body}\n\`\`\``);
    }
  }
  return lines.join("\n");
}
