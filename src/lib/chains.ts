import type { Chain, Player } from '@/types';

export const MIN_CLOSED_PLAYERS = 3;

export function canClose(chain: Chain): boolean {
  return chain.playerIds.length >= MIN_CLOSED_PLAYERS;
}

// The pairs of players that get a line between them.
export function linksOf(chain: Chain): [string, string][] {
  const { playerIds } = chain;
  const links = playerIds.slice(1).map((id, index): [string, string] => [playerIds[index], id]);
  if (chain.closed && canClose(chain)) links.push([playerIds[playerIds.length - 1], playerIds[0]]);
  return links;
}

// The players on either side are linked to each other instead. A chain needs two players to stay.
export function withoutPlayer(chains: Chain[], playerId: string): Chain[] {
  return chains
    .map((chain) => ({ ...chain, playerIds: chain.playerIds.filter((id) => id !== playerId) }))
    .filter((chain) => chain.playerIds.length >= 2);
}

// For a copy of the analysis in which players got new ids and some are missing.
// A chain breaks at a missing player, so nobody gets a line that was not there before.
export function chainsForPlayers(chains: Chain[], newIds: Map<string, string>): Chain[] {
  return chains.flatMap((chain) => {
    const gap = chain.playerIds.findIndex((id) => !newIds.has(id));
    const closed = chain.closed && canClose(chain);
    // A closed chain is opened at the gap, which keeps the line from its last player to its first.
    const ids = closed && gap >= 0 ? [...chain.playerIds.slice(gap), ...chain.playerIds.slice(0, gap)] : chain.playerIds;
    const runs: string[][] = [[]];
    for (const id of ids) {
      const newId = newIds.get(id);
      if (newId) runs[runs.length - 1].push(newId);
      else runs.push([]);
    }
    return runs
      .filter((run) => run.length >= 2)
      .map((playerIds) => ({ ...chain, id: crypto.randomUUID(), playerIds, closed: closed && gap < 0 }));
  });
}

export function toChains(value: unknown, players: Player[]): Chain[] {
  if (!Array.isArray(value)) return [];
  const known = new Set(players.map((player) => player.id));
  return (value as Chain[])
    .filter((chain) => chain && typeof chain.id === 'string' && Array.isArray(chain.playerIds))
    .map((chain) => ({ ...chain, playerIds: chain.playerIds.filter((id) => known.has(id)) }))
    .filter((chain) => chain.playerIds.length >= 2);
}
