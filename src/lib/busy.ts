/**
 * App-wide "something is loading" state, shown by <TopLoader />. Anything that makes the person
 * wait (a page change, fetching a task before opening it, creating a note) switches it on, so a
 * click never looks ignored. Counted, so overlapping waits keep one continuous bar.
 */

type Listener = () => void;

let active = 0;
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l());

/** For useSyncExternalStore. */
export function subscribeBusy(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const getBusy = (): boolean => active > 0;
export const getServerBusy = (): boolean => false;

/** Turns the loader on. Call the returned function (any number of times) to turn it off. */
export function beginBusy(): () => void {
  active++;
  emit();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    active = Math.max(0, active - 1);
    emit();
  };
}

/** Shows the loader while `work` runs. */
export async function withBusy<T>(work: Promise<T> | (() => Promise<T>)): Promise<T> {
  const end = beginBusy();
  try {
    return await (typeof work === "function" ? work() : work);
  } finally {
    end();
  }
}

// ---- page navigation ----

/** Gives up if a navigation never completes (blocked, or an error page that kept the URL). */
const NAV_TIMEOUT_MS = 12_000;
let endNav: (() => void) | null = null;
let navTimer: ReturnType<typeof setTimeout> | null = null;

const currentPath = () => window.location.pathname + window.location.search;

/** Called when a page change starts. Ignored when it goes to the page already open. */
export function startNavigation(href: string): void {
  if (typeof window === "undefined") return;
  let url: URL;
  try {
    url = new URL(href, window.location.href);
  } catch {
    return;
  }
  // Other sites and API/download addresses never become an in-app page.
  if (url.origin !== window.location.origin || url.pathname.startsWith("/api/")) return;
  if (url.pathname + url.search === currentPath()) return;
  finishNavigation();
  endNav = beginBusy();
  navTimer = setTimeout(finishNavigation, NAV_TIMEOUT_MS);
}

/** Called once the new page is showing. */
export function finishNavigation(): void {
  if (navTimer) clearTimeout(navTimer);
  navTimer = null;
  endNav?.();
  endNav = null;
}
