/**
 * Changing settings by voice. Pure (no React, no server), so it is shared by the rule-based
 * parser, the Gemini answer mapper and the panel, and is easy to test.
 *
 *  - `parseSettingPhrase`: common phrasings, matched instantly and offline.
 *  - `settingFromAi`: turns Gemini's { setting, value } into a checked `SettingChange` (or null).
 *  - `settingsPatch`: the account update to send (a full `reminderPrefs`, since it is saved whole).
 *  - `describeSetting`: the confirmation the assistant says.
 */

import type { ReminderPrefs } from "@/lib/reminders";
import { TONE_VALUES, type Tone } from "@/lib/sound";

/** Settings stored on the account (synced everywhere). */
export type AccountSettingChange =
  | { key: "workStart" | "workEnd" | "quietStart" | "quietEnd"; value: string }
  | { key: "workHours" | "quietTimes"; value: { start: string; end: string } }
  | { key: "weekStart"; value: 0 | 1 }
  | { key: "timezone"; value: string }
  | { key: "defaultReminder"; value: number | null }
  | { key: "quietHours" | "morningSummary" | "reminderSound"; value: boolean }
  | { key: "reminderTone"; value: Tone }
  | { key: "reminderVolume"; value: number | "up" | "down" };

/** Settings stored on this device (voice output). */
export type DeviceSettingChange =
  | { key: "spokenReplies"; value: boolean }
  | { key: "voiceSpeed"; value: number | "faster" | "slower" };

export type SettingChange = AccountSettingChange | DeviceSettingChange;

export function isDeviceSetting(change: SettingChange): change is DeviceSettingChange {
  return change.key === "spokenReplies" || change.key === "voiceSpeed";
}

/** The names Gemini may use for `setting`. */
export const AI_SETTINGS = [
  "work_hours",
  "quiet_hours_times",
  "work_hours_start",
  "work_hours_end",
  "week_start",
  "timezone",
  "default_reminder",
  "quiet_hours",
  "quiet_hours_start",
  "quiet_hours_end",
  "morning_summary",
  "reminder_sound",
  "reminder_tone",
  "reminder_volume",
  "spoken_replies",
  "voice_speed",
] as const;
export type AiSetting = (typeof AI_SETTINGS)[number];

const TONES: readonly Tone[] = TONE_VALUES;
export const VOICE_SPEED_MIN = 0.7;
export const VOICE_SPEED_MAX = 1.5;
const MAX_REMINDER_MIN = 7 * 24 * 60;

/* ---------- values ---------- */

/** "09:30", "9:30", "9.30", "930", "9am", "6:15 pm", "18" → "HH:MM" (24 h), else null. */
export function toClock(raw: string): string | null {
  const m = raw
    .trim()
    .toLowerCase()
    .replace(/\./g, ":")
    .match(/^(\d{1,2})(?::?(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?$/);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const meridiem = m[3]?.[0];
  if (minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === "p" && hour !== 12) hour += 12;
    if (meridiem === "a" && hour === 12) hour = 0;
  } else if (hour > 23) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function toBool(raw: string): boolean | null {
  const v = raw.trim().toLowerCase();
  if (["on", "true", "yes", "enable", "enabled", "1"].includes(v)) return true;
  if (["off", "false", "no", "disable", "disabled", "0"].includes(v)) return false;
  return null;
}

function validTimezone(raw: string): string | null {
  const tz = raw.trim();
  if (!tz) return null;
  try {
    // Canonical spelling ("asia/kolkata" → "Asia/Kolkata").
    return new Intl.DateTimeFormat("en", { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** Gemini's `{ setting, value }` → a checked change, or null when anything is off. */
export function settingFromAi(
  setting: string | undefined,
  raw: string | undefined,
): SettingChange | null {
  const value = (raw ?? "").trim();
  if (!setting || !value) return null;
  switch (setting as AiSetting) {
    case "work_hours":
    case "quiet_hours_times": {
      const [a, b, extra] = value.split(/\s*(?:-|–|—|\bto\b)\s*/i);
      const start = a ? toClock(a) : null;
      const end = b ? toClock(b) : null;
      // Work hours must run forwards; quiet hours may cross midnight.
      if (!start || !end || extra !== undefined || start === end) return null;
      if (setting === "work_hours" && start > end) return null;
      return { key: setting === "work_hours" ? "workHours" : "quietTimes", value: { start, end } };
    }
    case "work_hours_start":
    case "work_hours_end":
    case "quiet_hours_start":
    case "quiet_hours_end": {
      const clock = toClock(value);
      if (!clock) return null;
      const key = {
        work_hours_start: "workStart",
        work_hours_end: "workEnd",
        quiet_hours_start: "quietStart",
        quiet_hours_end: "quietEnd",
      }[setting as "work_hours_start"] as "workStart";
      return { key, value: clock };
    }
    case "week_start": {
      const v = value.toLowerCase();
      if (v.startsWith("mon") || v === "1") return { key: "weekStart", value: 1 };
      if (v.startsWith("sun") || v === "0") return { key: "weekStart", value: 0 };
      return null;
    }
    case "timezone": {
      const tz = validTimezone(value);
      return tz ? { key: "timezone", value: tz } : null;
    }
    case "default_reminder": {
      if (/^(?:none|off|null|no|never)$/i.test(value))
        return { key: "defaultReminder", value: null };
      const n = Number(value);
      return Number.isInteger(n) && n >= 0 && n <= MAX_REMINDER_MIN
        ? { key: "defaultReminder", value: n }
        : null;
    }
    case "quiet_hours":
    case "morning_summary":
    case "reminder_sound":
    case "spoken_replies": {
      const on = toBool(value);
      if (on === null) return null;
      const key = {
        quiet_hours: "quietHours",
        morning_summary: "morningSummary",
        reminder_sound: "reminderSound",
        spoken_replies: "spokenReplies",
      }[setting as "quiet_hours"] as "quietHours";
      return { key, value: on };
    }
    case "reminder_tone": {
      // "Ding dong", "ding-dong" and "dingdong" are the same tone.
      const tone = value.toLowerCase().replace(/[\s-]+/g, "") as Tone;
      return TONES.includes(tone) ? { key: "reminderTone", value: tone } : null;
    }
    case "reminder_volume": {
      const v = value.toLowerCase();
      if (v === "up" || v === "down") return { key: "reminderVolume", value: v };
      const n = Number(v.replace(/%$/, ""));
      // Accept 10–100 (percent) or 0.1–1.
      const fraction = n > 1 ? n / 100 : n;
      return fraction >= 0.1 && fraction <= 1
        ? { key: "reminderVolume", value: Math.round(fraction * 100) / 100 }
        : null;
    }
    case "voice_speed": {
      const v = value.toLowerCase();
      if (v === "faster" || v === "slower") return { key: "voiceSpeed", value: v };
      const n = Number(v.replace(/x$/, ""));
      return n >= VOICE_SPEED_MIN && n <= VOICE_SPEED_MAX ? { key: "voiceSpeed", value: n } : null;
    }
    default:
      return null;
  }
}

/* ---------- common phrasings (no Gemini needed) ---------- */

const TOGGLES: [RegExp, "quietHours" | "morningSummary" | "reminderSound" | "spokenReplies"][] = [
  [/^(?:the\s+|my\s+)?quiet\s+hours?$/, "quietHours"],
  [/^(?:the\s+|my\s+)?morning\s+summar(?:y|ies)$/, "morningSummary"],
  [
    /^(?:the\s+|my\s+)?(?:reminder|notification|alert)\s+(?:sounds?|chimes?|tones?)$/,
    "reminderSound",
  ],
  [
    /^(?:the\s+|my\s+|your\s+)?(?:spoken|voice|read[- ]aloud)\s+(?:replies|answers|responses)$/,
    "spokenReplies",
  ],
  [/^(?:your\s+)?voice$/, "spokenReplies"],
];

function toggleFor(target: string) {
  return TOGGLES.find(([re]) => re.test(target.trim()))?.[1];
}

/** Matches the everyday ways of changing a setting. `text` is already cleaned and lower-case. */
export function parseSettingPhrase(text: string): SettingChange | null {
  const t = text.toLowerCase().trim();

  // "turn off quiet hours", "switch on the morning summary", "enable reminder sounds"
  let m =
    t.match(/^(?:turn|switch|set|put)\s+(on|off)\s+(.+)$/) ?? t.match(/^(enable|disable)\s+(.+)$/);
  if (m) {
    const key = toggleFor(m[2]);
    if (key) return { key, value: m[1] === "on" || m[1] === "enable" };
  }
  // "turn quiet hours off", "switch the morning summary on"
  m = t.match(/^(?:turn|switch|set|put)\s+(.+?)\s+(on|off)$/);
  if (m) {
    const key = toggleFor(m[1]);
    if (key) return { key, value: m[2] === "on" };
  }
  // "mute reminder sounds" / "unmute notification sounds"
  m = t.match(
    /^(mute|unmute|silence)\s+(?:the\s+|my\s+)?(?:reminder|notification|alert)s?(?:\s+sounds?)?$/,
  );
  if (m) return { key: "reminderSound", value: m[1] === "unmute" };
  // "mute yourself", "be quiet", "stop reading replies aloud" / "unmute yourself", "talk to me again"
  if (
    /^(?:mute(?:\s+yourself|\s+replies|\s+your\s+voice)?|be\s+quiet|stop\s+(?:reading|speaking)\s+(?:replies\s+)?(?:aloud|out\s+loud))$/.test(
      t,
    )
  ) {
    return { key: "spokenReplies", value: false };
  }
  if (
    /^(?:unmute(?:\s+yourself|\s+replies)?|read\s+replies\s+(?:aloud|out\s+loud)|talk\s+to\s+me\s+again|speak\s+(?:out\s+loud|aloud)\s+again)$/.test(
      t,
    )
  ) {
    return { key: "spokenReplies", value: true };
  }
  // "speak faster", "talk a bit slower", "slow down"
  m = t.match(
    /^(?:speak|talk|read)\s+(?:a\s+(?:bit|little)\s+)?(faster|quicker|more\s+quickly|slower|more\s+slowly)$/,
  );
  if (m) return { key: "voiceSpeed", value: /fast|quick/.test(m[1]) ? "faster" : "slower" };
  if (/^(?:slow\s+down|speed\s+up)(?:\s+(?:your|the)\s+voice)?$/.test(t)) {
    return { key: "voiceSpeed", value: t.startsWith("slow") ? "slower" : "faster" };
  }
  // "start my week on monday", "week starts on sunday"
  m = t.match(
    /^(?:start\s+(?:my|the)\s+week\s+on|(?:my\s+|the\s+)?week\s+starts?\s+on|set\s+(?:the\s+)?week\s+start\s+to)\s+(monday|sunday)$/,
  );
  if (m) return { key: "weekStart", value: m[1] === "monday" ? 1 : 0 };

  return null;
}

/* ---------- applying ---------- */

export interface CurrentSettings {
  workHours: { start: string; end: string };
  reminderPrefs: ReminderPrefs;
}

/** The `updateSettingsAction` payload for an account change. `reminderPrefs` is sent whole. */
export function settingsPatch(change: AccountSettingChange, current: CurrentSettings) {
  const prefs = current.reminderPrefs;
  const withPrefs = (patch: Partial<ReminderPrefs>) => ({ reminderPrefs: { ...prefs, ...patch } });
  switch (change.key) {
    case "workHours":
      return { workHours: change.value };
    case "quietTimes":
      return withPrefs({ quietHours: { enabled: true, ...change.value } });
    case "workStart":
      return { workHours: { ...current.workHours, start: change.value } };
    case "workEnd":
      return { workHours: { ...current.workHours, end: change.value } };
    case "weekStart":
      return { weekStartsOn: change.value };
    case "timezone":
      return { timezone: change.value };
    case "defaultReminder":
      return withPrefs({ defaultOffsetMin: change.value });
    case "quietHours":
      return withPrefs({ quietHours: { ...prefs.quietHours, enabled: change.value } });
    case "quietStart":
      return withPrefs({ quietHours: { ...prefs.quietHours, enabled: true, start: change.value } });
    case "quietEnd":
      return withPrefs({ quietHours: { ...prefs.quietHours, enabled: true, end: change.value } });
    case "morningSummary":
      return withPrefs({ morningSummary: change.value });
    case "reminderSound":
      return withPrefs({ sound: { ...prefs.sound, enabled: change.value } });
    case "reminderTone":
      return withPrefs({ sound: { ...prefs.sound, enabled: true, tone: change.value } });
    case "reminderVolume":
      return withPrefs({
        sound: {
          ...prefs.sound,
          enabled: true,
          volume: nextVolume(prefs.sound.volume, change.value),
        },
      });
  }
}

export function nextVolume(current: number, value: number | "up" | "down"): number {
  const v = value === "up" ? current + 0.2 : value === "down" ? current - 0.2 : value;
  return Math.round(Math.min(1, Math.max(0.1, v)) * 100) / 100;
}

export function nextSpeed(current: number, value: number | "faster" | "slower"): number {
  const v = value === "faster" ? current + 0.15 : value === "slower" ? current - 0.15 : value;
  return Math.round(Math.min(VOICE_SPEED_MAX, Math.max(VOICE_SPEED_MIN, v)) * 100) / 100;
}

/* ---------- saying what changed ---------- */

/** "18:30" → "6:30 PM" */
export function clockLabel(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const hour = h % 12 || 12;
  return `${hour}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function offsetLabel(min: number): string {
  if (min === 0) return "at the due time";
  if (min % 1440 === 0) return `${min / 1440} day${min === 1440 ? "" : "s"} before`;
  if (min % 60 === 0) return `${min / 60} hour${min === 60 ? "" : "s"} before`;
  return `${min} minutes before`;
}

/** The confirmation, after the change was applied. `result` is the new value where it is computed. */
export function describeSetting(change: SettingChange, result?: number): string {
  const onOff = (on: boolean) => (on ? "on" : "off");
  switch (change.key) {
    case "workHours":
      return `Your work hours are now ${clockLabel(change.value.start)} to ${clockLabel(change.value.end)}.`;
    case "quietTimes":
      return `Quiet hours are on, from ${clockLabel(change.value.start)} to ${clockLabel(change.value.end)}.`;
    case "workStart":
      return `Your work day now starts at ${clockLabel(change.value)}.`;
    case "workEnd":
      return `Your work day now ends at ${clockLabel(change.value)}.`;
    case "weekStart":
      return `Your week now starts on ${change.value === 1 ? "Monday" : "Sunday"}.`;
    case "timezone":
      return `Your timezone is now ${change.value.replace(/_/g, " ")}.`;
    case "defaultReminder":
      return change.value === null
        ? "New tasks won't get an automatic reminder."
        : `New timed tasks will remind you ${offsetLabel(change.value)}.`;
    case "quietHours":
      return `Quiet hours are ${onOff(change.value)}.`;
    case "quietStart":
      return `Quiet hours now start at ${clockLabel(change.value)}.`;
    case "quietEnd":
      return `Quiet hours now end at ${clockLabel(change.value)}.`;
    case "morningSummary":
      return `The morning summary is ${onOff(change.value)}.`;
    case "reminderSound":
      return `Reminder sounds are ${onOff(change.value)}.`;
    case "reminderTone":
      return `Reminders will use the ${change.value} sound.`;
    case "reminderVolume":
      return `Reminder volume is now ${Math.round((result ?? 0.6) * 100)}%.`;
    case "spokenReplies":
      return change.value
        ? "I'll read my replies aloud again."
        : "Okay, I'll stay quiet. My replies will still show here.";
    case "voiceSpeed":
      return `Got it, speaking at ${(result ?? 1).toFixed(2).replace(/0$/, "")}× speed.`;
  }
}
