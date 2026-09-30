"use client";

import { Power, ShieldCheck, ShieldOff } from "lucide-react";
import { motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setKillSwitch } from "@/app/(studio)/governance/actions";
import { useI18n } from "@/i18n/client";
import { Dialog, Field, Textarea, useToast } from "../ui/interactive";
import { Button, cn } from "../ui/primitives";
import type { KillSwitchState } from "./types";

/** The emergency stop. Engaging it denies every real-world action (reads included) until it is released. */
export function KillSwitchCard({ state }: { state: KillSwitchState }) {
  const { t, f } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  const [busy, start] = useTransition();
  const engaged = state.engaged;

  const confirm = () => {
    if (!engaged && !reason.trim()) {
      setMissing(true);
      return;
    }
    start(async () => {
      const res = await setKillSwitch(!engaged, reason.trim() || null);
      if (res.ok) {
        toast({ title: t(engaged ? "governance:kill.releasedToast" : "governance:kill.engagedToast"), tone: engaged ? "good" : "critical" });
        setOpen(false);
        setReason("");
        router.refresh();
      } else toast({ title: t("governance:error.save"), body: res.error, tone: "critical" });
    });
  };

  return (
    <section
      className={cn(
        "panel relative overflow-hidden",
        engaged ? "ring-2 ring-critical/60" : "",
      )}
      aria-labelledby="kill-title"
    >
      {engaged && (
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-1.5"
          style={{ background: "repeating-linear-gradient(135deg, var(--critical) 0 12px, color-mix(in oklab, var(--critical) 30%, black) 12px 24px)" }}
          aria-hidden
        />
      )}
      <div className="relative grid gap-6 p-5 sm:p-7 lg:grid-cols-[auto_1fr_auto] lg:items-center lg:gap-8">
        {/* The switch itself */}
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t(engaged ? "governance:kill.release" : "governance:kill.engage")}
          className="group relative mx-auto grid h-32 w-32 shrink-0 place-items-center rounded-full lg:mx-0"
        >
          <span className={cn("absolute inset-0 rounded-full transition-colors duration-300", engaged ? "bg-critical/15" : "bg-surface-2 group-hover:bg-critical/10")} aria-hidden />
          {engaged && <span className="absolute inset-0 rounded-full" style={{ boxShadow: "0 0 0 2px var(--critical)", animation: "pulse-ring 1.8s var(--ease-out) infinite" }} aria-hidden />}
          <motion.span
            whileTap={{ scale: 0.94 }}
            className={cn(
              "relative grid h-24 w-24 place-items-center rounded-full transition-all duration-300",
              engaged
                ? "bg-critical shadow-[var(--shadow-lift)]"
                : "bg-surface-1 shadow-[var(--shadow-lift)] ring-1 ring-line group-hover:ring-critical/40",
            )}
          >
            <Power className={cn("h-10 w-10 transition-colors", engaged ? "text-white" : "text-critical-ink/80 group-hover:text-critical-ink")} strokeWidth={2.4} aria-hidden />
          </motion.span>
        </button>

        {/* State */}
        <div className="min-w-0 text-center lg:text-start">
          <div className="eyebrow flex items-center justify-center gap-2 lg:justify-start">
            {engaged ? <ShieldOff className="h-3.5 w-3.5 text-critical-ink" aria-hidden /> : <ShieldCheck className="h-3.5 w-3.5 text-good-ink" aria-hidden />}
            {t("governance:kill.eyebrow")}
          </div>
          <h2 id="kill-title" className={cn("mt-2 font-display text-[26px] font-semibold leading-tight tracking-tight sm:text-[32px]", engaged ? "text-critical-ink" : "text-ink-1")}>
            {t(engaged ? "governance:kill.engagedTitle" : "governance:kill.armedTitle")}
          </h2>
          <p className="mx-auto mt-2 max-w-2xl text-[14px] leading-relaxed text-ink-2 lg:mx-0">{t(engaged ? "governance:kill.engagedBody" : "governance:kill.armedBody")}</p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[12.5px] lg:justify-start">
            <span className="inline-flex items-center gap-2 text-ink-1">
              <span className={cn("h-2 w-2 rounded-full", engaged ? "bg-critical-ink" : "bg-good-ink")} aria-hidden />
              {t(engaged ? "governance:kill.stateEngaged" : "governance:kill.stateArmed")}
            </span>
            {state.changedAt && <span className="text-ink-3">{t("governance:kill.changedAt", { time: f.dateTime(state.changedAt) })}</span>}
            {state.reason && (
              <span className="min-w-0 text-ink-2">
                {t("governance:kill.reason")}: <span dir="auto" className="text-ink-1 rtl:text-right">“{state.reason}”</span>
              </span>
            )}
          </div>
        </div>

        <div className="flex justify-center lg:justify-end">
          <Button variant={engaged ? "good" : "danger"} size="lg" onClick={() => setOpen(true)} className="min-w-52">
            <Power className="h-4 w-4" aria-hidden />
            {t(engaged ? "governance:kill.release" : "governance:kill.engage")}
          </Button>
        </div>
      </div>

      <Dialog
        open={open}
        onClose={() => !busy && setOpen(false)}
        size="sm"
        title={t(engaged ? "governance:kill.releaseTitle" : "governance:kill.engageTitle")}
        description={t(engaged ? "governance:kill.releaseBody" : "governance:kill.engageBody")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
              {t("action.cancel")}
            </Button>
            <Button variant={engaged ? "good" : "danger"} onClick={confirm} disabled={busy}>
              <Power className="h-4 w-4" aria-hidden />
              {t(engaged ? "governance:kill.releaseConfirm" : "governance:kill.engageConfirm")}
            </Button>
          </>
        }
      >
        <Field
          label={t(engaged ? "governance:kill.releaseReason" : "governance:kill.engageReason")}
          hint={missing ? <span className="text-critical-ink">{t("governance:kill.reasonRequired")}</span> : t(engaged ? "governance:kill.releaseReasonHint" : "governance:kill.engageReasonHint")}
        >
          <Textarea
            value={reason}
            maxLength={500}
            onChange={(e) => {
              setReason(e.target.value);
              if (e.target.value.trim()) setMissing(false);
            }}
            placeholder={t(engaged ? "governance:kill.releasePlaceholder" : "governance:kill.engagePlaceholder")}
            dir={reason ? "auto" : undefined}
          />
        </Field>
      </Dialog>
    </section>
  );
}
