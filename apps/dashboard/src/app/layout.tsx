import type { Metadata, Viewport } from "next";
import { Figtree, Geist_Mono, Rubik } from "next/font/google";
import { I18nProvider } from "@/i18n/client";
import { getAccent, getDensity, getI18n } from "@/i18n/server";
import "./globals.css";

const figtree = Figtree({ subsets: ["latin"], variable: "--font-figtree", display: "swap" });
const rubik = Rubik({ subsets: ["latin", "hebrew"], variable: "--font-rubik", display: "swap" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Venture Studio OS", template: "%s · Venture Studio OS" },
  description: "Command center for an autonomous AI venture studio",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f2f3f0" },
    { media: "(prefers-color-scheme: dark)", color: "#0d0e10" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // `accent` is the appearance preference: system (follow the OS) | light | dark.
  const [{ locale, dir }, accent, density] = await Promise.all([getI18n(), getAccent(), getDensity()]);
  return (
    <html lang={locale} dir={dir} data-accent={accent} data-density={density} className={`${figtree.variable} ${rubik.variable} ${geistMono.variable}`}>
      <body>
        <I18nProvider locale={locale}>{children}</I18nProvider>
      </body>
    </html>
  );
}
