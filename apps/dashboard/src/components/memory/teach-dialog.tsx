"use client";

import { Boxes, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { teachMemory } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { ALL_ROLES } from "@/lib/agents";
import type { AgentRole, MemoryKind, MemoryScope } from "@/lib/types";
import { Dialog, Field, Input, Textarea, useToast } from "../ui/interactive";
import { SelectBox } from "./select-box";
import { Button, cn } from "../ui/primitives";
import { KIND_ICON, KINDS } from "./memory-card";

export function TeachDialog({
  open,
  onClose,
  products,
  defaults,
}: {
  open: boolean;
  onClose: () => void;
  products: Array<{ id: string; name: string }>;
  defaults: { scope?: MemoryScope; venture?: string; agent?: AgentRole | "" };
}) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [scope, setScope] = useState<MemoryScope>("studio");
  const [venture, setVenture] = useState("");
  const [agent, setAgent] = useState<AgentRole | "">("");
  const [kind, setKind] = useState<MemoryKind>("lesson");
  const [content, setContent] = useState("");
  const [tags, setTags] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setScope(defaults.scope ?? "studio");
    setVenture(defaults.venture ?? "");
    setAgent(defaults.agent ?? "");
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const tagList = tags
    .split(/[,،]/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 20);

  const submit = () => {
    if (content.trim().length < 10) return setError(t("memory:teach.tooShort"));
    if (scope === "product" && !venture) return setError(t("memory:teach.needVenture"));
    setError(null);
    start(async () => {
      const res = await teachMemory({ scope, productId: scope === "product" ? venture : null, agentRole: agent || null, kind, content: content.trim(), tags: tagList.map((s) => s.slice(0, 40)) });
      if (!res.ok) {
        toast({ title: t("memory:teach.failed"), body: res.error, tone: "critical" });
        return;
      }
      toast(
        res.data.merged
          ? { title: t("memory:teach.merged"), body: t("memory:teach.mergedBody"), tone: "default" }
          : { title: t("memory:teach.saved"), body: t("memory:teach.savedBody"), tone: "good" },
      );
      setContent("");
      setTags("");
      onClose();
      router.refresh();
    });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={t("memory:teach.title")}
      description={t("memory:teach.subtitle")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("action.cancel")}
          </Button>
          <Button variant="primary" onClick={submit} disabled={pending}>
            {pending ? t("memory:teach.submitting") : t("memory:teach.submit")}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div>
          <div className="mb-2 text-[12.5px] font-medium text-ink-2">{t("memory:teach.scope")}</div>
          <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup">
            {(["studio", "product"] as const).map((s) => {
              const Icon = s === "studio" ? Sparkles : Boxes;
              const on = scope === s;
              return (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setScope(s)}
                  className={cn("flex min-h-12 items-start gap-3 rounded-2xl border p-3 text-start transition-colors", on ? "border-accent-line bg-accent-soft" : "border-line bg-surface-inset/60 hover:border-line-strong")}
                >
                  <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", on ? "text-accent" : "text-ink-3")} aria-hidden />
                  <span>
                    <span className="block text-[13.5px] font-medium text-ink-1">{s === "studio" ? t("memory:teach.scopeStudio") : t("memory:teach.scopeProduct")}</span>
                    <span className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-ink-3">{s === "studio" ? t("memory:scope.studioBody") : t("memory:scope.productBody")}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {scope === "product" && (
            <Field label={t("memory:teach.venture")}>
              <SelectBox value={venture} onChange={(e) => setVenture(e.target.value)}>
                <option value="">{t("memory:teach.chooseVenture")}</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </SelectBox>
            </Field>
          )}
          <Field label={t("memory:teach.agent")}>
            <SelectBox value={agent} onChange={(e) => setAgent(e.target.value as AgentRole | "")}>
              <option value="">{t("memory:teach.agentAll")}</option>
              {ALL_ROLES.map((r) => (
                <option key={r} value={r}>
                  {t(`agent.${r}` as MessageKey)} — {t(`agentTitle.${r}` as MessageKey)}
                </option>
              ))}
            </SelectBox>
          </Field>
        </div>

        <div>
          <div className="mb-2 text-[12.5px] font-medium text-ink-2">{t("memory:teach.kind")}</div>
          <div className="flex flex-wrap gap-2" role="radiogroup">
            {KINDS.map((k) => {
              const Icon = KIND_ICON[k];
              const on = kind === k;
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setKind(k)}
                  title={t(`memory:kindHint.${k}` as MessageKey)}
                  className={cn("inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 text-[13px] transition-colors", on ? "border-accent-line bg-accent-soft text-ink-1" : "border-line-strong text-ink-2 hover:text-ink-1")}
                >
                  <Icon className={cn("h-3.5 w-3.5", on ? "text-accent" : "text-ink-3")} aria-hidden />
                  {t(`memory:kind.${k}` as MessageKey)}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-[12px] text-ink-3">{t(`memory:kindHint.${kind}` as MessageKey)}</p>
        </div>

        <Field label={t("memory:teach.content")} hint={t("memory:teach.contentHint", { count: content.length })}>
          <Textarea value={content} onChange={(e) => setContent(e.target.value.slice(0, 4000))} placeholder={t("memory:teach.contentPlaceholder")} rows={5} />
        </Field>

        <Field label={t("memory:teach.tags")} hint={t("memory:teach.tagsHint")}>
          <Input value={tags} onChange={(e) => setTags(e.target.value)} placeholder={t("memory:teach.tagsPlaceholder")} />
        </Field>
        {tagList.length > 0 && (
          <div className="-mt-2 flex flex-wrap gap-1.5">
            {tagList.map((tag) => (
              <span key={tag} className="rounded-md bg-surface-inset px-1.5 py-0.5 font-mono text-[11px] text-ink-2">
                #{tag}
              </span>
            ))}
          </div>
        )}

        {error && (
          <p className="rounded-xl border border-critical/30 bg-critical/10 px-3 py-2 text-[12.5px] text-critical-ink" role="alert">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
