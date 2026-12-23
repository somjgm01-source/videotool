import { capability, type Assets } from './platform';

// Videos stored with the artifact, so a clip opens on every device. The id is kept with the clip's details.
export const MAX_ONLINE_BYTES = 32 * 1024 * 1024;
export const ONLINE_TYPES = ['video/mp4', 'video/webm'];
const RETRY_MS = 2_000;

const MESSAGES: Record<string, string> = {
  too_large: 'This video is over 32 MB, so it stays on this device.',
  unsupported_type: 'Only MP4 and WebM videos can be saved online. This one stays on this device.',
  quota_or_state: 'The online storage is full. Delete a clip that is saved online to make room.',
  rate_limited: 'Too many videos at once. Wait a minute and try again.',
  upstream_auth: 'Reload the page and sign in to save videos online.',
};
const FAILED = 'The video could not be saved online. It is still on this device, so you can try again.';

export type Usage = { bytes: number; maxBytes: number };

function codeOf(err: unknown): string {
  return (err as { code?: string } | null)?.code ?? '';
}

async function store(): Promise<Assets> {
  const assets = await capability('assets');
  if (!assets) throw new Error('Online storage is not available here.');
  return assets;
}

async function withRetry<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err: unknown) {
    if (codeOf(err) !== 'store_unavailable') throw err;
    await new Promise((resolve) => window.setTimeout(resolve, RETRY_MS));
    return work();
  }
}

export async function putOnline(video: Blob): Promise<string> {
  if (video.size > MAX_ONLINE_BYTES) throw new Error(MESSAGES.too_large);
  if (!ONLINE_TYPES.includes(video.type)) throw new Error(MESSAGES.unsupported_type);
  const assets = await store();
  try {
    return (await withRetry(() => assets.upload(video, { type: video.type }))).id;
  } catch (err: unknown) {
    throw new Error(MESSAGES[codeOf(err)] ?? FAILED);
  }
}

// Null when the video is no longer there; throws when it could not be reached.
export async function getOnline(id: string): Promise<Blob | null> {
  const unreachable = 'The video could not be downloaded. Check your connection and open the clip again.';
  const response = await fetch(`/_blob/${id}`).catch(() => {
    throw new Error(unreachable);
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(unreachable);
  return response.blob();
}

export async function removeOnline(id: string): Promise<void> {
  const assets = await store();
  try {
    await withRetry(() => assets.delete(id));
  } catch {
    throw new Error('The online video could not be deleted. Please try again.');
  }
}

export async function onlineUsage(): Promise<Usage | null> {
  const assets = await capability('assets');
  if (!assets) return null;
  const { usage } = await withRetry(() => assets.list());
  return { bytes: usage.bytes, maxBytes: usage.maxBytes };
}
