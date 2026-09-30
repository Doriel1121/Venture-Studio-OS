"use client";

import { motion } from "motion/react";
import type { ReactNode } from "react";

/** Re-mounts on every navigation: each page settles in with a short spring instead of snapping. */
export default function StudioTemplate({ children }: { children: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", damping: 30, stiffness: 260, mass: 0.8 }}>
      {children}
    </motion.div>
  );
}
