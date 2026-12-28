import { COLOR_OPTIONS } from '@/types';

type Props = {
  label: string;
  value: string;
  onChange: (color: string) => void;
};

const ACTIVE_RING = 'ring-2 ring-slate-100 ring-offset-2 ring-offset-slate-950';
const RAINBOW = 'conic-gradient(#f43f5e, #facc15, #34d399, #22d3ee, #3b82f6, #a855f7, #f43f5e)';

export default function ColorSwatches({ label, value, onChange }: Props) {
  const custom = !COLOR_OPTIONS.some((option) => option.value === value);
  return (
    <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-label={label}>
      {COLOR_OPTIONS.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            aria-label={option.label}
            title={option.label}
            onClick={() => onChange(option.value)}
            style={{ backgroundColor: option.value }}
            className={`h-5 w-5 rounded-full border border-white/25 transition hover:scale-110 ${active ? ACTIVE_RING : ''}`}
          />
        );
      })}
      <label
        title="Choose your own colour"
        style={{ background: custom ? value : RAINBOW }}
        className={`relative h-5 w-5 cursor-pointer rounded-full border border-white/25 transition focus-within:ring-2 focus-within:ring-emerald-400 hover:scale-110 ${
          custom ? ACTIVE_RING : ''
        }`}
      >
        <input
          type="color"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-label={`${label}: choose your own`}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </label>
    </div>
  );
}
