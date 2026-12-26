import { REST_OF_CLIP_SECONDS, type ProjectData, type Section, type Span, type TrackPoint } from '@/types';
import { chainsForPlayers } from '@/lib/chains';
import { pointAt } from '@/lib/track';

export const MIN_SECTION_SECONDS = 0.2;
// Browsers round the time of a frame, so a moment this close to a cut counts as on it.
const TIME_ROUNDING = 0.002;

// Sections always cover the whole clip, in order. A clip that was never split is one section.
export function sectionsOf(data: ProjectData, duration: number): Section[] {
  return data.sections.length > 0 ? data.sections : [{ start: 0, end: duration, removed: false }];
}

export function sectionIndexAt(sections: Section[], time: number): number {
  const index = sections.findIndex((section) => time < section.end - TIME_ROUNDING);
  return index < 0 ? sections.length - 1 : index;
}

export function canSplitAt(sections: Section[], time: number): boolean {
  const { start, end } = sections[sectionIndexAt(sections, time)];
  return time - start >= MIN_SECTION_SECONDS && end - time >= MIN_SECTION_SECONDS;
}

export function splitAt(sections: Section[], time: number): Section[] {
  if (!canSplitAt(sections, time)) return sections;
  const index = sectionIndexAt(sections, time);
  const section = sections[index];
  return [...sections.slice(0, index), { ...section, end: time }, { ...section, start: time }, ...sections.slice(index + 1)];
}

// The joined section is only left out when both parts were.
export function joinWithPrevious(sections: Section[], index: number): Section[] {
  const previous = sections[index - 1];
  const section = sections[index];
  if (!previous || !section) return sections;
  const joined = { start: previous.start, end: section.end, removed: previous.removed && section.removed };
  return [...sections.slice(0, index - 1), joined, ...sections.slice(index + 1)];
}

// What is left to show, with neighbouring sections taken together.
export function keptSpans(sections: Section[]): Span[] {
  const spans: Span[] = [];
  for (const { start, end, removed } of sections) {
    if (removed) continue;
    const last = spans[spans.length - 1];
    if (last && last.end === start) last.end = end;
    else spans.push({ start, end });
  }
  return spans;
}

export function totalSeconds(spans: Span[]): number {
  return spans.reduce((total, span) => total + span.end - span.start, 0);
}

export type Piece = Span & { at: number };

// The parts of a stretch of the clip that fall inside the spans, each with its time once the spans are put together.
export function piecesOf(spans: Span[], from: number, to: number): Piece[] {
  let offset = 0;
  const pieces: Piece[] = [];
  for (const span of spans) {
    const start = Math.max(from, span.start);
    const end = Math.min(to, span.end);
    if (end >= start) pieces.push({ start, end, at: offset + start - span.start });
    offset += span.end - span.start;
  }
  return pieces;
}

// The analysis for a new video made of these spans: halos, drawings and markers move along with the picture.
export function projectForSpans(data: ProjectData, spans: Span[]): ProjectData {
  const total = totalSeconds(spans);
  const place = <T extends { t: number; duration: number }>(item: T): T[] => {
    const pieces = piecesOf(spans, item.t, item.t + item.duration).filter((piece) => piece.end > piece.start);
    if (pieces.length === 0) return [];
    const last = pieces[pieces.length - 1];
    const end = last.at + last.end - last.start;
    const t = pieces[0].at;
    const toTheEnd = item.duration >= REST_OF_CLIP_SECONDS && end >= total - TIME_ROUNDING;
    return [{ ...item, t, duration: toTheEnd ? REST_OF_CLIP_SECONDS : end - t }];
  };
  const moment = (time: number) => piecesOf(spans, time, time)[0]?.at;

  const players = data.players.flatMap(place);
  const newIds = new Map(players.map((player) => [player.id, crypto.randomUUID()]));

  return {
    players: players.map((player) => ({
      ...player,
      id: newIds.get(player.id)!,
      track: trackForSpans(player.track, spans, player.t),
      lostAt: player.lostAt === undefined ? undefined : moment(player.lostAt),
    })),
    chains: chainsForPlayers(data.chains, newIds),
    annotations: data.annotations.flatMap(place).map((annotation) => ({ ...annotation, id: crypto.randomUUID() })),
    markers: data.markers.flatMap((marker) => {
      const t = moment(marker.t);
      return t === undefined ? [] : [{ ...marker, id: crypto.randomUUID(), t }];
    }),
    sections: [],
  };
}

// Every piece gets a point on both edges, so a halo jumps at a cut instead of sliding across it.
function trackForSpans(track: TrackPoint[], spans: Span[], startsAt: number): TrackPoint[] {
  const first = track[0];
  const last = track[track.length - 1];
  const points = piecesOf(spans, first.t, last.t)
    .filter((piece) => piece.end > piece.start)
    .flatMap(({ start, end, at }) => [
      { ...pointAt(track, start), t: at },
      ...track.filter((point) => point.t > start && point.t < end).map((point) => ({ ...point, t: at + point.t - start })),
      { ...pointAt(track, end), t: at + end - start },
    ]);
  if (points.length > 0) return points;
  // Not followed during these spans: the halo stands still where it was.
  return [{ ...pointAt(track, spans[0].start), t: startsAt }];
}
