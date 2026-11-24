import { pushSubscribeSchema } from "@/schemas";
import { saveSubscription, vapidConfig } from "@/server/push";
import { guardRoute } from "@/server/route-guard";

/** Stores this browser's push subscription. Also called by the service worker when it changes. */
export async function POST(request: Request) {
  const guard = await guardRoute(request, "push-subscribe");
  if ("response" in guard) return guard.response;
  if (!vapidConfig()) {
    return Response.json(
      { ok: false, error: "Push is not set up on this server" },
      { status: 503 },
    );
  }
  const parsed = pushSubscribeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid request" },
      { status: 400 },
    );
  }
  try {
    await saveSubscription(guard.userId, parsed.data, request.headers.get("user-agent"));
    return Response.json({ ok: true });
  } catch (error) {
    console.error("[push-subscribe]", error);
    return Response.json({ ok: false, error: "Something went wrong" }, { status: 500 });
  }
}
