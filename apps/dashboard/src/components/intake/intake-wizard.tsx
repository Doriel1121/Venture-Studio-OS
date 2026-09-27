"use client";

import { ArrowUp, Loader2, Rocket } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { approveBlueprint, intakeTurn, type IntakeMessage } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import { Field, Input, useToast } from "../ui/interactive";
import { Button, cn } from "../ui/primitives";
import { BLUEPRINT_FIELDS, BlueprintFields, emptyBlueprintValues, type BlueprintValues } from "./blueprint-card";

interface ChatMessage extends IntakeMessage {
  id: string;
}

export function IntakeWizard() {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [launching, startLaunch] = useTransition();
  const [messages, setMessages] = useState<ChatMessage[]>(() => [{ id: "opening", role: "assistant", content: t("intake:opening") }]);
  const [draft, setDraft] = useState("");
  const [blueprint, setBlueprint] = useState<BlueprintValues>(emptyBlueprintValues);
  const [complete, setComplete] = useState(false);
  const [missing, setMissing] = useState<string[]>([...BLUEPRINT_FIELDS]);
  const [name, setName] = useState("");
  const [budget, setBudget] = useState(200);
  const [error, setError] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [messages, pending]);

  const send = () => {
    const content = draft.trim();
    if (!content || pending) return;
    const history: IntakeMessage[] = [...messages.filter((message) => message.content), { role: "user", content }];
    setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "user", content }]);
    setDraft("");
    setError(null);
    start(async () => {
      const res = await intakeTurn({ messages: history, blueprint });
      if (!res.ok) {
        setError(res.error || t("intake:error"));
        return;
      }
      setBlueprint(res.data.blueprint);
      setComplete(res.data.complete);
      setMissing(res.data.missing);
      setMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "assistant", content: res.data.reply }]);
    });
  };

  const launch = () => {
    if (!complete || name.trim().length < 2 || launching) return;
    setError(null);
    startLaunch(async () => {
      const res = await approveBlueprint({ name: name.trim(), monthlyBudgetUsd: budget, blueprint, graph: "build" });
      if (!res.ok) {
        setError(res.error || t("intake:error"));
        return;
      }
      toast({ title: t("intake:approve"), body: name.trim(), tone: "good" });
      router.push(`/ventures/${res.data.productId}?tab=pipeline`);
    });
  };

  const fieldLabel: Record<string, MessageKey> = {
    coreProblem: "intake:field.coreProblem",
    solution: "intake:field.solution",
    targetAudience: "intake:field.targetAudience",
    businessModel: "intake:field.businessModel",
    technicalConstraints: "intake:field.technicalConstraints",
  };
  const missingLabels = missing.map((fieldName) => t(fieldLabel[fieldName] ?? "intake:field.coreProblem")).join(", ");

  return (
    <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-6">
      <section className="panel flex min-h-[70vh] flex-col overflow-hidden">
        <header className="border-b border-line px-5 py-4">
          <p className="eyebrow">{t("intake:agent")}</p>
          <h1 className="mt-1 font-display text-[22px] font-medium tracking-tight text-ink-1">{t("intake:title")}</h1>
          <p className="mt-1 max-w-[62ch] text-[13px] leading-relaxed text-ink-3">{t("intake:subtitle")}</p>
        </header>
        <div ref={scroller} className="flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
          {messages.map((message) => (
            <div key={message.id} className={cn("flex", message.role === "user" ? "justify-end" : "justify-start")}>
              <div className={cn("max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed", message.role === "user" ? "bg-accent text-accent-ink" : "border border-line bg-surface-2 text-ink-1")}>
                <p className="mb-1 text-[10.5px] uppercase tracking-wide opacity-70">{message.role === "user" ? t("intake:you") : t("intake:agent")}</p>
                {message.content || "…"}
              </div>
            </div>
          ))}
          {pending && (
            <p className="flex items-center gap-2 px-1 text-[12.5px] text-ink-3">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t("intake:sending")}
            </p>
          )}
        </div>
        <form
          className="border-t border-line p-3"
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <div className="flex items-end gap-2">
            <textarea
              value={draft}
              rows={2}
              placeholder={t("intake:placeholder")}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  send();
                }
              }}
              className="min-h-11 flex-1 resize-none rounded-2xl border border-line bg-surface-inset px-3 py-2.5 text-[13.5px] text-ink-1 outline-none placeholder:text-ink-4 focus:border-line-strong"
            />
            <Button type="submit" variant="primary" size="icon" disabled={pending || !draft.trim()} aria-label={t("intake:send")}>
              <ArrowUp className="h-4 w-4" />
            </Button>
          </div>
        </form>
      </section>

      <aside className="panel space-y-5 p-5 sm:p-6 lg:sticky lg:top-6" aria-live="polite">
        <div>
          <p className="eyebrow">{t("intake:cardEyebrow")}</p>
          <h2 className="mt-1 font-display text-[20px] font-medium tracking-tight text-ink-1">{t("intake:cardTitle")}</h2>
        </div>
        <BlueprintFields values={blueprint} />
        <div className="space-y-4 border-t border-line pt-4">
          <Field label={t("intake:name")}>
            <Input value={name} onChange={(event) => setName(event.target.value)} placeholder={blueprint.solution?.slice(0, 48) ?? ""} />
          </Field>
          <Field label={t("intake:budget")}>
            <Input type="number" min={0} max={1_000_000} value={budget} onChange={(event) => setBudget(Number(event.target.value))} />
          </Field>
          <p className="text-[12.5px] leading-relaxed text-ink-3">
            {complete ? t("intake:approveHint") : t("intake:missing", { fields: missingLabels || "—" })}
          </p>
          <Button variant="primary" className="w-full" disabled={!complete || name.trim().length < 2 || launching} onClick={launch}>
            <Rocket className="h-4 w-4 rtl:-scale-x-100" />
            {launching ? t("intake:approving") : t("intake:approve")}
          </Button>
          {error && <p className="rounded-xl border border-critical/30 bg-critical/10 px-3 py-2 text-[13px] text-critical-ink">{error}</p>}
        </div>
      </aside>
    </div>
  );
}
