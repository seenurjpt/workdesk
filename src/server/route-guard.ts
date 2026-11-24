import { auth } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";

/**
 * The checks every signed-in JSON route handler starts with: same origin, a session and a rate
 * limit. Returns the user id, or the error response to send.
 */
export async function guardRoute(
  request: Request,
  bucket: string,
  limit = { capacity: 20, refillPerSec: 0.5 },
): Promise<{ userId: string } | { response: Response }> {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return { response: Response.json({ ok: false, error: "Forbidden" }, { status: 403 }) };
  }
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return { response: Response.json({ ok: false, error: "Signed out" }, { status: 401 }) };
  }
  if (!rateLimit(`${bucket}:${userId}`, limit)) {
    return {
      response: Response.json({ ok: false, error: "Too many requests" }, { status: 429 }),
    };
  }
  return { userId };
}
