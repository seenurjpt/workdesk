import { createHash, timingSafeEqual } from "node:crypto";
import { dispatchDueReminders, vapidConfig } from "@/server/push";

/** One run can take a while with many users; the work per run is capped in dispatchDueReminders. */
export const maxDuration = 60;

const digest = (s: string) => createHash("sha256").update(s).digest();

/** Constant-time check of `Authorization: Bearer <CRON_SECRET>`. */
function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || secret.length < 16) return false;
  const header = request.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  // Hash both sides so the comparison never leaks the secret's length.
  return timingSafeEqual(digest(given), digest(secret));
}

/**
 * Called about once a minute by an external scheduler (cron-job.org, or Vercel Cron on Pro).
 * Answers with counts only, never task content.
 */
async function handle(request: Request) {
  if (!authorized(request)) {
    return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  if (!vapidConfig()) {
    return Response.json({ ok: false, error: "Push is not set up" }, { status: 503 });
  }
  try {
    const result = await dispatchDueReminders(new Date());
    return Response.json({ ok: true, ...result });
  } catch (error) {
    console.error("[cron-reminders]", error);
    return Response.json({ ok: false, error: "Something went wrong" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
