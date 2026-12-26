import { useState } from 'react';
import { CheckCircle2, Download, Loader2, X } from 'lucide-react';
import type { ExportResult } from '@/lib/exportVideo';
import type { Clip } from '@/lib/clips';
import { errorMessage, formatClock } from '@/lib/format';
import { saveFile } from '@/lib/saveFile';

type Props = {
  title: string;
  defaultName: string;
  seconds: number;
  defaultAsClip: boolean;
  onClose: () => void;
  onExport: (captions: boolean, onProgress: (fraction: number) => void) => Promise<ExportResult>;
  onSaveClip: (name: string, onProgress: (fraction: number) => void) => Promise<Clip>;
  onOpenClip: (clip: Clip) => void;
};

type Status = 'idle' | 'running' | 'done' | 'error';

// Characters that file systems refuse.
const toFilename = (name: string) => name.replace(/[\\/:*?"<>|]/g, '-');

export default function ExportDialog({ title, defaultName, seconds, defaultAsClip, onClose, onExport, onSaveClip, onOpenClip }: Props) {
  const [asClip, setAsClip] = useState(defaultAsClip);
  const [name, setName] = useState(defaultName);
  const [newClip, setNewClip] = useState<Clip | null>(null);
  const [captions, setCaptions] = useState(true);
  const [status, setStatus] = useState<Status>('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [download, setDownload] = useState<{ blob: Blob; filename: string; isWebm: boolean } | null>(null);

  async function start() {
    setStatus('running');
    setProgress(0);
    setError(null);
    const chosenName = name.trim() || defaultName;
    try {
      if (asClip) {
        setNewClip(await onSaveClip(chosenName, setProgress));
      } else {
        const result = await onExport(captions, setProgress);
        setDownload({ blob: result.blob, filename: `${toFilename(chosenName)}.${result.extension}`, isWebm: result.extension === 'webm' });
      }
      setStatus('done');
    } catch (err: unknown) {
      setError(errorMessage(err));
      setStatus('error');
    }
  }

  async function save() {
    if (!download) return;
    setError(null);
    try {
      await saveFile(download.blob, download.filename);
    } catch (err: unknown) {
      setError(errorMessage(err));
    }
  }

  const running = status === 'running';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 px-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl shadow-black/60">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-50">{title}</h2>
            <p className="mt-1 text-sm text-slate-400">Creates a new video of {formatClock(seconds)}. This clip stays as it is.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={running}
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100 disabled:opacity-40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {status !== 'done' && (
          <fieldset disabled={running} className="mt-6 space-y-2">
            <legend className="sr-only">What to make</legend>
            <Choice
              checked={asClip}
              onChoose={() => setAsClip(true)}
              label="Add to my clips"
              detail="A new clip in your list. Its halos, chains, drawings and markers can still be changed."
            />
            <Choice
              checked={!asClip}
              onChoose={() => setAsClip(false)}
              label="Download a video"
              detail="A file to share, with the halos, chains, drawings and markers in the picture."
            />
            <label className="block pt-2 text-xs text-slate-400">
              Name
              <input
                value={name}
                maxLength={120}
                onChange={(event) => setName(event.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-400 focus:outline-none"
              />
            </label>
          </fieldset>
        )}

        {status !== 'done' && !asClip && (
          <label className="mt-4 flex cursor-pointer items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3">
            <span className="text-sm text-slate-200">Show marker notes as captions</span>
            <input
              type="checkbox"
              checked={captions}
              disabled={running}
              onChange={(event) => setCaptions(event.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
          </label>
        )}

        {running && (
          <div className="mt-6">
            <div className="h-2 overflow-hidden rounded-full bg-slate-800">
              <div className="h-full rounded-full bg-emerald-500 transition-all duration-200" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <p className="mt-3 flex items-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              Rendering... {Math.round(progress * 100)}%. Keep this tab open until it finishes.
            </p>
          </div>
        )}

        {status === 'error' && error && (
          <p role="alert" className="mt-6 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
            {error}
          </p>
        )}

        {status === 'done' && newClip && (
          <div className="mt-6 space-y-4">
            <p className="flex items-center gap-2 text-sm text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              {newClip.name} is in your clips.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => onOpenClip(newClip)}
                className="flex-1 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
              >
                Open new clip
              </button>
              <button
                type="button"
                onClick={onClose}
                className="flex-1 rounded-lg border border-slate-700 px-4 py-2.5 text-sm text-slate-300 transition hover:bg-slate-800"
              >
                Stay here
              </button>
            </div>
          </div>
        )}

        {status === 'done' && download && (
          <div className="mt-6 space-y-4">
            <p className="flex items-center gap-2 text-sm text-emerald-300">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Your analysis is ready.
            </p>
            {download.isWebm && (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-200">
                This browser saves videos as WebM, so the file will be a WebM rather than an MP4. Chrome and Edge save MP4 directly.
              </p>
            )}
            {error && (
              <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
                {error}
              </p>
            )}
            <button
              type="button"
              onClick={() => void save()}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Download video
            </button>
          </div>
        )}

        {(status === 'idle' || status === 'error') && (
          <button
            type="button"
            onClick={() => void start()}
            className="mt-6 w-full rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            {status === 'error' ? 'Try again' : 'Start export'}
          </button>
        )}
      </div>
    </div>
  );
}

function Choice({ checked, onChoose, label, detail }: { checked: boolean; onChoose: () => void; label: string; detail: string }) {
  return (
    <label
      className={`flex cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 transition ${
        checked ? 'border-emerald-500/60 bg-emerald-500/10' : 'border-slate-800 bg-slate-950/60'
      }`}
    >
      <input type="radio" name="export-as" checked={checked} onChange={onChoose} className="mt-1 h-4 w-4 accent-emerald-500" />
      <span>
        <span className="block text-sm text-slate-200">{label}</span>
        <span className="mt-0.5 block text-xs text-slate-400">{detail}</span>
      </span>
    </label>
  );
}
