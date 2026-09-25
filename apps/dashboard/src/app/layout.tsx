import type { Metadata, Viewport } from "next";
import { Heebo, Instrument_Serif, Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import { AppShell } from "@/components/shell/app-shell";
import { I18nProvider } from "@/i18n/client";
import { getAccent, getI18n } from "@/i18n/server";
import { api, safe } from "@/lib/api";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const grotesk = Space_Grotesk({ subsets: ["latin"], variable: "--font-grotesk", display: "swap" });
const heebo = Heebo({ subsets: ["hebrew", "latin"], variable: "--font-heebo", display: "swap" });
const instrument = Instrument_Serif({ subsets: ["latin"], weight: "400", style: ["normal", "italic"], variable: "--font-instrument", display: "swap" });
const jetbrains = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Venture Studio OS", template: "%s · Venture Studio OS" },
  description: "Command center for an autonomous AI venture studio",
};

export const viewport: Viewport = { themeColor: "#05060a", width: "device-width", initialScale: 1, viewportFit: "cover" };

export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [{ locale, dir }, accent] = await Promise.all([getI18n(), getAccent()]);
  const [ventures, pending, health, events] = await Promise.all([
    safe(api.products()),
    safe(api.approvals({ status: "pending", limit: 200 })),
    safe(api.health()),
    safe(api.events({ limit: 40 })),
  ]);

  return (
    <html lang={locale} dir={dir} data-accent={accent} className={`${inter.variable} ${grotesk.variable} ${heebo.variable} ${instrument.variable} ${jetbrains.variable}`}>
      <body>
        <I18nProvider locale={locale}>
          <AppShell
            ventures={ventures ?? []}
            pendingApprovals={pending?.length ?? 0}
            llmMode={health?.llmMode ?? null}
            orchestratorUp={health !== null}
            initialEvents={events ?? []}
          >
            {children}
          </AppShell>
        </I18nProvider>
      </body>
    </html>
  );
}
