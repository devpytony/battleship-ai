import { COLUMNS, SIZE, formatCoordinate, type FleetGroup, type OwnCell } from './game.ts';
import { Match, type ShotRecord, type TurnRecord } from './match.ts';
import './style.css';

const symbols: Record<OwnCell, { glyph: string; label: string }> = {
  ship: { glyph: '#', label: 'Intact ship' },
  hit: { glyph: 'X', label: 'Hit' },
  miss: { glyph: '•', label: 'Known water' },
  sunk: { glyph: '@', label: 'Sunk ship' },
  unknown: { glyph: '', label: 'Unexplored' },
};

const arrowSteps: Record<string, readonly [number, number] | undefined> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

function shipOutline(board: readonly OwnCell[], index: number): string {
  const isHull = (state: OwnCell | undefined) => state === 'ship' || state === 'hit' || state === 'sunk';
  if (!isHull(board[index])) return '';

  // Ships cannot touch, so any adjacent hull cell belongs to this ship.
  const col = index % SIZE;
  const edges = [];
  if (!isHull(board[index - SIZE])) edges.push('top');
  if (col === SIZE - 1 || !isHull(board[index + 1])) edges.push('right');
  if (!isHull(board[index + SIZE])) edges.push('bottom');
  if (col === 0 || !isHull(board[index - 1])) edges.push('left');
  return edges.join(' ');
}

function makeBoard(table: HTMLTableElement, fire?: (coordinate: string) => void): (board: readonly OwnCell[]) => void {
  function heading(row: HTMLTableRowElement, text: string, scope: 'row' | 'col'): void {
    const cell = document.createElement('th');
    cell.scope = scope;
    cell.textContent = text;
    row.append(cell);
  }

  const header = table.createTHead().insertRow();
  header.insertCell();
  for (const column of COLUMNS) heading(header, column, 'col');

  const body = table.createTBody();
  const cells: { cell: HTMLTableCellElement; marker: HTMLElement; coordinate: string }[] = [];
  const targets: HTMLButtonElement[] = [];
  let tabStop: HTMLButtonElement | undefined;
  for (let row = 0; row < SIZE; row++) {
    const line = body.insertRow();
    heading(line, String(row + 1), 'row');
    for (let col = 0; col < SIZE; col++) {
      const cell = line.insertCell();
      const coordinate = formatCoordinate({ row, col });
      if (!fire) {
        cells.push({ cell, marker: cell, coordinate });
        continue;
      }

      const button = document.createElement('button');
      button.type = 'button';
      button.title = coordinate;
      button.tabIndex = tabStop ? -1 : 0;
      tabStop ??= button;
      button.addEventListener('focus', () => {
        if (tabStop) tabStop.tabIndex = -1;
        tabStop = button;
        button.tabIndex = 0;
      });
      button.addEventListener('click', () => fire(coordinate));
      button.addEventListener('keydown', event => {
        const step = arrowSteps[event.key];
        if (!step || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const nextRow = row + step[0];
        const nextCol = col + step[1];
        event.preventDefault();
        if (nextRow >= 0 && nextRow < SIZE && nextCol >= 0 && nextCol < SIZE) {
          targets[nextRow * SIZE + nextCol].focus();
        }
      });
      targets.push(button);
      cell.append(button);
      cells.push({ cell, marker: button, coordinate });
    }
  }
  return board => board.forEach((state, index) => {
    const { cell, marker, coordinate } = cells[index];
    if (!fire) {
      const outline = shipOutline(board, index);
      if (outline) cell.dataset.outline = outline;
      else delete cell.dataset.outline;
    }
    if (cell.className === state) return;
    const { glyph, label } = symbols[state];
    cell.className = state;
    marker.textContent = glyph;
    marker.setAttribute('aria-label', fire ? `${coordinate}: ${label}` : label);
  });
}

const showFleet = makeBoard(document.querySelector<HTMLTableElement>('#fleet')!);
const showWaters = makeBoard(document.querySelector<HTMLTableElement>('#waters')!, coordinate => match.command(coordinate));
const enemyCount = document.querySelector<HTMLElement>('#enemy-count')!;
const enemyShips = document.querySelector<HTMLUListElement>('#enemy-ships')!;
const status = document.querySelector<HTMLParagraphElement>('#status')!;
const history = document.querySelector<HTMLOListElement>('#history')!;
const historyScroll = document.querySelector<HTMLDivElement>('.history-scroll')!;
const notice = document.querySelector<HTMLParagraphElement>('#notice')!;
const form = document.querySelector<HTMLFormElement>('#command-form')!;
const input = document.querySelector<HTMLInputElement>('#command')!;
let lastRenderedShot: ShotRecord | undefined;

function showEnemyFleet(fleet: readonly FleetGroup[]): void {
  const remaining = fleet.reduce((count, group) => count + group.remaining, 0);
  const total = fleet.reduce((count, group) => count + group.total, 0);
  const count = `${remaining} / ${total}`;
  if (enemyCount.textContent === count) return;
  enemyCount.textContent = count;

  enemyShips.replaceChildren();
  for (const group of fleet) {
    for (let index = 0; index < group.total; index++) {
      const sunk = index >= group.remaining;
      const ship = document.createElement('li');
      ship.className = sunk ? 'fleet-ship sunk' : 'fleet-ship ship';
      ship.title = `${group.length}-cell ship: ${sunk ? 'sunk' : 'afloat'}`;
      ship.setAttribute('aria-label', ship.title);

      const hull = document.createElement('span');
      hull.className = 'fleet-hull';
      hull.setAttribute('aria-hidden', 'true');
      for (let cell = 0; cell < group.length; cell++) hull.append(document.createElement('span'));
      ship.append(hull);
      enemyShips.append(ship);
    }
  }
}

function makeHistoryTurn(turn: TurnRecord, index: number): HTMLLIElement {
  const entry = document.createElement('li');
  entry.className = 'history-turn';
  const heading = document.createElement('p');
  const player = document.createElement('strong');
  player.className = turn.player;
  player.textContent = turn.player === 'human' ? 'You' : 'Computer';
  heading.append(`Turn ${index + 1} · `, player);

  const shots = document.createElement('ul');
  shots.className = 'history-shots';
  shots.setAttribute('role', 'list');
  for (const shot of turn.shots) {
    const row = document.createElement('li');
    const target = document.createElement('span');
    target.textContent = shot.target;
    const result = document.createElement('span');
    result.className = shot.result;
    result.textContent = `${symbols[shot.result].glyph} ${shot.result[0].toUpperCase()}${shot.result.slice(1)}`;
    row.append(target, result);
    shots.append(row);
  }
  entry.append(heading, shots);
  return entry;
}

function showHistory(turns: readonly TurnRecord[], followLatest: boolean): void {
  const latestShot = turns.at(-1)?.shots.at(-1);
  if (latestShot === lastRenderedShot) return;
  lastRenderedShot = latestShot;

  const { scrollTop } = historyScroll;
  history.replaceChildren(...turns.map(makeHistoryTurn));
  historyScroll.scrollTop = followLatest ? historyScroll.scrollHeight : scrollTop;
}

function render(match: Match): void {
  const { scrollTop, scrollHeight, clientHeight } = historyScroll;
  const followLatest = scrollHeight - clientHeight - scrollTop <= 2;
  showFleet(match.fleet);
  showWaters(match.waters);
  showEnemyFleet(match.enemyFleet);
  const turn = match.winner
    ? (match.winner === 'human' ? 'You win!' : 'Computer wins.')
    : (match.turn === 'human' ? 'Your turn' : 'Computer’s turn');
  if (status.textContent !== turn) status.textContent = turn;

  notice.textContent = match.notice ?? '';
  notice.hidden = !match.notice;
  showHistory(match.history, followLatest);
}

const match = new Match(render);
render(match);
form.addEventListener('submit', event => {
  event.preventDefault();
  match.command(input.value);
  input.value = '';
  input.focus({ preventScroll: true });
});
document.querySelector<HTMLButtonElement>('#help-command')!.addEventListener('click', () => match.command('help'));
document.querySelector<HTMLButtonElement>('#restart-command')!.addEventListener('click', () => {
  match.command('restart');
  input.value = '';
});
if (matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true });
