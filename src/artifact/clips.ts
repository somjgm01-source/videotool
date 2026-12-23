import { checkClipFile, type Clip } from '@/lib/clipFile';
import { readItem, removeItem, writeItem } from './browserStore';
import { records } from './records';

export type { Clip };

export const STORAGE_NOTE: string | null = 'Your video stays in this browser and is not uploaded.';

const SAME_LENGTH_SECONDS = 0.5;

// Used when the browser refuses to store a video, so the clip still works until the page closes.
const unsavedVideos = new Map<string, Blob>();

async function keepVideo(key: string, video: Blob): Promise<void> {
  try {
    await writeItem('videos', key, video);
    unsavedVideos.delete(key);
  } catch {
    unsavedVideos.set(key, video);
  }
}

export async function listClips(): Promise<Clip[]> {
  const clips = await (await records()).listClips();
  return clips.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function uploadClip(userId: string, file: File): Promise<Clip> {
  const { name, contentType, metadata } = await checkClipFile(file);
  const id = crypto.randomUUID();
  const clip: Clip = {
    id,
    user_id: userId,
    name,
    storage_path: id,
    duration_seconds: metadata.duration,
    width: metadata.width,
    height: metadata.height,
    file_size_bytes: file.size,
    created_at: new Date().toISOString(),
  };
  await (await records()).saveClip(clip);
  await keepVideo(id, new Blob([file], { type: contentType }));
  return clip;
}

export async function getClipCopyUrl(path: string): Promise<string> {
  const video = unsavedVideos.get(path) ?? (await readItem<Blob>('videos', path).catch(() => undefined));
  if (!video) {
    throw new Error('The video for this clip is not in this browser. Choose the same file again to continue your analysis.');
  }
  return URL.createObjectURL(video);
}

export const relinkClip: ((clip: Clip, file: File) => Promise<void>) | null = async (clip, file) => {
  const { contentType, metadata } = await checkClipFile(file);
  if (Math.abs(metadata.duration - clip.duration_seconds) > SAME_LENGTH_SECONDS) {
    throw new Error('That video has a different length, so it is not the one this analysis was made on. Choose the original file.');
  }
  await keepVideo(clip.storage_path, new Blob([file], { type: contentType }));
};

export async function deleteClip(clip: Clip): Promise<void> {
  await (await records()).remove(clip.id);
  unsavedVideos.delete(clip.storage_path);
  await removeItem('videos', clip.storage_path).catch(() => undefined);
}
