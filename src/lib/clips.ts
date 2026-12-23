import { supabase } from '@/lib/supabase';
import { checkClipFile, type Clip, type OnlineCopies } from '@/lib/clipFile';

export type { Clip };

// Clips live in cloud storage here, so a clip never needs its video chosen again.
export const relinkClip: ((clip: Clip, file: File) => Promise<void>) | null = null;
export const STORAGE_NOTE: string | null = null;
export const onlineCopies: OnlineCopies | null = null;

const BUCKET = 'clips';
const LINK_LIFETIME_SECONDS = 3600;

export async function listClips(): Promise<Clip[]> {
  const { data, error } = await supabase
    .from('clips')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as Clip[];
}

export async function uploadClip(userId: string, file: File): Promise<Clip> {
  const { name, extension, contentType, metadata } = await checkClipFile(file);
  const path = `${userId}/${crypto.randomUUID()}.${extension}`;

  const { error: uploadError } = await supabase.storage
    .from(BUCKET)
    .upload(path, file, { contentType });
  if (uploadError) throw uploadError;

  const { data, error } = await supabase
    .from('clips')
    .insert({
      name,
      storage_path: path,
      duration_seconds: metadata.duration,
      width: metadata.width,
      height: metadata.height,
      file_size_bytes: file.size,
    })
    .select()
    .single();
  if (error) {
    await supabase.storage.from(BUCKET).remove([path]);
    throw error;
  }
  return data as Clip;
}

export async function getClipCopyUrl(clip: Clip): Promise<string> {
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(clip.storage_path, LINK_LIFETIME_SECONDS);
  if (error) throw error;

  const response = await fetch(data.signedUrl);
  if (!response.ok) throw new Error('This clip could not be downloaded. Please reopen it.');
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}

export async function deleteClip(clip: Clip): Promise<void> {
  const { error } = await supabase.from('clips').delete().eq('id', clip.id);
  if (error) throw error;
  await supabase.storage.from(BUCKET).remove([clip.storage_path]);
}
