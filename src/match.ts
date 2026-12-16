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
type CommandAction = 'restart' | 'level up' | 'level down' | 'shot';

export function commandHelp(mode: Mode): string {
  const submarine = mode === 'submarine';
  return [
    `A:5 — fire at column A, row 5 ${submarine ? 'on the selected layer' : 'on the surface'}.`,
    `level up — ${submarine ? 'move one layer toward the surface' : 'available in Submarine mode only'}.`,
    `level down — ${submarine ? 'move one layer deeper' : 'available in Submarine mode only'}.`,
    'help — show these commands.',
    'restart — open New match without ending the current match.',
  ].join('\n');
}

const errors = {
  invalid: 'Invalid coordinate. Use A:1 through J:10.',
  known: 'That cell has already been explored. Choose another.',
  finished: 'Match over. Open New match to play again.',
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
  get enemyInventory() { return this.game.targetInventory('human'); }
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

  setNotice(message: string | null): void {
    this.message = message;
    this.update(this);
  }

  command(input: string, depth: Depth = 0): CommandAction | undefined {
    const command = input.trim().toLowerCase().replace(/\s+/g, ' ');
    if (command === 'restart') return command;
    if (command === 'level up' || command === 'level down') {
      if (this.mode === 'submarine') return command;
      this.setNotice('Depth controls are available in Submarine mode.');
      return;
    }
    if (command === 'help') {
      this.setNotice(commandHelp(this.mode));
      return;
    }
    const coordinate = parseCoordinate(command);
    if (!coordinate) {
      this.setNotice('Invalid command. Use A:1 through J:10 or type help for commands.');
      return;
    }
    const target = { ...coordinate, depth };
    const result = this.game.fire('human', target);
    if (result.kind === 'rejected') {
      this.setNotice(errors[result.reason]);
      return;
    }
    this.mineMessage = false;
    this.recordShot('human', target, result);
    if (this.game.turn === 'computer') this.queueComputerShot();
    this.setNotice(null);
    return 'shot';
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
