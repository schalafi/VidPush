import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "vidpush-clock-"));
process.env.DATA_DIR = dir;
const { db, createScheduled, getScheduled, updateScheduledTime,
  setScheduledState, syncPublishHint } = await import("../src/db.js");
const { startScheduler, stopScheduler, dispatchDue } = await import("../src/scheduler.js");

const marker = join(dir, "next-publish-ms");
const hint = () => readFileSync(marker, "ascii");
function add(id: string, at: number) {
  createScheduled({ id, user_id: "default", title: "First", description: "", file_path: join(dir,id),
    original_name: "clip.mp4", size: 1, publish_at: at, created_at: Date.now(),
    destinations: JSON.stringify({tiktok: true}) });
}

beforeEach(() => { stopScheduler(); db.exec("DELETE FROM scheduled_posts"); syncPublishHint(); });
after(() => { stopScheduler(); db.close(); rmSync(dir, {recursive:true, force:true}); });

test("clock tracks first due time, reschedules, cancellation and in-flight work", () => {
  assert.equal(hint(), "idle");
  add("a", 5000); add("b", 3000);
  assert.equal(hint(), "3000");
  updateScheduledTime("b", 8000);
  assert.equal(hint(), "5000");
  setScheduledState("a", "cancelled");
  assert.equal(hint(), "8000");
  setScheduledState("b", "uploading");
  assert.equal(hint(), "0");
  setScheduledState("b", "error");
  assert.equal(hint(), "idle");
});

test("startup repairs the marker, handles interrupted jobs and never sends future rows", () => {
  const future = Date.now() + 300_000;
  add("later", future); add("interrupted", 100);
  setScheduledState("interrupted", "uploading");
  rmSync(marker);
  startScheduler();
  assert.equal(hint(), String(future));
  assert.equal(getScheduled("interrupted")?.status, "error");
  assert.match(getScheduled("interrupted")?.error ?? "", /Check the destination/);
  assert.equal(getScheduled("later")?.status, "scheduled");
});

test("cold start processes overdue work immediately and isolates invalid rows", () => {
  add("invalid", 1); add("next", 2);
  db.exec("UPDATE scheduled_posts SET destinations = '{}'");
  startScheduler();
  for (const id of ["invalid", "next"]) {
    assert.equal(getScheduled(id)?.status, "error");
    assert.match(getScheduled(id)?.error ?? "", /No scheduled destination/);
  }
  assert.equal(hint(), "idle");
});

test("a second dispatch cannot reclaim a job and the first dispatch rechecks edits", async () => {
  for (const id of ["a","b","c"]) add(id, 1);
  const first = dispatchDue(100);
  assert.equal(getScheduled("a")?.status, "uploading");
  updateScheduledTime("b", 5000);
  setScheduledState("c","cancelled");
  assert.deepEqual(await dispatchDue(100), []);
  assert.deepEqual(await first, ["a"]);
  assert.equal(getScheduled("b")?.status, "scheduled");
  assert.equal(getScheduled("c")?.status, "cancelled");
  assert.equal(hint(), "5000");
});

test("startup posts a due clip once without a dashboard and returns to idle", async t => {
  const { upsertTokens } = await import("../src/db.js");
  const { writeFileSync } = await import("node:fs");
  upsertTokens("default", "tiktok", "test", null, Date.now() + 3600_000);
  add("due", Date.now() - 1);
  writeFileSync(join(dir, "due"), "clip");
  let uploads = 0;
  t.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
    const path = new URL(input).pathname;
    if (path.endsWith("/creator_info/query/")) return Response.json({ data: { privacy_level_options: ["SELF_ONLY"] } });
    if (path.endsWith("/video/init/")) return Response.json({ data: { publish_id: "1", upload_url: "https://example.invalid/video" } });
    if (init?.method === "PUT") { uploads++; return new Response(""); }
    if (path.endsWith("/status/fetch/")) return Response.json({ data: { status: "PUBLISH_COMPLETE" } });
    throw new Error("Unexpected request");
  });
  const startup = startScheduler();
  assert.equal(hint(), "0");
  await dispatchDue();
  await startup;
  assert.equal(getScheduled("due")?.status, "done");
  assert.equal(uploads, 1);
  assert.equal(hint(), "idle");
});
