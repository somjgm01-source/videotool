import { useState } from 'react';
import { Combine, Download, RotateCcw, Scissors, Trash2 } from 'lucide-react';
import { formatClock } from '@/lib/format';
import { canSplitAt, joinWithPrevious, keptSpans, MIN_SECTION_SECONDS, sectionIndexAt, splitAt, totalSeconds } from '@/lib/sections';
import type { Section } from '@/types';

type Props = {
  sections: Section[];
  time: number;
  duration: number;
  canExport: boolean;
  onSeek: (time: number) => void;
  onChange: (sections: Section[]) => void;
  // The time of the frame on screen, which can be a little ahead of the time shown.
  currentTime: () => number;
  onExport: (index: number) => void;
};

const ACTION =
  'flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-300 transition hover:bg-slate-800 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-40';

export default function SectionBar({ sections, time, duration, canExport, onSeek, onChange, currentTime, onExport }: Props) {
  const [selected, setSelected] = useState<number | null>(null);
  const length = duration > 0 ? duration : 1;
  const split = sections.length > 1;
  const index = split && selected !== null && selected < sections.length ? selected : null;
  const section = index === null ? null : sections[index];
  const kept = sections.filter((item) => !item.removed);
  const splittable = canSplitAt(sections, time);

  function handleSplit() {
    const moment = currentTime();
    if (!canSplitAt(sections, moment)) return;
    const next = splitAt(sections, moment);
    onChange(next);
    setSelected(sectionIndexAt(next, moment));
  }

  function toggleRemoved(target: number) {
    onChange(sections.map((item, i) => (i === target ? { ...item, removed: !item.removed } : item)));
  }

  function handleJoin(target: number) {
    onChange(joinWithPrevious(sections, target));
    setSelected(target - 1);
  }

  return (
    <section aria-label="Sections" className="space-y-3">
      {split && (
        <div className="relative flex h-11 gap-0.5">
          {sections.map((item, i) => (
            <button
              key={item.start}
              type="button"
              aria-pressed={i === index}
              aria-label={`Section ${i + 1}, ${formatClock(item.start)} to ${formatClock(item.end)}${item.removed ? ', removed' : ''}`}
              title={`${formatClock(item.start)} to ${formatClock(item.end)}`}
              onClick={() => {
                setSelected(i);
                onSeek(item.start);
              }}
              style={{ width: `${((item.end - item.start) / length) * 100}%` }}
              className={`min-w-0 overflow-hidden rounded-md px-1 text-xs font-medium transition ${
                item.removed
                  ? 'bg-slate-900 text-slate-500 line-through hover:bg-slate-800'
                  : 'bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
              } ${i === index ? 'ring-2 ring-inset ring-slate-100' : 'ring-1 ring-inset ring-slate-700'}`}
            >
              {i + 1}
            </button>
          ))}
          <div
            className="pointer-events-none absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-slate-100"
            style={{ left: `${Math.min(time / length, 1) * 100}%` }}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleSplit}
          disabled={!splittable}
          title={splittable ? undefined : `A section is at least ${MIN_SECTION_SECONDS} seconds long`}
          className={ACTION}
        >
          <Scissors className="h-4 w-4" aria-hidden="true" />
          Split here
        </button>
        {section && index !== null && (
          <>
            <button
              type="button"
              onClick={() => toggleRemoved(index)}
              disabled={!section.removed && kept.length === 1}
              className={ACTION}
            >
              {section.removed ? <RotateCcw className="h-4 w-4" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}
              {section.removed ? 'Put back' : 'Remove'}
            </button>
            {index > 0 && (
              <button type="button" onClick={() => handleJoin(index)} className={ACTION}>
                <Combine className="h-4 w-4" aria-hidden="true" />
                Join with section {index}
              </button>
            )}
            <button type="button" onClick={() => onExport(index)} disabled={!canExport} className={ACTION}>
              <Download className="h-4 w-4" aria-hidden="true" />
              Export section {index + 1}
            </button>
          </>
        )}
      </div>

      <p className="text-xs text-slate-500">
        {!split
          ? 'To cut the clip, go to a moment and choose Split here.'
          : kept.length < sections.length
            ? `${formatClock(totalSeconds(keptSpans(sections)))} of ${formatClock(duration)} is kept. Removed sections are skipped when you play or export, and you can put them back.`
            : 'Choose a section to remove it or export it as its own clip.'}
      </p>
    </section>
  );
}
