import { formatCoordinate, Game, parseCoordinate, type Depth, type Mode, type Player, type Random, type ShotResult, type Target } from './game.ts';
import { classicStrategy, type Strategy } from './strategy.ts';

type Schedule = (action: () => void) => () => void;
const scheduleShot: Schedule = action => {
  const timer = setTimeout(action, 450);
  return () => clearTimeout(timer);
};
export type ShotRecord = Readonly<{ target: string; result: Exclude<ShotResult, { kind: 'rejected' }>['kind']; depth?: Depth }>;
type HistoryTurn = { player: Player; shots: ShotRecord[]; skipped?: true };
export type TurnRecord = Readonly<{ player: Player; shots: readonly ShotRecord[]; skipped?: true }>;

const errors = {
  invalid: 'Invalid coordinate. Use A:1 through J:10.',
  known: 'That cell has already been explored. Choose another.',
  finished: 'Match over. Type restart to play again.',
  'out-of-turn': 'Wait for the computer to finish its turn.',
};

export class Match {
  private readonly update: (match: Match) => void;
  private readonly random: Random;
  private readonly strategy: Strategy;
  private readonly schedule: Schedule;
  private game: Game;
  private turns: HistoryTurn[] = [];
  private message: string | null = null;
  private mineMessage = false;
  private cancelShot: (() => void) | undefined;

  constructor(
    update: (match: Match) => void,
    random: Random = Math.random,
    strategy: Strategy = classicStrategy(random),
    schedule: Schedule = scheduleShot,
    mode: Mode = 'classic',
  ) {
    this.update = update;
    this.random = random;
    this.strategy = strategy;
    this.schedule = schedule;
    this.game = new Game(random, mode);
  }

  get history(): readonly TurnRecord[] { return this.turns; }
  get notice(): string | null { return this.message; }
  get mineTriggered(): boolean { return this.mineMessage; }
  get mode(): Mode { return this.game.mode; }
  get turn(): Player | null { return this.game.turn; }
  get winner(): Player | null { return this.game.winner; }
  get fleet() { return this.game.ownBoard('human'); }
  get fleetRemaining() { return this.game.ownShipsRemaining('human'); }
  get waters() { return this.game.targetBoard('human'); }
  get enemyFleet() { return this.game.targetFleet('human'); }
  get enemyRemaining() { return this.game.ownShipsRemaining('computer'); }
  fleetAt(depth: Depth) { return this.game.ownBoard('human', depth); }
  watersAt(depth: Depth) { return this.game.targetBoard('human', depth); }

  restart(mode: Mode = this.mode): void {
    this.cancelShot?.();
    this.cancelShot = undefined;
    this.game = new Game(this.random, mode);
    this.turns = [];
    this.message = null;
    this.mineMessage = false;
    this.update(this);
  }

  command(input: string, depth: Depth = 0): void {
    const command = input.trim().toLowerCase();
    if (command === 'restart') {
      this.restart();
      return;
    } else if (command === 'help') {
      this.message = this.mode === 'submarine'
        ? 'A:5 — fire on the selected depth; help — show commands; restart — start a new match.'
        : 'A:5 — fire at a coordinate; help — show commands; restart — start a new match.';
    } else {
      const coordinate = parseCoordinate(command);
      if (!coordinate) {
        this.message = 'Invalid command. Enter A:1 through J:10, help, or restart.';
      } else {
        const target = { ...coordinate, depth };
        const result = this.game.fire('human', target);
        if (result.kind === 'rejected') this.message = errors[result.reason];
        else {
          this.message = null;
          this.mineMessage = false;
          this.recordShot('human', target, result);
          if (this.game.turn === 'computer') this.queueComputerShot();
        }
      }
    }
    this.update(this);
  }

  private queueComputerShot(): void {
    const game = this.game;
    this.cancelShot = this.schedule(() => {
      if (game !== this.game) return;
      this.cancelShot = undefined;
      const target = this.strategy(game.targetState('computer'), game.legalTargets('computer'));
      const result = game.fire('computer', target);
      if (result.kind === 'rejected') {
        throw new Error(`Computer chose an invalid shot: ${result.reason}`);
      }
      this.recordShot('computer', target, result);
      if (game.turn === 'computer') this.queueComputerShot();
      this.update(this);
    });
  }

  private recordShot(player: Player, target: Target, result: Exclude<ShotResult, { kind: 'rejected' }>): void {
    const lastTurn = this.turns.at(-1);
    const shot = {
      target: formatCoordinate(target),
      result: result.kind,
      ...(this.mode === 'submarine' ? { depth: target.depth ?? 0 } : {}),
    };
    if (lastTurn?.player === player && !lastTurn.skipped) lastTurn.shots.push(shot);
    else this.turns.push({ player, shots: [shot] });
    if (result.kind === 'triggered') this.mineMessage = true;
    for (const skipped of result.skipped ?? []) this.turns.push({ player: skipped, shots: [], skipped: true });
  }
}
