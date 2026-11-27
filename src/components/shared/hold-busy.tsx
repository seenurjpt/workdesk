"use client";

import { useEffect } from "react";
import { beginBusy } from "@/lib/busy";

/**
 * Keeps the app's one loader (top bar and "Opening…" card) running for as long as it is on
 * screen. Put it in a `loading.tsx` skeleton: the address changes as soon as the skeleton shows,
 * which would otherwise switch the loader off while the page is still on its way.
 */
export function HoldBusy() {
  useEffect(() => beginBusy(), []);
  return null;
}
