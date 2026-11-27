/**
 * Spoken changes to an existing task: status (which also moves the card on the board), project,
 * priority, and due date or time. Rule based and pure (no network), so the common phrasings work
 * instantly and offline; anything else is left to Gemini, which returns the same `TaskEdit`.
 *
 *   "move call Priya to in progress"         → status
 *   "move call Priya to Client A"            → project
 *   "make call Priya urgent"                 → priority
 *   "reschedule call Priya to friday 3 pm"   → due date and time
 *   "change the time of call Priya to 5 pm"  → time only (keeps the date)
 *   "remove the due date from call Priya"    → no date
 */

import type { Priority } from "@/lib/quick-add-parser";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { dayKey } from "@/lib/dates";
import { parseQuickAdd } from "@/lib/quick-add-parser";
import { normalizeName, spokenToQuickAdd } from "@/lib/voice-input";

export interface TaskEdit {
  /** A status key ("todo", "in_progress", "blocked", "done" or a custom status key). */
  status?: string;
  /** A project id, or null for General (no project). */
  projectId?: string | null;
  priority?: Priority;
  /** A spoken date and/or time ("friday 3pm", "tomorrow", "5pm"), or null to remove the date. */
  when?: string | null;
}

export interface EditVocabulary {
  projects: { id: string; name: string }[];
  statuses?: { key: string; name: string }[];
}

export interface ParsedTaskEdit {
  /** Words that identify the task. */
  query: string;
  edit: TaskEdit;
}

/** How people say the built-in statuses. Custom statuses match by their own name. */
const STATUS_WORDS: Record<string, string[]> = {
  todo: ["to do", "todo", "to-do", "not started", "open", "backlog"],
  in_progress: [
    "in progress",
    "progress",
    "doing",
    "started",
    "working",
    "working on it",
    "wip",
    "ongoing",
  ],
  blocked: ["blocked", "stuck", "on hold"],
  done: ["done", "complete", "completed", "finished"],
};

const PRIORITY_WORDS: [RegExp, Priority][] = [
  [/^(?:urgent|p ?1|priority (?:one|1)|highest|top|critical)$/, 1],
  [/^(?:high|p ?2|priority (?:two|2)|important)$/, 2],
  [/^(?:medium|normal|p ?3|priority (?:three|3)|mid)$/, 3],
  [/^(?:low|p ?4|priority (?:four|4)|lowest|none|no priority)$/, 4],
];

/** Words a date or time phrase can be made of. Anything else means it is not (only) a date. */
const WHEN_WORD =
  /^(?:today|tonight|tomorrow|tmrw|tmr|yesterday|day|after|next|this|coming|week|weekend|month|end|of|the|in|on|at|by|for|a|an|and|half|past|quarter|to|noon|midday|midnight|morning|afternoon|evening|night|am|pm|a\.m\.|p\.m\.|o'clock|hours?|hrs?|minutes?|mins?|days?|weeks?|months?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirty|fifteen|forty|\d{1,4}(?::\d{2})?(?:am|pm|st|nd|rd|th)?|\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?)$/i;

export function looksLikeWhen(phrase: string): boolean {
  const words = phrase.toLowerCase().replace(/[,]/g, " ").split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 8) return false;
  if (!words.every((w) => WHEN_WORD.test(w))) return false;
  // At least one word that actually names a day or a time.
  return words.some(
    (w) =>
      !/^(?:the|of|in|on|at|by|for|a|an|and|to|this|next|coming|end|after|half|past|quarter)$/.test(
        w,
      ),
  );
}

export function statusFrom(phrase: string, vocab: EditVocabulary): string | undefined {
  const t = phrase
    .toLowerCase()
    .replace(/^(?:the|a|an)\s+/, "")
    .replace(/\s+(?:column|status|state|list|lane)$/, "")
    .trim();
  const key = normalizeName(t);
  if (!key) return undefined;
  const custom = vocab.statuses?.find((s) => normalizeName(s.name) === key);
  if (custom) return custom.key;
  for (const [status, words] of Object.entries(STATUS_WORDS)) {
    if (words.some((w) => normalizeName(w) === key)) return status;
  }
  return undefined;
}

/** A project id, null for General / no project, or undefined when it isn't a project. */
export function projectFrom(phrase: string, vocab: EditVocabulary): string | null | undefined {
  const t = phrase
    .toLowerCase()
    .replace(/^(?:the|my)\s+/, "")
    .replace(/^project\s+/, "")
    .replace(/\s+project$/, "")
    .trim();
  if (/^(?:general|no project|none|nothing)$/.test(t)) return null;
  const key = normalizeName(t);
  if (!key) return undefined;
  return vocab.projects.find((p) => normalizeName(p.name) === key)?.id;
}

export function priorityFrom(phrase: string): Priority | undefined {
  const t = phrase
    .toLowerCase()
    .replace(/^(?:a|an|the)\s+/, "")
    .replace(/\s+priority$/, "")
    .replace(/^priority\s+(?=(?:urgent|high|medium|normal|low)$)/, "")
    .trim();
  return PRIORITY_WORDS.find(([re]) => re.test(t))?.[1];
}

const cleanQuery = (q: string) =>
  q
    .replace(/^(?:the\s+)?(?:task\s+|to-?do\s+|card\s+)?/i, "")
    .replace(/\s+(?:task|card)$/i, "")
    .replace(/['’]s$/, "")
    .trim();

function result(query: string, edit: TaskEdit): ParsedTaskEdit | null {
  const q = cleanQuery(query);
  return q ? { query: q, edit } : null;
}

/**
 * "move <task> to <target>": the target decides what changes. Task titles can contain "to" or
 * "in" themselves ("send report to Raj"), so every split point is tried, from the last one back,
 * and the first that names a real status, project or date wins.
 */
function moveTo(task: string, vocab: EditVocabulary, allowDate: boolean): ParsedTaskEdit | null {
  const joints = [...task.matchAll(/\s+(?:to|into|in|as|under|on|for|until|till)\s+/gi)];
  for (let i = joints.length - 1; i >= 0; i--) {
    const j = joints[i];
    const query = task.slice(0, j.index);
    const target = task.slice(j.index + j[0].length).trim();
    const status = statusFrom(target, vocab);
    if (status) return result(query, { status });
    const projectId = projectFrom(target, vocab);
    if (projectId !== undefined) return result(query, { projectId });
    const priority = priorityFrom(target);
    if (priority && /priority|urgent|important/i.test(target)) return result(query, { priority });
    if (allowDate && looksLikeWhen(target)) return result(query, { when: target });
  }
  return null;
}

/** Parses a cleaned utterance (no "hey Zeno", no trailing "please"). Null when it isn't an edit. */
export function parseTaskEdit(text: string, vocab: EditVocabulary): ParsedTaskEdit | null {
  const t = text.trim().replace(/[.!?]+$/, "");

  // Remove the date: "remove the due date from X", "clear the deadline of X", "unschedule X"
  const clear =
    t.match(
      /^(?:remove|clear|delete|drop|take off)\s+(?:the\s+)?(?:due\s+)?(?:date|deadline|due date|schedule)\s+(?:from|of|on|for)\s+(.+)$/i,
    ) ?? t.match(/^(?:unschedule|undate)\s+(.+)$/i);
  if (clear) return result(clear[1], { when: null });

  // Priority, said explicitly
  const pri =
    t.match(
      /^(?:set|change|make|update|mark|put)\s+(?:the\s+)?priority\s+(?:of|for|on)\s+(.+?)\s+(?:to|as|at)\s+(.+)$/i,
    ) ??
    t.match(/^(?:set|change|update|make)\s+(.+?)(?:['’]s)?\s+priority\s+(?:to|as|at)\s+(.+)$/i) ??
    t.match(
      /^(?:make|mark|set|flag)\s+(.+?)\s+(?:as\s+|to\s+)?((?:a\s+)?(?:urgent|high|medium|normal|low|important|p ?[1-4])(?:\s+priority)?)$/i,
    );
  if (pri) {
    const priority = priorityFrom(pri[2]);
    if (priority) return result(pri[1], { priority });
  }

  // Date or time, said explicitly
  const date =
    t.match(
      /^(?:set|change|update|move)\s+(?:the\s+)?(?:due\s+)?(?:date|time|deadline|due date|due time)\s+(?:of|for|on)\s+(.+?)\s+to\s+(.+)$/i,
    ) ??
    t.match(
      /^(?:set|change|update)\s+(.+?)(?:['’]s)?\s+(?:due\s+)?(?:date|time|deadline)\s+to\s+(.+)$/i,
    );
  if (date && looksLikeWhen(date[2])) return result(date[1], { when: date[2] });

  // "reschedule / postpone / push X to <when>": always about the date
  const resched = t.match(/^(?:reschedule|postpone|push|delay|defer|shift)\s+(.+)$/i);
  if (resched) {
    const hit = moveTo(resched[1], vocab, true);
    if (hit?.edit.when !== undefined) return hit;
  }

  // "move / put / set / mark / change X to <status | project | date>"
  const move = t.match(/^(?:move|put|set|mark|change|switch|send|drag|shift|bring)\s+(.+)$/i);
  if (move) return moveTo(move[1], vocab, /^(?:move|set|change|shift)/i.test(t));

  return null;
}

/**
 * The new due date for a spoken phrase. A time on its own ("5 pm") keeps the task's current day;
 * anything naming a day replaces both. Null when the phrase isn't a date or time.
 */
export function resolveWhen(
  phrase: string,
  current: { dueAt: string | null },
  timezone: string,
  now = new Date(),
): { dueAt: Date; allDay: boolean } | null {
  const parsed = parseQuickAdd(spokenToQuickAdd(phrase), { timezone, now });
  if (!parsed.dueAt) return null;
  if (parsed.dateExplicit || !current.dueAt || parsed.allDay) {
    return { dueAt: parsed.dueAt, allDay: parsed.allDay };
  }
  const day = dayKey(new Date(current.dueAt), timezone);
  const time = formatInTimeZone(parsed.dueAt, timezone, "HH:mm");
  return { dueAt: fromZonedTime(`${day}T${time}:00`, timezone), allDay: false };
}

const PRIORITY_NAME = { 1: "urgent", 2: "high", 3: "medium", 4: "low" } as const;

/**
 * What changed, as a spoken sentence part: "moved to In progress and set to high priority".
 */
export function describeEdit(
  edit: TaskEdit,
  names: {
    status?: (key: string) => string;
    project?: (id: string) => string | undefined;
    /** The new due date, already formatted ("Fri 3:00 PM"). */
    when?: string;
  },
): string {
  const parts: string[] = [];
  if (edit.status) parts.push(`moved to ${names.status?.(edit.status) ?? edit.status}`);
  if (edit.projectId !== undefined) {
    parts.push(
      edit.projectId === null
        ? "moved to General"
        : `moved to ${names.project?.(edit.projectId) ?? "the project"}`,
    );
  }
  if (edit.priority) parts.push(`set to ${PRIORITY_NAME[edit.priority]} priority`);
  if (edit.when === null) parts.push("due date removed");
  else if (edit.when !== undefined) parts.push(`rescheduled to ${names.when ?? edit.when}`);
  return parts.length > 1
    ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`
    : (parts[0] ?? "");
}
