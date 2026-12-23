import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Conversion,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
  WebMOutputFormat,
  canEncodeVideo,
} from 'mediabunny';
import { drawOverlay, paintFrame, type OverlayOptions } from '@/lib/overlay';
import { seekVideo } from '@/lib/video';
import type { ProjectData } from '@/types';

const FRAME_RATE = 30;
const VIDEO_BITS_PER_SECOND = 8_000_000;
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

export async function exportAnnotatedVideo(
  video: HTMLVideoElement,
  data: ProjectData,
  captions: boolean,
  onProgress: (fraction: number) => void,
): Promise<ExportResult> {
  video.pause();
  const options: OverlayOptions = { draft: null, captions };
  const source = await (await fetch(video.currentSrc)).blob();
  for (const encoder of ['no-preference', 'prefer-software'] as const) {
    try {
      const result = await renderEveryFrame(source, data, options, encoder, onProgress);
      if (result) return result;
    } catch (err: unknown) {
      console.warn('Rendering frame by frame failed', encoder, err);
    }
  }
  return recordPlayback(video, data, options, onProgress);
}

// Reads, draws and encodes each frame in turn, so a slow computer takes longer but never loses part of the clip.
// Null when this browser cannot read or write the video this way.
async function renderEveryFrame(
  source: Blob,
  data: ProjectData,
  options: OverlayOptions,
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
    const quality = new Quality({ bitrate: VIDEO_BITS_PER_SECOND });
    const asMp4 = await canEncodeVideo('avc', { width, height, quality, hardwareAcceleration });

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not prepare the video frame.');

    const target = new BufferTarget();
    const conversion = await Conversion.init({
      input,
      output: new Output({ format: asMp4 ? new Mp4OutputFormat() : new WebMOutputFormat(), target }),
      tracks: 'primary',
      // Keeps the times of the frames equal to those the halos were placed on.
      trim: { start: 0 },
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
          drawOverlay(ctx, width, height, frame.timestamp, data, options);
          return canvas;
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

// For browsers that cannot encode separate frames: records the clip while it plays.
async function recordPlayback(
  video: HTMLVideoElement,
  data: ProjectData,
  options: OverlayOptions,
  onProgress: (fraction: number) => void,
): Promise<ExportResult> {
  const mimeType = pickRecordingMime();
  if (!mimeType) throw new Error('This browser cannot record video.');

  const width = video.videoWidth;
  const height = video.videoHeight;
  const duration = video.duration;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not prepare the video frame.');

  await seekVideo(video, 0);

  const stream = canvas.captureStream(FRAME_RATE);
  const videoWithCapture = video as HTMLVideoElement & { captureStream?: () => MediaStream };
  videoWithCapture.captureStream?.().getAudioTracks().forEach((track) => stream.addTrack(track));

  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: VIDEO_BITS_PER_SECOND });
  const chunks: Blob[] = [];

  return new Promise<ExportResult>((resolve, reject) => {
    let frameId = 0;

    const finish = () => {
      cancelAnimationFrame(frameId);
      video.pause();
      if (recorder.state !== 'inactive') recorder.stop();
    };

    const drawFrame = () => {
      paintFrame(ctx, video, width, height, data, options);
      onProgress(Math.min(video.currentTime / duration, 1));
      if (video.ended || video.currentTime >= duration - 0.05) {
        finish();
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
    video.play().then(() => drawFrame()).catch((error: unknown) => {
      finish();
      reject(error instanceof Error ? error : new Error('Playback could not start for export.'));
    });
  });
}
