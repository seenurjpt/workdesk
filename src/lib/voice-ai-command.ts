/**
 * The contract between Gemini and the voice assistant: the JSON shape Gemini must answer with,
 * and the step that turns that answer into a `VoiceCommand`. Pure and shared, so it can be unit
 * tested without a key. The model's output is untrusted: every page, project and tag it names is
 * checked against the real lists, and anything else becomes "unknown".
 */

import { z } from "zod";
import { PAGES, type CommandVocabulary, type VoiceCommand } from "@/lib/voice-commands";
import { AI_SETTINGS, settingFromAi } from "@/lib/voice-settings";
import { looksLikeWhen, priorityFrom, statusFrom, type TaskEdit } from "@/lib/voice-task-edit";

export const AI_ACTIONS = [
  "navigate",
  "add_task",
  "new_note",
  "new_meeting",
  "search",
  "complete_task",
  "edit_task",
  "theme",
  "stop_timer",
  "update_setting",
  "help",
  "cancel",
  "reply",
  "unknown",
] as const;

/**
 * What the request is about. The guardrail: the assistant only helps with WorkDesk, so anything
 * Gemini labels "off_topic" (or forgets to label) is answered with our own fixed text, never
 * with whatever Gemini wrote.
 */
export const AI_SCOPES = [
  /** Using WorkDesk: actions, pages, features, how-to. */
  "workdesk",
  /** The user's own tasks, notes, projects, schedule and day plan. */
  "user_work",
  /** Greetings, thanks, "how are you", "who are you", goodbye. */
  "small_talk",
  /** Anything else: general knowledge, coding, news, maths, jokes, advice unrelated to their work. */
  "off_topic",
] as const;

export const aiResultSchema = z.object({
  transcript: z.string().max(2000).default(""),
  scope: z.enum(AI_SCOPES).default("off_topic"),
  action: z.enum(AI_ACTIONS).default("unknown"),
  target: z.string().max(300).optional(),
  task_text: z.string().max(500).optional(),
  title: z.string().max(200).optional(),
  query: z.string().max(200).optional(),
  theme: z.enum(["light", "dark", "system", "toggle"]).optional(),
  setting: z.string().max(40).optional(),
  value: z.string().max(80).optional(),
  // edit_task
  status: z.string().max(60).optional(),
  project: z.string().max(120).optional(),
  priority: z.string().max(20).optional(),
  due: z.string().max(80).optional(),
  // Generous here so a wordy answer is shortened by `cleanReply` instead of failing the request.
  reply: z.string().max(4000).optional(),
});
export type AiResult = z.infer<typeof aiResultSchema>;

/** JSON Schema sent to Gemini as `responseJsonSchema`. Keep in step with `aiResultSchema`. */
export const AI_RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    transcript: { type: "string", description: "Exactly what the user said, verbatim." },
    scope: {
      type: "string",
      enum: [...AI_SCOPES],
      description: "What the request is about (see Scope). Decide this before the action.",
    },
    action: { type: "string", enum: [...AI_ACTIONS] },
    target: {
      type: "string",
      description: "navigate only: a page path, 'project:<id>' or 'tag:<name>' from the lists.",
    },
    task_text: { type: "string", description: "add_task only: the task in quick-add syntax." },
    title: { type: "string", description: "new_note only: the note title, or empty." },
    query: {
      type: "string",
      description: "search / complete_task / edit_task only: the words to look for (the task).",
    },
    theme: { type: "string", enum: ["light", "dark", "system", "toggle"] },
    setting: {
      type: "string",
      enum: [...AI_SETTINGS],
      description: "update_setting only: which setting to change (see Settings).",
    },
    value: {
      type: "string",
      description: "update_setting only: the new value, in the format given under Settings.",
    },
    reply: {
      type: "string",
      description: "reply only: a short, friendly spoken answer (one or two sentences).",
    },
    status: {
      type: "string",
      description: "edit_task only: the new status, a name from <context> Statuses.",
    },
    project: {
      type: "string",
      description: "edit_task only: 'project:<id>' from <context>, or 'none' for General.",
    },
    priority: {
      type: "string",
      enum: ["urgent", "high", "medium", "low"],
      description: "edit_task only: the new priority.",
    },
    due: {
      type: "string",
      description:
        "edit_task only: the new due date and/or time in quick-add words ('friday 3pm', 'tomorrow', '5pm'), or 'none' to remove it.",
    },
  },
  required: ["transcript", "scope", "action"],
} as const;

/** JSON Schema for transcription only (quick add, search box). */
export const TRANSCRIPT_JSON_SCHEMA = {
  type: "object",
  properties: { transcript: { type: "string" } },
  required: ["transcript"],
} as const;

const PAGE_PATHS = new Set(PAGES.map((p) => p.path));

function navigateTo(target: string | undefined, vocab: CommandVocabulary): VoiceCommand | null {
  const t = target?.trim();
  if (!t) return null;
  if (PAGE_PATHS.has(t)) {
    const page = PAGES.find((p) => p.path === t)!;
    return { type: "navigate", path: page.path, label: page.label };
  }
  const project = t.match(/^project:(.+)$/i);
  if (project) {
    const hit = vocab.projects.find((p) => p.id === project[1].trim());
    return hit ? { type: "navigate", path: `/projects/${hit.id}`, label: hit.name } : null;
  }
  const tag = t.match(/^tag:#?(.+)$/i);
  if (tag) {
    const name = tag[1].trim().toLowerCase();
    const hit = vocab.tags.find((x) => x.toLowerCase() === name);
    return hit
      ? { type: "navigate", path: `/tags/${encodeURIComponent(hit)}`, label: `#${hit}` }
      : null;
  }
  return null;
}

/** Replies longer than this are cut at a sentence end (they are read aloud). */
const MAX_REPLY = 280;

/** Plain, speakable text: no markdown, links or code, at most a few sentences. */
function cleanReply(reply: string): string {
  let t = reply
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[*_`#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length > MAX_REPLY) {
    const cut = t.slice(0, MAX_REPLY);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
    t = end > 40 ? cut.slice(0, end + 1) : `${cut.replace(/\s+\S*$/, "")}…`;
  }
  return t;
}

/**
 * The changes Gemini asked for, each checked: a real status, a real project id, a known priority,
 * a phrase made of date and time words. Anything invalid is dropped; nothing valid → null.
 */
function aiTaskEdit(result: AiResult, vocab: CommandVocabulary): TaskEdit | null {
  const edit: TaskEdit = {};
  const editVocab = { projects: vocab.projects, statuses: vocab.statuses };
  if (result.status?.trim()) {
    const raw = result.status.trim();
    const status =
      (vocab.statuses ?? []).find((s) => s.key === raw)?.key ?? statusFrom(raw, editVocab);
    if (status) edit.status = status;
  }
  const project = result.project?.trim();
  if (project) {
    if (/^(?:none|general|no project)$/i.test(project)) edit.projectId = null;
    else {
      const id = project.replace(/^project:/i, "").trim();
      const hit = vocab.projects.find((p) => p.id === id);
      if (hit) edit.projectId = hit.id;
    }
  }
  const priority = result.priority ? priorityFrom(result.priority) : undefined;
  if (priority) edit.priority = priority;
  const due = result.due?.trim();
  if (due) {
    if (/^(?:none|no date|clear|remove)$/i.test(due)) edit.when = null;
    else if (looksLikeWhen(due)) edit.when = due;
  }
  return Object.keys(edit).length > 0 ? edit : null;
}

export function toVoiceCommand(result: AiResult, vocab: CommandVocabulary): VoiceCommand {
  const unknown: VoiceCommand = { type: "unknown", heard: result.transcript };
  const text = (s: string | undefined) => s?.trim() ?? "";
  // The guardrail. Off-topic means no action and none of Gemini's words, whatever it chose.
  if (result.scope === "off_topic") return { type: "outOfScope", heard: result.transcript };
  // Small talk only ever gets a reply, never an action.
  if (result.scope === "small_talk" && result.action !== "reply" && result.action !== "cancel") {
    return unknown;
  }
  switch (result.action) {
    case "navigate":
      return navigateTo(result.target, vocab) ?? unknown;
    case "add_task": {
      const body = text(result.task_text);
      return body ? { type: "addTask", text: body, formatted: true } : unknown;
    }
    case "new_note":
      return { type: "newNote", title: text(result.title) };
    case "new_meeting":
      return { type: "newMeeting" };
    case "search": {
      const query = text(result.query);
      return query ? { type: "search", query } : unknown;
    }
    case "complete_task": {
      const query = text(result.query);
      return query ? { type: "complete", query } : unknown;
    }
    case "edit_task": {
      const query = text(result.query);
      const edit = aiTaskEdit(result, vocab);
      return query && edit ? { type: "editTask", query, edit } : unknown;
    }
    case "theme":
      return result.theme ? { type: "theme", value: result.theme } : unknown;
    case "stop_timer":
      return { type: "stopTimer" };
    case "update_setting": {
      // Every value is checked here (valid time, real timezone, known tone …) before it is saved.
      const change = settingFromAi(result.setting, result.value);
      return change ? { type: "setting", change } : unknown;
    }
    case "help":
      return { type: "help" };
    case "cancel":
      return { type: "cancel" };
    case "reply": {
      const reply = cleanReply(text(result.reply));
      return reply ? { type: "reply", text: reply } : unknown;
    }
    default:
      return unknown;
  }
}
