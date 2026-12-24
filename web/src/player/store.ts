/** The player's own replays and skins, kept in this browser only (IndexedDB). */

export interface SavedReplay {
  id: string;
  /** The .osr file itself. */
  bytes: ArrayBuffer;
  addedAt: number;
  playedAt: number;
  beatmapId: number;
  setId: number | null;
  title: string;
  artist: string;
  version: string;
  cover: string | null;
  mode: string;
  player: string;
  mods: string[];
  stars: number;
  pp: number;
  accuracy: number;
  combo: number;
  maxCombo: number;
  misses: number;
  fcPp: number;
  ssPp: number;
}

export interface SavedSkin {
  id: string;
  name: string;
  author: string;
  bytes: ArrayBuffer;
  usedAt: number;
}

interface Stores {
  replays: SavedReplay;
  skins: SavedSkin;
}

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("how-much-is-it", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("replays", { keyPath: "id" });
      request.result.createObjectStore("skins", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    opening = null;
    throw error;
  });
  return opening;
}

async function run<T>(store: keyof Stores, mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const request = work(transaction.objectStore(store));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export const allOf = <K extends keyof Stores>(store: K): Promise<Stores[K][]> => run(store, "readonly", (s) => s.getAll() as IDBRequest<Stores[K][]>);
export const oneOf = <K extends keyof Stores>(store: K, id: string): Promise<Stores[K] | undefined> => run(store, "readonly", (s) => s.get(id) as IDBRequest<Stores[K] | undefined>);
export const keep = async <K extends keyof Stores>(store: K, value: Stores[K]): Promise<void> => void (await run(store, "readwrite", (s) => s.put(value)));
export const drop = async (store: keyof Stores, id: string): Promise<void> => void (await run(store, "readwrite", (s) => s.delete(id)));
