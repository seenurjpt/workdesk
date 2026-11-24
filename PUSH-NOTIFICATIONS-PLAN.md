# Plan: phone and desktop push notifications

Status: **phase 1 built** (Tue 24 Nov 2026). Defaults taken for section 2: cron-job.org as the
scheduler; Android and desktop first, iPhone as a Home Screen hint. Still to do: the manual phone
test in section 6, which needs a public `https` address.

## 1. Goal

A reminder reaches the user's phone (and desktop) as a normal system notification, like WhatsApp or
Instagram, **even when WorkDesk is closed**, with the same Done and Snooze buttons the in-app
notifications have today.

Today (see `docs/DECISIONS.md` Reminders #1): reminders fire only while WorkDesk is open in a tab or
an installed app window. Web-push, cron and VAPID keys were removed on request. This plan reverses
that decision.

### Out of scope (for now)

- Email or SMS reminders.
- A native app (Capacitor, TWA).
- Exact-to-the-second delivery (reminders may arrive up to about a minute late).
- iPhone support beyond a hint (it needs the app added to the Home Screen; see risks).

## 2. Decisions needed before building

| #   | Question                                                           | Why it matters                                                                                                                                         |
| --- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **How does the phone open WorkDesk today?**                        | Push needs a public HTTPS address. A phone cannot reach `localhost` on the PC, and the app must be installed from the same address the server runs on. |
| 2   | **Which scheduler?** cron-job.org (free) or Vercel Pro cron (paid) | Vercel Hobby cron runs once a day, which is useless for reminders.                                                                                     |
| 3   | **Confirm reversing decision #1**                                  | It is recorded as a deliberate removal.                                                                                                                |
| 4   | **Android Chrome only, or iPhone too?**                            | iPhone needs Add to Home Screen (iOS 16.4+) and a button tap for the permission prompt.                                                                |

Cost with the recommended choices: about $0 a month (push delivery, the `web-push` library, VAPID
keys and cron-job.org are free). A custom domain is optional.

## 3. How it works

1. The phone subscribes once to the browser's push service (Chrome uses Google's FCM) after the user
   taps **Enable on this device**.
2. The server stores that subscription in MongoDB.
3. A scheduler calls one protected endpoint every minute.
4. The endpoint finds due reminders and sends an encrypted push to each of the user's devices.
5. The service worker's `push` handler shows the notification. The existing `notificationclick`
   handler and `/api/reminders/action` already handle the buttons.

```
cron-job.org ──every minute──▶ /api/cron/reminders ──▶ claim due reminders ──▶ web-push ──▶ FCM ──▶ phone
                                                                                                    │
                                          phone: sw.js `push` ─▶ showNotification ─▶ Done/Snooze ─▶ /api/reminders/action
```

## 4. Dedupe rule (the important one)

The in-app timer and the server job both fire reminders. Exactly one must win.

- Both use the existing atomic `claimReminders` (`sentAt` unset → set). Whoever claims first
  notifies; the other does nothing.
- **App open and focused when the push arrives:** the service worker shows no system banner. It
  posts a message to the page, which shows the existing in-app card. (If no window is focused, it
  shows the system notification.)
- Reminders the server skips (no registered device, quiet hours) stay unclaimed, so the in-app
  timer and the "missed while closed" summary behave exactly as today.

## 5. Build steps

### 5.1 Setup

- `npm i web-push` (and `@types/web-push`).
- Generate keys: `npx web-push generate-vapid-keys`.
- New env vars (add to `.env`, `.env.example`, README table, and the host's settings):
  - `NEXT_PUBLIC_VAPID_PUBLIC_KEY`
  - `VAPID_PRIVATE_KEY` (server only, never exposed)
  - `VAPID_SUBJECT`: use the **app URL** (`https://…`), not a personal email, because it is sent to
    the push service.
  - `CRON_SECRET`: a long random string.

### 5.2 Data model: `src/models/PushSubscription.ts`

| Field                                    | Notes                                                         |
| ---------------------------------------- | ------------------------------------------------------------- |
| `userId`                                 | indexed                                                       |
| `endpoint`                               | unique index                                                  |
| `keys.p256dh`, `keys.auth`               | from the browser                                              |
| `deviceLabel`                            | e.g. "Chrome on Android", from the user agent, editable later |
| `createdAt`, `lastSuccessAt`, `failedAt` | housekeeping                                                  |

Delete a subscription when the push service answers 404 or 410. Also delete them in `deleteUser`
(`src/server/admin.ts`, next to the other `deleteMany` calls) and when the user removes a device.

Also add an index for the scheduler's cross-user query on `Task`: `{ "reminders.at": 1, "reminders.sentAt": 1 }`.
The existing index starts with `userId`, so it does not help a global "what is due now" query.

### 5.3 Subscription API (route handlers, same pattern as `src/app/api/reminders/action/route.ts`)

- `POST /api/push/subscribe`: same-origin check, session required, rate limited, zod-validated body.
- `POST /api/push/unsubscribe`.
- `POST /api/push/test`: sends a test notification to the caller's own devices.

**Security rule:** only accept `https` endpoints on known push-service hosts (Google FCM, Mozilla,
Apple, Windows). Otherwise the server could be made to send requests to arbitrary addresses (SSRF).

### 5.4 Sender: `src/server/push.ts`

- `sendPushToUser(userId, payload)`: loads subscriptions, calls `web-push`, prunes dead ones.
  Payload is JSON: `{ kind, taskId, reminderId, title, body, tag }` (encrypted end to end by the
  protocol).
- `dispatchDueReminders(now)`:
  1. Find tasks with a due, unsent, un-dismissed reminder (`deletedAt: null`, `status != done`).
  2. Group by user. Skip users with no subscription, or inside quiet hours (`inQuietHours`).
  3. Claim with `claimReminders`, then send only what this run claimed.
  4. Group into one summary push when more than 3 are due, or when all are late. Move `LATE_MS` (2 min)
     and `MAX_INDIVIDUAL` (3) out of `reminder-provider.tsx` into `src/lib/reminders.ts` so both sides
     share them.
  5. Cap work per run (users and reminders) so one run can't exceed the function time limit.

### 5.5 Scheduler endpoint: `src/app/api/cron/reminders/route.ts`

- Accept `GET` or `POST` with `Authorization: Bearer <CRON_SECRET>` (constant-time compare).
- Calls `dispatchDueReminders`, returns counts only (no task content).
- Registered at cron-job.org with the header, every minute. If Vercel Pro is chosen instead, add a
  `vercel.json` cron entry.

### 5.6 Service worker: `public/sw.js`

- `push` event: parse the payload, then
  - if a window client is focused → `postMessage({ type: "reminder-fired", … })` and show nothing;
  - otherwise `showNotification` with title, body, `tag`, app icon, a small monochrome `badge`
    (new `public/icons/badge-72.png`, needed for the Android status bar), `vibrate`,
    `renotify`, and the actions Done / Snooze 10 min / Snooze 1 hr / Tomorrow (the browser trims to
    its `maxActions`).
- Keep the existing `notificationclick` logic (open the task, or run the action).
- `pushsubscriptionchange`: re-subscribe and POST the new subscription.
- Bump the cache `VERSION` so the new worker takes over.
- `src/components/reminders/reminder-provider.tsx`: handle the new `reminder-fired` message by showing
  the in-app card and marking the item as sent.

### 5.7 Client and UI

- `src/hooks/use-push-subscription.ts`: support detection, current state, `enable()` (must run from a
  tap: `Notification.requestPermission()` then `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })`
  then POST), `disable()`.
- **Settings → Reminders card "Phone and desktop notifications"** (`settings-form.tsx`):
  - status and an **Enable on this device** button
  - device list with Remove
  - **Send test notification**
  - help text: Android "set notifications for this site to _Pop on screen_ and turn off battery
    restriction for Chrome"; Brave "turn on _Use Google services for push messaging_ in
    `brave://settings/privacy`"; iPhone "Add to Home Screen first".
- A one-line prompt in the notification bell popover when push is off.

### 5.8 Docs

- `docs/DECISIONS.md`: mark Reminders #1 as superseded and record the new decisions (claim dedupe,
  host allow-list, summary grouping, scheduler choice).
- `src/lib/features-content.ts` ("There is no email or push service" text) and the "Notifications you
  can act on" card.
- README (env table, deployment, scheduler setup), `docs/WORKLOG.md`.

## 6. Tests

Automated (Vitest, existing in-memory Mongo setup, `web-push` mocked):

- Selects only due, unsent, un-dismissed reminders on non-done, non-deleted tasks.
- Respects quiet hours; holds and later sends.
- Groups when more than 3 are due or all are late.
- **Claim race:** two concurrent dispatch runs (or run + in-app claim) send exactly once.
- Removes subscriptions on 404/410; keeps them on transient errors.
- Rejects non-allow-listed push endpoints; rejects a wrong or missing cron secret.
- `deleteUser` removes the user's subscriptions.

Manual on the phone (the only real test of delivery):

1. Install the app from the public address in Chrome, sign in, tap Enable, accept the prompt.
2. **Send test notification** with the app closed and the screen locked.
3. Create a task due in 2 minutes with a reminder; close the app; confirm it arrives and that
   **Done** and **Snooze** work from the notification.
4. Reminder due during quiet hours; app open and focused (should show the in-app card, not a banner).

## 7. Rollout

| Phase            | Content                                                                                           | Effort      |
| ---------------- | ------------------------------------------------------------------------------------------------- | ----------- |
| **1**            | Steps 5.1–5.8 and tests                                                                           | about 1 day |
| **2 (optional)** | Push the morning summary (needs a "last summary day" field); per-device preferences; delivery log | half a day  |
| **3 (optional)** | Exact-time delivery through a scheduled-message service (e.g. Upstash QStash)                     | half a day  |

Rollback: push is additive. Removing the cron job stops all sends; the in-app reminders are
untouched.

## 8. Risks and limits

- **Up to about a minute late:** the scheduler runs per minute (plus a few seconds of start delay).
- **Android banner and sound** are controlled by Chrome's per-site channel and the phone's battery
  settings, not by the app.
- **Brave** needs the Google push setting turned on, and some versions break push entirely. Chrome and
  Edge are the safe desktop choices.
- **iPhone:** works only for a Home Screen web app, on iOS 16.4 or later, and the permission prompt
  needs a tap. A denial can't be undone from the app. Sources disagree about the EU.
- **cron-job.org** is a free service run on donations: no guarantee. Fallbacks are Vercel Pro cron or
  a small always-on server.
- **Cost of the global query:** one indexed query a minute on Atlas, which is small, but it should be
  watched after launch.
- **Privacy:** task titles pass through Google's push service, encrypted so only the device can read
  them. The settings text should say so.

## 9. Acceptance criteria

- With WorkDesk closed and the phone locked, a due reminder appears as a system notification within
  about 90 seconds, with working Done and Snooze buttons.
- Two devices signed in as the same user each get the notification, and the reminder is marked sent
  exactly once.
- No duplicate notification when the app is open.
- Nothing is sent during quiet hours; those reminders arrive when quiet hours end.
- A removed device or an expired subscription stops receiving pushes and is cleaned up.
- Deleting an account removes its subscriptions.
- All new tests pass, and `tsc` and `eslint` are clean.
