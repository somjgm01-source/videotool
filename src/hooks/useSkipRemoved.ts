import { useEffect, type RefObject } from 'react';
import type { Span } from '@/types';

// Jump a moment before the cut, so no removed frame flashes by.
const AHEAD_SECONDS = 0.015;
const TIME_ROUNDING = 0.002;

// While playing, jumps over the parts of the clip that are not in the spans.
export function useSkipRemoved(videoRef: RefObject<HTMLVideoElement>, playing: boolean, spans: Span[], duration: number) {
  useEffect(() => {
    if (!playing) return;
    let frameId = 0;
    const check = () => {
      const video = videoRef.current;
      if (video && !video.seeking) {
        const time = video.currentTime;
        const inside = spans.some(
          (span) => time >= span.start - TIME_ROUNDING && (span.end >= duration || time < span.end - AHEAD_SECONDS),
        );
        if (!inside) {
          const next = nextStart(spans, time);
          if (next === null) {
            video.pause();
            return;
          }
          video.currentTime = next;
        }
      }
      frameId = requestAnimationFrame(check);
    };
    check();
    return () => cancelAnimationFrame(frameId);
  }, [videoRef, playing, spans, duration]);
}

function nextStart(spans: Span[], time: number): number | null {
  return spans.find((span) => span.start > time)?.start ?? null;
}

// Where to start playing from: the beginning again once everything that is kept has been shown.
export function playFrom(spans: Span[], time: number): number {
  const last = spans[spans.length - 1];
  return time >= last.end - AHEAD_SECONDS - TIME_ROUNDING ? spans[0].start : time;
}
