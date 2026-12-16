import { SIZE, type Coordinate, type Random, type VisibleCell } from './game.ts';

export type Strategy = (
  enemyBoard: readonly VisibleCell[],
  legalTargets: readonly Coordinate[],
) => Coordinate;

export function classicStrategy(random: Random = Math.random): Strategy {
  return (board, legalTargets) => {
    if (legalTargets.length === 0) throw new Error('The opponent has no legal targets.');

    const hit = (row: number, col: number) =>
      row >= 0 && row < SIZE && col >= 0 && col < SIZE && board[row * SIZE + col] === 'hit';
    const axes = [[1, 0], [0, 1]];
    const neighbors = (row: number, col: number, dr: number, dc: number) =>
      hit(row + dr, col + dc) || hit(row - dr, col - dc);

    const line = legalTargets.filter(({ row, col }) =>
      axes.some(([dr, dc]) =>
        (hit(row + dr, col + dc) && hit(row + 2 * dr, col + 2 * dc)) ||
        (hit(row - dr, col - dc) && hit(row - 2 * dr, col - 2 * dc)),
      ),
    );
    const adjacent = line.length ? line : legalTargets.filter(({ row, col }) =>
      axes.some(([dr, dc]) => neighbors(row, col, dr, dc)),
    );
    const candidates = adjacent.length ? adjacent : legalTargets;
    return candidates[Math.floor(random() * candidates.length)];
  };
}
