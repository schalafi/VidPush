import { Router } from "express";
import fs from "fs";
import {
  deleteScheduled,
  getScheduled,
  listScheduled,
  setScheduledState,
  updateScheduledTime,
  updateScheduledTitle,
  type ScheduledRow,
} from "../db.js";
import { parsePublishAt, validatePublishAt } from "../schedulePolicy.js";

const router = Router();

function defaultUserId(): string {
  return process.env.DEFAULT_USER_ID ?? "default";
}

function shape(row: ScheduledRow) {
  return {
    id: row.id,
    originalName: row.original_name,
    size: row.size,
    title: row.title,
    destinations: JSON.parse(row.destinations) as {
      youtube?: boolean;
      tiktok?: boolean;
      facebook?: boolean;
      instagram?: boolean;
    },
    publishAt: new Date(row.publish_at).toISOString(),
    status: row.status,
    jobId: row.job_id,
    error: row.error,
    createdAt: row.created_at,
  };
}

function owned(row: ScheduledRow | undefined, userId: string): row is ScheduledRow {
  return !!row && row.user_id === userId;
}

router.get("/", (req, res) => {
  const userId = defaultUserId();
  res.json({ items: listScheduled(userId).map(shape) });
});

router.patch("/:id", (req, res) => {
  const userId = defaultUserId();
  const row = getScheduled(req.params.id);
  if (!owned(row, userId)) {
    res.status(404).json({ error: "Scheduled video not found" });
    return;
  }
  if (row.status !== "scheduled") {
    res.status(409).json({ error: `Only pending items can be edited (status: ${row.status})` });
    return;
  }
  let publishAtMs: number | undefined;
  try {
    publishAtMs = parsePublishAt(req.body?.publishAt);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "Invalid schedule time" });
    return;
  }
  const title = typeof req.body?.title === "string" ? req.body.title.trim() : undefined;
  if (publishAtMs === undefined && title === undefined) {
    res.status(400).json({ error: "Nothing to update: provide a schedule time, a title, or both" });
    return;
  }
  const dests = JSON.parse(row.destinations) as { facebook?: boolean; instagram?: boolean };
  if (title !== undefined) {
    if (!title) {
      res.status(400).json({ error: "Title cannot be empty." });
      return;
    }
    if (dests.instagram && title.length > 2200) {
      res.status(400).json({ error: "Instagram captions must be at most 2,200 characters." });
      return;
    }
  }
  if (publishAtMs !== undefined) {
    const err = validatePublishAt(publishAtMs, { facebook: !!dests.facebook, held: true });
    if (err) {
      res.status(400).json({ error: err });
      return;
    }
    updateScheduledTime(row.id, publishAtMs);
  }
  if (title !== undefined) updateScheduledTitle(row.id, title);
  res.json(shape({
    ...row,
    publish_at: publishAtMs ?? row.publish_at,
    title: title ?? row.title,
  }));
});

router.delete("/:id", async (req, res) => {
  const userId = defaultUserId();
  const row = getScheduled(req.params.id);
  if (!owned(row, userId)) {
    res.status(404).json({ error: "Scheduled video not found" });
    return;
  }
  const pending = row.status === "scheduled";
  if (!pending && !["error", "done", "cancelled"].includes(row.status)) {
    res.status(409).json({ error: `Cannot remove an item while it is uploading (status: ${row.status})` });
    return;
  }
  // Stop dispatch synchronously before yielding to filesystem operations.
  if (pending) setScheduledState(row.id, "cancelled");
  try {
    await Promise.all([row.file_path, row.thumb_path].map(file =>
      file ? fs.promises.rm(file, { force: true }) : undefined
    ));
  } catch {
    // Keep the terminal row so the owner can retry cleanup.
    res.status(500).json({ error: "The post is inactive, but file cleanup failed. Retry removal." });
    return;
  }
  if (!pending) deleteScheduled(row.id);
  res.json({ ok: true });
});

export default router;
