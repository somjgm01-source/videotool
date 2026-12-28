import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Download, Loader2 } from 'lucide-react';
import AnnotationPanel from '@/components/AnnotationPanel';
import ChainPanel from '@/components/ChainPanel';
import ColorSwatches from '@/components/ColorSwatches';
import ExportDialog from '@/components/ExportDialog';
import PlayerPanel from '@/components/PlayerPanel';
import SectionBar from '@/components/SectionBar';
import Timeline from '@/components/Timeline';
import TransportBar from '@/components/TransportBar';
import VideoStage from '@/components/VideoStage';
import { canClose, withoutPlayer } from '@/lib/chains';
import { getClipCopyUrl, onlineCopies, relinkClip, type Clip } from '@/lib/clips';
import { exportAnnotatedVideo } from '@/lib/exportVideo';
import { errorMessage, formatClock } from '@/lib/format';
import { saveAsNewClip } from '@/lib/newClip';
import { detectPersonAt, trackPerson, type PersonSample } from '@/lib/personTracking';
import { EMPTY_PROJECT } from '@/lib/projectData';
import { keptSpans, projectForSpans, sectionsOf, totalSeconds } from '@/lib/sections';
import { useProject, type SaveState } from '@/hooks/useProject';
import { playFrom, useSkipRemoved } from '@/hooks/useSkipRemoved';
import {
  COLOR_OPTIONS,
  DEFAULT_DRAWING_COLOR,
  REST_OF_CLIP_SECONDS,
  type Annotation,
  type Chain,
  type Player,
  type Point,
  type ShapeKind,
  type Span,
  type Tool,
  type TrackPoint,
} from '@/types';

type Props = {
  userId: string;
  clip: Clip;
  onOpen: (clip: Clip) => void;
  onBack: () => void;
};

type ExportTarget = { title: string; name: string; spans: Span[]; asClip: boolean };

const FRAME_SECONDS = 1 / 30;
const DRAWING_SECONDS = 4;
const TOOL_COLOR_LABELS: Record<Exclude<Tool, 'view'>, string> = {
  halo: 'Halo colour',
  chain: 'Chain colour',
  line: 'Line colour',
  arrow: 'Arrow colour',
  circle: 'Circle colour',
  label: 'Label colour',
};

export default function StudioView({ userId, clip, onOpen, onBack }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const { data, status, error: projectError, updateData, ready } = useProject(clip.id);

  const [src, setSrc] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkAttempt, setLinkAttempt] = useState(0);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [tool, setTool] = useState<Tool>('view');
  const [notice, setNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState<ExportTarget | null>(null);
  const [following, setFollowing] = useState<Record<string, number>>({});
  const [relocatingId, setRelocatingId] = useState<string | null>(null);
  const [linkingId, setLinkingId] = useState<string | null>(null);
  // Null until a colour is chosen: each new halo then gets the next unused one.
  const [chosenHaloColor, setChosenHaloColor] = useState<string | null>(null);
  const [drawColor, setDrawColor] = useState(DEFAULT_DRAWING_COLOR);
  const [linkStartId, setLinkStartId] = useState<string | null>(null);
  const controllersRef = useRef(new Map<string, AbortController>());

  const linkingChain = data.chains.find((chain) => chain.id === linkingId);
  const linkFromId = linkingChain ? linkingChain.playerIds[linkingChain.playerIds.length - 1] : linkStartId;
  const linkFrom = data.players.find((player) => player.id === linkFromId) ?? null;

  const usedColors = data.players.map((player) => player.color);
  const haloColor =
    chosenHaloColor ?? (COLOR_OPTIONS.find((option) => !usedColors.includes(option.value)) ?? COLOR_OPTIONS[0]).value;
  const toolColor = tool === 'halo' ? haloColor : (linkingChain?.color ?? drawColor);

  const duration = clip.duration_seconds;
  const sections = useMemo(() => sectionsOf(data, duration), [data, duration]);
  const spans = useMemo(() => keptSpans(sections), [sections]);
  useSkipRemoved(videoRef, playing, spans, duration);
  const aspectRatio = `${clip.width || 16} / ${clip.height || 9}`;

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setLinkError(null);
    getClipCopyUrl(clip)
      .then((url) => {
        objectUrl = url;
        if (active) setSrc(url);
        else URL.revokeObjectURL(url);
      })
      .catch((err: unknown) => {
        if (active) setLinkError(errorMessage(err));
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [clip, linkAttempt]);

  async function chooseVideoAgain(file: File | undefined) {
    if (!file || !relinkClip) return;
    try {
      await relinkClip(clip, file);
      setLinkAttempt((previous) => previous + 1);
    } catch (err: unknown) {
      setLinkError(errorMessage(err));
    }
  }

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (target.closest('input, textarea, select, button') || exporting) return;
      if (event.code === 'Space') {
        event.preventDefault();
        togglePlay();
      }
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  });

  function togglePlay() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      const from = playFrom(spans, video.currentTime);
      if (from !== video.currentTime) seek(from);
      video.play().catch((err: unknown) => setNotice(errorMessage(err)));
    } else {
      video.pause();
    }
  }

  function seek(target: number) {
    const video = videoRef.current;
    if (!video) return;
    const clamped = Math.min(Math.max(target, 0), duration);
    video.currentTime = clamped;
    setTime(clamped);
  }

  function stepFrame(direction: 1 | -1) {
    videoRef.current?.pause();
    seek(time + direction * FRAME_SECONDS);
  }

  function handleToolChange(next: Tool) {
    setTool(next);
    setNotice(null);
    setRelocatingId(null);
    startLinking(null);
  }

  async function locatePerson(point: Point, knownHeight?: number): Promise<PersonSample | null> {
    const video = videoRef.current;
    if (!video) return null;
    const t = video.currentTime;
    setNotice('Finding the person under your click...');
    try {
      const box = await detectPersonAt(video, point, knownHeight);
      if (!box) {
        setNotice('Click directly on a person to follow them.');
        return null;
      }
      setNotice(null);
      return { t, ...box };
    } catch (err: unknown) {
      setNotice(errorMessage(err));
      return null;
    }
  }

  async function handlePlaceHalo(point: Point) {
    if (!src) return;
    if (relocatingId) {
      await resumePlayer(relocatingId, point);
      return;
    }
    const start = await locatePerson(point);
    if (!start) return;
    const player: Player = {
      id: crypto.randomUUID(),
      name: `Player ${data.players.length + 1}`,
      color: haloColor,
      t: start.t,
      duration: REST_OF_CLIP_SECONDS,
      track: [start],
    };
    updateData((previous) => ({ ...previous, players: [...previous.players, player] }));
    followPlayer(player.id, src, start, []);
  }

  async function resumePlayer(playerId: string, point: Point) {
    const player = data.players.find((item) => item.id === playerId);
    if (!src || !player) return;
    const start = await locatePerson(point, player.track[player.track.length - 1]?.h);
    if (!start) return;
    const keep = player.track.filter((item) => item.t < start.t);
    const first = player.track[0];
    setRelocatingId(null);
    updateData((previous) => ({
      ...previous,
      players: previous.players.map((item) =>
        item.id === playerId
          ? { ...item, t: Math.min(item.t, start.t), track: [...keep, start], duration: REST_OF_CLIP_SECONDS, lostAt: undefined }
          : item,
      ),
    }));
    followPlayer(playerId, src, start, keep, isPersonSample(first) ? first : undefined);
  }

  // Goes to where the halo lost them, so the search starts at the right moment.
  function findPlayerAgain(playerId: string) {
    const player = data.players.find((item) => item.id === playerId);
    if (!player) return;
    videoRef.current?.pause();
    if (player.lostAt !== undefined) seek(player.lostAt);
    startRelocating(playerId, `${player.name} was lost here. Step forward until you see them clearly, then click them on the video.`);
  }

  function correctPlayer(playerId: string) {
    const player = data.players.find((item) => item.id === playerId);
    if (!player) return;
    videoRef.current?.pause();
    startRelocating(playerId, `Go to the first moment the halo is on the wrong person, then click ${player.name} on the video. The halo is followed again from there.`);
  }

  function startRelocating(playerId: string, message: string) {
    setRelocatingId(playerId);
    startLinking(null);
    setTool('halo');
    setNotice(message);
  }

  function followPlayer(id: string, clipSrc: string, start: PersonSample, keep: TrackPoint[], first?: PersonSample) {
    const controller = new AbortController();
    controllersRef.current.set(id, controller);
    setFollowing((previous) => ({ ...previous, [id]: 0 }));
    trackPerson(
      clipSrc,
      start,
      (progress, track) => {
        setFollowing((previous) => ({ ...previous, [id]: progress }));
        updateData((previous) => ({
          ...previous,
          players: previous.players.map((item) => (item.id === id ? { ...item, track: [...keep, ...track] } : item)),
        }));
      },
      controller.signal,
      first,
    )
      .then(({ track, endedAt, stop }) => {
        updateData((previous) => ({
          ...previous,
          players: previous.players.map((item) => {
            if (item.id !== id) return item;
            const stopped = stop === 'finished' ? {} : { duration: Math.max(endedAt - item.t, 0) };
            const lost = stop === 'lost' || stop === 'crowded' ? { lostAt: endedAt } : {};
            return { ...item, track: [...keep, ...track], ...stopped, ...lost };
          }),
        }));
        if (stop === 'lost') {
          setNotice(`Lost the player at ${formatClock(endedAt)}. Choose Find again to go there and pick them up.`);
        }
        if (stop === 'crowded') {
          setNotice(`Could not tell two people apart after ${formatClock(endedAt)}, so tracking stopped. Choose Find again to go there and pick them up.`);
        }
      })
      .catch((err: unknown) => setNotice(errorMessage(err)))
      .finally(() => {
        controllersRef.current.delete(id);
        setFollowing((previous) => {
          const next = { ...previous };
          delete next[id];
          return next;
        });
      });
  }

  function cancelFollowing(id: string) {
    controllersRef.current.get(id)?.abort();
  }

  function chooseToolColor(color: string) {
    if (tool === 'halo') {
      setChosenHaloColor(color);
      return;
    }
    setDrawColor(color);
    if (linkingChain) updateChain(linkingChain.id, { color });
  }

  function handleDraw(kind: ShapeKind, from: Point, to: Point) {
    const video = videoRef.current;
    if (!video) return;
    const annotation: Annotation = {
      id: crypto.randomUUID(),
      kind,
      t: video.currentTime,
      duration: DRAWING_SECONDS,
      color: drawColor,
      from,
      to,
      text: kind === 'label' ? 'Note' : '',
    };
    updateData((previous) => ({ ...previous, annotations: [...previous.annotations, annotation] }));
  }

  // Null starts a new chain with the next player that is clicked.
  function startLinking(chainId: string | null) {
    setLinkingId(chainId);
    setLinkStartId(null);
  }

  function handleLinkPlayer(playerId: string) {
    setNotice(null);
    if (!linkFrom) {
      startLinking(null);
      setLinkStartId(playerId);
      return;
    }
    if (playerId === linkFrom.id) return;
    if (!linkingChain) {
      const chain: Chain = { id: crypto.randomUUID(), playerIds: [linkFrom.id, playerId], color: drawColor, closed: false };
      updateData((previous) => ({ ...previous, chains: [...previous.chains, chain] }));
      startLinking(chain.id);
      return;
    }
    if (playerId === linkingChain.playerIds[0] && canClose(linkingChain)) {
      updateChain(linkingChain.id, { closed: true });
      startLinking(null);
      return;
    }
    if (linkingChain.playerIds.includes(playerId)) {
      setNotice('That player is already in this chain. To link them again, choose Start another chain.');
      return;
    }
    updateChain(linkingChain.id, { playerIds: [...linkingChain.playerIds, playerId] });
  }

  function extendChain(chainId: string) {
    handleToolChange('chain');
    startLinking(chainId);
  }

  function updateChain(chainId: string, patch: Partial<Chain>) {
    updateData((previous) => ({
      ...previous,
      chains: previous.chains.map((chain) => (chain.id === chainId ? { ...chain, ...patch } : chain)),
    }));
  }

  function removeFromChain(chainId: string, playerId: string) {
    updateData((previous) => ({
      ...previous,
      chains: previous.chains.flatMap((chain) => (chain.id === chainId ? withoutPlayer([chain], playerId) : [chain])),
    }));
  }

  function deleteChain(chainId: string) {
    updateData((previous) => ({ ...previous, chains: previous.chains.filter((chain) => chain.id !== chainId) }));
  }

  function updatePlayer(playerId: string, patch: Partial<Player>) {
    updateData((previous) => ({
      ...previous,
      players: previous.players.map((player) => (player.id === playerId ? { ...player, ...patch } : player)),
    }));
  }

  function removePlayer(playerId: string) {
    updateData((previous) => ({
      ...previous,
      players: previous.players.filter((player) => player.id !== playerId),
      chains: withoutPlayer(previous.chains, playerId),
    }));
  }

  function updateAnnotation(annotationId: string, patch: Partial<Annotation>) {
    updateData((previous) => ({
      ...previous,
      annotations: previous.annotations.map((item) => (item.id === annotationId ? { ...item, ...patch } : item)),
    }));
  }

  function deleteAnnotation(annotationId: string) {
    updateData((previous) => ({
      ...previous,
      annotations: previous.annotations.filter((item) => item.id !== annotationId),
    }));
  }

  function addMarker(note: string) {
    const video = videoRef.current;
    if (!video) return;
    const marker = { id: crypto.randomUUID(), t: video.currentTime, note };
    updateData((previous) => ({ ...previous, markers: [...previous.markers, marker] }));
  }

  function updateMarker(markerId: string, note: string) {
    updateData((previous) => ({
      ...previous,
      markers: previous.markers.map((marker) => (marker.id === markerId ? { ...marker, note } : marker)),
    }));
  }

  function deleteMarker(markerId: string) {
    updateData((previous) => ({
      ...previous,
      markers: previous.markers.filter((marker) => marker.id !== markerId),
    }));
  }

  // The new clip gets the plain picture, so its halos and drawings can still be changed.
  async function saveClip(name: string, clipSpans: Span[], onProgress: (fraction: number) => void): Promise<Clip> {
    const options = { spans: clipSpans, captions: false, maxBytes: onlineCopies?.maxBytes };
    const video = await exportAnnotatedVideo(videoRef.current!, EMPTY_PROJECT, options, onProgress);
    return saveAsNewClip(userId, name, video, projectForSpans(data, clipSpans));
  }

  if (!ready) {
    return (
      <StudioMessage
        onBack={onBack}
        title={status === 'error' ? 'This analysis could not be opened' : 'Opening analysis'}
        error={projectError ?? linkError}
        loading={status === 'loading' && !linkError}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <button
            type="button"
            onClick={onBack}
            className="flex shrink-0 items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-300 transition hover:bg-slate-800 hover:text-slate-100"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Library
          </button>
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold tracking-tight text-slate-50">{clip.name}</h1>
            <SaveStatus status={status} error={projectError} />
          </div>
        </div>
        <button
          type="button"
          onClick={() => setExporting({ title: 'Export video', name: `${clip.name} - analysis`, spans, asClip: false })}
          disabled={!src}
          className="flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          Export video
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          {src ? (
            <VideoStage
              videoRef={videoRef}
              src={src}
              aspectRatio={aspectRatio}
              tool={tool}
              drawColor={toolColor}
              data={data}
              following={following}
              linkFrom={linkFrom}
              onPlaceHalo={handlePlaceHalo}
              onLinkPlayer={handleLinkPlayer}
              onDraw={handleDraw}
              onUpdatePlayer={updatePlayer}
              onUpdateAnnotation={updateAnnotation}
              onTimeChange={setTime}
              onPlayingChange={setPlaying}
            />
          ) : (
            <div className="flex aspect-video items-center justify-center rounded-2xl bg-slate-900 ring-1 ring-slate-800">
              {linkError ? (
                <div className="px-6 text-center">
                  <p role="alert" className="max-w-md text-sm text-slate-300">{linkError}</p>
                  {relinkClip && (
                    <label className="mt-4 inline-block cursor-pointer rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition focus-within:ring-2 focus-within:ring-emerald-200 hover:bg-emerald-400">
                      Choose video
                      <input
                        type="file"
                        accept="video/mp4,video/quicktime,video/webm"
                        className="sr-only"
                        onChange={(event) => void chooseVideoAgain(event.target.files?.[0])}
                      />
                    </label>
                  )}
                </div>
              ) : (
                <Loader2 className="h-6 w-6 animate-spin text-slate-500" aria-hidden="true" />
              )}
            </div>
          )}

          {notice && (
            <p role="status" className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {notice}
            </p>
          )}

          <TransportBar
            playing={playing}
            time={time}
            duration={duration}
            tool={tool}
            onToolChange={handleToolChange}
            onTogglePlay={togglePlay}
            onStep={stepFrame}
          />

          {tool !== 'view' && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 px-4 py-3">
              <span className="text-xs text-slate-400">{TOOL_COLOR_LABELS[tool]}</span>
              <ColorSwatches label={TOOL_COLOR_LABELS[tool]} value={toolColor} onChange={chooseToolColor} />
            </div>
          )}

          <Timeline time={time} duration={duration} markers={data.markers} onSeek={seek} />
          <SectionBar
            sections={sections}
            time={time}
            duration={duration}
            canExport={src !== null}
            currentTime={() => videoRef.current?.currentTime ?? time}
            onSeek={seek}
            onChange={(next) => updateData((previous) => ({ ...previous, sections: next }))}
            onExport={(index) =>
              setExporting({
                title: `Export section ${index + 1}`,
                name: `${clip.name} - section ${index + 1}`,
                spans: [sections[index]],
                asClip: true,
              })
            }
          />
        </div>

        <aside className="min-w-0 space-y-6">
          <PlayerPanel
            players={data.players}
            following={following}
            onSeek={seek}
            onUpdate={updatePlayer}
            onRemove={removePlayer}
            relocatingId={relocatingId}
            onFindAgain={findPlayerAgain}
            onCorrect={correctPlayer}
            onCancelFollow={cancelFollowing}
          />
          <ChainPanel
            chains={data.chains}
            players={data.players}
            activeId={linkingChain?.id ?? null}
            onExtend={extendChain}
            onStartNew={() => startLinking(null)}
            onUpdate={updateChain}
            onRemovePlayer={removeFromChain}
            onDelete={deleteChain}
          />
          <AnnotationPanel
            annotations={data.annotations}
            markers={data.markers}
            time={time}
            onSeek={seek}
            onUpdateAnnotation={updateAnnotation}
            onDeleteAnnotation={deleteAnnotation}
            onAddMarker={addMarker}
            onUpdateMarker={updateMarker}
            onDeleteMarker={deleteMarker}
          />
        </aside>
      </div>

      {exporting && videoRef.current && (
        <ExportDialog
          title={exporting.title}
          defaultName={exporting.name}
          seconds={totalSeconds(exporting.spans)}
          defaultAsClip={exporting.asClip}
          onClose={() => setExporting(null)}
          onExport={(captions, onProgress) =>
            exportAnnotatedVideo(videoRef.current!, data, { spans: exporting.spans, captions }, onProgress)
          }
          onSaveClip={(name, onProgress) => saveClip(name, exporting.spans, onProgress)}
          onOpenClip={onOpen}
        />
      )}
    </div>
  );
}

function isPersonSample(point: TrackPoint): point is PersonSample {
  return point.w !== undefined && point.h !== undefined;
}

function SaveStatus({ status, error }: { status: SaveState; error: string | null }) {
  const labels: Record<SaveState, string> = {
    loading: 'Loading analysis...',
    saved: 'All changes saved',
    unsaved: 'Saving soon...',
    saving: 'Saving...',
    error: 'Could not save',
  };
  return (
    <p className={`mt-0.5 text-xs ${status === 'error' ? 'text-rose-300' : 'text-slate-500'}`} title={error ?? undefined}>
      {labels[status]}
    </p>
  );
}

function StudioMessage({
  title,
  error,
  loading,
  onBack,
}: {
  title: string;
  error: string | null;
  loading: boolean;
  onBack: () => void;
}) {
  return (
    <div className="space-y-6">
      <button
        type="button"
        onClick={onBack}
        className="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-300 transition hover:bg-slate-800 hover:text-slate-100"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Library
      </button>
      <div className="flex flex-col items-center rounded-2xl border border-slate-800 bg-slate-900/70 px-6 py-16 text-center">
        {loading && <Loader2 className="h-6 w-6 animate-spin text-emerald-400" aria-hidden="true" />}
        <h1 className="mt-4 text-lg font-semibold text-slate-100">{title}</h1>
        {error && <p className="mt-2 max-w-md text-sm text-rose-300">{error}</p>}
      </div>
    </div>
  );
}
