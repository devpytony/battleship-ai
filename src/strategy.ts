import { SIZE, type Depth, type Random, type Target, type VisibleCell } from './game.ts';

export type Strategy = (
  enemyBoard: readonly VisibleCell[],
  legalTargets: readonly Target[],
) => Target;

export function classicStrategy(random: Random = Math.random): Strategy {
  return (board, legalTargets) => {
    if (legalTargets.length === 0) throw new Error('The opponent has no legal targets.');

    const hit = (depth: Depth, row: number, col: number) =>
      row >= 0 && row < SIZE && col >= 0 && col < SIZE &&
      board[-depth * SIZE ** 2 + row * SIZE + col] === 'hit';
    const axes = [[1, 0], [0, 1]];
    const line = legalTargets.filter(({ row, col, depth = 0 }) =>
      axes.some(([dr, dc]) =>
        (hit(depth, row + dr, col + dc) && hit(depth, row + 2 * dr, col + 2 * dc)) ||
        (hit(depth, row - dr, col - dc) && hit(depth, row - 2 * dr, col - 2 * dc)),
      ),
    );
    const adjacent = line.length ? line : legalTargets.filter(({ row, col, depth = 0 }) =>
      axes.some(([dr, dc]) => hit(depth, row + dr, col + dc) || hit(depth, row - dr, col - dc)),
    );
    const candidates = adjacent.length ? adjacent : legalTargets;
    return candidates[Math.floor(random() * candidates.length)];
  };
}
