import { checkClipFile, type Clip, type OnlineCopies } from '@/lib/clipFile';
import { readItem, removeItem, writeItem } from './browserStore';
import { getOnline, MAX_ONLINE_BYTES, ONLINE_TYPES, onlineUsage, putOnline, removeOnline } from './onlineVideos';
import { records } from './records';

export type { Clip };

// Shown while there is no online storage.
export const STORAGE_NOTE: string | null = 'Your video stays in this browser and is not uploaded.';

const SAME_LENGTH_SECONDS = 0.5;

// Used when the browser refuses to store a video, so the clip still works until the page closes.
const unsavedVideos = new Map<string, Blob>();
const savingOnline = new Map<string, Promise<Clip>>();
const deletedClips = new Set<string>();
// Clips whose online video turned out to be gone.
const missingOnline = new Set<string>();

export const onlineCopies: OnlineCopies | null = {
  note: 'MP4 and WebM videos up to 32 MB are saved online, so they open on any device. Others stay in this browser.',
  maxBytes: MAX_ONLINE_BYTES,
  usage: async () => ((await records()).synced ? onlineUsage() : null),
  blockedBy(clip) {
    if (clip.file_size_bytes > MAX_ONLINE_BYTES) return 'over 32 MB';
    return clip.content_type && !ONLINE_TYPES.includes(clip.content_type) ? 'MOV file' : null;
  },
  typeHere: async (clip) => (await localVideo(clip))?.type ?? null,
  save(clip) {
    const running = savingOnline.get(clip.id);
    if (running) return running;
    const work = saveOnline(clip).finally(() => savingOnline.delete(clip.id));
    savingOnline.set(clip.id, work);
    return work;
  },
};

async function saveOnline(clip: Clip): Promise<Clip> {
  const video = await localVideo(clip);
  if (!video) throw new Error('The video for this clip is not in this browser. Open the clip and choose the file again first.');
  const onlineId = await putOnline(video);
  const saved: Clip = { ...clip, online_id: onlineId };
  try {
    if (deletedClips.has(clip.id)) throw new Error('This clip was deleted.');
    await (await records()).saveClip(saved);
  } catch (err: unknown) {
    // Without a clip pointing at it, the online video could never be found again.
    await removeOnline(onlineId).catch(() => undefined);
    throw err;
  }
  missingOnline.delete(clip.id);
  return saved;
}

async function localVideo(clip: Clip): Promise<Blob | undefined> {
  return unsavedVideos.get(clip.storage_path) ?? (await readItem<Blob>('videos', clip.storage_path).catch(() => undefined));
}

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
    content_type: contentType,
  };
  await (await records()).saveClip(clip);
  await keepVideo(id, new Blob([file], { type: contentType }));
  return clip;
}

export async function getClipCopyUrl(clip: Clip): Promise<string> {
  let video = await localVideo(clip);
  if (!video && clip.online_id) {
    video = (await getOnline(clip.online_id)) ?? undefined;
    if (video) await keepVideo(clip.storage_path, video);
    else missingOnline.add(clip.id);
  }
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
  if (missingOnline.has(clip.id)) {
    const local = { ...clip };
    delete local.online_id;
    await (await records()).saveClip(local);
    missingOnline.delete(clip.id);
  }
};

export async function deleteClip(clip: Clip): Promise<void> {
  deletedClips.add(clip.id);
  const saved = await savingOnline.get(clip.id)?.catch(() => undefined);
  const onlineId = saved?.online_id ?? clip.online_id;
  if (onlineId) await removeOnline(onlineId);
  await (await records()).remove(clip.id);
  unsavedVideos.delete(clip.storage_path);
  await removeItem('videos', clip.storage_path).catch(() => undefined);
}
