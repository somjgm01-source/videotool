import { FilesetResolver, ObjectDetector, type ObjectDetectorResult } from '@mediapipe/tasks-vision';
import { detectionModel } from '@/lib/detectionModel';
import { createCameraMotion } from '@/lib/cameraMotion';
import { createMatcher, lookOf, predict, reach, SAMPLE_SECONDS, shiftView, similarity, step, withoutParts, type Candidate, type Look } from '@/lib/trackMatcher';
import { createFrameReader } from '@/lib/video';
import type { Point, TrackPoint } from '@/types';

const WASM_PATH = `${import.meta.env.BASE_URL}mediapipe/wasm`;
const DETECT_SIZE = 320;
// Clicking needs a clear person; while following, position and colour make up for a doubtful detection.
const MIN_CLICK_SCORE = 0.25;
const MIN_FOLLOW_SCORE = 0.12;
// Crop sizes to look for a clicked person in, as shares of the short side: normal, far away, close up, filling the frame.
const LOCATE_SHARES = [0.4, 0.2, 0.7, 1];
// A click just beside someone still counts, up to this share of their height.
const NEAR_CLICK_HEIGHTS = 0.35;
// Below this the first and the new click show different colours, so only the new one is used.
const SAME_PERSON_SIMILARITY = 0.6;
// The detector misses people smaller than about a fifth of its input, so stay close to the followed person.
const TRACK_HEIGHTS = 4;
const MIN_TRACK_SIDE = 96;
const MAX_MISSING_AT_END_SECONDS = 0.5;

export type Box = Point & { w: number; h: number };
export type Detection = Candidate;
export type PersonSample = TrackPoint & { w: number; h: number };
export type TrackStop = 'finished' | 'lost' | 'crowded' | 'cancelled';
export type TrackResult = { track: TrackPoint[]; endedAt: number; stop: TrackStop };
export type TrackProgress = (fraction: number, track: TrackPoint[]) => void;

// A square crop of the video frame, in source pixels.
type Region = { x: number; y: number; side: number };
type FrameSize = { width: number; height: number };

let detectorPromise: Promise<ObjectDetector> | null = null;

function loadDetector(): Promise<ObjectDetector> {
  if (!detectorPromise) {
    detectorPromise = Promise.all([FilesetResolver.forVisionTasks(WASM_PATH), detectionModel()])
      .then(([vision, model]) =>
        ObjectDetector.createFromOptions(vision, {
          baseOptions: model,
          runningMode: 'IMAGE',
          scoreThreshold: MIN_FOLLOW_SCORE,
          categoryAllowlist: ['person'],
          maxResults: 40,
        }),
      )
      .catch((err: unknown) => {
        detectorPromise = null;
        throw err;
      });
  }
  return detectorPromise;
}

function createSurface(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = DETECT_SIZE;
  canvas.height = DETECT_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('This browser cannot analyse video frames.');
  return { canvas, ctx };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function regionAround(centre: Point, side: number, frameWidth: number, frameHeight: number): Region {
  return {
    x: clamp(Math.round(centre.x - side / 2), 0, frameWidth - side),
    y: clamp(Math.round(centre.y - side / 2), 0, frameHeight - side),
    side,
  };
}

// Full-resolution crops keep small players large enough for the detector to see them.
function detectInRegion(
  detector: ObjectDetector,
  image: CanvasImageSource,
  frame: FrameSize,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  region: Region,
): Detection[] {
  ctx.drawImage(image, region.x, region.y, region.side, region.side, 0, 0, DETECT_SIZE, DETECT_SIZE);
  const result = detector.detect(canvas);
  const pixels = ctx.getImageData(0, 0, DETECT_SIZE, DETECT_SIZE).data;
  return withoutParts(toDetections(result, pixels, region, frame.width, frame.height));
}

function toDetections(
  result: ObjectDetectorResult,
  pixels: Uint8ClampedArray,
  region: Region,
  frameWidth: number,
  frameHeight: number,
): Detection[] {
  const scale = region.side / DETECT_SIZE;
  return result.detections.flatMap((detection) => {
    const box = detection.boundingBox;
    if (!box) return [];
    const centreX = region.x + (box.originX + box.width / 2) * scale;
    const centreY = region.y + (box.originY + box.height / 2) * scale;
    return [
      {
        x: centreX / frameWidth,
        y: centreY / frameHeight,
        w: (box.width * scale) / frameWidth,
        h: (box.height * scale) / frameHeight,
        score: detection.categories[0]?.score ?? 0,
        look: lookOf(pixels, DETECT_SIZE, box),
      },
    ];
  });
}

// Distances are in frame-height units so sideways and vertical movement compare fairly.
function distanceInHeights(a: Point, b: Point, aspect: number): number {
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y);
}

function personAt<T extends Box>(boxes: T[], point: Point, aspect: number): T | null {
  let best: T | null = null;
  let bestDistance = Infinity;
  for (const box of boxes) {
    const inside = Math.abs(point.x - box.x) <= box.w / 2 && Math.abs(point.y - box.y) <= box.h / 2;
    if (!inside) continue;
    const distance = distanceInHeights(point, box, aspect);
    if (distance < bestDistance) {
      best = box;
      bestDistance = distance;
    }
  }
  return best;
}

function toBox({ x, y, w, h }: Box): Box {
  return { x, y, w, h };
}

function requireFrameSize(video: HTMLVideoElement): { width: number; height: number } {
  if (!video.videoWidth || !video.videoHeight) throw new Error('The clip is not ready to analyse yet.');
  return { width: video.videoWidth, height: video.videoHeight };
}

// Someone right beside the point, for clicks that just miss.
function personNear<T extends Box>(boxes: T[], point: Point, aspect: number): T | null {
  const gap = (box: T) =>
    Math.hypot(
      Math.max(Math.abs(point.x - box.x) - box.w / 2, 0) * aspect,
      Math.max(Math.abs(point.y - box.y) - box.h / 2, 0),
    ) / box.h;
  const [nearest] = boxes.slice().sort((a, b) => gap(a) - gap(b));
  return nearest && gap(nearest) <= NEAR_CLICK_HEIGHTS ? nearest : null;
}

// Finds the person at a point. Pass their known height, if any, to look at the best scale first.
export async function detectPersonAt(video: HTMLVideoElement, point: Point, knownHeight?: number): Promise<Box | null> {
  const detector = await loadDetector();
  const { width, height } = requireFrameSize(video);
  const { canvas, ctx } = createSurface();
  const sides = LOCATE_SHARES.map((share) => Math.round(share * Math.min(width, height)));
  if (knownHeight) sides.unshift(trackSide(knownHeight, 0, width, height));
  let beside: Box | null = null;
  for (const side of sides) {
    const region = regionAround({ x: point.x * width, y: point.y * height }, side, width, height);
    const people = detectInRegion(detector, video, { width, height }, canvas, ctx, region).filter((item) => item.score >= MIN_CLICK_SCORE);
    const person = personAt(people, point, width / height);
    if (person) return toBox(person);
    beside ??= personNear(people, point, width / height);
  }
  return beside && toBox(beside);
}

// `first` is where the same person was clicked before, if they were lost since: their colours there still count.
export async function trackPerson(
  src: string,
  start: PersonSample,
  onProgress: TrackProgress,
  signal: AbortSignal,
  first?: PersonSample,
): Promise<TrackResult> {
  const detector = await loadDetector();
  const video = await openVideo(src);
  try {
    const { width, height } = requireFrameSize(video);
    const aspect = width / height;
    const { canvas, ctx } = createSurface();
    const span = Math.max(video.duration - start.t, 0);
    const track: TrackPoint[] = [start];
    const frames = createFrameReader(video);
    let firstLook: Look | null = null;
    if (first) {
      await frames.start(first.t);
      firstLook = lookAt(frames.image, detector, canvas, ctx, first, width, height);
    }
    await frames.start(start.t);
    const look = lookAt(frames.image, detector, canvas, ctx, start, width, height);
    const state = createMatcher(start, look, aspect);
    if (look && firstLook && similarity(look, firstLook) >= SAME_PERSON_SIMILARITY) state.original = firstLook;

    const camera = createCameraMotion(width, height);
    camera.next(frames.image);

    let away: TrackPoint[] = [];
    let t = start.t;
    while (t + SAMPLE_SECONDS <= video.duration && !video.ended) {
      if (signal.aborted) return { track, endedAt: state.last.t, stop: 'cancelled' };
      t = await frames.read(t + SAMPLE_SECONDS);
      shiftView(state, camera.next(frames.image));
      const centre = predict(state, t, aspect);
      const side = trackSide(state.size, reach(state, t), width, height);
      const region = regionAround({ x: centre.x * width, y: centre.y * height }, side, width, height);
      const outcome = step(state, t, detectInRegion(detector, frames.image, { width, height }, canvas, ctx, region), aspect);

      if (outcome.kind === 'lost') return { track, endedAt: state.last.t, stop: 'lost' };
      if (outcome.kind === 'crowded') return { track, endedAt: state.last.t, stop: 'crowded' };
      if (outcome.kind === 'match') {
        track.push(...away, { ...outcome.sample });
        away = [];
      } else if (centre.x < 0 || centre.x > 1 || centre.y < 0 || centre.y > 1) {
        // Out of the picture: remember where, so the halo leaves the picture too if they come back.
        away.push({ t, x: centre.x, y: centre.y, w: state.last.w, h: state.last.h });
      }
      onProgress(span > 0 ? (t - start.t) / span : 1, track.slice());
    }

    onProgress(1, track);
    const missingAtEnd = video.duration - state.last.t > MAX_MISSING_AT_END_SECONDS;
    return { track, endedAt: state.last.t, stop: missingAtEnd ? 'lost' : 'finished' };
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

// Side of the crop in source pixels: close to the person, but always covering the whole search radius.
function trackSide(personHeight: number, radius: number, width: number, height: number): number {
  const wanted = Math.max(TRACK_HEIGHTS * personHeight, 2 * radius + 2 * personHeight) * height;
  return Math.min(width, height, Math.max(MIN_TRACK_SIDE, Math.round(wanted)));
}

// Colours of the clicked person in the starting frame, used to tell them apart from others later.
function lookAt(
  image: CanvasImageSource,
  detector: ObjectDetector,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  start: PersonSample,
  width: number,
  height: number,
): Look | null {
  const side = trackSide(start.h, 0, width, height);
  const region = regionAround({ x: start.x * width, y: start.y * height }, side, width, height);
  return personAt(detectInRegion(detector, image, { width, height }, canvas, ctx, region), start, width / height)?.look ?? null;
}

function openVideo(src: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    video.onloadeddata = () => resolve(video);
    video.onerror = () => reject(new Error('The clip could not be opened to follow the player.'));
    video.src = src;
  });
}
