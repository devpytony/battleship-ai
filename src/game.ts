export const COLUMNS = 'ABCDEFGHIJ';
export const SIZE = COLUMNS.length;
export const FLEET = [4, 3, 3, 2, 2, 2, 1, 1, 1, 1] as const;

export type Coordinate = Readonly<{ row: number; col: number }>;
export type Player = 'human' | 'computer';
export type VisibleCell = 'unknown' | 'miss' | 'hit' | 'sunk';
export type OwnCell = VisibleCell | 'ship';
export type Random = () => number;
export type FleetGroup = Readonly<{ length: number; total: number; remaining: number }>;

export type ShotResult =
  | { kind: 'miss' | 'hit' | 'sunk' }
  | { kind: 'rejected'; reason: 'finished' | 'out-of-turn' | 'invalid' | 'known' };

const coordinates: readonly Coordinate[] = Array.from({ length: SIZE ** 2 }, (_, index) =>
  Object.freeze({ row: Math.floor(index / SIZE), col: index % SIZE }),
);
const indexOf = ({ row, col }: Coordinate) => row * SIZE + col;
const opponent = (player: Player): Player => player === 'human' ? 'computer' : 'human';
const inBounds = ({ row, col }: Coordinate) =>
  Number.isInteger(row) && Number.isInteger(col) &&
  row >= 0 && row < SIZE && col >= 0 && col < SIZE;

export function parseCoordinate(command: string): Coordinate | null {
  const match = /^([a-j]):(10|[1-9])$/i.exec(command.trim());
  return match ? { row: Number(match[2]) - 1, col: COLUMNS.indexOf(match[1].toUpperCase()) } : null;
}

export function formatCoordinate({ row, col }: Coordinate): string {
  return `${COLUMNS[col]}:${row + 1}`;
}

function surrounding(cells: readonly Coordinate[]): Set<number> {
  const area = new Set<number>();
  for (const { row, col } of cells) {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const neighbor = { row: row + dr, col: col + dc };
        if (inBounds(neighbor)) area.add(indexOf(neighbor));
      }
    }
  }
  return area;
}

const fleetComposition = [...new Set(FLEET)].map(length => ({
  length,
  total: FLEET.filter(size => size === length).length,
}));

const placements = new Map(fleetComposition.map(({ length }) => [
  length,
  coordinates.flatMap(({ row, col }) => {
    const directions = length === 1 ? [[0, 1]] : [[0, 1], [1, 0]];
    return directions.flatMap(([dr, dc]) => {
      const cells = Array.from({ length }, (_, step) => ({ row: row + dr * step, col: col + dc * step }));
      return cells.every(inBounds) ? [{ cells, area: surrounding(cells) }] : [];
    });
  }),
]));

export function placeFleet(random: Random = Math.random): readonly (readonly Coordinate[])[] {
  const occupied = new Set<number>();
  const fleet: Coordinate[][] = [];

  function place(depth: number): boolean {
    if (depth === FLEET.length) return true;
    const candidates = [...placements.get(FLEET[depth])!];
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    for (const { cells, area } of candidates) {
      if ([...area].some(index => occupied.has(index))) continue;
      cells.forEach(cell => occupied.add(indexOf(cell)));
      fleet.push(cells);
      if (place(depth + 1)) return true;
      fleet.pop();
      cells.forEach(cell => occupied.delete(indexOf(cell)));
    }
    return false;
  }

  if (!place(0)) throw new Error('Could not place the fleet.');
  return fleet.map(ship => ship.map(cell => ({ ...cell })));
}

class Board {
  readonly shots = new Map<number, Exclude<VisibleCell, 'unknown'>>();
  readonly occupied = new Map<number, readonly Coordinate[]>();
  private readonly sunkLengths: number[] = [];

  constructor(random: Random) {
    for (const ship of placeFleet(random)) {
      for (const cell of ship) this.occupied.set(indexOf(cell), ship);
    }
  }

  get remaining(): number {
    return FLEET.length - this.sunkLengths.length;
  }

  fleetStatus(): readonly FleetGroup[] {
    return fleetComposition.map(({ length, total }) => ({
      length,
      total,
      remaining: total - this.sunkLengths.filter(size => size === length).length,
    }));
  }

  view(reveal: false): readonly VisibleCell[];
  view(reveal: true): readonly OwnCell[];
  view(reveal: boolean): readonly OwnCell[] {
    return coordinates.map((_, index) =>
      this.shots.get(index) ?? (reveal && this.occupied.has(index) ? 'ship' : 'unknown'),
    );
  }

  fire(index: number): 'miss' | 'hit' | 'sunk' {
    const ship = this.occupied.get(index);
    if (!ship) {
      this.shots.set(index, 'miss');
      return 'miss';
    }
    this.shots.set(index, 'hit');
    if (!ship.every(cell => this.shots.has(indexOf(cell)))) return 'hit';

    for (const nearby of surrounding(ship)) {
      if (!this.shots.has(nearby)) this.shots.set(nearby, 'miss');
    }
    for (const cell of ship) this.shots.set(indexOf(cell), 'sunk');
    this.sunkLengths.push(ship.length);
    return 'sunk';
  }
}

export class Game {
  private readonly boards: Record<Player, Board>;
  private current: Player = 'human';
  private victor: Player | null = null;

  constructor(random: Random = Math.random) {
    this.boards = { human: new Board(random), computer: new Board(random) };
  }

  get turn(): Player | null {
    return this.victor ? null : this.current;
  }

  get winner(): Player | null {
    return this.victor;
  }

  ownBoard(player: Player): readonly OwnCell[] {
    return this.boards[player].view(true);
  }

  ownShipsRemaining(player: Player): number {
    return this.boards[player].remaining;
  }

  targetBoard(player: Player): readonly VisibleCell[] {
    return this.boards[opponent(player)].view(false);
  }

  targetFleet(player: Player): readonly FleetGroup[] {
    return this.boards[opponent(player)].fleetStatus();
  }

  legalTargets(player: Player): readonly Coordinate[] {
    const { shots } = this.boards[opponent(player)];
    return coordinates.filter((_, index) => !shots.has(index));
  }

  fire(player: Player, target: Coordinate): ShotResult {
    if (this.victor) return { kind: 'rejected', reason: 'finished' };
    if (this.current !== player) return { kind: 'rejected', reason: 'out-of-turn' };
    if (!inBounds(target)) return { kind: 'rejected', reason: 'invalid' };
    const board = this.boards[opponent(player)];
    const index = indexOf(target);
    if (board.shots.has(index)) return { kind: 'rejected', reason: 'known' };

    const kind = board.fire(index);
    if (board.remaining === 0) this.victor = player;
    else if (kind === 'miss') this.current = opponent(player);
    return { kind };
  }
}
