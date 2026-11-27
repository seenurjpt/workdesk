"use client";

import { Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  finishNavigation,
  getBusy,
  getServerBusy,
  startNavigation,
  subscribeBusy,
} from "@/lib/busy";
import { BrandLoader } from "./brand-loader";

/** Below this, the wait is too short to be worth a flash of the bar. */
const SHOW_AFTER_MS = 80;
/** After this, a card with the animated logo appears too, so a slow wait is unmistakable. */
const CARD_AFTER_MS = 600;

/** Starts the loader the moment an in-app link is clicked, before Next.js has done anything. */
function onDocumentClick(e: MouseEvent) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
    return;
  const a = (e.target as Element | null)?.closest?.("a[href]");
  if (!(a instanceof HTMLAnchorElement)) return;
  if (a.target && a.target !== "_self") return;
  if (a.hasAttribute("download") || a.getAttribute("href")?.startsWith("#")) return;
  startNavigation(a.href);
}

/** Ends the navigation once the new URL is showing. */
function RouteWatcher() {
  const pathname = usePathname();
  const search = useSearchParams();
  useEffect(() => {
    finishNavigation();
  }, [pathname, search]);
  return null;
}

/**
 * The app's loading feedback: a thin glowing bar along the top of the screen while anything is
 * loading, and a small "Opening…" card with the animated logo when it takes longer.
 */
export function TopLoader() {
  const busy = useSyncExternalStore(subscribeBusy, getBusy, getServerBusy);
  const [phase, setPhase] = useState<"idle" | "loading" | "done">("idle");
  const [card, setCard] = useState(false);

  useEffect(() => {
    document.addEventListener("click", onDocumentClick, true);
    return () => document.removeEventListener("click", onDocumentClick, true);
  }, []);

  useEffect(() => {
    if (busy) {
      const show = setTimeout(() => setPhase("loading"), SHOW_AFTER_MS);
      const slow = setTimeout(() => setCard(true), CARD_AFTER_MS);
      return () => {
        clearTimeout(show);
        clearTimeout(slow);
      };
    }
    // Finished: fill the bar, then fade it out. Updates run in timers, never synchronously.
    const settle = setTimeout(() => {
      setCard(false);
      setPhase((p) => (p === "loading" ? "done" : "idle"));
    }, 0);
    const reset = setTimeout(() => setPhase("idle"), 450);
    return () => {
      clearTimeout(settle);
      clearTimeout(reset);
    };
  }, [busy]);

  return (
    <>
      <Suspense fallback={null}>
        <RouteWatcher />
      </Suspense>
      <div className="top-loader" data-state={phase} aria-hidden="true">
        <span className="top-loader-bar" />
      </div>
      <div className="loading-card" data-open={card && busy} aria-live="polite">
        {card && busy && <BrandLoader size={28} label="Opening…" />}
      </div>
    </>
  );
}
