"use client";

import { useState } from "react";
import { useAppRouter } from "@/hooks/use-app-router";
import { Archive, ArchiveRestore, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { ProjectDTO } from "@/lib/types";
import { deleteProjectAction, updateProjectAction } from "@/server/actions";
import { ProjectDialog } from "./project-dialog";

export function ProjectActions({ project }: { project: ProjectDTO }) {
  const router = useAppRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function toggleArchive() {
    const res = await updateProjectAction(project.id, { archived: !project.archived });
    if (!res.ok) return toast.error(res.error);
    toast.success(project.archived ? "Project restored" : "Project archived");
    router.refresh();
  }

  async function confirmDelete(): Promise<void> {
    setDeleting(true);
    const res = await deleteProjectAction(project.id);
    setDeleting(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    setDeleteOpen(false);
    const n = res.data.trashedTasks;
    toast.success(
      n > 0
        ? `Project deleted · ${n} ${n === 1 ? "task" : "tasks"} moved to Trash`
        : "Project deleted",
    );
    router.push("/inbox");
    router.refresh();
  }

  return (
    <div className="flex gap-2">
      <Button variant="secondary" size="sm" onClick={() => setEditOpen(true)}>
        <Pencil className="size-4" aria-hidden /> Edit
      </Button>
      <Button variant="secondary" size="sm" onClick={toggleArchive}>
        {project.archived ? (
          <ArchiveRestore className="size-4" aria-hidden />
        ) : (
          <Archive className="size-4" aria-hidden />
        )}
        {project.archived ? "Restore" : "Archive"}
      </Button>
      <Button variant="danger" size="sm" onClick={() => setDeleteOpen(true)}>
        <Trash2 className="size-4" aria-hidden /> Delete
      </Button>
      <ProjectDialog open={editOpen} onOpenChange={setEditOpen} project={project} />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Delete "${project.name}"?`}
        body="The project is removed for good. All of its tasks move to Trash, where you can restore them (into the Inbox) for 30 days. Notes are kept."
        confirmLabel={deleting ? "Deleting…" : "Delete project"}
        onConfirm={confirmDelete}
        busy={deleting}
      />
    </div>
  );
}
