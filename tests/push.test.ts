import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

// The real library would call Google/Mozilla. Every send is recorded instead.
const sent: { endpoint: string; payload: Record<string, unknown> }[] = [];
const failures = new Map<string, number>(); // endpoint -> HTTP status to fail with
vi.mock("web-push", () => {
  class WebPushError extends Error {
    constructor(
      message: string,
      public statusCode: number,
    ) {
      super(message);
    }
  }
  return {
    WebPushError,
    sendNotification: vi.fn(async (sub: { endpoint: string }, body: string) => {
      const status = failures.get(sub.endpoint);
      if (status) throw new WebPushError("push failed", status);
      sent.push({ endpoint: sub.endpoint, payload: JSON.parse(body) });
      return { statusCode: 201 };
    }),
  };
});

import { registerUser } from "@/server/users";
import { deleteUser } from "@/server/admin";
import { claimReminders } from "@/server/reminders";
import {
  dispatchDueReminders,
  listDevices,
  pushClaimedToOtherDevices,
  saveSubscription,
  sendPushToUser,
} from "@/server/push";
import { isAllowedPushEndpoint, deviceLabelFrom } from "@/lib/push";
import { pushSubscribeSchema } from "@/schemas";
import { Task } from "@/models/Task";
import { User } from "@/models/User";
import { PushSubscription } from "@/models/PushSubscription";
import { GET as cronGET } from "@/app/api/cron/reminders/route";

let mongod: MongoMemoryServer;
let alice: string;
let bob: string;

const NOW = new Date("2026-11-24T06:30:00Z"); // 12:00 IST
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);
const FCM = (n: number) => `https://fcm.googleapis.com/fcm/send/device-${n}`;
const keys = {
  p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
  auth: "tBHItJI5svbpez7KI4CCXg",
};

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri("workdesk-push-test");
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "test-public-key";
  process.env.VAPID_PRIVATE_KEY = "test-private-key";
  process.env.VAPID_SUBJECT = "https://workdesk.example.com";
  process.env.CRON_SECRET = "a-very-long-cron-secret-for-tests";
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  const { connectDb } = await import("@/lib/db");
  await connectDb();
  await mongoose.connection.dropDatabase();
  sent.length = 0;
  failures.clear();
  const make = async (name: string) =>
    (
      await registerUser({
        name,
        email: `${name.toLowerCase()}@example.com`,
        password: "password123",
      })
    ).id;
  alice = await make("Alice");
  bob = await make("Bob");
  await User.updateMany({}, { $set: { timezone: "Asia/Kolkata" } });
});

async function device(userId: string, n: number) {
  await saveSubscription(
    userId,
    { endpoint: FCM(n), keys },
    "Mozilla/5.0 (Linux; Android 15) Chrome/140",
  );
}

async function task(
  userId: string,
  title: string,
  reminderAt: Date,
  extra: Record<string, unknown> = {},
) {
  const doc = await Task.create({
    userId,
    title,
    dueAt: minutes(15),
    reminders: [{ at: reminderAt, offsetMin: 15 }],
    ...extra,
  });
  return { taskId: String(doc._id), reminderId: String(doc.reminders[0]._id) };
}

describe("which reminders are sent", () => {
  it("sends only due, unsent, un-dismissed reminders on open, live tasks", async () => {
    await device(alice, 1);
    await task(alice, "Due now", minutes(0));
    await task(alice, "Not yet", minutes(5));
    await task(alice, "Already sent", minutes(-1), {
      reminders: [{ at: minutes(-1), sentAt: minutes(-1) }],
    });
    await task(alice, "Dismissed", minutes(-1), {
      reminders: [{ at: minutes(-1), dismissedAt: minutes(-1) }],
    });
    await task(alice, "Finished", minutes(-1), { status: "done" });
    await task(alice, "Binned", minutes(-1), { deletedAt: minutes(-2) });

    const res = await dispatchDueReminders(NOW);
    expect(res).toMatchObject({ users: 1, claimed: 1, sent: 1 });
    expect(sent.map((s) => s.payload.title)).toEqual(["Due now"]);
    expect(sent[0].payload).toMatchObject({ kind: "single", body: expect.stringMatching(/^Due /) });

    const t = await Task.findOne({ title: "Due now" }).lean();
    expect(t?.reminders[0].sentAt).toBeTruthy();
  });

  it("skips people with no device and leaves their reminders for the open app", async () => {
    await task(bob, "Bob's", minutes(0));
    const res = await dispatchDueReminders(NOW);
    expect(res.claimed).toBe(0);
    const t = await Task.findOne({ title: "Bob's" }).lean();
    expect(t?.reminders[0].sentAt ?? null).toBeNull();
  });

  it("sends to every device of the user, and only theirs", async () => {
    await device(alice, 1);
    await device(alice, 2);
    await device(bob, 3);
    await task(alice, "Two phones", minutes(0));
    await dispatchDueReminders(NOW);
    expect(sent.map((s) => s.endpoint).sort()).toEqual([FCM(1), FCM(2)]);
  });
});

describe("quiet hours", () => {
  it("holds reminders during quiet hours and sends them once they end", async () => {
    await device(alice, 1);
    await User.updateOne(
      { _id: alice },
      { $set: { "reminderPrefs.quietHours": { enabled: true, start: "11:00", end: "13:00" } } },
    );
    await task(alice, "Lunch call", minutes(0));
    const held = await dispatchDueReminders(NOW); // 12:00 IST
    expect(held).toMatchObject({ held: 1, claimed: 0 });
    expect(sent).toHaveLength(0);

    const later = new Date(NOW.getTime() + 61 * 60_000); // 13:01 IST
    const res = await dispatchDueReminders(later);
    expect(res.claimed).toBe(1);
    expect(sent).toHaveLength(1);
  });
});

describe("grouping", () => {
  it("sends one summary when more than 3 are due", async () => {
    await device(alice, 1);
    for (const n of [1, 2, 3, 4]) await task(alice, `Task ${n}`, minutes(0));
    await dispatchDueReminders(NOW);
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).toMatchObject({ kind: "summary", title: "4 reminders due" });
    expect(sent[0].payload.ids).toHaveLength(4);
  });

  it("sends one 'missed' summary when several are all late", async () => {
    await device(alice, 1);
    await task(alice, "Late 1", minutes(-30));
    await task(alice, "Late 2", minutes(-20));
    await dispatchDueReminders(NOW);
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).toMatchObject({ kind: "summary", title: "You missed 2 reminders" });
  });

  it("sends up to 3 on-time reminders one by one", async () => {
    await device(alice, 1);
    for (const n of [1, 2, 3]) await task(alice, `Task ${n}`, minutes(0));
    await dispatchDueReminders(NOW);
    expect(sent).toHaveLength(3);
    expect(sent.every((s) => s.payload.kind === "single")).toBe(true);
  });
});

describe("claim race", () => {
  it("two concurrent runs send each reminder exactly once", async () => {
    await device(alice, 1);
    await task(alice, "Once", minutes(0));
    const [a, b] = await Promise.all([dispatchDueReminders(NOW), dispatchDueReminders(NOW)]);
    expect(a.claimed + b.claimed).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it("nothing is pushed when the open app claimed it first", async () => {
    await device(alice, 1);
    const ref = await task(alice, "In app", minutes(0));
    expect(await claimReminders(alice, [ref], NOW)).toHaveLength(1);
    const res = await dispatchDueReminders(NOW);
    expect(res.claimed).toBe(0);
    expect(sent).toHaveLength(0);
  });
});

describe("dead and failing subscriptions", () => {
  it("removes subscriptions on 404 and 410, keeps them on other errors", async () => {
    await device(alice, 1);
    await device(alice, 2);
    await device(alice, 3);
    failures.set(FCM(1), 410);
    failures.set(FCM(2), 404);
    failures.set(FCM(3), 500);
    const out = await sendPushToUser(alice, { kind: "test", title: "t", body: "b", tag: "test" });
    expect(out).toEqual({ sent: 0, failed: 1, removed: 2 });
    const left = await PushSubscription.find({ userId: alice }).lean();
    expect(left.map((s) => s.endpoint)).toEqual([FCM(3)]);
    expect(left[0].failedAt).toBeTruthy();
  });

  it("hands a reminder back to the app when no device could be reached", async () => {
    await device(alice, 1);
    failures.set(FCM(1), 503);
    await task(alice, "Unlucky", minutes(0));
    await dispatchDueReminders(NOW);
    const t = await Task.findOne({ title: "Unlucky" }).lean();
    expect(t?.reminders[0].sentAt ?? null).toBeNull();
  });

  it("records success and lists devices with a readable label", async () => {
    await device(alice, 1);
    await sendPushToUser(alice, { kind: "test", title: "t", body: "b", tag: "test" });
    const list = await listDevices(alice, FCM(1));
    expect(list).toEqual([
      expect.objectContaining({ deviceLabel: "Chrome on Android", current: true }),
    ]);
    expect(list[0].lastSuccessAt).toBeTruthy();
  });

  it("moves a browser's subscription to whoever signs in on it", async () => {
    await device(alice, 1);
    await device(bob, 1);
    expect(await listDevices(alice)).toHaveLength(0);
    expect(await listDevices(bob)).toHaveLength(1);
  });
});

describe("endpoint allow-list (SSRF guard)", () => {
  it("accepts the real push services", () => {
    for (const url of [
      FCM(1),
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/QGz",
      "https://wns2-par02p.notify.windows.com/w/?token=x",
    ]) {
      expect(isAllowedPushEndpoint(url), url).toBe(true);
    }
  });

  it("rejects anything else", () => {
    for (const url of [
      "http://fcm.googleapis.com/fcm/send/x",
      "https://127.0.0.1/x",
      "https://169.254.169.254/latest/meta-data",
      "https://fcm.googleapis.com.evil.com/x",
      "https://evil.com/?fcm.googleapis.com",
      "https://user:pw@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "https://push.apple.com.attacker.net/x",
      "not a url",
    ]) {
      expect(isAllowedPushEndpoint(url), url).toBe(false);
    }
    expect(pushSubscribeSchema.safeParse({ endpoint: "https://evil.com/x", keys }).success).toBe(
      false,
    );
  });

  it("labels devices", () => {
    expect(deviceLabelFrom("Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537 Edg/140")).toBe(
      "Edge on Windows",
    );
    expect(deviceLabelFrom("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Version/18 Safari/604")).toBe(
      "Safari on iPhone",
    );
  });
});

describe("scheduler endpoint", () => {
  const call = (auth?: string) =>
    cronGET(
      new Request("http://localhost/api/cron/reminders", {
        headers: auth ? { authorization: auth } : {},
      }),
    );

  it("rejects a missing or wrong secret", async () => {
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong")).status).toBe(401);
    expect((await call(process.env.CRON_SECRET)).status).toBe(401); // no "Bearer "
  });

  it("runs with the right secret and returns counts only", async () => {
    const res = await call(`Bearer ${process.env.CRON_SECRET}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      users: 0,
      claimed: 0,
      sent: 0,
      removed: 0,
      held: 0,
    });
  });
});

describe("account deletion", () => {
  it("deleteUser removes the user's subscriptions", async () => {
    const root = (
      await registerUser({ name: "Root", email: "root@example.com", password: "password123" })
    ).id;
    await User.updateOne({ _id: root }, { $set: { role: "admin" } });
    await device(alice, 1);
    await device(bob, 2);
    await deleteUser(root, alice, "alice@example.com");
    expect(await PushSubscription.countDocuments({ userId: alice })).toBe(0);
    expect(await PushSubscription.countDocuments({ userId: bob })).toBe(1);
  });
});

describe("open app on another device", () => {
  it("pushes reminders the open app claimed to the person's other devices, not back to itself", async () => {
    await device(alice, 1); // the PC with WorkDesk open
    await device(alice, 2); // the phone
    await device(bob, 3);
    const ref = await task(alice, "Claimed by the PC tab", minutes(0));
    const claimed = await claimReminders(alice, [ref], NOW);
    const out = await pushClaimedToOtherDevices(alice, claimed, FCM(1), NOW);
    expect(out.sent).toBe(1);
    expect(sent.map((s) => s.endpoint)).toEqual([FCM(2)]);
    expect(sent[0].payload).toMatchObject({ kind: "single", title: "Claimed by the PC tab" });
    // and the scheduler does not send it again
    await dispatchDueReminders(NOW);
    expect(sent).toHaveLength(1);
  });

  it("does nothing when the claiming browser is the only device", async () => {
    await device(alice, 1);
    const ref = await task(alice, "Only device", minutes(0));
    const claimed = await claimReminders(alice, [ref], NOW);
    expect((await pushClaimedToOtherDevices(alice, claimed, FCM(1), NOW)).sent).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it("ignores ids that are not the caller's", async () => {
    await device(alice, 2);
    const ref = await task(bob, "Bob's task", minutes(0));
    const out = await pushClaimedToOtherDevices(
      alice,
      [`${ref.taskId}:${ref.reminderId}`],
      null,
      NOW,
    );
    expect(out.sent).toBe(0);
  });
});
