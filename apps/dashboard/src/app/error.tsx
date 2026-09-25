"use client";

import { RotateCcw, TriangleAlert } from "lucide-react";
import { useEffect } from "react";
import { Button, ButtonLink } from "@/components/ui/primitives";
import { useI18n } from "@/i18n/client";

/** Route-level error boundary: keeps the shell (nav, live feed) and offers a retry. */
export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useI18n();
  useEffect(() => console.error(error), [error]);
  return (
    <div className="mx-auto mt-16 flex max-w-lg flex-col items-center text-center">
      <span className="grid h-14 w-14 place-items-center rounded-2xl border border-critical/30 bg-critical/10 text-critical-ink">
        <TriangleAlert className="h-6 w-6" />
      </span>
      <h1 className="mt-5 font-display text-2xl font-medium text-ink-1">{t("state.error")}</h1>
      <p className="mt-2 text-[14px] leading-relaxed text-ink-3">{t("state.errorHint")}</p>
      <div className="mt-6 flex gap-2">
        <Button variant="primary" onClick={reset}>
          <RotateCcw className="h-4 w-4" />
          {t("action.retry")}
        </Button>
        <ButtonLink href="/">{t("action.home")}</ButtonLink>
      </div>
      {error.digest && <p className="mt-6 font-mono text-[11px] text-ink-4" dir="ltr">ref {error.digest}</p>}
    </div>
  );
}
