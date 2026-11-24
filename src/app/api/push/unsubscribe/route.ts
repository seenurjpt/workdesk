import { pushUnsubscribeSchema } from "@/schemas";
import { removeSubscriptionByEndpoint } from "@/server/push";
import { guardRoute } from "@/server/route-guard";

export async function POST(request: Request) {
  const guard = await guardRoute(request, "push-unsubscribe");
  if ("response" in guard) return guard.response;
  const parsed = pushUnsubscribeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ ok: false, error: "Invalid request" }, { status: 400 });
  }
  try {
    await removeSubscriptionByEndpoint(guard.userId, parsed.data.endpoint);
    return Response.json({ ok: true });
  } catch (error) {
    console.error("[push-unsubscribe]", error);
    return Response.json({ ok: false, error: "Something went wrong" }, { status: 500 });
  }
}
