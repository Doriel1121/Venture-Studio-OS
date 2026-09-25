"use client";

import { createContext, useContext } from "react";
import type { ProductSummary } from "@/lib/types";

export interface ShellValue {
  ventures: ProductSummary[];
  pendingApprovals: number;
  llmMode: "mock" | "live" | null;
  orchestratorUp: boolean;
  canSignOut: boolean;
  openPalette: () => void;
  openLaunch: (productId?: string) => void;
  openNewVenture: () => void;
}

export const ShellContext = createContext<ShellValue>({
  ventures: [],
  pendingApprovals: 0,
  llmMode: null,
  orchestratorUp: false,
  canSignOut: false,
  openPalette: () => {},
  openLaunch: () => {},
  openNewVenture: () => {},
});

/** Shell data and global actions (palette, launch mission, new venture) for any client component. */
export const useShell = () => useContext(ShellContext);
