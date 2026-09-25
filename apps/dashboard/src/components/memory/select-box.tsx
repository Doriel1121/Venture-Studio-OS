"use client";

import { ChevronDown } from "lucide-react";
import type { ComponentProps } from "react";
import { Select } from "../ui/interactive";

/** The shared Select with a chevron affordance (the native arrow is hidden by `appearance-none`). */
export function SelectBox(props: ComponentProps<"select">) {
  return (
    <div className="relative min-w-0">
      <Select {...props} className="pe-9" />
      <ChevronDown className="pointer-events-none absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" aria-hidden />
    </div>
  );
}
