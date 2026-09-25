import { Compass } from "lucide-react";
import { ButtonLink } from "@/components/ui/primitives";
import { getI18n } from "@/i18n/server";

export default async function NotFound() {
  const { t } = await getI18n();
  return (
    <div className="mx-auto mt-16 flex max-w-lg flex-col items-center text-center">
      <span className="num text-[64px] font-semibold leading-none text-gradient">404</span>
      <span className="mt-4 grid h-12 w-12 place-items-center rounded-2xl border border-line-strong bg-surface-2 text-ink-3">
        <Compass className="h-5 w-5" />
      </span>
      <h1 className="mt-5 font-display text-2xl font-medium text-ink-1">{t("state.notFound")}</h1>
      <p className="mt-2 text-[14px] leading-relaxed text-ink-3">{t("state.notFoundHint")}</p>
      <ButtonLink href="/" variant="primary" className="mt-6">
        {t("action.home")}
      </ButtonLink>
    </div>
  );
}
