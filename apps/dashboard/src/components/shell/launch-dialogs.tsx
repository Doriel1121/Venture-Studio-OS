"use client";

import { ChevronDown, GitBranchPlus, GitMerge, Loader2, Rocket, FolderGit2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { createVenture, getRepoSetup, initializeRepo, launchRun } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { AGENT_META, GRAPH_PIPELINES } from "@/lib/agents";
import type { AgentRole, WorkflowGraph } from "@/lib/types";
import { Dialog, Field, Input, Segmented, Select, Textarea, Toggle, useToast } from "../ui/interactive";
import { Button, cn } from "../ui/primitives";
import { useShell } from "./shell-context";

const PIPELINES: Record<WorkflowGraph, readonly AgentRole[]> = GRAPH_PIPELINES;
const GRAPH_HINT: Record<WorkflowGraph, MessageKey> = { build: "runs:launch.workflowBuild", growth: "runs:launch.workflowGrowth", release: "runs:launch.workflowRelease" };

export function LaunchDialog({ open, onClose, productId }: { open: boolean; onClose: () => void; productId?: string }) {
  const { t } = useI18n();
  const { ventures } = useShell();
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [venture, setVenture] = useState(productId ?? ventures[0]?.id ?? "");
  const [graph, setGraph] = useState<WorkflowGraph>("build");
  const [stages, setStages] = useState<AgentRole[]>([...PIPELINES.build]);
  const [goal, setGoal] = useState("");
  const [instructions, setInstructions] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const [requireApprovals, setRequireApprovals] = useState(true);
  const [maxAttempts, setMaxAttempts] = useState(3);
  const [maxDev, setMaxDev] = useState(20); // all planned work items
  const [costCap, setCostCap] = useState(25);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setVenture(productId ?? ventures[0]?.id ?? "");
      setError(null);
    }
  }, [open, productId, ventures]);
  useEffect(() => setStages([...PIPELINES[graph]]), [graph]);

  // A mission that writes code needs a repository with a first commit: say so here, with the fix, not after launch.
  const needsCode = graph !== "growth" && (stages.includes("dev") || stages.includes("devops"));
  const hasRepo = ventures.find((v) => v.id === venture)?.repoUrl != null;
  const [repoEmpty, setRepoEmpty] = useState<{ live: boolean } | null>(null);
  const [initializing, startInit] = useTransition();
  useEffect(() => {
    setRepoEmpty(null);
    if (!open || !venture || !needsCode || !hasRepo) return;
    let cancelled = false;
    void getRepoSetup(venture).then((res) => {
      if (!cancelled && res.ok && res.data.report?.repo?.empty) setRepoEmpty({ live: res.data.actionsMode === "live" });
    });
    return () => {
      cancelled = true;
    };
  }, [open, venture, needsCode, hasRepo]);
  const initialize = () =>
    startInit(async () => {
      const res = await initializeRepo(venture);
      if (!res.ok) return setError(res.error);
      setRepoEmpty(null);
      toast({ title: t("ventures:repo.initialized"), tone: "good" });
    });

  const toggleStage = (r: AgentRole) => setStages((s) => (s.includes(r) ? (s.length > 1 ? s.filter((x) => x !== r) : s) : PIPELINES[graph].filter((x) => x === r || s.includes(x))));

  const submit = () => {
    if (goal.trim().length < 10) return setError(t("runs:launch.goalTooShort"));
    start(async () => {
      const res = await launchRun(venture, {
        graph,
        goal: goal.trim(),
        stages: stages.length === PIPELINES[graph].length ? undefined : stages,
        instructions: instructions.trim() || null,
        requireApprovals,
        maxAttemptsPerStage: maxAttempts,
        maxDevWorkItems: maxDev,
        costLimitUsd: costCap,
      });
      if (!res.ok) return setError(res.error);
      toast({ title: t("runs:launch.submit"), body: goal.trim(), tone: "good" });
      onClose();
      setGoal("");
      router.push(`/runs/${res.data.id}`);
    });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={t("runs:launch.title")}
      description={t("runs:launch.subtitle")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t("action.cancel")}</Button>
          <Button variant="primary" onClick={submit} disabled={pending || !venture || (repoEmpty?.live ?? false)}>
            <Rocket className="h-4 w-4 rtl:-scale-x-100" />
            {pending ? t("runs:launch.submitting") : t("runs:launch.submit")}
          </Button>
        </>
      }
    >
      {ventures.length === 0 ? (
        <p className="text-sm text-ink-3">{t("runs:launch.noVentures")}</p>
      ) : (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("runs:launch.venture")}>
              <Select value={venture} onChange={(e) => setVenture(e.target.value)}>
                {ventures.map((v) => (
                  <option key={v.id} value={v.id}>{v.name}</option>
                ))}
              </Select>
            </Field>
            <Field label={t("runs:launch.workflow")}>
              <Segmented
                value={graph}
                onChange={setGraph}
                className="flex w-full [&>button]:flex-1"
                items={[
                  { value: "build", label: t("graph.build") },
                  { value: "growth", label: t("graph.growth") },
                  { value: "release", label: t("graph.release") },
                ]}
              />
            </Field>
          </div>
          <div className="-mt-2 space-y-2">
            <p className="text-[12.5px] leading-relaxed text-ink-3">{t(GRAPH_HINT[graph])}</p>
            {graph === "release" && (
              <p className="flex items-start gap-2 rounded-xl border border-line bg-surface-inset/60 px-3 py-2 text-[12.5px] leading-relaxed text-ink-2">
                <GitMerge className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: AGENT_META.devops.color }} aria-hidden />
                {t("runs:launch.releaseNote")}
              </p>
            )}
          </div>

          <Field label={t("runs:launch.stages")} hint={t("runs:launch.stagesHint")}>
            <div className="flex flex-wrap items-center gap-2">
              {PIPELINES[graph].map((r, i) => {
                const on = stages.includes(r);
                return (
                  <span key={r} className="flex items-center gap-2">
                    {i > 0 && <span className="h-px w-3 bg-line-strong" aria-hidden />}
                    <button
                      type="button"
                      onClick={() => toggleStage(r)}
                      aria-pressed={on}
                      className={cn("flex items-center gap-2 rounded-full border px-3 py-1.5 text-[13px] transition-all", on ? "border-line-strong bg-surface-3 text-ink-1" : "border-line text-ink-4 line-through")}
                    >
                      <span className="h-2 w-2 rounded-full" style={{ background: on ? AGENT_META[r].color : "var(--ink-4)" }} />
                      {t(`agent.${r}` as MessageKey)}
                    </button>
                  </span>
                );
              })}
            </div>
          </Field>

          {graph !== "growth" && (stages.includes("dev") || stages.includes("devops")) && ventures.find((v) => v.id === venture)?.repoUrl === null && (
            <p className="flex items-start gap-2 rounded-xl border border-warning/35 bg-warning/[0.07] px-3 py-2 text-[12.5px] leading-relaxed text-ink-1">
              <FolderGit2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden />
              <span>
                {t("runs:launch.noRepo")}{" "}
                <a href={`/ventures/${venture}?tab=pipeline`} className="font-medium text-accent hover:underline" onClick={onClose}>
                  {t("runs:launch.noRepoLink")}
                </a>
              </span>
            </p>
          )}

          {needsCode && repoEmpty && (
            <div className="rounded-xl border border-warning/45 bg-warning/[0.09] p-3.5" role="alert">
              <div className="flex items-start gap-2.5">
                <FolderGit2 className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-medium text-ink-1">{t("ventures:repo.emptyTitle")}</div>
                  <p className="mt-0.5 text-[12.5px] leading-relaxed text-ink-2">{repoEmpty.live ? t("ventures:repo.emptyHint") : t("ventures:repo.emptyHintMock")}</p>
                </div>
              </div>
              {repoEmpty.live && (
                <div className="mt-2.5 flex justify-end">
                  <Button variant="primary" size="sm" onClick={initialize} disabled={initializing}>
                    {initializing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitBranchPlus className="h-3.5 w-3.5" />}
                    {t("ventures:repo.initialize")}
                  </Button>
                </div>
              )}
            </div>
          )}

          <Field label={t("runs:launch.goal")}>
            <Textarea value={goal} onChange={(e) => setGoal(e.target.value)} placeholder={t("runs:launch.goalPlaceholder")} rows={3} />
          </Field>
          <Field label={t("runs:launch.instructions")}>
            <Textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder={t("runs:launch.instructionsPlaceholder")} rows={2} />
          </Field>

          <button type="button" onClick={() => setAdvanced((a) => !a)} className="flex items-center gap-1.5 text-[13px] text-ink-2 hover:text-ink-1">
            <ChevronDown className={cn("h-4 w-4 transition-transform", advanced && "rotate-180")} />
            {t("runs:launch.advanced")}
          </button>
          {advanced && (
            <div className="space-y-4 rounded-2xl border border-line bg-surface-inset/60 p-4">
              <Toggle checked={requireApprovals} onChange={setRequireApprovals} label={t("runs:launch.requireApprovals")} />
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label={t("runs:launch.maxAttempts")}>
                  <Input type="number" min={1} max={6} value={maxAttempts} onChange={(e) => setMaxAttempts(Number(e.target.value))} />
                </Field>
                <Field label={t("runs:launch.maxDevItems")}>
                  <Input type="number" min={0} max={20} value={maxDev} onChange={(e) => setMaxDev(Number(e.target.value))} />
                </Field>
                <Field label={t("runs:launch.costCap")}>
                  <Input type="number" min={1} max={1000} value={costCap} onChange={(e) => setCostCap(Number(e.target.value))} />
                </Field>
              </div>
            </div>
          )}
          {error && <p className="rounded-xl border border-critical/30 bg-critical/10 px-3 py-2 text-[13px] text-critical-ink">{error}</p>}
        </div>
      )}
    </Dialog>
  );
}

const slugify = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

export function NewVentureDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [tagline, setTagline] = useState("");
  const [description, setDescription] = useState("");
  const [budget, setBudget] = useState(200);
  const [repo, setRepo] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = () =>
    start(async () => {
      const res = await createVenture({
        name: name.trim(),
        slug: slug || slugify(name),
        tagline: tagline.trim() || null,
        description: description.trim() || null,
        monthlyBudgetUsd: budget,
        repoUrl: repo.trim() || null,
      });
      if (!res.ok) return setError(res.error);
      onClose();
      router.push(`/ventures/${res.data.id}`);
    });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("ventures:new.title")}
      description={t("ventures:new.subtitle")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t("action.cancel")}</Button>
          <Button variant="primary" onClick={submit} disabled={pending || name.trim().length < 2}>{t("ventures:new.submit")}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("ventures:new.name")}>
            <Input value={name} onChange={(e) => (setName(e.target.value), !slugTouched && setSlug(slugify(e.target.value)))} />
          </Field>
          <Field label={t("ventures:new.slug")}>
            <Input value={slug} dir="ltr" onChange={(e) => (setSlugTouched(true), setSlug(slugify(e.target.value)))} />
          </Field>
        </div>
        <Field label={t("ventures:new.tagline")}>
          <Input value={tagline} onChange={(e) => setTagline(e.target.value)} />
        </Field>
        <Field label={t("ventures:new.description")}>
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("ventures:new.budget")}>
            <Input type="number" min={0} value={budget} onChange={(e) => setBudget(Number(e.target.value))} />
          </Field>
          <Field label={t("ventures:new.repo")}>
            <Input value={repo} dir="ltr" placeholder="https://github.com/…" onChange={(e) => setRepo(e.target.value)} />
          </Field>
        </div>
        {error && <p className="rounded-xl border border-critical/30 bg-critical/10 px-3 py-2 text-[13px] text-critical-ink">{error}</p>}
      </div>
    </Dialog>
  );
}
