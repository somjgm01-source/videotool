import {
  ALL_FORMATS,
  type AudioSample,
  BlobSource,
  BufferTarget,
  Conversion,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
  VideoSample,
  WebMOutputFormat,
  canEncodeVideo,
} from 'mediabunny';
import { drawOverlay, paintFrame, type OverlayOptions } from '@/lib/overlay';
import { piecesOf, totalSeconds } from '@/lib/sections';
import { seekVideo } from '@/lib/video';
import type { ProjectData, Span } from '@/types';

const FRAME_RATE = 30;
const VIDEO_BITS_PER_SECOND = 8_000_000;
const AUDIO_BITS_PER_SECOND = 192_000;
// Room for the encoder overshooting its target.
const SIZE_MARGIN = 0.9;
// Shorter slivers of a frame at a cut are not worth a frame of their own.
const MIN_FRAME_SECONDS = 0.001;
const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm',
];

export type ExportResult = { blob: Blob; extension: 'mp4' | 'webm' };

function pickRecordingMime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
}

export function canRecordVideo(): boolean {
  return pickRecordingMime() !== null;
}

export type ExportOptions = {
  // The parts of the clip to export, in order.
  spans: Span[];
  captions: boolean;
  // Lowers the quality where needed to stay under this size.
  maxBytes?: number;
};

function bitrateFor(seconds: number, maxBytes = Infinity): number {
  const fitting = (maxBytes * 8 * SIZE_MARGIN) / seconds - AUDIO_BITS_PER_SECOND;
  return Math.round(Math.min(VIDEO_BITS_PER_SECOND, fitting));
}

export async function exportAnnotatedVideo(
  video: HTMLVideoElement,
  data: ProjectData,
  { spans, captions, maxBytes }: ExportOptions,
  onProgress: (fraction: number) => void,
): Promise<ExportResult> {
  video.pause();
  const options: OverlayOptions = { draft: null, captions };
  const bitrate = bitrateFor(totalSeconds(spans), maxBytes);
  const source = await (await fetch(video.currentSrc)).blob();
  for (const encoder of ['no-preference', 'prefer-software'] as const) {
    try {
      const result = await renderEveryFrame(source, data, options, spans, bitrate, encoder, onProgress);
      if (result) return result;
    } catch (err: unknown) {
      console.warn('Rendering frame by frame failed', encoder, err);
    }
  }
  return recordPlayback(video, data, options, spans, bitrate, onProgress);
}

// Reads, draws and encodes each frame in turn, so a slow computer takes longer but never loses part of the clip.
// Null when this browser cannot read or write the video this way.
async function renderEveryFrame(
  source: Blob,
  data: ProjectData,
  options: OverlayOptions,
  spans: Span[],
  bitrate: number,
  hardwareAcceleration: 'no-preference' | 'prefer-software',
  onProgress: (fraction: number) => void,
): Promise<ExportResult | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') return null;
  const input = new Input({ source: new BlobSource(source), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return null;
    // H.264 only takes even sizes.
    const width = (await track.getDisplayWidth()) & ~1;
    const height = (await track.getDisplayHeight()) & ~1;
    const quality = new Quality({ bitrate });
    const asMp4 = await canEncodeVideo('avc', { width, height, quality, hardwareAcceleration });

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not prepare the video frame.');

    const from = spans[0].start;
    const to = spans[spans.length - 1].end;
    const cut = spans.length > 1 || from > 0 || to < (await track.computeDuration()) - MIN_FRAME_SECONDS;

    const target = new BufferTarget();
    const conversion = await Conversion.init({
      input,
      output: new Output({ format: asMp4 ? new Mp4OutputFormat() : new WebMOutputFormat(), target }),
      tracks: 'primary',
      // Counting from a fixed start keeps the times of the frames equal to those the halos were placed on.
      trim: cut ? { start: from, end: to } : { start: 0 },
      audio: cut ? { forceTranscode: true, process: (sample) => cutAudio(sample, spans, from) } : undefined,
      video: {
        codec: asMp4 ? 'avc' : 'vp9',
        quality,
        hardwareAcceleration,
        forceTranscode: true,
        allowTransformationMetadata: false,
        processedWidth: width,
        processedHeight: height,
        process: (frame) => {
          frame.draw(ctx, 0, 0, width, height);
          const time = from + frame.timestamp;
          drawOverlay(ctx, width, height, time, data, options);
          if (!cut) return canvas;
          return piecesOf(spans, time, time + frame.duration)
            .filter((piece) => piece.end - piece.start >= MIN_FRAME_SECONDS)
            .map((piece) => new VideoSample(canvas, { timestamp: piece.at, duration: piece.end - piece.start }));
        },
      },
    });
    if (!conversion.isValid || !conversion.utilizedTracks.includes(track)) return null;
    conversion.onProgress = (fraction) => onProgress(Math.min(fraction, 1));
    await conversion.execute();
    if (!target.buffer) throw new Error('The exported video is empty.');
    return {
      blob: new Blob([target.buffer], { type: asMp4 ? 'video/mp4' : 'video/webm' }),
      extension: asMp4 ? 'mp4' : 'webm',
    };
  } finally {
    input.dispose();
  }
}

// Keeps the sound that belongs to the spans, moved to where it ends up in the new video.
function cutAudio(sample: AudioSample, spans: Span[], from: number): AudioSample[] {
  const time = from + sample.timestamp;
  const frameAt = (moment: number) => Math.round((moment - time) * sample.sampleRate);
  return piecesOf(spans, time, time + sample.duration).flatMap((piece) => {
    const first = Math.max(frameAt(piece.start), 0);
    const last = Math.min(frameAt(piece.end), sample.numberOfFrames);
    if (last <= first) return [];
    const kept = sample.trim(first, last);
    kept.setTimestamp(piece.at);
    return [kept];
  });
}

// For browsers that cannot encode separate frames: records the clip while it plays.
async function recordPlayback(
  video: HTMLVideoElement,
  data: ProjectData,
  options: OverlayOptions,
  spans: Span[],
  bitrate: number,
  onProgress: (fraction: number) => void,
): Promise<ExportResult> {
  const mimeType = pickRecordingMime();
  if (!mimeType) throw new Error('This browser cannot record video.');

  const width = video.videoWidth;
  const height = video.videoHeight;
  const total = totalSeconds(spans);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not prepare the video frame.');

  await seekVideo(video, spans[0].start);

  const stream = canvas.captureStream(FRAME_RATE);
  const videoWithCapture = video as HTMLVideoElement & { captureStream?: () => MediaStream };
  videoWithCapture.captureStream?.().getAudioTracks().forEach((track) => stream.addTrack(track));

  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bitrate });
  const chunks: Blob[] = [];

  return new Promise<ExportResult>((resolve, reject) => {
    let frameId = 0;
    let index = 0;
    let recorded = 0;

    const finish = () => {
      cancelAnimationFrame(frameId);
      video.pause();
      if (recorder.state !== 'inactive') recorder.stop();
    };

    const fail = (error: unknown) => {
      finish();
      reject(error instanceof Error ? error : new Error('Playback could not start for export.'));
    };

    const nextSpan = async () => {
      recorder.pause();
      video.pause();
      recorded += spans[index].end - spans[index].start;
      index += 1;
      await seekVideo(video, spans[index].start);
      recorder.resume();
      await video.play();
      drawFrame();
    };

    const drawFrame = () => {
      const span = spans[index];
      paintFrame(ctx, video, width, height, data, options);
      onProgress(Math.min((recorded + video.currentTime - span.start) / total, 1));
      if (video.ended || video.currentTime >= Math.min(span.end, video.duration - 0.03) - 0.02) {
        if (index < spans.length - 1) nextSpan().catch(fail);
        else finish();
        return;
      }
      frameId = requestAnimationFrame(drawFrame);
    };

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    recorder.onerror = () => {
      cancelAnimationFrame(frameId);
      reject(new Error('Recording stopped unexpectedly.'));
    };
    recorder.onstop = () => {
      stream.getTracks().forEach((track) => track.stop());
      resolve({
        blob: new Blob(chunks, { type: mimeType }),
        extension: mimeType.includes('mp4') ? 'mp4' : 'webm',
      });
    };

    recorder.start(1000);
    video.play().then(() => drawFrame()).catch(fail);
  });
}
