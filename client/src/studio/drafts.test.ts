import { describe, expect, it } from "vitest";
import { checkRevision, draftKey, DraftConflict, latestWriter } from "./drafts";

describe("Studio draft recovery", () => {
  it("isolates accounts, the dashboard and different queued videos", () => {
    const keys = ["a", "b"].flatMap(owner => ["dashboard", "video1", "video2"].map(id => draftKey(owner,id)));
    expect(new Set(keys).size).toBe(6);
  });
  it("rejects stale tabs before overwriting another edit", () => {
    const draft = { revision: 3, title: "Test", state:"{}", zoom:1, align:true };
    expect(() => checkRevision(undefined, 0)).not.toThrow();
    expect(() => checkRevision(draft, 3)).not.toThrow();
    expect(() => checkRevision(draft, 2)).toThrow(DraftConflict);
    expect(() => checkRevision(draft, 0)).toThrow(DraftConflict);
  });
  it("retains the latest change while an earlier edit saves", async () => {
    const writes: string[] = [];
    const save = latestWriter(async (state: string) => { writes.push(state); });
    const first = save("a");
    save("b");
    await save("c");
    await first;
    expect(writes).toEqual(["a","c"]);
  });
  it("allows a retry after storage fails", async () => {
    let fail = true;
    const save = latestWriter(async () => { if (fail) throw new Error("quota"); });
    await expect(save("a")).rejects.toThrow("quota");
    fail = false;
    await expect(save("b")).resolves.toBeUndefined();
  });
});
