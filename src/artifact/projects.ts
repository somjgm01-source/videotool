import { normalizeProjectData } from '@/lib/projectData';
import type { ProjectData } from '@/types';
import { records } from './records';

export async function loadProject(clipId: string): Promise<ProjectData> {
  await saving.get(clipId)?.catch(() => undefined);
  return normalizeProjectData(await (await records()).loadProject(clipId));
}

const waiting = new Map<string, ProjectData>();
const saving = new Map<string, Promise<void>>();

// One write at a time per clip; a save that arrives meanwhile replaces the one still waiting.
export function saveProject(clipId: string, project: ProjectData): Promise<void> {
  waiting.set(clipId, compact(project));
  const running = saving.get(clipId);
  if (running) return running;
  const work = drain(clipId).finally(() => saving.delete(clipId));
  saving.set(clipId, work);
  return work;
}

async function drain(clipId: string): Promise<void> {
  const store = await records();
  for (let next = waiting.get(clipId); next; next = waiting.get(clipId)) {
    waiting.delete(clipId);
    await store.saveProject(clipId, next);
  }
}

// A stored document may hold 256 KiB. Four decimals is under half a pixel on a 4K frame.
function compact(project: ProjectData): ProjectData {
  const round = (_key: string, value: unknown) => (typeof value === 'number' ? Math.round(value * 1e4) / 1e4 : value);
  return JSON.parse(JSON.stringify(project, round)) as ProjectData;
}
