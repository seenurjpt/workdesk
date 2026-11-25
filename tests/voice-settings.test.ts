import { describe, expect, it } from "vitest";
import { parseVoiceCommand } from "@/lib/voice-commands";
import {
  describeSetting,
  nextSpeed,
  settingFromAi,
  settingsPatch,
  toClock,
} from "@/lib/voice-settings";
import { DEFAULT_REMINDER_PREFS } from "@/lib/reminders";

const cmd = (s: string) => parseVoiceCommand(s, { projects: [], tags: [] });
const current = {
  workHours: { start: "09:00", end: "17:00" },
  reminderPrefs: DEFAULT_REMINDER_PREFS,
};

describe("voice: theme", () => {
  it.each([
    "toggle the theme",
    "switch theme",
    "Hey Zeno, flip dark mode",
    "change the colour scheme",
  ])("%s toggles", (said) => expect(cmd(said)).toEqual({ type: "theme", value: "toggle" }));
  it("still sets a named theme", () => {
    expect(cmd("switch to dark mode")).toEqual({ type: "theme", value: "dark" });
    expect(cmd("turn off light mode")).toEqual({ type: "theme", value: "dark" });
  });
});

describe("voice: settings phrases", () => {
  it.each([
    ["turn off quiet hours", { key: "quietHours", value: false }],
    ["turn the morning summary on", { key: "morningSummary", value: true }],
    ["mute reminder sounds", { key: "reminderSound", value: false }],
    ["mute yourself", { key: "spokenReplies", value: false }],
    ["unmute", { key: "spokenReplies", value: true }],
    ["speak a bit faster", { key: "voiceSpeed", value: "faster" }],
    ["start my week on sunday", { key: "weekStart", value: 0 }],
  ])("%s", (said, change) => {
    expect(cmd(said)).toEqual({ type: "setting", change });
  });

  it("leaves other things alone", () => {
    expect(cmd("turn off the lights").type).toBe("unknown");
    expect(cmd("stop")).toEqual({ type: "cancel" });
  });
});

describe("voice: checking Gemini's setting values", () => {
  it("accepts valid values", () => {
    expect(settingFromAi("work_hours", "09:30-18:00")).toEqual({
      key: "workHours",
      value: { start: "09:30", end: "18:00" },
    });
    expect(settingFromAi("quiet_hours_times", "22:00-07:00")).toMatchObject({ key: "quietTimes" });
    expect(settingFromAi("timezone", "europe/london")).toEqual({
      key: "timezone",
      value: "Europe/London",
    });
    expect(settingFromAi("default_reminder", "none")).toEqual({
      key: "defaultReminder",
      value: null,
    });
    expect(settingFromAi("reminder_volume", "80")).toEqual({ key: "reminderVolume", value: 0.8 });
    expect(settingFromAi("reminder_tone", "Ding dong")).toEqual({
      key: "reminderTone",
      value: "dingdong",
    });
    expect(settingFromAi("reminder_tone", "marimba")).toEqual({
      key: "reminderTone",
      value: "marimba",
    });
  });

  it.each([
    ["work_hours", "18:00-09:00"],
    ["work_hours_start", "25:00"],
    ["timezone", "Mars/Base"],
    ["reminder_volume", "250"],
    ["reminder_tone", "airhorn"],
    ["voice_speed", "9"],
    ["default_reminder", "-5"],
    ["password", "hunter2"],
  ])("rejects %s = %s", (setting, value) => {
    expect(settingFromAi(setting, value)).toBeNull();
  });
});

describe("voice: applying settings", () => {
  it("sends reminder preferences whole, with only the change applied", () => {
    const patch = settingsPatch({ key: "morningSummary", value: true }, current);
    expect(patch).toEqual({ reminderPrefs: { ...DEFAULT_REMINDER_PREFS, morningSummary: true } });
  });

  it("keeps the other end of the work day", () => {
    expect(settingsPatch({ key: "workEnd", value: "18:00" }, current)).toEqual({
      workHours: { start: "09:00", end: "18:00" },
    });
  });

  it("confirms in plain words", () => {
    expect(describeSetting({ key: "workHours", value: { start: "09:30", end: "18:00" } })).toBe(
      "Your work hours are now 9:30 AM to 6:00 PM.",
    );
    expect(describeSetting({ key: "defaultReminder", value: 60 })).toBe(
      "New timed tasks will remind you 1 hour before.",
    );
  });

  it("parses clock times and clamps voice speed", () => {
    expect(toClock("6:15 pm")).toBe("18:15");
    expect(toClock("12am")).toBe("00:00");
    expect(nextSpeed(1.45, "faster")).toBe(1.5);
    expect(nextSpeed(0.75, "slower")).toBe(0.7);
  });
});
