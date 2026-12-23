// The parts of the claude.ai artifact runtime this build uses.
type Snapshot = { id: string; exists: boolean; data(): Record<string, unknown> | undefined; metadata: { fromCache: boolean } };
type DocRef = {
  get(): Promise<Snapshot>;
  set(data: Record<string, unknown>): Promise<void>;
  delete(): Promise<void>;
};
export type Db = {
  doc(path: string): DocRef;
  collection(path: string): { get(): Promise<{ docs: Snapshot[]; metadata: { fromCache: boolean } }> };
};
type Capabilities = {
  db: Db;
  user: { id(): Promise<string | null> };
  downloads: { save(request: { filename: string; data: Blob }): Promise<unknown> };
};

declare global {
  interface Window {
    claude?: { use<K extends keyof Capabilities>(name: K): Promise<Capabilities[K] | null> };
  }
}

export async function capability<K extends keyof Capabilities>(name: K): Promise<Capabilities[K] | null> {
  return (await window.claude?.use(name)) ?? null;
}
