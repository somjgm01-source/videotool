export function readVideoMetadata(file: File): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      const result = { duration: video.duration, width: video.videoWidth, height: video.videoHeight };
      URL.revokeObjectURL(url);
      resolve(result);
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This file could not be read as a video.'));
    };
    video.src = url;
  });
}

export function seekVideo(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve) => {
    if (Math.abs(video.currentTime - time) < 0.01) {
      resolve();
      return;
    }
    const done = () => {
      video.removeEventListener('seeked', done);
      resolve();
    };
    video.addEventListener('seeked', done);
    video.currentTime = time;
  });
}

const NO_FRAME_MS = 1000;
// A busy computer skips frames while playing. When a frame comes this much too late,
// go back for the right one and play slower from then on.
const LATE_SECONDS = 0.04;
const MIN_PLAYBACK_RATE = 0.25;

export type FrameReader = {
  // The picture last read, at full size.
  image: HTMLCanvasElement;
  // Goes straight to a moment and reads the frame there.
  start(time: number): Promise<void>;
  // Reads the first frame at or after the given time and resolves with its exact time.
  read(time: number): Promise<number>;
};

// Walks through a clip by playing and pausing it. Much faster than seeking, which decodes everything
// since the last key frame again; seeking is only used where playing does not deliver frames.
export function createFrameReader(video: HTMLVideoElement): FrameReader {
  const image = document.createElement('canvas');
  image.width = video.videoWidth;
  image.height = video.videoHeight;
  const ctx = image.getContext('2d');
  if (!ctx) throw new Error('This browser cannot analyse video frames.');
  const copy = () => ctx.drawImage(video, 0, 0);
  const start = async (time: number) => {
    await seekVideo(video, time);
    copy();
  };

  return {
    image,
    start,
    async read(time) {
      if ('requestVideoFrameCallback' in video && !document.hidden) {
        const shown = await playTo(video, time, copy);
        if (shown !== null && shown - time <= LATE_SECONDS) return shown;
        if (shown !== null) video.playbackRate = Math.max(MIN_PLAYBACK_RATE, video.playbackRate / 2);
      }
      await start(time);
      return time;
    },
  };
}

function playTo(video: HTMLVideoElement, time: number, copy: () => void): Promise<number | null> {
  return new Promise((resolve) => {
    let callbackId = 0;
    let timer = 0;
    const finish = (shown: number | null) => {
      window.clearTimeout(timer);
      video.cancelVideoFrameCallback(callbackId);
      video.onended = null;
      video.pause();
      resolve(shown);
    };
    const waitForFrame = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => finish(null), NO_FRAME_MS);
      callbackId = video.requestVideoFrameCallback((_now, frame) => {
        if (frame.mediaTime < time) {
          waitForFrame();
          return;
        }
        copy();
        finish(frame.mediaTime);
      });
    };
    video.onended = () => finish(null);
    waitForFrame();
    video.play().catch(() => finish(null));
  });
}
