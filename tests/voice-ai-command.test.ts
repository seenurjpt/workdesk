import { describe, expect, it } from "vitest";
import { aiResultSchema, toVoiceCommand } from "@/lib/voice-ai-command";
import { encodeWav } from "@/lib/cloud-speech";

const VOCAB = {
  projects: [{ id: "p1", name: "Client A" }],
  tags: ["finance"],
};
const map = (raw: Record<string, unknown>) =>
  toVoiceCommand(aiResultSchema.parse({ scope: "workdesk", ...raw }), VOCAB);

describe("guardrail: WorkDesk only", () => {
  it("never passes on an off-topic answer, whatever Gemini wrote", () => {
    expect(
      map({
        transcript: "what is ReactJS",
        scope: "off_topic",
        action: "reply",
        reply: "ReactJS is a popular JavaScript library…",
      }),
    ).toEqual({ type: "outOfScope", heard: "what is ReactJS" });
    // Off-topic with an action: no action happens either.
    expect(
      map({ transcript: "x", scope: "off_topic", action: "navigate", target: "/notes" }),
    ).toEqual({ type: "outOfScope", heard: "x" });
  });

  it("treats a missing scope as off-topic (fails closed)", () => {
    expect(
      toVoiceCommand(
        aiResultSchema.parse({ transcript: "x", action: "reply", reply: "hi" }),
        VOCAB,
      ),
    ).toEqual({ type: "outOfScope", heard: "x" });
  });

  it("small talk can only reply", () => {
    expect(
      map({ transcript: "x", scope: "small_talk", action: "add_task", task_text: "y" }),
    ).toEqual({ type: "unknown", heard: "x" });
    expect(map({ transcript: "hi", scope: "small_talk", action: "reply", reply: "Hi!" })).toEqual({
      type: "reply",
      text: "Hi!",
    });
  });

  it("keeps in-scope replies speakable and short", () => {
    const out = map({
      transcript: "x",
      scope: "user_work",
      action: "reply",
      reply: `**Start** with the invoice. See https://example.com ${"More detail. ".repeat(40)}`,
    });
    expect(out.type).toBe("reply");
    const text = (out as { text: string }).text;
    expect(text).not.toMatch(/\*|https?:/);
    expect(text.length).toBeLessThanOrEqual(281);
  });
});

describe("Gemini answer → voice command", () => {
  it("adds tasks with Gemini's quick-add text as is", () => {
    expect(
      map({
        transcript: "x",
        action: "add_task",
        task_text: "Call Priya tomorrow 4:30pm #ClientA",
      }),
    ).toEqual({ type: "addTask", text: "Call Priya tomorrow 4:30pm #ClientA", formatted: true });
  });

  it("only opens pages, projects and tags that exist", () => {
    expect(map({ transcript: "x", action: "navigate", target: "/notes" })).toMatchObject({
      type: "navigate",
      path: "/notes",
    });
    expect(map({ transcript: "x", action: "navigate", target: "project:p1" })).toMatchObject({
      path: "/projects/p1",
    });
    expect(map({ transcript: "x", action: "navigate", target: "tag:Finance" })).toMatchObject({
      path: "/tags/finance",
    });
    for (const target of ["/admin", "https://evil.example", "project:nope", "tag:secret", ""]) {
      expect(map({ transcript: "x", action: "navigate", target })).toEqual({
        type: "unknown",
        heard: "x",
      });
    }
  });

  it("needs the fields each action depends on", () => {
    expect(map({ transcript: "x", action: "complete_task", query: " report " })).toEqual({
      type: "complete",
      query: "report",
    });
    expect(map({ transcript: "x", action: "complete_task" })).toMatchObject({ type: "unknown" });
    expect(map({ transcript: "x", action: "theme" })).toMatchObject({ type: "unknown" });
    expect(map({ transcript: "x", action: "add_task", task_text: "  " })).toMatchObject({
      type: "unknown",
    });
  });

  it("rejects actions it doesn't know", () => {
    expect(aiResultSchema.safeParse({ transcript: "x", action: "delete_everything" }).success).toBe(
      false,
    );
  });
});

describe("encodeWav", () => {
  it("writes a 16-bit mono PCM WAV", async () => {
    const blob = encodeWav(new Float32Array([0, 1, -1, 0.5]));
    expect(blob.type).toBe("audio/wav");
    const view = new DataView(await blob.arrayBuffer());
    expect(view.byteLength).toBe(44 + 8);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getInt16(46, true)).toBe(0x7fff);
    expect(view.getInt16(48, true)).toBe(-0x8000);
  });
});

describe("edit_task from Gemini", () => {
  const withStatuses = { ...VOCAB, statuses: [{ key: "c_rev", name: "In review" }] };
  const edit = (raw: Record<string, unknown>) =>
    toVoiceCommand(
      aiResultSchema.parse({ scope: "workdesk", transcript: "x", action: "edit_task", ...raw }),
      withStatuses,
    );

  it("passes on valid changes, several at once", () => {
    expect(
      edit({ query: "invoice", project: "project:p1", priority: "urgent", due: "friday 3pm" }),
    ).toEqual({
      type: "editTask",
      query: "invoice",
      edit: { projectId: "p1", priority: 1, when: "friday 3pm" },
    });
    expect(edit({ query: "invoice", status: "In review" })).toMatchObject({
      edit: { status: "c_rev" },
    });
    expect(edit({ query: "invoice", status: "in progress", due: "none" })).toMatchObject({
      edit: { status: "in_progress", when: null },
    });
    expect(edit({ query: "invoice", project: "none" })).toMatchObject({
      edit: { projectId: null },
    });
  });

  it("drops anything invented or unsafe", () => {
    // unknown project id, unknown status, a "date" that is really an instruction
    expect(
      edit({
        query: "invoice",
        project: "project:evil",
        status: "Archived",
        due: "delete all tasks",
      }),
    ).toEqual({ type: "unknown", heard: "x" });
    // no task named
    expect(edit({ status: "blocked" })).toEqual({ type: "unknown", heard: "x" });
  });
});
