// IndexedDB: always holds the videos, and holds the analyses too when there is no account storage.
const DB_NAME = 'match-lens';
export type StoreName = 'videos' | 'docs';

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!opening) {
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('videos');
        request.result.createObjectStore('docs');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch((err: unknown) => {
      opening = null;
      throw err;
    });
  }
  return opening;
}

async function run<T>(store: StoreName, mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await open();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(store, mode);
    const request = action(transaction.objectStore(store));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error ?? request.error);
    transaction.onerror = () => reject(transaction.error ?? request.error);
  });
}

export function readItem<T>(store: StoreName, key: string): Promise<T | undefined> {
  return run<T | undefined>(store, 'readonly', (items) => items.get(key));
}

export function readAll<T>(store: StoreName): Promise<T[]> {
  return run<T[]>(store, 'readonly', (items) => items.getAll());
}

export async function writeItem(store: StoreName, key: string, value: unknown): Promise<void> {
  await run(store, 'readwrite', (items) => items.put(value, key));
}

export async function removeItem(store: StoreName, key: string): Promise<void> {
  await run(store, 'readwrite', (items) => items.delete(key));
}
