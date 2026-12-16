export const COLUMNS = 'ABCDEFGHIJ';
export const SIZE = COLUMNS.length;
export const FLEET = [4, 3, 3, 2, 2, 2, 1, 1, 1, 1] as const;

export type Coordinate = Readonly<{ row: number; col: number }>;
export type Depth = 0 | -1 | -2;
export type Target = Coordinate & Readonly<{ depth?: Depth }>;
export type Mode = 'classic' | 'submarine';
type Layer = Readonly<{ depth: Depth; fleet: readonly number[]; mines: number }>;
const surface: Layer = { depth: 0, fleet: FLEET, mines: 0 };
export const MODES: Readonly<Record<Mode, readonly Layer[]>> = {
  classic: [surface],
  submarine: [surface, { depth: -1, fleet: [3, 2, 2], mines: 2 }, { depth: -2, fleet: [3, 2], mines: 3 }],
};

export type Player = 'human' | 'computer';
export type VisibleCell = 'unknown' | 'miss' | 'hit' | 'sunk' | 'triggered';
export type OwnCell = VisibleCell | 'ship' | 'submarine' | 'mine';
export type Random = () => number;
export type FleetGroup = Readonly<{ length: number; total: number; remaining: number }>;
export type EnemyInventory = Readonly<{
  ships: readonly FleetGroup[];
  submarines: readonly FleetGroup[];
  mines: Readonly<{ total: number; triggered: number }>;
}>;

export type ShotResult =
  | { kind: Exclude<VisibleCell, 'unknown'>; skipped?: readonly Player[] }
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

const placements = new Map([...new Set(Object.values(MODES).flatMap(layers => layers.flatMap(layer => layer.fleet)))].map(length => [
  length,
  coordinates.flatMap(({ row, col }) => {
    const directions = length === 1 ? [[0, 1]] : [[0, 1], [1, 0]];
    return directions.flatMap(([dr, dc]) => {
      const cells = Array.from({ length }, (_, step) => ({ row: row + dr * step, col: col + dc * step }));
      return cells.every(inBounds) ? [{ cells, area: surrounding(cells) }] : [];
    });
  }),
]));

export function placeFleet(random: Random = Math.random, lengths: readonly number[] = FLEET): readonly (readonly Coordinate[])[] {
  const occupied = new Set<number>();
  const fleet: Coordinate[][] = [];

  function place(ship: number): boolean {
    if (ship === lengths.length) return true;
    const candidates = [...(placements.get(lengths[ship]) ?? [])];
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    for (const { cells, area } of candidates) {
      if ([...area].some(index => occupied.has(index))) continue;
      cells.forEach(cell => occupied.add(indexOf(cell)));
      fleet.push(cells);
      if (place(ship + 1)) return true;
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
  private readonly occupied = new Map<number, readonly Coordinate[]>();
  private readonly sunkLengths: number[] = [];
  private readonly mines = new Set<number>();
  private readonly layer: Layer;

  constructor(random: Random, layer: Layer) {
    this.layer = layer;
    const excluded = new Set<number>();
    for (const ship of placeFleet(random, layer.fleet)) {
      for (const cell of ship) this.occupied.set(indexOf(cell), ship);
      for (const index of surrounding(ship)) excluded.add(index);
    }
    // Keep mines outside hull halos so sinking a vessel never exposes a mine.
    const candidates = coordinates.map(indexOf).filter(index => !excluded.has(index));
    if (candidates.length < layer.mines) throw new Error('Could not place all mines.');
    for (let i = 0; i < layer.mines; i++) {
      const position = Math.floor(random() * candidates.length);
      this.mines.add(candidates.splice(position, 1)[0]);
    }
  }

  get remaining(): number {
    return this.layer.fleet.length - this.sunkLengths.length;
  }

  fleetStatus(): readonly FleetGroup[] {
    return [...new Set(this.layer.fleet)].map(length => {
      const total = this.layer.fleet.filter(size => size === length).length;
      return { length, total, remaining: total - this.sunkLengths.filter(size => size === length).length };
    });
  }

  view(reveal: false): readonly VisibleCell[];
  view(reveal: true): readonly OwnCell[];
  view(reveal: boolean): readonly OwnCell[] {
    return coordinates.map((_, index) =>
      this.shots.get(index) ?? (!reveal ? 'unknown' : this.mines.has(index) ? 'mine'
        : this.occupied.has(index) ? (this.layer.depth === 0 ? 'ship' : 'submarine') : 'unknown'),
    );
  }

  fire(index: number): Exclude<VisibleCell, 'unknown'> {
    if (this.mines.has(index)) {
      this.shots.set(index, 'triggered');
      return 'triggered';
    }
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
  private readonly boards: Record<Player, Map<Depth, Board>>;
  readonly mode: Mode;
  private readonly pendingSkips = new Set<Player>();
  private current: Player = 'human';
  private victor: Player | null = null;

  constructor(random: Random = Math.random, mode: Mode = 'classic') {
    this.mode = mode;
    const makeLayers = () => new Map(MODES[mode].map(layer => [layer.depth, new Board(random, layer)]));
    this.boards = { human: makeLayers(), computer: makeLayers() };
  }

  get turn(): Player | null {
    return this.victor ? null : this.current;
  }

  get winner(): Player | null {
    return this.victor;
  }

  private layer(player: Player, depth: Depth): Board {
    const board = this.boards[player].get(depth);
    if (!board) throw new Error(`Depth ${depth} is not available in ${this.mode} mode.`);
    return board;
  }

  ownBoard(player: Player, depth: Depth = 0): readonly OwnCell[] {
    return this.layer(player, depth).view(true);
  }

  ownShipsRemaining(player: Player): number {
    return [...this.boards[player].values()].reduce((count, board) => count + board.remaining, 0);
  }

  targetBoard(player: Player, depth: Depth = 0): readonly VisibleCell[] {
    return this.layer(opponent(player), depth).view(false);
  }

  targetState(player: Player): readonly VisibleCell[] {
    return MODES[this.mode].flatMap(({ depth }) => this.targetBoard(player, depth));
  }

  targetFleet(player: Player): readonly FleetGroup[] {
    return this.layer(opponent(player), 0).fleetStatus();
  }

  targetInventory(player: Player): EnemyInventory {
    const enemy = opponent(player);
    const submarines = new Map<number, FleetGroup>();
    let totalMines = 0;
    let triggeredMines = 0;
    for (const { depth, mines } of MODES[this.mode]) {
      const board = this.layer(enemy, depth);
      if (depth !== 0) {
        for (const group of board.fleetStatus()) {
          const previous = submarines.get(group.length);
          submarines.set(group.length, {
            length: group.length,
            total: group.total + (previous?.total ?? 0),
            remaining: group.remaining + (previous?.remaining ?? 0),
          });
        }
      }
      totalMines += mines;
      for (const shot of board.shots.values()) {
        if (shot === 'triggered') triggeredMines++;
      }
    }
    return {
      ships: this.targetFleet(player),
      submarines: [...submarines.values()].sort((a, b) => b.length - a.length),
      mines: { total: totalMines, triggered: triggeredMines },
    };
  }

  legalTargets(player: Player): readonly Target[] {
    return MODES[this.mode].flatMap(({ depth }) => {
      const { shots } = this.layer(opponent(player), depth);
      const legal = coordinates.filter((_, index) => !shots.has(index));
      return this.mode === 'classic' ? legal : legal.map(cell => Object.freeze({ ...cell, depth }));
    });
  }

  fire(player: Player, target: Target): ShotResult {
    if (this.victor) return { kind: 'rejected', reason: 'finished' };
    if (this.current !== player) return { kind: 'rejected', reason: 'out-of-turn' };
    if (!inBounds(target)) return { kind: 'rejected', reason: 'invalid' };
    const defender = opponent(player);
    const board = this.boards[defender].get(target.depth ?? 0);
    if (!board) return { kind: 'rejected', reason: 'invalid' };
    const index = indexOf(target);
    if (board.shots.has(index)) return { kind: 'rejected', reason: 'known' };

    const kind = board.fire(index);
    if (this.ownShipsRemaining(defender) === 0) this.victor = player;
    else if (kind === 'miss' || kind === 'triggered') {
      if (kind === 'triggered') this.pendingSkips.add(player);
      this.current = defender;
      const skipped: Player[] = [];
      while (this.pendingSkips.delete(this.current)) {
        skipped.push(this.current);
        this.current = opponent(this.current);
      }
      if (skipped.length) return { kind, skipped };
    }
    return { kind };
  }
}
