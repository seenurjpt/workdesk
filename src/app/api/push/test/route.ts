import { sendTestPush, vapidConfig } from "@/server/push";
import { guardRoute } from "@/server/route-guard";

/** Sends a test notification to the caller's own devices. */
export async function POST(request: Request) {
  const guard = await guardRoute(request, "push-test", { capacity: 3, refillPerSec: 0.05 });
  if ("response" in guard) return guard.response;
  if (!vapidConfig()) {
    return Response.json(
      { ok: false, error: "Push is not set up on this server" },
      { status: 503 },
    );
  }
  try {
    const out = await sendTestPush(guard.userId);
    if (out.sent === 0) {
      return Response.json(
        { ok: false, error: "No device received it. Turn push on for this device and try again." },
        { status: 404 },
      );
    }
    return Response.json({ ok: true, sent: out.sent });
  } catch (error) {
    console.error("[push-test]", error);
    return Response.json({ ok: false, error: "Something went wrong" }, { status: 500 });
  }
}
