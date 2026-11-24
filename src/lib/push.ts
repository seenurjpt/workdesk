/**
 * Shared by the browser, the service-worker routes and the server sender.
 * Nothing here may import server-only code.
 */

/**
 * Hosts of the browser push services. A subscription endpoint is a URL the server will POST to,
 * so anything else is refused: otherwise a crafted "subscription" could make the server send
 * requests to arbitrary (including internal) addresses.
 */
const PUSH_HOSTS: (string | RegExp)[] = [
  "fcm.googleapis.com", // Chrome, Edge on Android, Samsung Internet, Opera, Brave
  "android.googleapis.com", // older Chrome subscriptions
  /^[a-z0-9-]+\.push\.services\.mozilla\.com$/, // Firefox
  /^[a-z0-9-]+\.push\.apple\.com$/, // Safari and iPhone Home Screen apps
  /^[a-z0-9-]+\.notify\.windows\.com$/, // Edge on Windows
];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS.some((h) => (typeof h === "string" ? h === host : h.test(host)));
}

/** "Chrome on Android", from the user agent. Only a label for the device list. */
export function deviceLabelFrom(userAgent: string | null | undefined): string {
  const ua = userAgent ?? "";
  const os = /Android/i.test(ua)
    ? "Android"
    : /iPhone|iPad|iPod/i.test(ua)
      ? "iPhone"
      : /Windows/i.test(ua)
        ? "Windows"
        : /Mac OS X|Macintosh/i.test(ua)
          ? "Mac"
          : /CrOS/i.test(ua)
            ? "ChromeOS"
            : /Linux/i.test(ua)
              ? "Linux"
              : "";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /SamsungBrowser/.test(ua)
        ? "Samsung Internet"
        : /Firefox\/|FxiOS/.test(ua)
          ? "Firefox"
          : /Chrome\/|CriOS/.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : "";
  if (browser && os) return `${browser} on ${os}`;
  return browser || os || "Unknown device";
}

/** What the server puts in a push message (encrypted end to end by the protocol). */
export type PushPayload =
  | {
      kind: "single";
      /** `${taskId}:${reminderId}` */
      id: string;
      taskId: string;
      reminderId: string;
      title: string;
      body: string;
      tag: string;
      at: string;
      dueAt: string | null;
      allDay: boolean;
      projectName: string | null;
    }
  | {
      kind: "summary";
      title: string;
      body: string;
      tag: string;
      /** Ids of the reminders it covers, so an open app can mark them as fired. */
      ids: string[];
    }
  | { kind: "test"; title: string; body: string; tag: string };

/** Push services cap a message at about 4 KB; stay well below it. */
export const MAX_PAYLOAD_BYTES = 3000;
