export const formats = {
  "Full HD": [1920, 1080],
  Landscape: [1280, 720],
  Portrait: [1080, 1920],
  Square: [1080, 1080],
} as const;
export type Format = keyof typeof formats;

export function snap(start: number, size: number, extent: number, tolerance: number) {
  const targets = [0, extent / 2, extent];
  const anchors = [start, start + size / 2, start + size];
  return targets.map((guide, i) => ({ guide, offset: guide - anchors[i] }))
    .filter(hit => Math.abs(hit.offset) <= tolerance)
    .sort((a,b) => Math.abs(a.offset) - Math.abs(b.offset))[0];
}

export class History {
  states: string[] = [];
  index = -1;
  push(value: string) {
    if (this.states[this.index] === value) return;
    this.states.splice(this.index + 1);
    this.states.push(value);
    let remaining = 48 * 1024 * 1024;
    for (let i = this.states.length - 1; i >= 0; i--) {
      remaining -= this.states[i].length;
      if (remaining < 0 || this.states.length - i > 40) {
        this.states.splice(0, Math.min(i + 1, this.states.length - 1));
        break;
      }
    }
    this.index = this.states.length - 1;
  }
}

export interface Project {
  owner: string;
  title: string;
  template: boolean;
  state: string;
}

export function library(owner: string, save?: Project, remove?: IDBValidKey) {
  return new Promise<Project[]>((resolve, reject) => {
    const request = indexedDB.open("vidpush-studio", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("projects", { keyPath: ["owner", "title"] }).createIndex("owner", "owner");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("projects", save || remove ? "readwrite" : "readonly");
      const store = tx.objectStore("projects");
      if (save) store.put(save);
      if (remove) store.delete([owner, remove]);
      const list = store.index("owner").getAll(owner);
      tx.oncomplete = () => resolve(list.result);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}
