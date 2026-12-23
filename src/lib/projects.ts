import { supabase } from '@/lib/supabase';
import { normalizeProjectData } from '@/lib/projectData';
import type { ProjectData } from '@/types';

export async function loadProject(clipId: string): Promise<ProjectData> {
  const { data, error } = await supabase
    .from('projects')
    .select('data')
    .eq('clip_id', clipId)
    .maybeSingle();
  if (error) throw error;
  return normalizeProjectData(data?.data);
}

export async function saveProject(clipId: string, project: ProjectData): Promise<void> {
  const { error } = await supabase
    .from('projects')
    .upsert(
      { clip_id: clipId, data: project, updated_at: new Date().toISOString() },
      { onConflict: 'clip_id' },
    );
  if (error) throw error;
}
