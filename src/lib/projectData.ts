import { toChains } from '@/lib/chains';
import { COLOR_OPTIONS, REST_OF_CLIP_SECONDS, type Player, type Point, type ProjectData, type TrackPoint } from '@/types';

export const EMPTY_PROJECT: ProjectData = { players: [], chains: [], annotations: [], markers: [], sections: [] };

type StoredPlayer = Partial<Omit<Player, 'track'>> & { track?: TrackPoint[]; position?: Point };

function toPlayer(value: unknown): Player | null {
  const raw = value as StoredPlayer | null;
  if (!raw || typeof raw.id !== 'string' || typeof raw.t !== 'number') return null;
  const track = Array.isArray(raw.track) ? raw.track : raw.position ? [{ t: raw.t, ...raw.position }] : [];
  if (track.length === 0) return null;
  return {
    id: raw.id,
    name: raw.name ?? 'Player',
    color: raw.color ?? COLOR_OPTIONS[0].value,
    t: raw.t,
    duration: raw.duration ?? REST_OF_CLIP_SECONDS,
    track,
  };
}

export function normalizeProjectData(raw: unknown): ProjectData {
  const data = (raw ?? {}) as Partial<ProjectData>;
  const players = Array.isArray(data.players)
    ? data.players.map(toPlayer).filter((player): player is Player => player !== null)
    : [];
  return {
    players,
    chains: toChains(data.chains, players),
    annotations: Array.isArray(data.annotations) ? data.annotations : [],
    markers: Array.isArray(data.markers) ? data.markers : [],
    sections: Array.isArray(data.sections) ? data.sections : [],
  };
}
