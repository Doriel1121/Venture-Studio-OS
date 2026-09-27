import type { Metadata } from "next";
import { IntakeWizard } from "@/components/intake/intake-wizard";
import { getI18n } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t("intake:title") };
}

export default function IntakePage() {
  return <IntakeWizard />;
}
