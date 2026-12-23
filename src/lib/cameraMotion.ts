import type { Point } from '@/types';

// How far the whole picture moved between two samples, so a panning camera is not mistaken for a running player.

const FINE_WIDTH = 320;
const COARSE_FACTOR = 4;
// Search range on the coarse picture: a tenth of the frame width either way between two samples.
const COARSE_RANGE = 8;
const FINE_RANGE = 4;

type Grey = { data: Uint8Array; width: number; height: number };
type Shift = { x: number; y: number };
type Frame = { fine: Grey; coarse: Grey };

export type CameraMotion = {
  // Shift since the previous call, as a share of the frame size. Zero on the first call.
  next(image: CanvasImageSource): Point;
};

export function createCameraMotion(width: number, height: number): CameraMotion {
  const canvas = document.createElement('canvas');
  canvas.width = FINE_WIDTH;
  canvas.height = Math.max(COARSE_FACTOR * 8, Math.round((FINE_WIDTH * height) / width));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('This browser cannot analyse video frames.');
  let previous: Frame | null = null;

  return {
    next(image) {
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const fine = toGrey(ctx.getImageData(0, 0, canvas.width, canvas.height));
      const frame = { fine, coarse: shrink(fine, COARSE_FACTOR) };
      const before = previous;
      previous = frame;
      if (!before) return { x: 0, y: 0 };
      const rough = bestShift(before.coarse, frame.coarse, { x: 0, y: 0 }, COARSE_RANGE, 1);
      const start = { x: rough.x * COARSE_FACTOR, y: rough.y * COARSE_FACTOR };
      const shift = bestShift(before.fine, frame.fine, start, FINE_RANGE, 2);
      return { x: shift.x / canvas.width, y: shift.y / canvas.height };
    },
  };
}

function toGrey(image: ImageData): Grey {
  const { data: rgba, width, height } = image;
  const data = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i++) {
    data[i] = (rgba[i * 4] * 77 + rgba[i * 4 + 1] * 150 + rgba[i * 4 + 2] * 29) >> 8;
  }
  return { data, width, height };
}

function shrink(source: Grey, factor: number): Grey {
  const width = Math.floor(source.width / factor);
  const height = Math.floor(source.height / factor);
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let dy = 0; dy < factor; dy++) {
        for (let dx = 0; dx < factor; dx++) sum += source.data[(y * factor + dy) * source.width + x * factor + dx];
      }
      data[y * width + x] = sum / (factor * factor);
    }
  }
  return { data, width, height };
}

// The shift with the smallest average difference between the overlapping parts of both pictures.
function bestShift(before: Grey, after: Grey, around: Shift, range: number, stride: number): Shift {
  let best = around;
  let bestDifference = Infinity;
  for (let sy = around.y - range; sy <= around.y + range; sy++) {
    for (let sx = around.x - range; sx <= around.x + range; sx++) {
      const difference = differenceAt(before, after, sx, sy, stride);
      if (difference < bestDifference) {
        bestDifference = difference;
        best = { x: sx, y: sy };
      }
    }
  }
  return best;
}

function differenceAt(before: Grey, after: Grey, sx: number, sy: number, stride: number): number {
  const { width, height } = before;
  const x0 = Math.max(0, -sx);
  const x1 = Math.min(width, width - sx);
  const y0 = Math.max(0, -sy);
  const y1 = Math.min(height, height - sy);
  let sum = 0;
  let count = 0;
  for (let y = y0; y < y1; y += stride) {
    for (let x = x0; x < x1; x += stride) {
      sum += Math.abs(before.data[y * width + x] - after.data[(y + sy) * width + x + sx]);
      count++;
    }
  }
  return count > 0 ? sum / count : Infinity;
}
