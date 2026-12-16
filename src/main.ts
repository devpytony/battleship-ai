import { COLUMNS, MODES, SIZE, formatCoordinate, type Depth, type EnemyInventory, type FleetGroup, type OwnCell } from './game.ts';
import { Match, commandHelp, type ShotRecord, type TurnRecord } from './match.ts';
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
  if (!mobile.matches && match.mode === 'classic') fireCoordinate(button.title);
  else if (button.getAttribute('aria-disabled') !== 'true') selectTarget(button);
});
const main = document.querySelector<HTMLElement>('main')!;
const boardButtons = document.querySelectorAll<HTMLButtonElement>('.board-switch button');
const depthButtons = document.querySelectorAll<HTMLButtonElement>('.depth-switch button');
const activeMode = document.querySelector<HTMLElement>('#active-mode')!;
const watersCount = document.querySelector<HTMLElement>('#waters-count')!;
const fleetCount = document.querySelector<HTMLElement>('#fleet-count')!;
const target = document.querySelector<HTMLElement>('#target')!;
const fireShot = document.querySelector<HTMLButtonElement>('#fire-shot')!;
const shotControls = document.querySelector<HTMLElement>('.shot-controls')!;
const enemyVessels = {
  ship: {
    count: document.querySelector<HTMLElement>('#enemy-count')!,
    icons: document.querySelector<HTMLUListElement>('#enemy-ships')!,
  },
  submarine: {
    count: document.querySelector<HTMLElement>('#enemy-submarine-count')!,
    icons: document.querySelector<HTMLUListElement>('#enemy-submarines')!,
  },
};
const enemyMineCount = document.querySelector<HTMLElement>('#enemy-mine-count')!;
const enemyMines = document.querySelector<HTMLUListElement>('#enemy-mines')!;
const status = document.querySelector<HTMLParagraphElement>('#status')!;
const latestShotStatus = document.querySelector<HTMLParagraphElement>('#latest-shot')!;
const history = document.querySelector<HTMLOListElement>('#history')!;
const historyScroll = document.querySelector<HTMLDivElement>('.history-scroll')!;
const notice = document.querySelector<HTMLParagraphElement>('#notice')!;
const mineNotice = document.querySelector<HTMLParagraphElement>('#mine-notice')!;
const form = document.querySelector<HTMLFormElement>('#command-form')!;
const input = document.querySelector<HTMLInputElement>('#command')!;
const commandReference = document.querySelector<HTMLParagraphElement>('#command-reference')!;
const newMatch = document.querySelector<HTMLButtonElement>('#new-match')!;
const dialog = document.querySelector<HTMLDialogElement>('#new-match-dialog')!;
const draftModes = dialog.querySelectorAll<HTMLInputElement>('input[name="mode"]');
const draftSubmarine = dialog.querySelector<HTMLInputElement>('input[value="submarine"]')!;
const discardWarning = document.querySelector<HTMLParagraphElement>('#discard-warning')!;
let lastRenderedShot: ShotRecord | undefined;
let renderedTurnCount = 0;
let selectedTarget: HTMLButtonElement | undefined;
let dialogInvoker: HTMLElement | undefined;
let depth: Depth = 0;

function formatDepth(value: Depth): string {
  return value === 0 ? '0' : `−${-value}`;
}

function shotTarget(shot: ShotRecord): string {
  return shot.depth === undefined ? shot.target : `${shot.target} · ${formatDepth(shot.depth)}`;
}

function setDepth(value: Depth): void {
  if (depth === value) return;
  depth = value;
  for (const button of depthButtons) button.setAttribute('aria-pressed', String(Number(button.value) === depth));
  selectTarget();
}

function changeDepth(value: Depth): void {
  if (depth === value) return;
  setDepth(value);
  match.setNotice(null);
}

function stepDepth(step: -1 | 1): void {
  const layers = MODES[match.mode];
  const index = layers.findIndex(layer => layer.depth === depth);
  const next = layers[index + step];
  if (next) changeDepth(next.depth);
  else match.setNotice(step === -1 ? 'Already at the surface.' : 'Already at the deepest layer.');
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
  main.dataset.view = view;
  for (const button of boardButtons) {
    button.setAttribute('aria-pressed', String(button.getAttribute('aria-controls') === view));
  }
  shotControls.hidden = mobile.matches && view !== 'waters';
}

function showEnemyVessels(kind: keyof typeof enemyVessels, fleet: readonly FleetGroup[]): void {
  const { count, icons } = enemyVessels[kind];
  const remaining = fleet.reduce((sum, group) => sum + group.remaining, 0);
  const total = fleet.reduce((sum, group) => sum + group.total, 0);
  const label = `${remaining} / ${total}`;
  if (count.textContent === label) return;
  count.textContent = label;

  icons.replaceChildren();
  for (const group of fleet) {
    for (let index = 0; index < group.total; index++) {
      const sunk = index >= group.remaining;
      const vessel = document.createElement('li');
      vessel.className = `fleet-vessel fleet-${kind} ${sunk ? 'sunk' : kind}`;
      vessel.title = `${group.length}-cell ${kind}: ${sunk ? 'sunk' : 'afloat'}`;
      vessel.setAttribute('aria-label', vessel.title);

      const hull = document.createElement('span');
      hull.className = 'fleet-hull';
      hull.setAttribute('aria-hidden', 'true');
      for (let cell = 0; cell < group.length; cell++) hull.append(document.createElement('span'));
      vessel.append(hull);
      icons.append(vessel);
    }
  }
}

function showEnemyMines({ total, triggered }: EnemyInventory['mines']): void {
  const armed = total - triggered;
  const label = `${armed} / ${total}`;
  if (enemyMineCount.textContent === label) return;
  enemyMineCount.textContent = label;

  enemyMines.replaceChildren();
  for (let index = 0; index < total; index++) {
    const spent = index >= armed;
    const mine = document.createElement('li');
    mine.className = spent ? 'fleet-mine spent' : 'fleet-mine mine';
    mine.title = spent ? 'Mine: triggered' : 'Mine: armed';
    mine.setAttribute('aria-label', mine.title);

    const symbol = document.createElement('span');
    symbol.setAttribute('aria-hidden', 'true');
    symbol.textContent = spent ? '◇' : '✦';
    mine.append(symbol);
    enemyMines.append(mine);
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
  const modeName = submarine ? 'Submarine' : 'Classic';
  if (activeMode.textContent !== modeName) activeMode.textContent = modeName;
  showFleet(match.fleetAt(depth));
  showWaters(match.watersAt(depth), mobile.matches || submarine ? match.turn === 'human' : undefined);
  if (selectedTarget?.getAttribute('aria-disabled') === 'true') selectTarget();
  fleetCount.textContent = String(match.fleetRemaining);
  const inventory = match.enemyInventory;
  showEnemyVessels('ship', inventory.ships);
  showEnemyVessels('submarine', inventory.submarines);
  showEnemyMines(inventory.mines);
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

  const message = match.notice ?? '';
  if (notice.textContent !== message) notice.textContent = message;
  notice.hidden = !match.notice;
  const help = commandHelp(match.mode);
  if (commandReference.textContent !== help) commandReference.textContent = help;
  commandReference.hidden = match.notice === help;
  if (mineNotice.hidden === match.mineTriggered) {
    mineNotice.hidden = !match.mineTriggered;
    mineNotice.textContent = match.mineTriggered ? 'Mine triggered. One turn skipped.' : '';
  }
  showHistory(match.history, latestShot, followLatest);
}

const historyPanel = document.querySelector<HTMLElement>('.history-panel')!;
const mobileHistory = document.querySelector<HTMLDetailsElement>('#mobile-history')!;
const commandPanel = document.querySelector<HTMLDetailsElement>('#command-panel')!;
const playArea = document.querySelector<HTMLElement>('.play-area')!;
const terminal = document.querySelector<HTMLElement>('.terminal')!;

function syncLayout(): void {
  if (mobile.matches) {
    mobileHistory.append(historyPanel);
    mobileHistory.after(commandPanel);
  } else {
    playArea.append(historyPanel);
    terminal.append(commandPanel);
  }
  showBoard(main.dataset.view ?? 'waters');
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
    if (layer) changeDepth(layer.depth);
  });
}

function fireCoordinate(coordinate: string): void {
  mineNotice.after(notice);
  if (match.command(coordinate, depth) === 'shot') selectTarget();
}

fireShot.addEventListener('click', () => {
  if (!selectedTarget) return;
  if (document.activeElement === fireShot) selectedTarget.focus({ preventScroll: true });
  fireCoordinate(selectedTarget.title);
});

function openNewMatch(invoker: HTMLElement): void {
  dialogInvoker = invoker;
  for (const radio of draftModes) radio.checked = radio.value === match.mode;
  discardWarning.hidden = match.history.length === 0;
  if (discardWarning.hidden) dialog.removeAttribute('aria-describedby');
  else dialog.setAttribute('aria-describedby', discardWarning.id);
  dialog.showModal();
}

newMatch.addEventListener('click', () => openNewMatch(newMatch));
document.querySelector<HTMLButtonElement>('#cancel-match')!.addEventListener('click', () => dialog.close());
dialog.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  dialog.close();
});
dialog.addEventListener('close', () => {
  dialogInvoker?.focus({ preventScroll: true });
  dialogInvoker = undefined;
});
document.querySelector<HTMLFormElement>('#new-match-form')!.addEventListener('submit', event => {
  event.preventDefault();
  setDepth(0);
  selectTarget();
  showBoard('waters');
  mineNotice.after(notice);
  match.restart(draftSubmarine.checked ? 'submarine' : 'classic');
  input.value = '';
  dialog.close();
});

function runTerminalCommand(command: string, invoker: HTMLElement): void {
  const action = match.command(command, depth);
  if (action === 'restart') {
    openNewMatch(invoker);
    return;
  }
  form.after(notice);
  if (action === 'shot') selectTarget();
  if (action === 'level up') stepDepth(-1);
  if (action === 'level down') stepDepth(1);
}

form.addEventListener('submit', event => {
  event.preventDefault();
  const invokingControl = document.activeElement === input ? input : event.submitter;
  const command = input.value;
  input.value = '';
  runTerminalCommand(command, invokingControl instanceof HTMLElement ? invokingControl : input);
  if (!dialog.open) input.focus({ preventScroll: true });
});
const helpButton = document.querySelector<HTMLButtonElement>('#help-command')!;
helpButton.addEventListener('click', () => runTerminalCommand('help', helpButton));

const aiInfoButton = document.querySelector<HTMLButtonElement>('#ai-info-button')!;
const aiInfoMessage = document.querySelector<HTMLElement>('#ai-info-message')!;
function showAiInfo(open: boolean): void {
  aiInfoButton.setAttribute('aria-expanded', String(open));
  aiInfoMessage.textContent = open ? 'AI mode is under development.' : '';
}

aiInfoButton.addEventListener('click', () => showAiInfo(!aiInfoMessage.hasChildNodes()));
document.addEventListener('click', event => {
  if (!aiInfoMessage.hasChildNodes()) return;
  const path = event.composedPath();
  if (!path.includes(aiInfoButton) && !path.includes(aiInfoMessage)) showAiInfo(false);
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented || !aiInfoMessage.hasChildNodes()) return;
  event.preventDefault();
  showAiInfo(false);
  aiInfoButton.focus({ preventScroll: true });
});
