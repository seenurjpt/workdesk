import { sendNotification, WebPushError } from "web-push";
import { Types } from "mongoose";
import { connectDb } from "@/lib/db";
import {
  deviceLabelFrom,
  isAllowedPushEndpoint,
  MAX_PAYLOAD_BYTES,
  type PushPayload,
} from "@/lib/push";
import { groupingFor, inQuietHours, reminderBody, summaryText } from "@/lib/reminders";
import type { PushSubscribeInput } from "@/schemas";
import { Project } from "@/models/Project";
import { PushSubscription } from "@/models/PushSubscription";
import { Task } from "@/models/Task";
import { User } from "@/models/User";
import { claimReminders, LOOKBACK_MS, refId } from "./reminders";
import { toUserDTO } from "./serialize";

// ---- configuration ----

interface Vapid {
  subject: string;
  publicKey: string;
  privateKey: string;
}

/** The VAPID keys from the environment, or null when push is not set up on this server. */
export function vapidConfig(): Vapid | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = (process.env.VAPID_SUBJECT || process.env.NEXT_PUBLIC_APP_URL || "").trim();
  if (!publicKey || !privateKey || !/^(https:|mailto:)/.test(subject)) return null;
  return { publicKey, privateKey, subject };
}

// ---- devices ----

export interface PushDeviceDTO {
  id: string;
  deviceLabel: string;
  createdAt: string;
  lastSuccessAt: string | null;
  /** True for the browser that asked. */
  current: boolean;
}

export async function saveSubscription(
  userId: string,
  input: PushSubscribeInput,
  userAgent: string | null,
): Promise<void> {
  await connectDb();
  const uid = new Types.ObjectId(userId);
  if (input.oldEndpoint && input.oldEndpoint !== input.endpoint) {
    await PushSubscription.deleteOne({ userId: uid, endpoint: input.oldEndpoint });
  }
  // One browser holds one endpoint. If someone else signs in on it, it becomes theirs.
  await PushSubscription.updateOne(
    { endpoint: input.endpoint },
    {
      $set: {
        userId: uid,
        keys: { p256dh: input.keys.p256dh, auth: input.keys.auth },
      },
      $setOnInsert: { deviceLabel: deviceLabelFrom(userAgent) },
      $unset: { failedAt: 1 },
    },
    { upsert: true },
  );
}

export async function removeSubscriptionByEndpoint(
  userId: string,
  endpoint: string,
): Promise<boolean> {
  await connectDb();
  const res = await PushSubscription.deleteOne({ userId: new Types.ObjectId(userId), endpoint });
  return res.deletedCount === 1;
}

export async function removeDevice(userId: string, id: string): Promise<boolean> {
  await connectDb();
  const res = await PushSubscription.deleteOne({ _id: id, userId: new Types.ObjectId(userId) });
  return res.deletedCount === 1;
}

export async function listDevices(
  userId: string,
  currentEndpoint?: string | null,
): Promise<PushDeviceDTO[]> {
  await connectDb();
  const subs = await PushSubscription.find({ userId: new Types.ObjectId(userId) })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  return subs.map((s) => ({
    id: String(s._id),
    deviceLabel: s.deviceLabel ?? "Unknown device",
    createdAt: (s.createdAt as Date).toISOString(),
    lastSuccessAt: s.lastSuccessAt ? s.lastSuccessAt.toISOString() : null,
    current: Boolean(currentEndpoint) && s.endpoint === currentEndpoint,
  }));
}

// ---- sending ----

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function encode(payload: PushPayload): string {
  let json = JSON.stringify(payload);
  if (payload.kind === "summary") {
    // Drop ids until it fits; the open app refreshes anyway.
    const ids = [...payload.ids];
    while (Buffer.byteLength(json) > MAX_PAYLOAD_BYTES && ids.length > 0) {
      ids.pop();
      json = JSON.stringify({ ...payload, ids });
    }
  }
  return json;
}

export interface SendOutcome {
  sent: number;
  failed: number;
  removed: number;
}

/** Sends one message to every device of the user. Dead subscriptions are deleted. */
export async function sendPushToUser(
  userId: string,
  payload: PushPayload,
  {
    urgency = "high" as const,
    ttlSec = 4 * 3600,
    exceptEndpoint = null as string | null | undefined,
  } = {},
): Promise<SendOutcome> {
  const vapid = vapidConfig();
  const outcome: SendOutcome = { sent: 0, failed: 0, removed: 0 };
  if (!vapid) return outcome;
  await connectDb();
  const subs = await PushSubscription.find({
    userId: new Types.ObjectId(userId),
    ...(exceptEndpoint ? { endpoint: { $ne: exceptEndpoint } } : {}),
  })
    .limit(20)
    .lean();
  const body = encode(payload);

  await Promise.all(
    subs.map(async (s) => {
      // Stored rows were checked on the way in; check again before the server sends anything.
      if (!isAllowedPushEndpoint(s.endpoint) || !s.keys) {
        await PushSubscription.deleteOne({ _id: s._id });
        outcome.removed++;
        return;
      }
      try {
        await sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } },
          body,
          { vapidDetails: vapid, TTL: ttlSec, urgency, timeout: 10_000 },
        );
        outcome.sent++;
        await PushSubscription.updateOne(
          { _id: s._id },
          { $set: { lastSuccessAt: new Date() }, $unset: { failedAt: 1 } },
        );
      } catch (error) {
        const status = error instanceof WebPushError ? error.statusCode : 0;
        if (status === 404 || status === 410) {
          // The browser unsubscribed or the subscription expired: it will never work again.
          await PushSubscription.deleteOne({ _id: s._id });
          outcome.removed++;
        } else {
          outcome.failed++;
          await PushSubscription.updateOne({ _id: s._id }, { $set: { failedAt: new Date() } });
          console.error("[push] send failed", status || (error as Error)?.message);
        }
      }
    }),
  );
  return outcome;
}

export async function sendTestPush(userId: string): Promise<SendOutcome> {
  return sendPushToUser(
    userId,
    {
      kind: "test",
      title: "WorkDesk test notification",
      body: "Push works on this device. Reminders will reach you even when WorkDesk is closed.",
      tag: "test",
    },
    { ttlSec: 600 },
  );
}

// ---- the scheduler's job ----

export interface DispatchResult {
  users: number;
  claimed: number;
  sent: number;
  removed: number;
  /** Users skipped because of quiet hours. */
  held: number;
}

interface DueItem {
  id: string;
  taskId: string;
  reminderId: string;
  title: string;
  at: Date;
  dueAt: Date | null;
  allDay: boolean;
  projectId: string | null;
}

/**
 * Called by the external scheduler about once a minute. Finds due, unsent reminders of people
 * with at least one push device, claims them (the same atomic claim the open app uses, so each
 * reminder is announced once) and pushes them. Reminders it skips stay unclaimed for the app.
 */
export async function dispatchDueReminders(
  now = new Date(),
  { maxTasks = 500, maxUsers = 200 } = {},
): Promise<DispatchResult> {
  const result: DispatchResult = { users: 0, claimed: 0, sent: 0, removed: 0, held: 0 };
  if (!vapidConfig()) return result;
  await connectDb();
  const from = new Date(now.getTime() - LOOKBACK_MS);
  const dueMatch = { at: { $gte: from, $lte: now }, sentAt: null, dismissedAt: null };

  const tasks = await Task.find({
    deletedAt: null,
    status: { $ne: "done" },
    reminders: { $elemMatch: dueMatch },
  })
    .select("userId title dueAt allDay projectId reminders")
    .sort({ "reminders.at": 1 })
    .limit(maxTasks)
    .lean();
  if (tasks.length === 0) return result;

  const byUser = new Map<string, DueItem[]>();
  for (const t of tasks) {
    for (const r of t.reminders ?? []) {
      if (r.sentAt || r.dismissedAt || r.at < from || r.at > now) continue;
      const uid = String(t.userId);
      const list = byUser.get(uid) ?? [];
      list.push({
        id: refId(String(t._id), String(r._id)),
        taskId: String(t._id),
        reminderId: String(r._id),
        title: t.title,
        at: r.at,
        dueAt: t.dueAt ?? null,
        allDay: Boolean(t.allDay),
        projectId: t.projectId ? String(t.projectId) : null,
      });
      byUser.set(uid, list);
    }
  }

  const candidates = [...byUser.keys()].map((id) => new Types.ObjectId(id));
  const withDevices = new Set(
    (await PushSubscription.distinct("userId", { userId: { $in: candidates } })).map(String),
  );
  const userIds = [...byUser.keys()].filter((id) => withDevices.has(id)).slice(0, maxUsers);
  if (userIds.length === 0) return result;
  const users = await User.find({ _id: { $in: userIds }, status: { $ne: "suspended" } }).lean();

  for (const doc of users) {
    const user = toUserDTO(doc);
    if (inQuietHours(now, user.timezone, user.reminderPrefs.quietHours)) {
      result.held++;
      continue;
    }
    const items = byUser.get(user.id) ?? [];
    const claimedIds = new Set(
      await claimReminders(
        user.id,
        items.map(({ taskId, reminderId }) => ({ taskId, reminderId })),
        now,
      ),
    );
    const won = items.filter((i) => claimedIds.has(i.id)).sort((a, b) => +a.at - +b.at);
    if (won.length === 0) continue;
    result.users++;
    result.claimed += won.length;

    const out = await pushItems(user.id, won, user.timezone, now);
    result.sent += out.sent;
    result.removed += out.removed;
    // Nothing reached any device (all transient errors): hand them back to the open app.
    if (out.sent === 0) await releaseClaims(user.id, won, now);
  }
  return result;
}

async function pushItems(
  userId: string,
  items: DueItem[],
  timezone: string,
  now: Date,
  exceptEndpoint?: string | null,
): Promise<SendOutcome> {
  const projectIds = [...new Set(items.map((i) => i.projectId).filter(Boolean))] as string[];
  const names = new Map(
    (projectIds.length
      ? await Project.find({ _id: { $in: projectIds }, userId: new Types.ObjectId(userId) })
          .select("name")
          .lean()
      : []
    ).map((p) => [String(p._id), p.name]),
  );
  const total: SendOutcome = { sent: 0, failed: 0, removed: 0 };
  for (const payload of buildPayloads(items, names, timezone, now)) {
    const out = await sendPushToUser(userId, payload, { exceptEndpoint });
    total.sent += out.sent;
    total.failed += out.failed;
    total.removed += out.removed;
  }
  return total;
}

/**
 * An open WorkDesk claimed these reminders and is showing them on its own device. Push them to
 * the person's other devices too, so the phone in their pocket still buzzes while the PC tab is
 * open. `exceptEndpoint` is the claiming browser's own subscription, skipped to avoid a double.
 */
export async function pushClaimedToOtherDevices(
  userId: string,
  claimedIds: string[],
  exceptEndpoint: string | null,
  now = new Date(),
): Promise<SendOutcome> {
  const none: SendOutcome = { sent: 0, failed: 0, removed: 0 };
  if (!vapidConfig() || claimedIds.length === 0) return none;
  await connectDb();
  const uid = new Types.ObjectId(userId);
  const others = await PushSubscription.countDocuments({
    userId: uid,
    ...(exceptEndpoint ? { endpoint: { $ne: exceptEndpoint } } : {}),
  });
  if (others === 0) return none;

  const wanted = new Map(
    claimedIds.map((id) => {
      const [taskId, reminderId] = id.split(":");
      return [id, { taskId, reminderId }];
    }),
  );
  const taskIds = [...new Set([...wanted.values()].map((w) => w.taskId))];
  const [tasks, user] = await Promise.all([
    Task.find({ _id: { $in: taskIds }, userId: uid })
      .select("title dueAt allDay projectId reminders")
      .lean(),
    User.findById(uid).lean(),
  ]);
  if (!user) return none;
  const items: DueItem[] = [];
  for (const t of tasks) {
    for (const r of t.reminders ?? []) {
      const id = refId(String(t._id), String(r._id));
      if (!wanted.has(id)) continue;
      items.push({
        id,
        taskId: String(t._id),
        reminderId: String(r._id),
        title: t.title,
        at: r.at,
        dueAt: t.dueAt ?? null,
        allDay: Boolean(t.allDay),
        projectId: t.projectId ? String(t.projectId) : null,
      });
    }
  }
  if (items.length === 0) return none;
  items.sort((a, b) => +a.at - +b.at);
  return pushItems(userId, items, toUserDTO(user).timezone, now, exceptEndpoint);
}

function buildPayloads(
  won: DueItem[],
  names: Map<string, string>,
  timezone: string,
  now: Date,
): PushPayload[] {
  const { grouped, allLate } = groupingFor(
    won.map((i) => i.at.toISOString()),
    now,
  );
  if (grouped) {
    const { title, body } = summaryText(
      won.map((i) => i.title),
      allLate,
    );
    return [
      {
        kind: "summary",
        title,
        body: clip(body, 200),
        tag: "reminder-summary",
        ids: won.map((i) => i.id),
      },
    ];
  }
  return won.map((i) => {
    const projectName = i.projectId ? (names.get(i.projectId) ?? null) : null;
    const dueAt = i.dueAt ? i.dueAt.toISOString() : null;
    return {
      kind: "single" as const,
      id: i.id,
      taskId: i.taskId,
      reminderId: i.reminderId,
      title: clip(i.title, 120),
      body: clip(reminderBody({ dueAt, allDay: i.allDay, projectName }, timezone, now), 160),
      tag: i.id,
      at: i.at.toISOString(),
      dueAt,
      allDay: i.allDay,
      projectName,
    };
  });
}

async function releaseClaims(userId: string, items: DueItem[], claimedAt: Date): Promise<void> {
  const uid = new Types.ObjectId(userId);
  await Promise.all(
    items.map((i) =>
      Task.updateOne(
        {
          _id: i.taskId,
          userId: uid,
          reminders: { $elemMatch: { _id: i.reminderId, sentAt: claimedAt } },
        },
        { $unset: { "reminders.$.sentAt": 1 } },
      ),
    ),
  );
}
