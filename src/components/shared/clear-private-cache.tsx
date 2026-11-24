"use client";

import { useEffect } from "react";
import { dropPushSubscription } from "@/hooks/use-push-subscription";
import { QUEUE_KEY } from "@/lib/offline-queue";

/**
 * Shown on the sign-in pages. Arriving here means nobody is signed in, so the copies of private
 * pages kept for offline use, any unsent offline changes and the push subscription are removed
 * from this device.
 */
export function ClearPrivateCache() {
  useEffect(() => {
    try {
      window.localStorage.removeItem(QUEUE_KEY);
    } catch {
      /* storage unavailable */
    }
    navigator.serviceWorker?.controller?.postMessage({ type: "clear-pages" });
    // Nobody is signed in: stop this device receiving the previous person's reminders.
    void dropPushSubscription().catch(() => {});
  }, []);
  return null;
}
