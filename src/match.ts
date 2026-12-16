import { formatCoordinate, Game, parseCoordinate, type Player, type Random } from './game.ts';
import { classicStrategy, type Strategy } from './strategy.ts';

type Schedule = (action: () => void) => () => void;
const scheduleShot: Schedule = action => {
  const timer = setTimeout(action, 450);
  return () => clearTimeout(timer);
};
export type ShotResult = 'miss' | 'hit' | 'sunk';
export type ShotRecord = Readonly<{ target: string; result: ShotResult }>;
export type TurnRecord = Readonly<{ player: Player; shots: readonly ShotRecord[] }>;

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
  private turns: { player: Player; shots: ShotRecord[] }[] = [];
  private message: string | null = null;
  private cancelShot: (() => void) | undefined;

  constructor(
    update: (match: Match) => void,
    random: Random = Math.random,
    strategy: Strategy = classicStrategy(random),
    schedule: Schedule = scheduleShot,
  ) {
    this.update = update;
    this.random = random;
    this.strategy = strategy;
    this.schedule = schedule;
    this.game = new Game(random);
  }

  get history(): readonly TurnRecord[] { return this.turns; }
  get notice(): string | null { return this.message; }
  get turn(): Player | null { return this.game.turn; }
  get winner(): Player | null { return this.game.winner; }
  get fleet() { return this.game.ownBoard('human'); }
  get fleetRemaining() { return this.game.ownShipsRemaining('human'); }
  get waters() { return this.game.targetBoard('human'); }
  get enemyFleet() { return this.game.targetFleet('human'); }

  command(input: string): void {
    const command = input.trim().toLowerCase();
    if (command === 'restart') {
      this.cancelShot?.();
      this.cancelShot = undefined;
      this.game = new Game(this.random);
      this.turns = [];
      this.message = null;
    } else if (command === 'help') {
      this.message = 'A:5 — fire at a coordinate; help — show commands; restart — start a new match.';
    } else {
      const coordinate = parseCoordinate(command);
      if (!coordinate) {
        this.message = 'Invalid command. Enter A:1 through J:10, help, or restart.';
      } else {
        const result = this.game.fire('human', coordinate);
        if (result.kind === 'rejected') this.message = errors[result.reason];
        else {
          this.message = null;
          this.recordShot('human', formatCoordinate(coordinate), result.kind);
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
      const target = this.strategy(game.targetBoard('computer'), game.legalTargets('computer'));
      const result = game.fire('computer', target);
      if (result.kind === 'rejected') {
        throw new Error(`Computer chose an invalid shot: ${result.reason}`);
      }
      this.recordShot('computer', formatCoordinate(target), result.kind);
      if (game.turn === 'computer') this.queueComputerShot();
      this.update(this);
    });
  }

  private recordShot(player: Player, target: string, result: ShotResult): void {
    const lastTurn = this.turns.at(-1);
    const shot = { target, result };
    if (lastTurn?.player === player) lastTurn.shots.push(shot);
    else this.turns.push({ player, shots: [shot] });
  }
}
