import { summarize, type Generation, type Summary } from "./gallery";

// Keep the gallery grid cheap to restore. Read full images and mask snapshots
// only for the open preview, and commit both records in one transaction.
function transaction<T>(owner: string, mode: IDBTransactionMode,
  run: (cards: IDBObjectStore, images: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    if (!owner) throw Error("Missing Studio account");
    const request = indexedDB.open("vidpush-studio-generations", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("cards");
      request.result.createObjectStore("images");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction(["cards", "images"], mode);
        tx.onabort = () => reject(tx.error);
        try {
          const result = run(tx.objectStore("cards"), tx.objectStore("images"));
          tx.oncomplete = () => resolve(result.result);
        } catch (error) {
          tx.abort();
          reject(error);
        }
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}

export async function listGenerations(owner: string) {
  const range = IDBKeyRange.bound([owner], [owner, []]);
  const cards = await transaction<Summary[]>(owner, "readonly", store => store.getAll(range));
  return cards.sort((a,b) => b.created - a.created);
}

export function saveGeneration(owner: string, item: Generation) {
  const key = [owner, item.id];
  return transaction(owner, "readwrite", (cards, images) => {
    cards.add(summarize(item), key);
    return images.add(item, key);
  });
}

export function readGeneration(owner: string, id: string) {
  return transaction<Generation | undefined>(owner, "readonly", (_, images) => images.get([owner, id]));
}

export function removeGeneration(owner: string, id: string) {
  return transaction(owner, "readwrite", (cards, images) => {
    cards.delete([owner, id]);
    return images.delete([owner, id]);
  });
}
