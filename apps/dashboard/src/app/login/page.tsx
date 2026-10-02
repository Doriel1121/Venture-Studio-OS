import { login } from "./actions";
import { getI18n } from "@/i18n/server";
import { LogoMark } from "@/components/shell/logo";
import { Button } from "@/components/ui/primitives";
import { Input } from "@/components/ui/interactive";
import { safeNextPath } from "@/lib/session";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const { error, next } = await searchParams;
  const { t } = await getI18n();
  const dest = safeNextPath(next ?? null);

  return (
    <main className="flex min-h-[calc(100dvh/var(--z))] items-center justify-center px-4">
      <form action={login} className="panel w-full max-w-sm rounded-[32px] p-8 shadow-[var(--shadow-pop)]">
        <LogoMark size={44} />
        <p className="eyebrow mt-6">{t("auth:eyebrow")}</p>
        <h1 className="mt-1 font-display text-[34px] font-semibold leading-none tracking-[-0.035em] text-ink-1">{t("auth:title")}</h1>
        <p className="mt-3 text-[13.5px] leading-relaxed text-ink-3">{t("auth:hint")}</p>
        <input type="hidden" name="next" value={dest} />
        <label className="mt-6 block text-[12.5px] text-ink-2" htmlFor="password">
          {t("auth:password")}
        </label>
        <Input id="password" name="password" type="password" autoComplete="current-password" required autoFocus className="mt-1.5" />
        {error === "1" && <p className="mt-3 text-[13px] text-critical-ink">{t("auth:invalid")}</p>}
        <Button type="submit" variant="primary" className="mt-6 w-full">
          {t("auth:submit")}
        </Button>
      </form>
    </main>
  );
}
