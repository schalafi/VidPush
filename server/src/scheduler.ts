import { v4 as uuidv4 } from "uuid";
import { db, pruneTerminalScheduled, syncPublishHint, setScheduledState, type ScheduledRow } from "./db.js";
import { createJob, getJob, pruneJobs, runUploadJob } from "./jobs.js";

/** Finished rows are kept as proof for this long, then pruned automatically. */
export const TERMINAL_RETENTION_MS = 15 * 24 * 3600 * 1000;

export function pruneOldTerminal(now: number = Date.now()): string[] {
  return pruneTerminalScheduled(now - TERMINAL_RETENTION_MS);
}

/**
 * Hold-and-post for TikTok and Instagram, which have no native scheduling.
 * Polls scheduled_posts and runs due rows through the normal upload flow.
 * Single-writer safe: production runs one container (see modal_app.py).
 */
export async function dispatchDue(now: number = Date.now()): Promise<string[]> {
  pruneOldTerminal(now);
  const due = db.prepare(
    "SELECT id FROM scheduled_posts WHERE status = 'scheduled' AND publish_at <= ? ORDER BY publish_at, id LIMIT 5"
  ).all(now) as { id: string }[];
  const finished: string[] = [];
  for (const { id } of due) {
    // Another tick or an edit can run while a previous row is uploading.
    // Claim atomically and use the latest title, destinations and time.
    const jobId = uuidv4();
    const row = db.prepare(`
      UPDATE scheduled_posts SET status = 'uploading', job_id = ?, error = NULL
      WHERE id = ? AND status = 'scheduled' AND publish_at <= ? RETURNING *
    `).get(jobId, id, now) as ScheduledRow | undefined;
    if (!row) continue;
    syncPublishHint();
    try {
      const dests = JSON.parse(row.destinations) as { tiktok?: boolean; instagram?: boolean };
      if (!dests.tiktok && !dests.instagram) throw new Error("No scheduled destination.");
      createJob(jobId, false, !!dests.tiktok, false, !!dests.instagram);
      pruneJobs();
      await runUploadJob({
        jobId,
        userId: row.user_id,
        filePath: row.file_path,
        // A stored thumbnail applies to held Instagram uploads as the Reel
        // cover; the file is deleted with the video when the job settles.
        thumbnailPath: row.thumb_path ?? undefined,
        wantYoutube: false,
        wantTiktok: !!dests.tiktok,
        wantFacebook: false,
        wantInstagram: !!dests.instagram,
        title: row.title,
        description: row.description,
      });
      const job = getJob(jobId);
      if (!job) throw new Error("Upload status unavailable. Check the destination before retrying.");
      const failed = [job.youtube, job.tiktok, job.facebook, job.instagram].find(p => p.status === "error");
      setScheduledState(row.id, failed ? "error" : "done", failed?.error ?? null);
    } catch (error) {
      setScheduledState(row.id, "error", error instanceof Error ? error.message : "Dispatch failed");
    }
    finished.push(row.id);
  }
  return finished;
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startScheduler(intervalMs = 15_000) {
  if (timer) return;
  // A new single-writer process cannot resume a previous in-memory job.
  // Never blindly retry a post whose provider may have accepted it already.
  db.prepare(`
    UPDATE scheduled_posts SET status = 'error', completed_at = ?, error = ?
    WHERE status = 'uploading'
  `).run(Date.now(), "Publishing was interrupted. Check the destination before retrying.");
  const tick = () => {
    syncPublishHint();
    return dispatchDue().catch(e => console.error("scheduler dispatch failed", e));
  };
  const startup = tick();
  timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return startup;
}

export function stopScheduler(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
