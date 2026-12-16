import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FLEET, Game, SIZE, formatCoordinate, parseCoordinate, placeFleet, type Coordinate, type Depth, type OwnCell, type Player } from './game.ts';
import { Match } from './match.ts';
import { classicStrategy } from './strategy.ts';

function seeded(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

const indexOf = ({ row, col }: Coordinate) => row * SIZE + col;
const point = (index: number): Coordinate => ({ row: Math.floor(index / SIZE), col: index % SIZE });

function findCell(game: Game, owner: Player, depth: Depth, marker: OwnCell) {
  const index = game.ownBoard(owner, depth).indexOf(marker);
  assert.notEqual(index, -1);
  return { ...point(index), depth };
}

test('Submarine shots and bot targeting are independent across depths', () => {
  const game = new Game(seeded(42), 'submarine');
  const water = findCell(game, 'computer', 0, 'unknown');
  assert.deepEqual(game.fire('human', water), { kind: 'miss' });
  assert.equal(game.targetBoard('human', -1)[indexOf(water)], 'unknown');
  assert.ok(game.legalTargets('human').some(target => target.depth === -1 && indexOf(target) === indexOf(water)));
  assert.ok(!game.legalTargets('human').some(target => target.depth === 0 && indexOf(target) === indexOf(water)));
  const visible = game.targetState('computer');
  assert.equal(visible.length, 3 * SIZE ** 2);
  assert.ok(visible.every(cell => cell === 'unknown'));
  const damaged = visible.map((cell, index) => index === SIZE ** 2 + 5 ? 'hit' : cell);
  const sameCell = { row: 0, col: 6, depth: 0 } as const;
  const sameLayer = { ...sameCell, depth: -1 } as const;
  assert.equal(classicStrategy(() => 0)(damaged, [sameCell, sameLayer]), sameLayer);
});

test('a submarine takes damage on its own layer and remaining submarines prevent a surface-only win', () => {
  const game = new Game(seeded(8), 'submarine');
  let underwaterHits = 0;
  let underwaterSinks = 0;
  let shipsRemaining = FLEET.length;
  for (const depth of [0, -1, -2] as const) {
    const board = game.ownBoard('computer', depth);
    for (const [index, cell] of board.entries()) {
      if (cell !== 'ship' && cell !== 'submarine') continue;
      const target = { ...point(index), depth };
      const result = game.fire('human', target);
      assert.ok(result.kind === 'hit' || result.kind === 'sunk');
      if (depth && result.kind === 'hit') underwaterHits++;
      if (depth && result.kind === 'sunk') {
        underwaterSinks++;
      }
      if (depth === 0 && result.kind === 'sunk') shipsRemaining--;
      const inventory = game.targetInventory('human');
      assert.equal(inventory.submarines.reduce((count, group) => count + group.remaining, 0), 5 - underwaterSinks);
      assert.equal(inventory.ships.reduce((count, group) => count + group.remaining, 0), shipsRemaining);
      assert.equal(game.targetBoard('human', depth)[index], result.kind);
      if (depth !== -2) assert.equal(game.winner, null);
    }
    assert.ok(!game.ownBoard('computer', depth).includes(depth ? 'submarine' : 'ship'));
    if (depth === 0) assert.equal(game.ownShipsRemaining('computer'), 5);
  }
  assert.equal(underwaterHits, 7);
  assert.equal(underwaterSinks, 5);
  assert.equal(game.winner, 'human');
  assert.equal(game.turn, null);
});

test('both sides can trigger mines, lose a turn, and resume without triggering a revealed mine again', () => {
  const game = new Game(seeded(14), 'submarine');
  const enemyMine = findCell(game, 'computer', -1, 'mine');
  const humanMine = findCell(game, 'human', -2, 'mine');
  assert.equal(game.targetBoard('human', -1)[indexOf(enemyMine)], 'unknown');
  assert.deepEqual(game.fire('human', enemyMine), { kind: 'triggered' });
  assert.deepEqual(game.targetInventory('human').mines, { total: 5, triggered: 1 });
  assert.deepEqual(game.targetInventory('computer').mines, { total: 5, triggered: 0 });
  assert.equal(game.turn, 'computer');
  assert.deepEqual(game.fire('computer', humanMine), { kind: 'triggered', skipped: ['human', 'computer'] });
  assert.equal(game.turn, 'human');
  assert.equal(game.targetBoard('human', -1)[indexOf(enemyMine)], 'triggered');
  assert.equal(game.ownBoard('human', -2)[indexOf(humanMine)], 'triggered');
  assert.deepEqual(game.fire('human', enemyMine), { kind: 'rejected', reason: 'known' });
  assert.deepEqual(game.targetInventory('human').mines, { total: 5, triggered: 1 });
  assert.deepEqual(game.fire('human', findCell(game, 'computer', 0, 'unknown')), { kind: 'miss' });
  assert.deepEqual(game.fire('computer', humanMine), { kind: 'rejected', reason: 'known' });
  assert.deepEqual(game.fire('computer', findCell(game, 'human', 0, 'unknown')), { kind: 'miss' });
  assert.equal(game.turn, 'human');
});

test('Submarine history records mine depths and skipped turns, and restart cancels queued bot shots', () => {
  const seed = 12;
  const fixture = new Game(seeded(seed), 'submarine');
  const mine = findCell(fixture, 'computer', -1, 'mine');
  const replies = ([-1, -2] as const).map(depth => findCell(fixture, 'human', depth, 'unknown'));
  let pending: (() => void) | undefined;
  let canceled = false;
  const match = new Match(() => {}, seeded(seed), (state, legal) => {
    assert.equal(state.length, 300);
    assert.ok(state.every(cell => cell === 'unknown' || cell === 'miss'));
    const reply = replies.shift()!;
    assert.ok(legal.some(target => target.depth === reply.depth && indexOf(target) === indexOf(reply)));
    return reply;
  }, action => {
    pending = action;
    return () => { canceled = true; };
  }, 'submarine');
  const fullInventory = match.enemyInventory;
  assert.deepEqual(fullInventory.ships, match.enemyFleet);
  assert.deepEqual(fullInventory.submarines, [
    { length: 3, total: 2, remaining: 2 },
    { length: 2, total: 3, remaining: 3 },
  ]);
  assert.deepEqual(fullInventory.mines, { total: 5, triggered: 0 });
  match.command(formatCoordinate(mine), -1);
  assert.equal(match.mineTriggered, true);
  assert.deepEqual(match.enemyInventory, { ...fullInventory, mines: { total: 5, triggered: 1 } });
  assert.ok(pending);
  pending();
  assert.equal(match.turn, 'computer');
  assert.deepEqual(match.history.map(turn => [turn.player, turn.skipped ?? false, turn.shots[0]?.depth]), [
    ['human', false, -1], ['computer', false, -1], ['human', true, undefined],
  ]);
  assert.equal(match.history[0].shots[0].result, 'triggered');
  const stale = pending;
  match.restart('classic');
  assert.ok(canceled);
  stale();
  assert.deepEqual(match.history, []);
  assert.equal(match.mineTriggered, false);
  assert.equal(match.turn, 'human');
  assert.equal(match.mode, 'classic');
  assert.deepEqual(match.enemyInventory, { ships: match.enemyFleet, submarines: [], mines: { total: 0, triggered: 0 } });
  match.restart('submarine');
  assert.deepEqual(match.enemyInventory, fullInventory);
});

test('placement produces complete, separated fleets with both orientations', () => {
  const orientations = new Set<string>();
  const randoms = [...Array.from({ length: 64 }, (_, seed) => seeded(seed)), () => 0, () => 0.999];
  for (const random of randoms) {
    const fleet = placeFleet(random);
    assert.deepEqual(fleet.map(ship => ship.length), FLEET);
    const occupied: Coordinate[] = [];
    for (const ship of fleet) {
      const { row, col } = ship[0];
      const horizontal = ship.every((cell, step) => cell.row === row && cell.col === col + step);
      const vertical = ship.every((cell, step) => cell.col === col && cell.row === row + step);
      assert.ok(horizontal || vertical);
      if (ship.length > 1) orientations.add(horizontal ? 'horizontal' : 'vertical');
      for (const cell of ship) {
        assert.ok(cell.row >= 0 && cell.row < SIZE && cell.col >= 0 && cell.col < SIZE);
        assert.ok(occupied.every(other =>
          Math.abs(other.row - cell.row) > 1 || Math.abs(other.col - cell.col) > 1,
        ));
      }
      occupied.push(...ship);
    }
  }
  assert.deepEqual(orientations, new Set(['horizontal', 'vertical']));
  assert.deepEqual(placeFleet(seeded(4)), placeFleet(seeded(4)));
});

test('coordinates accept case and whitespace without accepting malformed shots', () => {
  assert.deepEqual(parseCoordinate('  a:5 \n'), { row: 4, col: 0 });
  assert.equal(formatCoordinate({ row: 9, col: 9 }), 'J:10');
  for (const command of ['A:0', 'A:11', 'K:5', 'A:05', 'A:5:0', 'A5', 'A:5 junk']) {
    assert.equal(parseCoordinate(command), null, command);
  }
});

test('invalid, out-of-turn and repeated shots do not change the board or turn', () => {
  const game = new Game(seeded(6));
  const original = game.targetBoard('human');
  assert.ok(original.every(cell => cell === 'unknown'));
  const water = point(game.ownBoard('computer').indexOf('unknown'));
  const reply = point(game.ownBoard('human').indexOf('unknown'));
  assert.deepEqual(game.fire('human', { row: -1, col: 0 }), { kind: 'rejected', reason: 'invalid' });
  assert.deepEqual(game.fire('human', { row: 0, col: 1.5 }), { kind: 'rejected', reason: 'invalid' });
  assert.deepEqual(game.fire('computer', reply), { kind: 'rejected', reason: 'out-of-turn' });
  assert.deepEqual(game.targetBoard('human'), original);
  assert.equal(game.turn, 'human');

  assert.deepEqual(game.fire('human', water), { kind: 'miss' });
  assert.equal(game.turn, 'computer');
  assert.deepEqual(game.fire('computer', reply), { kind: 'miss' });
  assert.equal(game.turn, 'human');
  const after = game.targetBoard('human');
  assert.equal(after[indexOf(water)], 'miss');
  assert.deepEqual(game.fire('human', water), { kind: 'rejected', reason: 'known' });
  assert.deepEqual(game.targetBoard('human'), after);
  assert.equal(game.turn, 'human');
});

test('hits and sinking retain the turn, expose the ship and mark only surrounding water', () => {
  const random = seeded(23);
  placeFleet(random);
  const [ship] = placeFleet(random);
  const game = new Game(seeded(23));
  for (const cell of ship.slice(0, -1)) {
    assert.deepEqual(game.fire('human', cell), { kind: 'hit' });
    assert.equal(game.targetBoard('human')[indexOf(cell)], 'hit');
    assert.equal(game.turn, 'human');
  }
  assert.deepEqual(game.fire('human', ship[0]), { kind: 'rejected', reason: 'known' });
  assert.deepEqual(game.fire('human', ship[ship.length - 1]), { kind: 'sunk' });
  assert.equal(game.turn, 'human');
  const after = game.targetBoard('human');
  const legal = new Set(game.legalTargets('human').map(indexOf));
  after.forEach((state, index) => {
    const { row, col } = point(index);
    const near = ship.some(cell => Math.abs(cell.row - row) <= 1 && Math.abs(cell.col - col) <= 1);
    assert.equal(state, ship.some(cell => indexOf(cell) === index) ? 'sunk' : near ? 'miss' : 'unknown');
    assert.equal(legal.has(index), !near);
  });
  assert.deepEqual(game.fire('human', point(after.indexOf('miss'))), { kind: 'rejected', reason: 'known' });
  assert.deepEqual(game.targetBoard('human'), after);
  assert.equal(game.turn, 'human');
});

for (const player of ['human', 'computer'] as const) {
  test(`the ${player} wins immediately on the final sink`, () => {
    const game = new Game(seeded(5));
    if (player === 'computer') {
      assert.deepEqual(game.fire('human', point(game.ownBoard('computer').indexOf('unknown'))), { kind: 'miss' });
    }
    const opponent = player === 'human' ? 'computer' : 'human';
    const targets = game.ownBoard(opponent).flatMap((cell, index) => cell === 'ship' ? [point(index)] : []);
    const last = targets.pop()!;
    for (const target of targets) {
      assert.notEqual(game.fire(player, target).kind, 'rejected');
      assert.equal(game.winner, null);
      assert.equal(game.turn, player);
    }
    assert.deepEqual(game.fire(player, last), { kind: 'sunk' });
    assert.equal(game.winner, player);
    assert.equal(game.turn, null);
    assert.ok(game.targetFleet(player).every(group => group.remaining === 0));
    assert.deepEqual(game.fire(player, game.legalTargets(player)[0]), { kind: 'rejected', reason: 'finished' });
  });
}

test('enemy fleet counts change by length only when a ship sinks and reset on restart', () => {
  const random = seeded(23);
  placeFleet(random);
  const enemy = placeFleet(random);
  const [, , three] = enemy;
  const [single] = enemy[enemy.length - 1];
  const match = new Match(() => {}, seeded(23));
  const full = [
    { length: 4, total: 1, remaining: 1 },
    { length: 3, total: 2, remaining: 2 },
    { length: 2, total: 3, remaining: 3 },
    { length: 1, total: 4, remaining: 4 },
  ];
  assert.deepEqual(match.enemyFleet, full);

  match.command(formatCoordinate(three[0]));
  match.command(formatCoordinate(three[1]));
  assert.deepEqual(match.enemyFleet, full);
  match.command(formatCoordinate(three[2]));
  match.command(formatCoordinate(single));
  assert.deepEqual(match.enemyFleet, [
    full[0],
    { ...full[1], remaining: 1 },
    full[2],
    { ...full[3], remaining: 3 },
  ]);
  match.restart();
  assert.deepEqual(match.enemyFleet, full);
});

test('classic targeting follows orthogonal hits and the line, then searches again after sinking', () => {
  const game = new Game(seeded(3));
  const legal = game.legalTargets('computer');
  const board = [...game.targetBoard('computer')];
  const choose = classicStrategy(() => 0);
  const first = { row: 4, col: 5 };
  const second = { row: 5, col: 5 };
  const available = () => legal.filter(cell => board[indexOf(cell)] === 'unknown');
  board[indexOf(first)] = 'hit';
  assert.deepEqual(choose(board, available()), { row: 3, col: 5 });
  board[indexOf(second)] = 'hit';
  assert.deepEqual(choose(board, available()), { row: 3, col: 5 });
  board[indexOf({ row: 3, col: 5 })] = 'miss';
  assert.deepEqual(choose(board, available()), { row: 6, col: 5 });
  board[indexOf(first)] = board[indexOf(second)] = 'sunk';
  assert.deepEqual(choose(board, available()), { row: 0, col: 0 });
});

test('the classic strategy plays full seeded matches using only legal targets', () => {
  for (const seed of [0, 1, 2, 3]) {
    const game = new Game(seeded(seed));
    const choose = classicStrategy(seeded(seed + 1));
    for (let shot = 0; shot < 200 && game.turn; shot++) {
      const player = game.turn;
      const legal = game.legalTargets(player);
      const target = choose(game.targetBoard(player), legal);
      assert.ok(legal.some(cell => indexOf(cell) === indexOf(target)));
      assert.notEqual(game.fire(player, target).kind, 'rejected');
    }
    assert.ok(game.winner);
  }
});

test('shot history groups hits, sinks and the final miss into each player’s turn', () => {
  const random = seeded(31);
  const humanFleet = placeFleet(random);
  const computerFleet = placeFleet(random);
  const setup = new Game(seeded(31));
  const humanTarget = computerFleet.find(ship => ship.length === 2)!;
  const computerTarget = humanFleet.find(ship => ship.length === 2)!;
  const [humanHit, humanSink] = humanTarget;
  const [computerHit, computerSink] = computerTarget;
  const waterOutsideHalo = (board: readonly OwnCell[], ship: readonly Coordinate[]) =>
    point(board.findIndex((state, index) => {
      const { row, col } = point(index);
      return state === 'unknown' && ship.every(cell => Math.abs(row - cell.row) > 1 || Math.abs(col - cell.col) > 1);
    }));
  const humanMiss = waterOutsideHalo(setup.ownBoard('computer'), humanTarget);
  const computerMiss = waterOutsideHalo(setup.ownBoard('human'), computerTarget);
  const replies = [computerHit, computerSink, computerMiss];
  let pending: (() => void) | undefined;
  const match = new Match(() => {}, seeded(31), () => replies.shift()!, action => {
    pending = action;
    return () => {};
  });

  match.command('not-a-command');
  assert.match(match.notice!, /invalid command/i);
  assert.equal(match.history.length, 0);
  match.command('help');
  assert.match(match.notice!, /restart/);

  for (const target of [humanHit, humanSink, humanMiss]) match.command(formatCoordinate(target));
  assert.equal(match.notice, null);
  assert.equal(match.history.length, 1);
  assert.equal(match.fleetRemaining, humanFleet.length, 'sinking an enemy ship does not change your fleet count');
  for (let i = 0; i < 3; i++) {
    const reply = pending;
    assert.ok(reply);
    pending = undefined;
    reply();
    assert.equal(match.fleetRemaining, humanFleet.length - (i === 0 ? 0 : 1));
  }
  const nextHit = computerFleet[0][0];
  match.command(formatCoordinate(nextHit));
  assert.deepEqual(match.history, [
    { player: 'human', shots: [
      { target: formatCoordinate(humanHit), result: 'hit' },
      { target: formatCoordinate(humanSink), result: 'sunk' },
      { target: formatCoordinate(humanMiss), result: 'miss' },
    ] },
    { player: 'computer', shots: [
      { target: formatCoordinate(computerHit), result: 'hit' },
      { target: formatCoordinate(computerSink), result: 'sunk' },
      { target: formatCoordinate(computerMiss), result: 'miss' },
    ] },
    { player: 'human', shots: [{ target: formatCoordinate(nextHit), result: 'hit' }] },
  ]);
});

test('typed restart requests confirmation; confirmed replacement cancels stale bot work', () => {
  const expectedRandom = seeded(11);
  const initial = new Game(expectedRandom);
  const fresh = new Game(expectedRandom);
  let pending: (() => void) | undefined;
  let canceled = false;
  const match = new Match(() => {}, seeded(11), () => {
    assert.fail('A stale bot callback must not run the strategy.');
  }, action => {
    pending = action;
    return () => { canceled = true; };
  });
  const water = point(initial.ownBoard('computer').indexOf('unknown'));
  match.command(formatCoordinate(water));
  assert.equal(match.turn, 'computer');
  assert.deepEqual(match.history, [{ player: 'human', shots: [{ target: formatCoordinate(water), result: 'miss' }] }]);
  match.command(' a:5 ');
  assert.match(match.notice!, /wait for the computer/i);
  assert.equal(match.command(' RESTART '), 'restart');
  assert.equal(canceled, false);
  assert.equal(match.turn, 'computer');
  assert.equal(match.history[0].shots[0].result, 'miss');
  assert.match(match.notice!, /wait for the computer/i);
  match.restart();
  assert.ok(canceled);
  assert.ok(pending);
  pending();
  assert.equal(match.turn, 'human');
  assert.equal(match.winner, null);
  assert.deepEqual(match.fleet, fresh.ownBoard('human'));
  assert.deepEqual(match.waters, fresh.targetBoard('human'));
  assert.notDeepEqual(match.fleet, initial.ownBoard('human'));
  assert.equal(match.history.length, 0);
  assert.equal(match.notice, null);
  const target = formatCoordinate(point(fresh.ownBoard('computer').indexOf('ship')));
  match.command(target);
  assert.deepEqual(match.history, [{ player: 'human', shots: [{ target, result: 'hit' }] }]);
  assert.equal(match.turn, 'human');
});

test('depth commands give Classic feedback or request Submarine navigation without shooting', () => {
  const match = new Match(() => {}, seeded(7));
  assert.equal(match.command('level down'), undefined);
  assert.match(match.notice!, /available in Submarine mode/);
  match.command('help');
  assert.match(match.notice!, /A:5.*on the surface/);
  assert.equal(match.history.length, 0);

  match.restart('submarine');
  assert.equal(match.command('  LEVEL  DOWN  '), 'level down');
  assert.equal(match.command('level up', -1), 'level up');
  match.command('help', -1);
  assert.match(match.notice!, /A:5.*on the selected layer/);
  assert.match(match.notice!, /level up.*toward the surface/);
  assert.equal(match.history.length, 0);
  assert.equal(match.turn, 'human');
});
