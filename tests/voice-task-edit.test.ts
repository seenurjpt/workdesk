import { describe, expect, it } from "vitest";
import { parseTaskEdit, looksLikeWhen, describeEdit, resolveWhen } from "@/lib/voice-task-edit";
import { parseVoiceCommand } from "@/lib/voice-commands";

const vocab = {
  projects: [
    { id: "p1", name: "Client A" },
    { id: "p2", name: "Website" },
  ],
  statuses: [{ key: "c_review", name: "In review" }],
};
const parse = (s: string) => parseTaskEdit(s, vocab);

describe("status (board column)", () => {
  it.each([
    ["move call Priya to in progress", "call Priya", "in_progress"],
    ["Move call Priya to the blocked column", "call Priya", "blocked"],
    ["mark the invoice task as in progress", "invoice", "in_progress"],
    ["set call Priya to to do", "call Priya", "todo"],
    ["move call Priya to in review", "call Priya", "c_review"],
    ["put the website copy in done", "website copy", "done"],
    ["change call Priya to stuck", "call Priya", "blocked"],
  ])("%s", (said, query, status) => {
    expect(parse(said)).toEqual({ query, edit: { status } });
  });
});

describe("project", () => {
  it("moves to a real project", () => {
    expect(parse("move call Priya to Client A")).toEqual({
      query: "call Priya",
      edit: { projectId: "p1" },
    });
    expect(parse("move call Priya to the client a project")).toEqual({
      query: "call Priya",
      edit: { projectId: "p1" },
    });
  });
  it("moves to General (no project)", () => {
    expect(parse("move call Priya to general")).toEqual({
      query: "call Priya",
      edit: { projectId: null },
    });
  });
  it("keeps 'to' inside the task title", () => {
    expect(parse("move send report to Raj to Website")).toEqual({
      query: "send report to Raj",
      edit: { projectId: "p2" },
    });
  });
  it("does not invent a project", () => {
    expect(parse("move call Priya to Mars Base")).toBeNull();
  });
});

describe("priority", () => {
  it.each([
    ["make call Priya urgent", 1],
    ["set the priority of call Priya to high", 2],
    ["change call Priya's priority to low", 4],
    ["mark call Priya as high priority", 2],
    ["make call Priya p3", 3],
    ["move call Priya to urgent priority", 1],
  ])("%s", (said, priority) => {
    expect(parse(said)).toEqual({ query: "call Priya", edit: { priority } });
  });
});

describe("date and time", () => {
  it.each([
    ["reschedule call Priya to friday at 3 pm", "friday at 3 pm"],
    ["move call Priya to tomorrow", "tomorrow"],
    ["postpone call Priya until next monday", "next monday"],
    ["push the invoice to 25 dec", "25 dec"],
    ["change the time of call Priya to 5 pm", "5 pm"],
    ["set the due date of call Priya to tomorrow 9:30am", "tomorrow 9:30am"],
    ["change call Priya's date to next week", "next week"],
  ])("%s", (said, when) => {
    const hit = parse(said);
    expect(hit?.edit).toEqual({ when });
  });
  it("removes the date", () => {
    expect(parse("remove the due date from call Priya")).toEqual({
      query: "call Priya",
      edit: { when: null },
    });
    expect(parse("unschedule call Priya")).toEqual({ query: "call Priya", edit: { when: null } });
  });
  it("recognises date words only", () => {
    expect(looksLikeWhen("friday at 3 pm")).toBe(true);
    expect(looksLikeWhen("half past four")).toBe(true);
    expect(looksLikeWhen("the 25th")).toBe(true);
    expect(looksLikeWhen("Mars Base")).toBe(false);
    expect(looksLikeWhen("the")).toBe(false);
  });
});

describe("in the full command parser", () => {
  const full = { ...vocab, tags: [] };
  it("becomes an editTask command", () => {
    expect(parseVoiceCommand("Hey Zeno, move call Priya to in progress please", full)).toEqual({
      type: "editTask",
      query: "call Priya",
      edit: { status: "in_progress" },
    });
  });
  it("leaves the existing commands alone", () => {
    expect(parseVoiceCommand("mark call Priya as done", full).type).toBe("complete");
    expect(parseVoiceCommand("switch to dark mode", full).type).toBe("theme");
    expect(parseVoiceCommand("open the board", full).type).toBe("navigate");
    expect(parseVoiceCommand("add a task move boxes to the garage", full).type).toBe("addTask");
    expect(parseVoiceCommand("switch to Client A", full)).toMatchObject({ type: "navigate" });
  });
  it("leaves unclear requests to the AI", () => {
    expect(parseVoiceCommand("move call Priya somewhere nice", full).type).toBe("unknown");
  });
});

describe("summary", () => {
  it("describes the change as a spoken sentence", () => {
    expect(describeEdit({ status: "in_progress" }, { status: () => "In progress" })).toBe(
      "moved to In progress",
    );
    expect(
      describeEdit(
        { projectId: "p1", priority: 1, when: "friday" },
        { project: () => "Client A", when: "Fri" },
      ),
    ).toBe("moved to Client A, set to urgent priority and rescheduled to Fri");
    expect(describeEdit({ when: null }, {})).toBe("due date removed");
  });
});

describe("resolving the new date", () => {
  const TZ = "Asia/Kolkata";
  const NOW = new Date("2026-11-27T04:30:00Z"); // Fri 27 Nov, 10:00 IST
  const ist = (d: Date) =>
    new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
  const dueMon = { dueAt: "2026-11-30T09:00:00Z" }; // Mon 30 Nov 14:30 IST

  it("a day and a time replace both", () => {
    const r = resolveWhen("tomorrow at 5 pm", dueMon, TZ, NOW);
    expect(r && ist(r.dueAt)).toBe("2026-11-28 17:00");
    expect(r?.allDay).toBe(false);
  });
  it("a time on its own keeps the task's day", () => {
    const r = resolveWhen("5 pm", dueMon, TZ, NOW);
    expect(r && ist(r.dueAt)).toBe("2026-11-30 17:00");
  });
  it("a day on its own makes it all day", () => {
    expect(resolveWhen("tomorrow", dueMon, TZ, NOW)?.allDay).toBe(true);
  });
  it("a time for an undated task means today", () => {
    const r = resolveWhen("5 pm", { dueAt: null }, TZ, NOW);
    expect(r && ist(r.dueAt)).toBe("2026-11-27 17:00");
  });
  it("rejects words that aren't a date", () => {
    expect(resolveWhen("someday maybe", dueMon, TZ, NOW)).toBeNull();
  });
});
