import { readVideoMetadata } from '@/lib/video';
import { MAX_CLIP_BYTES, MAX_CLIP_SECONDS } from '@/types';

export type Clip = {
  id: string;
  user_id: string;
  name: string;
  storage_path: string;
  duration_seconds: number;
  width: number;
  height: number;
  file_size_bytes: number;
  created_at: string;
  // Artifact build: the online copy of the video, if there is one.
  online_id?: string;
  content_type?: string;
};

// Builds where a video can live on the device, online, or both.
export type OnlineCopies = {
  note: string;
  maxBytes: number;
  // Null when online storage is not available to this viewer.
  usage(): Promise<{ bytes: number; maxBytes: number } | null>;
  // Why this clip can only stay on the device, if so.
  blockedBy(clip: Clip): string | null;
  // The type of the video when this device has it, null when it does not.
  typeHere(clip: Clip): Promise<string | null>;
  save(clip: Clip): Promise<Clip>;
};

export type ClipFile = {
  name: string;
  extension: string;
  contentType: string;
  metadata: { duration: number; width: number; height: number };
};

const CONTENT_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
};

export async function checkClipFile(file: File): Promise<ClipFile> {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  const contentType = CONTENT_TYPES[extension];
  if (!contentType) throw new Error('Please upload an MP4, MOV, or WebM video.');
  if (file.size > MAX_CLIP_BYTES) {
    throw new Error(`This file is ${Math.round(file.size / 1048576)} MB. Clips must be ${MAX_CLIP_BYTES / 1048576} MB or smaller.`);
  }

  const metadata = await readVideoMetadata(file);
  if (metadata.duration > MAX_CLIP_SECONDS) {
    throw new Error(`Clips must be ${MAX_CLIP_SECONDS} seconds or shorter. This one is ${Math.round(metadata.duration)} seconds.`);
  }
  return { name: file.name.replace(/\.[^.]+$/, ''), extension, contentType, metadata };
}
