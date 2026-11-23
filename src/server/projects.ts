import { Types } from "mongoose";
import { connectDb } from "@/lib/db";
import { Project } from "@/models/Project";
import { Note } from "@/models/Note";
import { Task } from "@/models/Task";
import { User } from "@/models/User";
import type { ProjectInput } from "@/schemas";
import type { ProjectDTO } from "@/lib/types";
import { toProjectDTO } from "./serialize";
import { stopTimer } from "./timer";

const PALETTE = ["#00b97a", "#3b82f6", "#f59e0b", "#e5484d", "#8b5cf6", "#06b6d4", "#ec4899"];

export async function listProjects(userId: string, includeArchived = false): Promise<ProjectDTO[]> {
  await connectDb();
  const uid = new Types.ObjectId(userId);
  const projects = await Project.find({
    userId: uid,
    ...(includeArchived ? {} : { archived: false }),
  })
    .sort({ order: 1, _id: 1 })
    .lean();
  const counts = await Task.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: { userId: uid, deletedAt: null, status: { $ne: "done" }, projectId: { $ne: null } } },
    { $group: { _id: "$projectId", n: { $sum: 1 } } },
  ]);
  const byId = new Map(counts.map((c) => [String(c._id), c.n]));
  return projects.map((p) => toProjectDTO(p, byId.get(String(p._id)) ?? 0));
}

export async function createProject(userId: string, input: ProjectInput): Promise<ProjectDTO> {
  await connectDb();
  const uid = new Types.ObjectId(userId);
  const last = await Project.findOne({ userId: uid }).sort({ order: -1 }).lean();
  const doc = await Project.create({
    userId: uid,
    name: input.name,
    color: input.color,
    order: (last?.order ?? 0) + 1,
  });
  return toProjectDTO(doc);
}

export async function updateProject(
  userId: string,
  id: string,
  patch: Partial<ProjectInput> & { archived?: boolean },
): Promise<ProjectDTO | null> {
  await connectDb();
  const doc = await Project.findOneAndUpdate(
    { _id: id, userId: new Types.ObjectId(userId) },
    { $set: patch },
    { returnDocument: "after" },
  ).lean();
  return doc ? toProjectDTO(doc) : null;
}

/**
 * Deletes a project for good. Its tasks go to Trash (recoverable for 30 days, restored into the
 * Inbox since the project no longer exists); its notes stay but lose the project link.
 */
export async function deleteProject(
  userId: string,
  id: string,
  now = new Date(),
): Promise<{ name: string; trashedTasks: number } | null> {
  await connectDb();
  const uid = new Types.ObjectId(userId);
  const pid = new Types.ObjectId(id);
  const project = await Project.findOne({ _id: pid, userId: uid }).lean();
  if (!project) return null;

  const live = await Task.find({ userId: uid, projectId: pid, deletedAt: null })
    .select("_id")
    .lean();
  const liveIds = new Set(live.map((t) => String(t._id)));
  const user = await User.findById(uid).select("activeTimer").lean();
  const running = user?.activeTimer?.taskId ? String(user.activeTimer.taskId) : null;
  if (running && liveIds.has(running)) await stopTimer(userId, now);

  const [trashed] = await Promise.all([
    Task.updateMany(
      { userId: uid, projectId: pid, deletedAt: null },
      { $set: { deletedAt: now } },
    ),
    Note.updateMany({ userId: uid, projectId: pid }, { $unset: { projectId: 1 } }),
  ]);
  // Every task of the project is in Trash now; drop the link so a restore lands in the Inbox.
  await Task.updateMany({ userId: uid, projectId: pid }, { $unset: { projectId: 1 } });
  await Project.deleteOne({ _id: pid, userId: uid });
  return { name: project.name, trashedTasks: trashed.modifiedCount };
}

export async function reorderProjects(userId: string, ids: string[]): Promise<void> {
  await connectDb();
  const uid = new Types.ObjectId(userId);
  await Project.bulkWrite(
    ids.map((id, index) => ({
      updateOne: {
        filter: { _id: new Types.ObjectId(id), userId: uid },
        update: { $set: { order: index } },
      },
    })),
  );
}

/** "Client A", "client-a" and "ClientA" are the same project: a #tag can't contain spaces. */
export function normalizeProjectName(name: string): string {
  return name.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");
}

/** Finds a project by name (ignoring case, spaces and punctuation), creating it when missing. */
export async function findOrCreateProjectByName(userId: string, name: string): Promise<ProjectDTO> {
  await connectDb();
  const uid = new Types.ObjectId(userId);
  const key = normalizeProjectName(name);
  const projects = await Project.find({ userId: uid, archived: false }).lean();
  const existing = key ? projects.find((p) => normalizeProjectName(p.name) === key) : undefined;
  if (existing) return toProjectDTO(existing);
  const count = await Project.countDocuments({ userId: uid });
  return createProject(userId, { name: name.slice(0, 80), color: PALETTE[count % PALETTE.length] });
}
