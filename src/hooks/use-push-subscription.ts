"use client";

import { useCallback, useEffect, useState } from "react";

export type PushState =
  /** Still checking. */
  | "loading"
  /** This browser has no Web Push. */
  | "unsupported"
  /** iPhone/iPad in a normal Safari tab: push needs the app added to the Home Screen first. */
  | "needs-install"
  /** The server has no VAPID keys. */
  | "unconfigured"
  /** Notifications are blocked for this site. */
  | "denied"
  | "off"
  | "on";

const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";
const SYNCED_KEY = "workdesk:push-synced";

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (value.length % 4)) % 4);
  const bin = atob((value + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function isIos(): boolean {
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function standalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
  ]);
}

async function post(path: string, body: unknown): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    return { ok: res.ok && json.ok !== false, error: json.error };
  } catch {
    return { ok: false, error: "You appear to be offline" };
  }
}

/** This device's current push subscription, if any. */
export async function currentPushSubscription(): Promise<PushSubscription | null> {
  if (typeof window === "undefined" || !("PushManager" in window)) return null;
  const reg = await registration();
  return reg ? reg.pushManager.getSubscription() : null;
}

/**
 * Forgets this device's push subscription locally. Used when nobody is signed in, so a shared
 * device stops receiving the previous person's reminders. The server drops the record the next
 * time a push to it fails.
 */
export async function dropPushSubscription(): Promise<void> {
  try {
    window.sessionStorage.removeItem(SYNCED_KEY);
  } catch {
    /* storage unavailable */
  }
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  await sub?.unsubscribe().catch(() => {});
}

/** Phone and desktop push for this browser: state, and the calls that change it. */
export function usePushSubscription() {
  const [state, setState] = useState<PushState>("loading");
  const [endpoint, setEndpoint] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      setState(isIos() && !standalone() ? "needs-install" : "unsupported");
      return;
    }
    if (!PUBLIC_KEY) {
      setState("unconfigured");
      return;
    }
    if (typeof Notification !== "undefined" && Notification.permission === "denied") {
      setState("denied");
      return;
    }
    const sub = await currentPushSubscription();
    setEndpoint(sub?.endpoint ?? null);
    setState(sub ? "on" : "off");
    if (sub) {
      // Once a session, make sure the server still has it (another account may have used this
      // browser, or the record may have been removed).
      let synced = false;
      try {
        synced = window.sessionStorage.getItem(SYNCED_KEY) === sub.endpoint;
      } catch {
        /* storage unavailable */
      }
      if (!synced) {
        const res = await post("/api/push/subscribe", sub.toJSON());
        if (res.ok) {
          try {
            window.sessionStorage.setItem(SYNCED_KEY, sub.endpoint);
          } catch {
            /* storage unavailable */
          }
        }
      }
    }
  }, []);

  useEffect(() => {
    // Reads browser APIs that only exist after mount; the result arrives asynchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  /** Must run from a tap or click: browsers only show the permission prompt then. */
  const enable = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    if (!PUBLIC_KEY) return { ok: false, error: "Push is not set up on this server" };
    const permission = await Notification.requestPermission();
    window.dispatchEvent(new Event("workdesk:permission"));
    if (permission !== "granted") {
      await refresh();
      return { ok: false, error: "Notifications were not allowed" };
    }
    const reg = await registration();
    if (!reg)
      return { ok: false, error: "The app's service worker is not running. Reload and try again." };
    try {
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64UrlToBytes(PUBLIC_KEY),
        }));
      const res = await post("/api/push/subscribe", sub.toJSON());
      if (!res.ok) return res;
      try {
        window.sessionStorage.setItem(SYNCED_KEY, sub.endpoint);
      } catch {
        /* storage unavailable */
      }
      await refresh();
      return { ok: true };
    } catch (error) {
      console.error("[push] subscribe failed", error);
      return {
        ok: false,
        error:
          "This browser could not register for push. In Brave, turn on “Use Google services for push messaging”.",
      };
    }
  }, [refresh]);

  const disable = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    const sub = await currentPushSubscription();
    if (sub) {
      await post("/api/push/unsubscribe", { endpoint: sub.endpoint });
      await sub.unsubscribe().catch(() => {});
    }
    try {
      window.sessionStorage.removeItem(SYNCED_KEY);
    } catch {
      /* storage unavailable */
    }
    await refresh();
    return { ok: true };
  }, [refresh]);

  const sendTest = useCallback(() => post("/api/push/test", {}), []);

  return { state, endpoint, enable, disable, sendTest, refresh };
}
