/** Control-center tabs (shared by the server page and the client component, so it lives outside "use client"). */
export const TABS = ["overview", "pipeline", "preview", "artifacts", "knowledge", "memory"] as const;
export type Tab = (typeof TABS)[number];

export const isTab = (v: string | undefined | null): v is Tab => (TABS as readonly string[]).includes(v ?? "");
