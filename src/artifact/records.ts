import type { Clip } from '@/lib/clipFile';
import type { ProjectData } from '@/types';
import { readAll, readItem, removeItem, writeItem } from './browserStore';
import { capability, type Db } from './platform';

// Clip details and analyses: in the viewer's private part of the artifact's database,
// or in this browser when the page runs without one.
type Records = {
  // False when details stay in this browser, where an online video could not be found from another device.
  synced: boolean;
  listClips(): Promise<Clip[]>;
  saveClip(clip: Clip): Promise<void>;
  loadProject(clipId: string): Promise<unknown>;
  saveProject(clipId: string, project: ProjectData): Promise<void>;
  remove(clipId: string): Promise<void>;
};

const ANSWER_MS = 20_000;
const READ_ATTEMPTS = 4;
const RETRY_MS = 1_000;
const UNREACHABLE = 'Your saved analyses cannot be reached right now. Check your connection and reload the page.';

let connecting: Promise<Records> | null = null;

export function records(): Promise<Records> {
  if (!connecting) {
    connecting = withTimeout(connect()).catch((err: unknown) => {
      connecting = null;
      throw err;
    });
  }
  return connecting;
}

async function connect(): Promise<Records> {
  const [db, user] = await Promise.all([capability('db'), capability('user')]);
  const userId = (await user?.id()) ?? null;
  return db && userId ? accountRecords(db, `data/users/${userId}`) : browserRecords();
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(UNREACHABLE)), ANSWER_MS);
    work.then(resolve, reject).finally(() => window.clearTimeout(timer));
  });
}

// An unconfirmed copy may be older than what is stored, and saving over it would lose work.
async function confirmed<T extends { metadata: { fromCache: boolean } }>(read: () => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => window.setTimeout(resolve, RETRY_MS));
    const snapshot = await withTimeout(read());
    if (!snapshot.metadata.fromCache) return snapshot;
  }
  throw new Error(UNREACHABLE);
}

function accountRecords(db: Db, root: string): Records {
  const clipDoc = (clipId: string) => db.doc(`${root}/${clipId}`);
  const projectDoc = (clipId: string) => db.doc(`${root}/${clipId}/analysis/current`);
  return {
    synced: true,
    async listClips() {
      const { docs } = await confirmed(() => db.collection(root).get());
      return docs.map((item) => item.data() as unknown as Clip);
    },
    saveClip: (clip) => clipDoc(clip.id).set({ ...clip }),
    async loadProject(clipId) {
      return (await confirmed(() => projectDoc(clipId).get())).data();
    },
    saveProject: (clipId, project) => projectDoc(clipId).set({ ...project }),
    async remove(clipId) {
      await projectDoc(clipId).delete();
      await clipDoc(clipId).delete();
    },
  };
}

function browserRecords(): Records {
  type Stored = { clip?: Clip; project?: ProjectData };
  return {
    synced: false,
    async listClips() {
      return (await readAll<Stored>('docs')).flatMap((item) => (item.clip ? [item.clip] : []));
    },
    saveClip: (clip) => writeItem('docs', clip.id, { clip }),
    async loadProject(clipId) {
      return (await readItem<Stored>('docs', `${clipId}/analysis`))?.project;
    },
    saveProject: (clipId, project) => writeItem('docs', `${clipId}/analysis`, { project }),
    async remove(clipId) {
      await removeItem('docs', `${clipId}/analysis`);
      await removeItem('docs', clipId);
    },
  };
}
