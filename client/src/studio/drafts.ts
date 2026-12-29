// Drafts are independent of named projects. Never persist the source video.
export interface Draft {
  title: string;
  state: string;
  zoom: number;
  align: boolean;
  revision: number;
}

export function draftKey(owner: string, id: string) {
  return JSON.stringify([owner, id]);
}

export class DraftConflict extends Error {
  constructor() { super("Another tab changed this draft. Save a named copy before closing."); }
}

export function checkRevision(previous: Draft | undefined, revision: number) {
  if ((previous?.revision ?? 0) !== revision) throw new DraftConflict();
}

export async function openDraft(owner: string, id: string) {
  const key = draftKey(owner, id);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("vidpush-studio-drafts", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("drafts");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
  const initial = await new Promise<Draft | undefined>((resolve, reject) => {
    const req = db.transaction("drafts").objectStore("drafts").get(key);
    req.onerror = () => { db.close(); reject(req.error); };
    req.onsuccess = () => resolve(req.result);
  });
  let revision = initial?.revision ?? 0;
  return {
    initial,
    close: () => db.close(),
    write: latestWriter((value: Omit<Draft, "revision">) => {
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction("drafts", "readwrite");
        const store = tx.objectStore("drafts");
        const current = store.get(key);
        current.onsuccess = () => {
          try {
            checkRevision(current.result, revision);
            store.put({ ...value, revision: revision + 1 }, key);
          } catch (err) { reject(err); tx.abort(); }
        };
        tx.oncomplete = () => { revision++; resolve(); };
        tx.onabort = () => reject(tx.error);
      });
    }),
  };
}

// Keep at most one pending snapshot while a large image is being stored.
export function latestWriter<T>(write: (value: T) => Promise<void>) {
  let queued: { value: T } | undefined;
  let running: Promise<void> | undefined;
  async function drain() {
    try {
      while (queued) {
        const next = queued;
        queued = undefined;
        await write(next.value);
      }
    } finally {
      running = undefined;
      queued = undefined;
    }
  }
  return (value: T) => {
    queued = { value };
    return running ??= drain();
  };
}
