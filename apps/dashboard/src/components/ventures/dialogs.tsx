"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type FormEvent } from "react";
import { recordMetrics, updateVenture } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translator";
import type { MetricsSnapshot, ProductDetail, ProductStatus } from "@/lib/types";
import { Dialog, Field, Input, Select, Textarea, useToast } from "../ui/interactive";
import { Button } from "../ui/primitives";

const STATUSES: ProductStatus[] = ["idea", "validating", "building", "launched", "scaling", "paused", "archived"];

/** "" → null, else a finite non-negative number (or NaN to flag invalid input). */
const num = (s: string) => (s.trim() === "" ? null : Number(s));

export function RecordMetricsDialog({ open, onClose, productId, latest }: { open: boolean; onClose: () => void; productId: string; latest: MetricsSnapshot | null }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [v, setV] = useState({ mrr: "", users: "", signups: "", cac: "", ltv: "", churn: "" });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setV({
      mrr: latest ? String(latest.mrrUsd) : "",
      users: latest ? String(latest.activeUsers) : "",
      signups: latest ? String(latest.signups) : "",
      cac: latest?.cacUsd != null ? String(latest.cacUsd) : "",
      ltv: latest?.ltvUsd != null ? String(latest.ltvUsd) : "",
      churn: latest?.churnRate != null ? String(+(latest.churnRate * 100).toFixed(2)) : "",
    });
  }, [open, latest]);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const mrr = num(v.mrr);
    const vals = [mrr, num(v.users), num(v.signups), num(v.cac), num(v.ltv), num(v.churn)];
    const churn = num(v.churn);
    if (mrr === null || vals.some((x) => x !== null && (!Number.isFinite(x) || x < 0)) || (churn !== null && churn > 100)) {
      setError(t("ventures:record.invalid"));
      return;
    }
    setError(null);
    start(async () => {
      const res = await recordMetrics(productId, {
        mrrUsd: mrr,
        activeUsers: Math.round(num(v.users) ?? 0),
        signups: Math.round(num(v.signups) ?? 0),
        cacUsd: num(v.cac),
        ltvUsd: num(v.ltv),
        churnRate: churn === null ? null : churn / 100,
      });
      if (res.ok) {
        toast({ title: t("ventures:record.saved"), tone: "good" });
        onClose();
        router.refresh();
      } else toast({ title: t("ventures:record.failed"), body: res.error, tone: "critical" });
    });
  };

  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  const numProps = { type: "number", inputMode: "decimal" as const, min: 0, step: "any", dir: "ltr" as const };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("ventures:record.title")}
      description={t("ventures:record.subtitle")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("action.cancel")}
          </Button>
          <Button variant="primary" onClick={() => submit()} disabled={pending}>
            {pending ? t("state.loading") : t("ventures:record.submit")}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label={t("ventures:record.mrr")} className="sm:col-span-2">
          <Input {...numProps} required value={v.mrr} onChange={set("mrr")} placeholder="0" />
        </Field>
        <Field label={t("ventures:kpi.users")}>
          <Input {...numProps} step={1} value={v.users} onChange={set("users")} placeholder="0" />
        </Field>
        <Field label={t("ventures:kpi.signups")}>
          <Input {...numProps} step={1} value={v.signups} onChange={set("signups")} placeholder="0" />
        </Field>
        <Field label={t("ventures:record.cac")} hint={t("ventures:record.optional")}>
          <Input {...numProps} value={v.cac} onChange={set("cac")} />
        </Field>
        <Field label={t("ventures:record.ltv")} hint={t("ventures:record.optional")}>
          <Input {...numProps} value={v.ltv} onChange={set("ltv")} />
        </Field>
        <Field label={t("ventures:record.churn")} hint={t("ventures:record.churnHint")} className="sm:col-span-2">
          <Input {...numProps} max={100} value={v.churn} onChange={set("churn")} />
        </Field>
        {error && <p className="text-[12.5px] text-critical-ink sm:col-span-2">{error}</p>}
        <button type="submit" className="hidden" />
      </form>
    </Dialog>
  );
}

export function EditVentureDialog({ open, onClose, product }: { open: boolean; onClose: () => void; product: ProductDetail }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const init = () => ({
    tagline: product.tagline ?? "",
    description: product.description ?? "",
    status: product.status,
    budget: String(product.budget.monthlyBudgetUsd ?? 0),
    repoUrl: product.repoUrl ?? "",
    vision: product.profile?.vision ?? "",
    mission: product.profile?.mission ?? "",
    valueProposition: product.profile?.valueProposition ?? "",
    problemStatement: product.profile?.problemStatement ?? "",
  });
  const [v, setV] = useState(init);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setV(init());
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, product]);

  const submit = () => {
    const budget = Number(v.budget);
    if (!Number.isFinite(budget) || budget < 0) return setError(t("ventures:edit.invalidBudget"));
    const repo = v.repoUrl.trim();
    if (repo && !/^https?:\/\/\S+$/i.test(repo)) return setError(t("ventures:edit.invalidUrl"));
    setError(null);
    const orNull = (s: string) => (s.trim() ? s.trim() : null);
    start(async () => {
      // Send every editable field so nothing falls back to a server default.
      const res = await updateVenture(product.id, {
        tagline: orNull(v.tagline),
        description: orNull(v.description),
        status: v.status,
        monthlyBudgetUsd: budget,
        repoUrl: repo || null,
        profile: {
          vision: orNull(v.vision),
          mission: orNull(v.mission),
          valueProposition: orNull(v.valueProposition),
          problemStatement: orNull(v.problemStatement),
        },
      });
      if (res.ok) {
        toast({ title: t("ventures:edit.saved"), tone: "good" });
        onClose();
        router.refresh();
      } else toast({ title: t("ventures:edit.failed"), body: res.error, tone: "critical" });
    });
  };

  const set = (k: keyof ReturnType<typeof init>) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setV((s) => ({ ...s, [k]: e.target.value }));

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={t("ventures:edit.title")}
      description={t("ventures:edit.subtitle", { name: product.name })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("action.cancel")}
          </Button>
          <Button variant="primary" onClick={submit} disabled={pending}>
            {pending ? t("state.loading") : t("action.save")}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("ventures:new.tagline")} className="sm:col-span-2">
          <Input value={v.tagline} onChange={set("tagline")} maxLength={200} />
        </Field>
        <Field label={t("ventures:edit.status")}>
          <Select value={v.status} onChange={set("status")}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`productStatus.${s}` as MessageKey)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("ventures:new.budget")}>
          <Input type="number" inputMode="decimal" min={0} step="any" dir="ltr" value={v.budget} onChange={set("budget")} />
        </Field>
        <Field label={t("ventures:edit.repo")} className="sm:col-span-2">
          <Input type="url" dir="ltr" value={v.repoUrl} onChange={set("repoUrl")} placeholder="https://github.com/…" />
        </Field>
        <Field label={t("ventures:new.description")} className="sm:col-span-2">
          <Textarea value={v.description} onChange={set("description")} maxLength={4000} />
        </Field>
        <div className="eyebrow pt-2 sm:col-span-2">{t("ventures:edit.strategy")}</div>
        <Field label={t("ventures:knowledge.vision")} className="sm:col-span-2">
          <Textarea value={v.vision} onChange={set("vision")} />
        </Field>
        <Field label={t("ventures:knowledge.mission")} className="sm:col-span-2">
          <Textarea value={v.mission} onChange={set("mission")} />
        </Field>
        <Field label={t("ventures:knowledge.valueProp")} className="sm:col-span-2">
          <Textarea value={v.valueProposition} onChange={set("valueProposition")} />
        </Field>
        <Field label={t("ventures:knowledge.problem")} className="sm:col-span-2">
          <Textarea value={v.problemStatement} onChange={set("problemStatement")} />
        </Field>
        {error && <p className="text-[12.5px] text-critical-ink sm:col-span-2">{error}</p>}
      </div>
    </Dialog>
  );
}
