import { Plus, Trash2, X } from 'lucide-react';
import ColorSwatches from '@/components/ColorSwatches';
import { canClose } from '@/lib/chains';
import type { Chain, Player } from '@/types';

type Props = {
  chains: Chain[];
  players: Player[];
  // The chain that clicks on the video add players to.
  activeId: string | null;
  onExtend: (chainId: string) => void;
  onStartNew: () => void;
  onUpdate: (chainId: string, patch: Partial<Chain>) => void;
  onRemovePlayer: (chainId: string, playerId: string) => void;
  onDelete: (chainId: string) => void;
};

export default function ChainPanel({ chains, players, activeId, onExtend, onStartNew, onUpdate, onRemovePlayer, onDelete }: Props) {
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
      <h2 className="text-sm font-semibold text-slate-100">Player chains</h2>
      <p className="mt-0.5 text-xs text-slate-500">Lines that move with the players. A line is hidden while one of its two players has no halo.</p>

      {chains.length === 0 ? (
        <p className="mt-5 text-sm text-slate-500">
          No players linked yet. Choose Link players above the video, then click haloed players one after another.
        </p>
      ) : (
        <ul className="mt-5 space-y-3">
          {chains.map((chain, index) => (
            <li
              key={chain.id}
              className={`rounded-xl border bg-slate-950/60 p-3 ${chain.id === activeId ? 'border-emerald-500/60' : 'border-slate-800'}`}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-medium text-slate-100">Chain {index + 1}</h3>
                <button
                  type="button"
                  onClick={() => onDelete(chain.id)}
                  aria-label={`Delete chain ${index + 1}`}
                  className="rounded-md p-1.5 text-slate-500 transition hover:bg-rose-500/10 hover:text-rose-300"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <ol className="mt-2 flex flex-wrap gap-1.5">
                {chain.playerIds.map((id) => {
                  const player = players.find((item) => item.id === id);
                  if (!player) return null;
                  return (
                    <li key={id} className="flex max-w-full items-center gap-1.5 rounded-full border border-slate-700 py-0.5 pl-2.5 pr-1 text-xs text-slate-200">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: player.color }} />
                      <span className="truncate">{player.name}</span>
                      <button
                        type="button"
                        onClick={() => onRemovePlayer(chain.id, id)}
                        aria-label={`Take ${player.name} out of chain ${index + 1}`}
                        className="rounded-full p-1 text-slate-500 transition hover:bg-rose-500/10 hover:text-rose-300"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ol>

              <div className="mt-3">
                <ColorSwatches label="Chain colour" value={chain.color} onChange={(color) => onUpdate(chain.id, { color })} />
              </div>

              <div className="mt-3 flex min-h-7 items-center justify-between gap-3">
                {canClose(chain) ? (
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={chain.closed}
                      onChange={(event) => onUpdate(chain.id, { closed: event.target.checked })}
                      className="h-4 w-4 accent-emerald-500"
                    />
                    Link last to first
                  </label>
                ) : (
                  <span />
                )}
                {chain.id === activeId ? (
                  <span className="text-xs text-emerald-300">Click the next player</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onExtend(chain.id)}
                    className="rounded-md border border-slate-700 px-2 py-1 text-xs text-slate-300 transition hover:bg-slate-800 hover:text-slate-100"
                  >
                    Add players
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {activeId && (
        <button
          type="button"
          onClick={onStartNew}
          className="mt-3 flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300 transition hover:bg-slate-800 hover:text-slate-100"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Start another chain
        </button>
      )}
    </section>
  );
}
