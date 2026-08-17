// Морський бій — P2P мультиплеєр через PeerJS (WebRTC), без бекенду.

const SHIPS = [
  { id: 'carrier',    name: 'Авіаносець',      len: 5 },
  { id: 'battleship', name: 'Лінкор',          len: 4 },
  { id: 'cruiser',    name: 'Крейсер',         len: 3 },
  { id: 'submarine',  name: 'Підводний човен', len: 3 },
  { id: 'destroyer',  name: 'Есмінець',        len: 2 },
];
const ROOM_PREFIX = 'btlshp-';
const SIZE = 10;

const el = (id) => document.getElementById(id);
const screens = {
  lobby: el('screen-lobby'),
  placement: el('screen-placement'),
  battle: el('screen-battle'),
  gameover: el('screen-gameover'),
};

let peer = null;
let conn = null;
let isHost = false;

let myGrid = createEmptyGrid();        // shipId or null, per cell
let myShips = [];                       // {id, name, len, cells:[[x,y]], hits}
let shotsAgainstMe = createEmptyGrid(); // 'hit' | 'miss' | null
let enemyKnowledge = createEmptyGrid(); // 'hit' | 'miss' | 'sunk' | null

let currentShipIdx = 0;
let orientation = 'H';
let localReady = false;
let remoteReady = false;
let turn = null; // 'me' | 'them'
let gameOver = false;

function createEmptyGrid(fill = null) {
  return Array.from({ length: SIZE }, () => Array(SIZE).fill(fill));
}

function log(msg) {
  const logEl = el('log');
  logEl.textContent = msg;
}

function showScreen(name) {
  Object.entries(screens).forEach(([k, s]) => s.classList.toggle('hidden', k !== name));
}

function setStatus(text, cls) {
  const badge = el('statusBadge');
  badge.textContent = text;
  badge.className = 'status ' + cls;
}

// ---------- Connection setup ----------

function createRoom() {
  const code = Array.from({ length: 6 }, () =>
    'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]
  ).join('');
  isHost = true;
  peer = new Peer(ROOM_PREFIX + code);

  peer.on('open', () => {
    const link = `${location.origin}${location.pathname}?room=${code}`;
    el('roomLink').value = link;
    el('createResult').classList.remove('hidden');
    el('btnCreate').disabled = true;
    setStatus('Очікування суперника…', 'status-waiting');
  });

  peer.on('connection', (c) => {
    conn = c;
    setupConnection();
  });

  peer.on('error', (err) => {
    console.error(err);
    log('Помилка з\'єднання: ' + err.type);
  });
}

function joinRoom(code) {
  code = code.trim().toLowerCase();
  if (!code) return;
  isHost = false;
  peer = new Peer();

  peer.on('open', () => {
    conn = peer.connect(ROOM_PREFIX + code, { reliable: true });
    conn.on('open', () => setupConnection());
    conn.on('error', (err) => {
      el('joinError').textContent = 'Не вдалося підключитись. Перевірте код.';
      el('joinError').classList.remove('hidden');
    });
  });

  peer.on('error', (err) => {
    console.error(err);
    el('joinError').textContent = 'Не вдалося підключитись. Перевірте код.';
    el('joinError').classList.remove('hidden');
  });
}

function setupConnection() {
  setStatus('Підключено', 'status-connected');
  conn.on('data', handleMessage);
  conn.on('close', () => {
    setStatus('Суперник відключився', 'status-lobby');
    log('З\'єднання втрачено.');
  });
  showScreen('placement');
  renderShipList();
  renderPlacementBoard();
}

function send(msg) {
  if (conn && conn.open) conn.send(msg);
}

// ---------- Placement ----------

function renderShipList() {
  const listEl = el('shipList');
  listEl.innerHTML = '';
  SHIPS.forEach((ship, i) => {
    const placed = i < currentShipIdx;
    const active = i === currentShipIdx;
    const div = document.createElement('div');
    div.className = 'ship-item' + (active ? ' active' : '') + (placed ? ' placed' : '');
    div.textContent = `${ship.name} (${ship.len})`;
    listEl.appendChild(div);
  });
}

function renderPlacementBoard() {
  const board = el('placementBoard');
  board.innerHTML = '';
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      if (myGrid[y][x]) cell.classList.add('ship');
      cell.dataset.x = x;
      cell.dataset.y = y;
      cell.addEventListener('mouseenter', () => previewShip(x, y));
      cell.addEventListener('mouseleave', clearPreview);
      cell.addEventListener('click', () => attemptPlace(x, y));
      board.appendChild(cell);
    }
  }
}

function shipCellsFor(x, y, len, orient) {
  const cells = [];
  for (let i = 0; i < len; i++) {
    cells.push(orient === 'H' ? [x + i, y] : [x, y + i]);
  }
  return cells;
}

function canPlace(cells) {
  return cells.every(([cx, cy]) =>
    cx >= 0 && cx < SIZE && cy >= 0 && cy < SIZE && !myGrid[cy][cx]
  );
}

function previewShip(x, y) {
  if (currentShipIdx >= SHIPS.length) return;
  const ship = SHIPS[currentShipIdx];
  const cells = shipCellsFor(x, y, ship.len, orientation);
  const ok = canPlace(cells);
  cells.forEach(([cx, cy]) => {
    if (cx < 0 || cx >= SIZE || cy < 0 || cy >= SIZE) return;
    const cellEl = boardCellEl('placementBoard', cx, cy);
    cellEl.classList.add(ok ? 'preview-ok' : 'preview-bad');
  });
}

function clearPreview() {
  document.querySelectorAll('#placementBoard .cell').forEach((c) => {
    c.classList.remove('preview-ok', 'preview-bad');
  });
}

function boardCellEl(boardId, x, y) {
  return document.querySelector(`#${boardId} .cell[data-x="${x}"][data-y="${y}"]`);
}

function attemptPlace(x, y) {
  if (currentShipIdx >= SHIPS.length) return;
  const ship = SHIPS[currentShipIdx];
  const cells = shipCellsFor(x, y, ship.len, orientation);
  if (!canPlace(cells)) return;

  cells.forEach(([cx, cy]) => { myGrid[cy][cx] = ship.id; });
  myShips.push({ id: ship.id, name: ship.name, len: ship.len, cells, hits: 0 });
  currentShipIdx++;

  clearPreview();
  renderShipList();
  renderPlacementBoard();
  updateReadyButton();

  if (currentShipIdx >= SHIPS.length) {
    el('placementStatus').textContent = 'Всі кораблі розставлено. Натисніть "Готово".';
  }
}

function randomizePlacement() {
  resetPlacement();
  SHIPS.forEach((ship) => {
    let placed = false;
    let attempts = 0;
    while (!placed && attempts < 500) {
      attempts++;
      const orient = Math.random() < 0.5 ? 'H' : 'V';
      const x = Math.floor(Math.random() * SIZE);
      const y = Math.floor(Math.random() * SIZE);
      const cells = shipCellsFor(x, y, ship.len, orient);
      if (canPlace(cells)) {
        cells.forEach(([cx, cy]) => { myGrid[cy][cx] = ship.id; });
        myShips.push({ id: ship.id, name: ship.name, len: ship.len, cells, hits: 0 });
        currentShipIdx++;
        placed = true;
      }
    }
  });
  renderShipList();
  renderPlacementBoard();
  updateReadyButton();
  el('placementStatus').textContent = 'Кораблі розставлено випадково. Натисніть "Готово".';
}

function resetPlacement() {
  myGrid = createEmptyGrid();
  myShips = [];
  currentShipIdx = 0;
  el('placementStatus').textContent = '';
  renderShipList();
  renderPlacementBoard();
  updateReadyButton();
}

function updateReadyButton() {
  el('btnReady').disabled = currentShipIdx < SHIPS.length;
}

// ---------- Battle ----------

function startBattleIfBothReady() {
  if (localReady && remoteReady) {
    gameOver = false;
    turn = isHost ? 'me' : 'them';
    showScreen('battle');
    renderMyBoard();
    renderEnemyBoard();
    updateTurnIndicator();
  }
}

function renderMyBoard() {
  const board = el('myBoard');
  board.innerHTML = '';
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      if (myGrid[y][x]) cell.classList.add('ship');
      const shot = shotsAgainstMe[y][x];
      if (shot === 'hit') cell.classList.add('hit');
      if (shot === 'miss') cell.classList.add('miss');
      if (shot === 'sunk') cell.classList.add('sunk');
      board.appendChild(cell);
    }
  }
}

function renderEnemyBoard() {
  const board = el('enemyBoard');
  board.innerHTML = '';
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.dataset.x = x;
      cell.dataset.y = y;
      const known = enemyKnowledge[y][x];
      if (known) {
        cell.classList.add(known, 'disabled');
      } else {
        cell.addEventListener('click', () => fireAt(x, y));
      }
      board.appendChild(cell);
    }
  }
}

function updateTurnIndicator() {
  const indicator = el('turnIndicator');
  if (gameOver) return;
  if (turn === 'me') {
    indicator.textContent = 'Ваш хід — стріляйте по полю супротивника';
    indicator.className = 'turn-indicator my-turn';
  } else {
    indicator.textContent = 'Хід супротивника…';
    indicator.className = 'turn-indicator their-turn';
  }
}

function fireAt(x, y) {
  if (gameOver || turn !== 'me' || enemyKnowledge[y][x]) return;
  send({ type: 'fire', x, y });
  turn = 'them';
  updateTurnIndicator();
  renderEnemyBoard();
}

function applyIncomingFire(x, y) {
  const shipId = myGrid[y][x];
  let hitResult = 'miss';
  let sunk = false;
  let sunkCells = null;
  let shipName = null;

  if (shipId) {
    hitResult = 'hit';
    shotsAgainstMe[y][x] = 'hit';
    const ship = myShips.find((s) => s.id === shipId);
    ship.hits++;
    if (ship.hits >= ship.len) {
      sunk = true;
      shipName = ship.name;
      sunkCells = ship.cells;
      sunkCells.forEach(([cx, cy]) => { shotsAgainstMe[cy][cx] = 'sunk'; });
    }
  } else {
    shotsAgainstMe[y][x] = 'miss';
  }

  const allSunk = myShips.every((s) => s.hits >= s.len);
  if (allSunk) gameOver = true;

  send({
    type: 'result',
    x, y,
    hit: hitResult === 'hit',
    sunk,
    shipName,
    sunkCells,
    gameOver: allSunk,
  });

  renderMyBoard();

  if (allSunk) {
    endGame(false);
  } else {
    turn = 'me';
    updateTurnIndicator();
  }
}

function applyIncomingResult(msg) {
  if (msg.sunk && msg.sunkCells) {
    msg.sunkCells.forEach(([cx, cy]) => { enemyKnowledge[cy][cx] = 'sunk'; });
  } else {
    enemyKnowledge[msg.y][msg.x] = msg.hit ? 'hit' : 'miss';
  }
  renderEnemyBoard();

  if (msg.gameOver) {
    endGame(true);
  } else {
    updateTurnIndicator();
  }
}

function endGame(won) {
  gameOver = true;
  showScreen('gameover');
  el('gameOverTitle').textContent = won ? '🎉 Перемога!' : '💥 Поразка';
  el('gameOverText').textContent = won
    ? 'Ви потопили весь флот супротивника.'
    : 'Ваш флот потоплено.';
}

// ---------- Messages ----------

function handleMessage(msg) {
  switch (msg.type) {
    case 'ready':
      remoteReady = true;
      startBattleIfBothReady();
      break;
    case 'fire':
      applyIncomingFire(msg.x, msg.y);
      break;
    case 'result':
      applyIncomingResult(msg);
      break;
  }
}

// ---------- Wiring ----------

el('btnCreate').addEventListener('click', createRoom);

el('btnJoin').addEventListener('click', () => {
  el('joinError').classList.add('hidden');
  joinRoom(el('roomCodeInput').value);
});

el('btnCopyLink').addEventListener('click', async () => {
  const input = el('roomLink');
  input.select();
  try {
    await navigator.clipboard.writeText(input.value);
    log('Посилання скопійовано.');
  } catch {
    document.execCommand('copy');
  }
});

el('btnRotate').addEventListener('click', () => {
  orientation = orientation === 'H' ? 'V' : 'H';
  el('btnRotate').textContent = `Обертати (${orientation === 'H' ? 'горизонтально' : 'вертикально'})`;
});

el('btnRandomize').addEventListener('click', randomizePlacement);
el('btnResetPlacement').addEventListener('click', resetPlacement);

el('btnReady').addEventListener('click', () => {
  localReady = true;
  el('btnReady').disabled = true;
  el('placementStatus').textContent = 'Очікування готовності суперника…';
  send({ type: 'ready' });
  startBattleIfBothReady();
});

// Prefill room code from URL (?room=xxxxxx)
const params = new URLSearchParams(location.search);
const prefillRoom = params.get('room');
if (prefillRoom) {
  el('roomCodeInput').value = prefillRoom;
}
