import { deleteClip, uploadClip, type Clip } from '@/lib/clips';
import type { ExportResult } from '@/lib/exportVideo';
import { saveProject } from '@/lib/projects';
import type { ProjectData } from '@/types';

// Adds an exported video to the library together with its analysis.
export async function saveAsNewClip(userId: string, name: string, video: ExportResult, project: ProjectData): Promise<Clip> {
  const file = new File([video.blob], `${name}.${video.extension}`, { type: video.blob.type });
  const clip = await uploadClip(userId, file);
  try {
    await saveProject(clip.id, project);
  } catch (err: unknown) {
    await deleteClip(clip).catch(() => undefined);
    throw err;
  }
  return clip;
}
