import { COLUMNS, MODES, SIZE, formatCoordinate, type Depth, type FleetGroup, type OwnCell } from './game.ts';
import { Match, type ShotRecord, type TurnRecord } from './match.ts';
import './style.css';

const symbols: Record<OwnCell, { glyph: string; label: string }> = {
  ship: { glyph: '#', label: 'Intact ship' },
  submarine: { glyph: '◆', label: 'Intact submarine' },
  mine: { glyph: '✦', label: 'Mine' },
  triggered: { glyph: '✦', label: 'Mine triggered' },
  hit: { glyph: 'X', label: 'Hit' },
  miss: { glyph: '•', label: 'Known water' },
  sunk: { glyph: '@', label: 'Sunk vessel' },
  unknown: { glyph: '', label: 'Unexplored' },
};

const arrowSteps: Record<string, readonly [number, number] | undefined> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

function shipOutline(board: readonly OwnCell[], index: number): string {
  const isHull = (state: OwnCell | undefined) => state === 'ship' || state === 'submarine' || state === 'hit' || state === 'sunk';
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

function makeBoard(table: HTMLTableElement, activate?: (button: HTMLButtonElement) => void) {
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
      if (!activate) {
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
      button.addEventListener('click', () => activate(button));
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
  return (board: readonly OwnCell[], canSelect?: boolean) => board.forEach((state, index) => {
    const { cell, marker, coordinate } = cells[index];
    if (!activate) {
      const outline = shipOutline(board, index);
      if (outline) cell.dataset.outline = outline;
      else delete cell.dataset.outline;
    } else if (canSelect === undefined) {
      marker.removeAttribute('aria-disabled');
    } else {
      marker.setAttribute('aria-disabled', String(!canSelect || state !== 'unknown'));
    }
    if (cell.className === state) return;
    const { glyph, label } = symbols[state];
    cell.className = state;
    marker.textContent = glyph;
    marker.setAttribute('aria-label', activate ? `${coordinate}: ${label}` : label);
  });
}

const mobile = matchMedia('(max-width: 48rem)');
const showFleet = makeBoard(document.querySelector<HTMLTableElement>('#fleet')!);
const showWaters = makeBoard(document.querySelector<HTMLTableElement>('#waters')!, button => {
  if (!mobile.matches && match.mode === 'classic') match.command(button.title);
  else if (button.getAttribute('aria-disabled') !== 'true') selectTarget(button);
});
const boards = document.querySelector<HTMLElement>('.boards')!;
const main = document.querySelector<HTMLElement>('main')!;
const boardButtons = document.querySelectorAll<HTMLButtonElement>('.board-switch button');
const depthButtons = document.querySelectorAll<HTMLButtonElement>('.depth-switch button');
const modeInput = document.querySelector<HTMLSelectElement>('#match-mode')!;
const watersCount = document.querySelector<HTMLElement>('#waters-count')!;
const fleetCount = document.querySelector<HTMLElement>('#fleet-count')!;
const target = document.querySelector<HTMLElement>('#target')!;
const fireShot = document.querySelector<HTMLButtonElement>('#fire-shot')!;
const shotControls = document.querySelector<HTMLElement>('.shot-controls')!;
const enemyCount = document.querySelector<HTMLElement>('#enemy-count')!;
const enemyShips = document.querySelector<HTMLUListElement>('#enemy-ships')!;
const status = document.querySelector<HTMLParagraphElement>('#status')!;
const latestShotStatus = document.querySelector<HTMLParagraphElement>('#latest-shot')!;
const history = document.querySelector<HTMLOListElement>('#history')!;
const historyScroll = document.querySelector<HTMLDivElement>('.history-scroll')!;
const notice = document.querySelector<HTMLParagraphElement>('#notice')!;
const mineNotice = document.querySelector<HTMLParagraphElement>('#mine-notice')!;
const form = document.querySelector<HTMLFormElement>('#command-form')!;
const input = document.querySelector<HTMLInputElement>('#command')!;
let lastRenderedShot: ShotRecord | undefined;
let renderedTurnCount = 0;
let selectedTarget: HTMLButtonElement | undefined;
let depth: Depth = 0;

function formatDepth(value: Depth): string {
  return value === 0 ? '0' : `−${-value}`;
}

function shotTarget(shot: ShotRecord): string {
  return shot.depth === undefined ? shot.target : `${shot.target} · ${formatDepth(shot.depth)}`;
}

function setDepth(value: Depth): void {
  depth = value;
  for (const button of depthButtons) button.setAttribute('aria-pressed', String(Number(button.value) === depth));
  selectTarget();
}

function selectTarget(button?: HTMLButtonElement): void {
  selectedTarget?.removeAttribute('data-selected');
  selectedTarget = button;
  button?.setAttribute('data-selected', '');
  const layer = match.mode === 'submarine' ? ` · ${formatDepth(depth)}` : '';
  target.textContent = button ? `Target: ${button.title}${layer}` : 'Choose a cell';
  fireShot.disabled = !button;
}

function showBoard(view: string): void {
  boards.dataset.view = view;
  for (const button of boardButtons) {
    button.setAttribute('aria-pressed', String(button.getAttribute('aria-controls') === view));
  }
  shotControls.hidden = mobile.matches && view !== 'waters';
}

function showEnemyFleet(fleet: readonly FleetGroup[]): void {
  const remaining = fleet.reduce((count, group) => count + group.remaining, 0);
  const total = fleet.reduce((count, group) => count + group.total, 0);
  const count = `${remaining} / ${total}`;
  if (enemyCount.textContent === count) return;
  enemyCount.textContent = count;
  watersCount.textContent = String(remaining);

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

function resultLabel(shot: ShotRecord): string {
  if (shot.result === 'triggered') return 'Mine triggered';
  return shot.result[0].toUpperCase() + shot.result.slice(1);
}

function makeHistoryTurn(turn: TurnRecord, index: number): HTMLLIElement {
  const entry = document.createElement('li');
  entry.className = 'history-turn';
  const heading = document.createElement('p');
  const player = document.createElement('strong');
  player.className = turn.player;
  player.textContent = turn.player === 'human' ? 'You' : 'Computer';
  heading.append(`Turn ${index + 1} · `, player);
  if (turn.skipped) {
    heading.append(' · Turn skipped');
    entry.append(heading);
    return entry;
  }

  const shots = document.createElement('ul');
  shots.className = 'history-shots';
  shots.setAttribute('role', 'list');
  for (const shot of turn.shots) {
    const row = document.createElement('li');
    const target = document.createElement('span');
    target.textContent = shotTarget(shot);
    const result = document.createElement('span');
    result.className = shot.result;
    result.textContent = `${symbols[shot.result].glyph} ${resultLabel(shot)}`;
    row.append(target, result);
    shots.append(row);
  }
  entry.append(heading, shots);
  return entry;
}

function showHistory(turns: readonly TurnRecord[], latestShot: ShotRecord | undefined, followLatest: boolean): void {
  if (latestShot === lastRenderedShot && renderedTurnCount === turns.length) return;
  lastRenderedShot = latestShot;
  renderedTurnCount = turns.length;

  const { scrollTop } = historyScroll;
  history.replaceChildren(...turns.map(makeHistoryTurn));
  historyScroll.scrollTop = followLatest ? historyScroll.scrollHeight : scrollTop;
}

function render(match: Match): void {
  const { scrollTop, scrollHeight, clientHeight } = historyScroll;
  const followLatest = scrollHeight - clientHeight - scrollTop <= 2;
  const submarine = match.mode === 'submarine';
  main.dataset.mode = match.mode;
  showFleet(match.fleetAt(depth));
  showWaters(match.watersAt(depth), mobile.matches || submarine ? match.turn === 'human' : undefined);
  if (selectedTarget?.getAttribute('aria-disabled') === 'true') selectTarget();
  fleetCount.textContent = String(match.fleetRemaining);
  showEnemyFleet(match.enemyFleet);
  watersCount.textContent = String(match.enemyRemaining);
  const turn = match.winner
    ? (match.winner === 'human' ? 'You win!' : 'Computer wins.')
    : (match.turn === 'human' ? 'Your turn' : 'Computer’s turn');
  if (status.textContent !== turn) status.textContent = turn;
  const lastTurn = [...match.history].reverse().find(turn => !turn.skipped);
  const latestShot = lastTurn?.shots.at(-1);
  const latest = lastTurn && latestShot
    ? `${lastTurn.player === 'human' ? 'You' : 'Computer'} · ${shotTarget(latestShot)}${submarine ? ' · ' : ' '}${resultLabel(latestShot)}`
    : 'No shots yet';
  if (latestShotStatus.textContent !== latest) latestShotStatus.textContent = latest;

  notice.textContent = match.notice ?? '';
  notice.hidden = !match.notice;
  if (mineNotice.hidden === match.mineTriggered) {
    mineNotice.hidden = !match.mineTriggered;
    mineNotice.textContent = match.mineTriggered ? 'Mine triggered. One turn skipped.' : '';
  }
  showHistory(match.history, latestShot, followLatest);
}

const historyPanel = document.querySelector<HTMLElement>('.history-panel')!;
const mobileHistory = document.querySelector<HTMLDetailsElement>('#mobile-history')!;
const mobileCommands = document.querySelector<HTMLDetailsElement>('#mobile-commands')!;
const commandTools = document.querySelector<HTMLElement>('.command-tools')!;
const legend = document.querySelector<HTMLElement>('.legend')!;
const fleetStatus = document.querySelector<HTMLElement>('.fleet-status')!;
const controls = document.querySelector<HTMLElement>('.controls')!;

function syncLayout(): void {
  if (mobile.matches) {
    mobileHistory.append(historyPanel);
    mobileCommands.append(commandTools);
    controls.after(legend, fleetStatus);
    commandTools.prepend(notice);
    controls.prepend(shotControls);
  } else {
    mobileHistory.before(historyPanel);
    controls.before(legend);
    boards.append(fleetStatus);
    controls.prepend(notice);
    controls.append(commandTools);
    boards.append(shotControls);
  }
  showBoard(boards.dataset.view ?? 'waters');
  selectTarget();
  render(match);
  historyScroll.scrollTop = historyScroll.scrollHeight;
}

const match = new Match(render);
syncLayout();
mobile.addEventListener('change', syncLayout);
mobileHistory.addEventListener('toggle', () => {
  if (mobileHistory.open) historyScroll.scrollTop = historyScroll.scrollHeight;
});
for (const button of boardButtons) {
  button.addEventListener('click', () => showBoard(button.getAttribute('aria-controls')!));
}
for (const button of depthButtons) {
  button.addEventListener('click', () => {
    const layer = MODES[match.mode].find(layer => layer.depth === Number(button.value));
    if (!layer) return;
    setDepth(layer.depth);
    render(match);
  });
}
fireShot.addEventListener('click', () => {
  if (!selectedTarget) return;
  const coordinate = selectedTarget.title;
  if (document.activeElement === fireShot) selectedTarget.focus({ preventScroll: true });
  selectTarget();
  match.command(coordinate, depth);
});
function startMatch(): void {
  setDepth(0);
  showBoard('waters');
  match.restart(modeInput.value === 'submarine' ? 'submarine' : 'classic');
  input.value = '';
}

document.querySelector<HTMLButtonElement>('#new-match')!.addEventListener('click', startMatch);

function runTerminalCommand(command: string): void {
  selectTarget();
  if (command.trim().toLowerCase() === 'restart') startMatch();
  else match.command(command, depth);
  input.value = '';
}

form.addEventListener('submit', event => {
  event.preventDefault();
  runTerminalCommand(input.value);
  input.focus({ preventScroll: true });
});
document.querySelector<HTMLButtonElement>('#help-command')!.addEventListener('click', () => match.command('help'));
document.querySelector<HTMLButtonElement>('#restart-command')!.addEventListener('click', () => {
  runTerminalCommand('restart');
});
if (!mobile.matches && matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true });
