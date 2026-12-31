import { afterEach, expect, it, vi } from "vitest";
import { listGenerations, readGeneration, removeGeneration, saveGeneration } from "./generationStore";
import type { Generation } from "./gallery";

afterEach(() => { vi.unstubAllGlobals(); });

// Simulate request and transaction timing without a browser or a test database.
function mockStorage(abort = false) {
  const rows = new Map<string, unknown>();
  vi.stubGlobal("IDBKeyRange", { bound: (low: string[], high: unknown[]) => {
    expect(high).toEqual([low[0], []]);
    return low[0];
  }});
  vi.stubGlobal("indexedDB", { open() {
    const request = {
      onsuccess: () => {},
      result: {
        close() {},
        transaction() {
          const tx = {
            error: new Error("quota"),
            onabort: () => {}, oncomplete: () => {},
            objectStore(name: string) {
              const key = (parts: string[]) => JSON.stringify([name, ...parts]);
              return {
                add(value: unknown, parts: string[]) { rows.set(key(parts), structuredClone(value)); return {result: parts}; },
                get(parts: string[]) { return {result: rows.get(key(parts))}; },
                delete(parts: string[]) { rows.delete(key(parts)); return {result: undefined}; },
                getAll(owner: string) {
                  return {result: [...rows].filter(([k]) => {
                    const [table, account] = JSON.parse(k);
                    return table === name && account === owner;
                  }).map(([,value]) => value)};
                },
              };
            },
          };
          queueMicrotask(() => abort ? tx.onabort() : tx.oncomplete());
          return tx;
        },
      },
    };
    queueMicrotask(() => request.onsuccess());
    return request;
  }});
}

const item: Generation = { id:"1", created:1, format:"Full HD", prompt:"Forest", seed:"42",
  thumbnail:"thumb", result:"full", edit:{source:"original", patch:"patch", strength:80} };

it("lists newest first, restores full edits on demand and deletes only the owner's records", async () => {
  mockStorage();
  await saveGeneration("a", item);
  await saveGeneration("a", {...item, id:"2", created:2});
  await saveGeneration("b", {...item, result:"other"});
  const cards = await listGenerations("a");
  expect(cards.map(card => card.id)).toEqual(["2","1"]);
  expect(cards[1]).not.toHaveProperty("result");
  expect(await readGeneration("a","1")).toEqual(item);
  await removeGeneration("a","1");
  expect(await readGeneration("a","1")).toBeUndefined();
  expect(await listGenerations("a")).toHaveLength(1);
  expect((await readGeneration("b","1"))?.result).toBe("other");
  expect(await listGenerations("b")).toHaveLength(1);
});

it("rejects a failed commit so the preview can remain in memory", async () => {
  mockStorage(true);
  await expect(saveGeneration("a", item)).rejects.toThrow("quota");
  await expect(saveGeneration("", item)).rejects.toThrow("Missing Studio account");
});
