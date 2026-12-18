import { PIECES, rotateCW, rotateCCW, flipH } from './pieces.js?v=5';
import { SIZE, START_CORNERS, cellsFor, checkMove, scores } from './engine.js?v=5';
import { reduce, emptyRoom, COLORS, BOT } from './room.js?v=5';
import { connectGame, topicFor } from './net.js?v=5';

const $ = id => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const kid of kids) if (kid != null) e.append(kid);
  return e;
};

// ---------- identity and saved sessions ----------
// Kept in the browser so you get your seat back when you return. (Tests can override per tab.)
const myId = sessionStorage.getItem('cc-id') || localStorage.getItem('cc-id') || (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));
localStorage.setItem('cc-id', myId);
const LOCAL_SAVE = 'cc-local-save';
const ACTIVE = 'cc-active';

let myName = sessionStorage.getItem('cc-name') || localStorage.getItem('cc-name') || '';
let mode = null; // 'online' | 'local'
let room = null; // current shared state
let link = null; // online connection
let renderQueued = false;
let ui = { piece: null, orient: 0, preview: null, seat: null, dismissedRound: -1, lastTurnMine: false };

// ---------- helpers ----------
function toast(text, ms = 2600) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), ms);
}

function setStatus(text, ok) {
  const s = $('status');
  s.hidden = !text;
  s.textContent = text || '';
  s.className = 'status ' + (ok ? 'ok' : ok === false ? 'bad' : '');
}

function show(screen) {
  for (const id of ['home', 'lobby', 'game']) $(id).hidden = id !== screen;
}

function seatLabel(i) {
  const seat = room.seats[i];
  if (!seat.owner) return 'Open seat';
  if (seat.owner === BOT) return 'Computer';
  if (room.mode === 'local') return 'Player ' + (i + 1);
  const c = room.clients[seat.owner];
  const name = c ? c.name : 'Player';
  return seat.owner === myId ? name + ' (you)' : name;
}

const mySeats = () => (room ? room.seats.map((s, i) => (s.owner === myId ? i : -1)).filter(i => i >= 0) : []);
// Without a host, everyone can run the lobby.
const isHost = () => !!room;

function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; render(); });
}

// Checks an action against the current state first, so mistakes show up instantly.
function action(msg) {
  if (!room) return;
  const ev = { ...msg, from: myId };
  const trial = structuredClone(room);
  const err = reduce(trial, ev);
  if (err) return toast(err);
  if (mode === 'local') {
    room = trial;
    localStorage.setItem(LOCAL_SAVE, JSON.stringify({ state: room, savedAt: Date.now() }));
    render();
  } else if (link) {
    link.publish(ev).catch(e => toast(e.message));
  }
}

// ---------- starting and leaving ----------
function saveName() {
  myName = $('name').value.trim().slice(0, 20);
  localStorage.setItem('cc-name', myName);
  sessionStorage.setItem('cc-name', myName);
  return myName;
}

function startLocal(saved) {
  teardown();
  mode = 'local';
  sessionStorage.setItem(ACTIVE, 'local');
  room = saved || emptyRoom('local');
  if (!saved) room.seats.forEach(s => (s.owner = myId));
  render();
}

function startOnline() {
  teardown();
  mode = 'online';
  sessionStorage.setItem(ACTIVE, 'online');
  room = null;
  show('lobby');
  $('seats').innerHTML = '';
  $('lobby-hint').textContent = 'Loading the game...';
  $('btn-start').hidden = true;
  $('lobby-people').textContent = '';
  const state = emptyRoom('online');
  link = connectGame(topicFor(), {
    onEvent: ev => { reduce(state, ev); if (room) scheduleRender(); },
    onStatus: setStatus,
    onReady: () => {
      room = state;
      const me = state.clients[myId];
      if (!me || me.name !== (myName || 'Player')) action({ type: 'hello', name: myName || 'Player' });
      render();
    },
  });
}

function teardown() {
  if (link) link.close();
  link = null;
  room = null;
  setStatus('');
}

function leave() {
  sessionStorage.removeItem(ACTIVE);
  teardown();
  mode = null;
  $('menu').hidden = true;
  $('overlay').hidden = true;
  renderHome();
}

// ---------- home ----------
function renderHome() {
  show('home');
  document.title = 'Corner Clash';
  $('name').value = myName;
  $('btn-resume').hidden = !loadLocalSave();
}

function loadLocalSave() {
  try {
    const saved = JSON.parse(localStorage.getItem(LOCAL_SAVE));
    if (saved && Date.now() - saved.savedAt < 7 * 24 * 3600 * 1000 && saved.state.phase !== 'lobby') return saved;
  } catch { /* ignore */ }
  return null;
}

$('btn-online').onclick = () => {
  if (!saveName()) return toast('Enter your name first'), $('name').focus();
  startOnline();
};
$('name').addEventListener('keydown', e => e.key === 'Enter' && $('btn-online').click());
$('btn-local').onclick = () => { saveName(); startLocal(); };
$('btn-resume').onclick = () => { saveName(); const s = loadLocalSave(); if (s) startLocal(s.state); };

// ---------- lobby ----------
function renderLobby() {
  show('lobby');
  const local = room.mode === 'local';
  $('invite').hidden = local;
  $('lobby-hint').textContent = local
    ? 'Everyone shares this screen. Turn seats into computer players if you have fewer than four people.'
    : 'Tap a free colour to sit there. Fill empty seats with the computer, or sit in more than one yourself. Anyone can press Start.';
  const seats = $('seats');
  seats.innerHTML = '';
  room.seats.forEach((seat, i) => {
    const btns = el('div', { class: 'btns' });
    const mine = seat.owner === myId;
    if (!seat.owner) {
      btns.append(el('button', { class: 'small', onclick: () => action({ type: 'sit', seat: i }) }, local ? 'Person' : 'Sit here'));
      btns.append(el('button', { class: 'small', onclick: () => action({ type: 'bot', seat: i }) }, 'Computer'));
    } else if (seat.owner === BOT) {
      btns.append(el('button', { class: 'small', onclick: () => action({ type: 'sit', seat: i }) }, local ? 'Make it a person' : 'Sit here'));
      if (!local) btns.append(el('button', { class: 'small', onclick: () => action({ type: 'bot', seat: i }) }, 'Open it'));
    } else if (mine) {
      if (local) btns.append(el('button', { class: 'small', onclick: () => { action({ type: 'stand', seat: i }); action({ type: 'bot', seat: i }); } }, 'Make it a computer'));
      else btns.append(el('button', { class: 'small', onclick: () => action({ type: 'stand', seat: i }) }, 'Leave seat'));
    } else {
      btns.append(el('button', { class: 'small', onclick: () => confirm(`Remove ${seatLabel(i)} from ${COLORS[i].name}?`) && action({ type: 'stand', seat: i }) }, 'Remove'));
    }
    seats.append(el('div', { class: 'seat', style: `--seat:${COLORS[i].hex}` },
      el('div', { class: 'seat-name' }, COLORS[i].name),
      el('div', { class: 'who' + (seat.owner ? '' : ' off') }, seatLabel(i)),
      btns));
  });
  $('lobby-people').textContent = '';
  $('btn-start').hidden = false;
  const full = room.seats.every(s => s.owner);
  $('btn-start').disabled = !full;
  $('btn-start').textContent = full ? 'Start game' : 'Fill all four seats to start';
}

$('btn-start').onclick = () => action({ type: 'start' });
$('btn-leave').onclick = leave;
$('btn-copy').onclick = async () => {
  const url = location.origin + location.pathname + location.search;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'Corner Clash', text: 'Play Corner Clash with me', url });
    else { await navigator.clipboard.writeText(url); toast('Link copied'); }
  } catch { prompt('Copy this link', url); }
};

// ---------- game ----------
function activeSeat() {
  const mine = mySeats();
  const g = room.game;
  if (mine.includes(g.current) && !g.over) return g.current;
  if (mine.includes(ui.seat)) return ui.seat;
  return mine.length ? mine[0] : null;
}

const myTurn = () => room && room.phase === 'playing' && mySeats().includes(room.game.current);

function renderGame() {
  show('game');
  const g = room.game;
  const seat = activeSeat();
  if (seat !== ui.seat) { ui.seat = seat; ui.piece = null; ui.preview = null; }
  if (ui.piece != null && (seat == null || !g.remaining[seat].includes(ui.piece))) { ui.piece = null; ui.preview = null; }

  // Turn banner and turn alerts.
  const cur = g.current;
  const turn = $('turn');
  const mine = myTurn();
  if (g.over) {
    turn.style.setProperty('--turn', 'var(--line)');
    turn.innerHTML = '';
    turn.append('Game over', el('span', { class: 'sub' }, el('a', { href: '#', onclick: e => { e.preventDefault(); ui.dismissedRound = -1; render(); } }, 'Show results')));
  } else {
    turn.style.setProperty('--turn', COLORS[cur].hex);
    const who = room.mode === 'local' ? COLORS[cur].name : seatLabel(cur);
    const head = mine ? (room.mode === 'local' || mySeats().length > 1 ? `${COLORS[cur].name}, your move` : 'Your move') : `${who} is thinking...`;
    const sub = mine ? 'Pick a piece, rotate it, and place it touching your colour at a corner.' : `${COLORS[cur].name} to play`;
    turn.innerHTML = '';
    turn.append(head, el('span', { class: 'sub' }, sub));
  }
  if (mine && !ui.lastTurnMine && room.mode !== 'local') notifyTurn();
  ui.lastTurnMine = mine;
  document.title = mine && room.mode !== 'local' ? '● Your move - Corner Clash' : 'Corner Clash';

  // Scores.
  const sc = scores(g);
  const board = $('scoreboard');
  board.innerHTML = '';
  room.seats.forEach((s, i) => {
    const left = g.remaining[i].reduce((n, pi) => n + PIECES[pi].size, 0);
    const offline = s.owner && s.owner !== BOT && room.clients[s.owner] && !room.clients[s.owner].connected;
    board.append(el('div', { class: 'score' + (i === cur && !g.over ? ' current' : '') + (g.out[i] ? ' out' : ''), style: `--seat:${COLORS[i].hex}` },
      el('span', { class: 'pts' }, String(sc[i])),
      el('b', {}, COLORS[i].name), ' ', seatLabel(i) + (offline ? ' (offline)' : ''),
      el('div', { class: 'muted' }, g.out[i] ? (g.remaining[i].length ? 'Out of moves' : 'All pieces placed!') : `${g.remaining[i].length} pieces, ${left} squares left`)));
  });

  renderTray();
  renderLog();
  const canAct = mine && seat === cur;
  $('btn-resign').disabled = !canAct;
  ['btn-rot-l', 'btn-rot-r', 'btn-flip'].forEach(id => ($(id).disabled = ui.piece == null));
  updatePlaceButton();
  drawBoard();

  // Results overlay.
  $('overlay').hidden = !(g.over && ui.dismissedRound !== room.round);
  if (g.over) renderResults();
}

function renderTray() {
  const seat = ui.seat;
  const tray = $('tray');
  tray.innerHTML = '';
  if (seat == null) {
    $('tray-label').textContent = 'You are watching this game.';
    return;
  }
  const g = room.game;
  $('tray-label').textContent = `${COLORS[seat].name} pieces` + (myTurn() && seat === g.current ? '' : ' (not your turn yet, you can still plan)');
  PIECES.forEach(p => {
    const used = !g.remaining[seat].includes(p.index);
    const orient = p.index === ui.piece ? ui.orient : 0;
    const div = el('div', { class: 'piece' + (used ? ' used' : '') + (p.index === ui.piece ? ' sel' : ''), title: `${p.size} square${p.size > 1 ? 's' : ''}` });
    div.innerHTML = pieceSvg(p.orients[orient], COLORS[seat].hex);
    if (!used) div.onclick = () => selectPiece(p.index);
    tray.append(div);
  });
}

function pieceSvg(cells, color) {
  const h = Math.max(...cells.map(c => c[0])) + 1, w = Math.max(...cells.map(c => c[1])) + 1;
  const n = Math.max(h, w, 3);
  const ox = (n - w) / 2, oy = (n - h) / 2;
  const rects = cells.map(([r, c]) => `<rect x="${c + ox + 0.06}" y="${r + oy + 0.06}" width="0.88" height="0.88" rx="0.15" fill="${color}"/>`).join('');
  return `<svg viewBox="0 0 ${n} ${n}" xmlns="http://www.w3.org/2000/svg">${rects}</svg>`;
}

function selectPiece(i) {
  if (ui.piece === i) { ui.piece = null; ui.preview = null; }
  else { ui.piece = i; ui.orient = 0; }
  renderGame();
}

function renderLog() {
  const log = $('log');
  log.innerHTML = '';
  const items = room.game.history.slice(-60).reverse();
  for (const h of items) {
    const name = COLORS[h.player].name;
    let text;
    if (h.out) text = h.done ? `${name} placed every piece!` : h.resigned ? `${name} stopped playing` : `${name} has no moves left`;
    else text = `${name} placed a ${PIECES[h.piece].size}-square piece`;
    log.append(el('li', {}, text));
  }
}

function renderResults() {
  const g = room.game;
  const sc = scores(g);
  const order = [0, 1, 2, 3].sort((a, b) => sc[b] - sc[a]);
  const best = sc[order[0]];
  const winners = order.filter(i => sc[i] === best);
  $('over-title').textContent = winners.length > 1
    ? 'Tie between ' + winners.map(i => COLORS[i].name).join(' and ')
    : `${COLORS[winners[0]].name} wins!` + (room.mode === 'online' && room.seats[winners[0]].owner !== BOT ? ` (${seatLabel(winners[0]).replace(' (you)', '')})` : '');
  const list = $('results');
  list.innerHTML = '';
  for (const i of order) {
    list.append(el('li', { style: `color:${COLORS[i].hex}` }, el('span', { class: 'pts' }, String(sc[i])), `${COLORS[i].name}: ${seatLabel(i)}`));
  }
  $('btn-again').hidden = !isHost();
}

$('btn-again').onclick = () => action({ type: 'start' });
$('btn-view').onclick = () => { ui.dismissedRound = room.round; $('overlay').hidden = true; };

let audioCtx = null;
function notifyTurn() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), gn = audioCtx.createGain();
    o.frequency.value = 660;
    gn.gain.setValueAtTime(0.12, audioCtx.currentTime);
    gn.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.25);
    o.connect(gn).connect(audioCtx.destination);
    o.start();
    o.stop(audioCtx.currentTime + 0.25);
  } catch { /* sound is optional */ }
  if (navigator.vibrate) navigator.vibrate(80);
}

// ---------- board drawing and input ----------
const canvas = $('board');
const ctx = canvas.getContext('2d');
let cell = 24;

function sizeBoard() {
  const wrap = canvas.parentElement;
  const narrow = innerWidth <= 900;
  const availW = wrap.clientWidth || innerWidth - 24;
  const availH = narrow ? availW : innerHeight - 90;
  cell = Math.max(12, Math.floor(Math.min(availW, availH) / SIZE));
  const px = cell * SIZE;
  const dpr = devicePixelRatio || 1;
  canvas.style.width = canvas.style.height = px + 'px';
  canvas.width = canvas.height = Math.round(px * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function placement() {
  // Returns the top-left of the previewed piece, keeping the whole piece on the board.
  if (ui.piece == null || !ui.preview) return null;
  const shape = PIECES[ui.piece].orients[ui.orient];
  const h = Math.max(...shape.map(c => c[0])) + 1, w = Math.max(...shape.map(c => c[1])) + 1;
  let r = ui.preview.r - Math.floor((h - 1) / 2), c = ui.preview.c - Math.floor((w - 1) / 2);
  r = Math.min(Math.max(r, 0), SIZE - h);
  c = Math.min(Math.max(c, 0), SIZE - w);
  return { r, c };
}

function previewError() {
  const pl = placement();
  if (!pl) return 'Pick a piece';
  return checkMove(room.game, ui.seat, ui.piece, ui.orient, pl.r, pl.c);
}

function updatePlaceButton() {
  const btn = $('btn-place');
  btn.disabled = !(myTurn() && ui.seat === room.game.current && ui.preview && !previewError());
}

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const f = v => Math.max(0, Math.min(255, Math.round(v + amt * 255)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

function drawSquare(x, y, color, alpha = 1) {
  ctx.globalAlpha = alpha;
  const pad = Math.max(1, cell * 0.06);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect ? ctx.roundRect(x + pad, y + pad, cell - 2 * pad, cell - 2 * pad, cell * 0.18) : ctx.rect(x + pad, y + pad, cell - 2 * pad, cell - 2 * pad);
  ctx.fill();
  ctx.fillStyle = shade(color, 0.18);
  ctx.fillRect(x + cell * 0.22, y + cell * 0.18, cell * 0.56, cell * 0.12);
  ctx.globalAlpha = 1;
}

function drawBoard() {
  if (!room || !room.game) return;
  const g = room.game;
  const px = cell * SIZE;
  ctx.fillStyle = '#0f1118';
  ctx.fillRect(0, 0, px, px);
  ctx.strokeStyle = '#232738';
  ctx.lineWidth = 1;
  for (let i = 0; i <= SIZE; i++) {
    ctx.beginPath(); ctx.moveTo(i * cell + 0.5, 0); ctx.lineTo(i * cell + 0.5, px); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * cell + 0.5); ctx.lineTo(px, i * cell + 0.5); ctx.stroke();
  }
  // Starting corners.
  START_CORNERS.forEach(([r, c], p) => {
    if (g.board[r * SIZE + c] !== -1) return;
    ctx.strokeStyle = COLORS[p].hex;
    ctx.lineWidth = 2;
    ctx.strokeRect(c * cell + 3, r * cell + 3, cell - 6, cell - 6);
  });
  // Placed squares.
  for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) {
    const v = g.board[r * SIZE + c];
    if (v >= 0) drawSquare(c * cell, r * cell, COLORS[v].hex);
  }
  // Outline the most recent move.
  const last = [...g.history].reverse().find(h => !h.out);
  if (last) {
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    for (const [r, c] of cellsFor(last.piece, last.orient, last.r, last.c)) ctx.strokeRect(c * cell + 2, r * cell + 2, cell - 4, cell - 4);
  }
  // Piece preview.
  const pl = placement();
  if (pl && ui.seat != null) {
    const err = previewError();
    const ok = !err || (err === 'Not your turn');
    for (const [r, c] of cellsFor(ui.piece, ui.orient, pl.r, pl.c)) {
      drawSquare(c * cell, r * cell, ok ? COLORS[ui.seat].hex : '#ff5d5d', ok && !err ? 0.75 : 0.45);
      if (err) {
        ctx.strokeStyle = ok ? '#ffffff88' : '#ff5d5d';
        ctx.lineWidth = 2;
        ctx.strokeRect(c * cell + 2, r * cell + 2, cell - 4, cell - 4);
      }
    }
  }
}

function cellAt(e) {
  const rect = canvas.getBoundingClientRect();
  const c = Math.floor((e.clientX - rect.left) / (rect.width / SIZE));
  const r = Math.floor((e.clientY - rect.top) / (rect.height / SIZE));
  return { r: Math.max(0, Math.min(SIZE - 1, r)), c: Math.max(0, Math.min(SIZE - 1, c)) };
}

function refreshPreview() { updatePlaceButton(); drawBoard(); }

function place() {
  if (ui.piece == null || !ui.preview) return;
  const err = previewError();
  if (err) return toast(err);
  const pl = placement();
  action({ type: 'move', seat: ui.seat, piece: ui.piece, orient: ui.orient, r: pl.r, c: pl.c, n: room.game.history.length });
}

let drag = null;
canvas.addEventListener('contextmenu', e => e.preventDefault());
// Mouse wheel rotates the selected piece (throttled, since trackpads send bursts of events).
let lastWheel = 0;
canvas.addEventListener('wheel', e => {
  if (ui.piece == null) return; // nothing selected: let the page scroll
  e.preventDefault();
  const now = performance.now();
  if (now - lastWheel < 120 || Math.abs(e.deltaY) < 1) return;
  lastWheel = now;
  rotate(e.deltaY > 0 ? 1 : -1);
}, { passive: false });
canvas.addEventListener('pointerdown', e => {
  if (!room || !room.game || ui.piece == null) return;
  const at = cellAt(e);
  if (e.pointerType === 'mouse') {
    if (e.button === 2) { flip(); return; }
    if (e.button !== 0) return;
    ui.preview = at;
    if (previewError()) { toast(previewError()); refreshPreview(); }
    else place();
    return;
  }
  // Touch and pen: first tap drops the piece, dragging nudges it without hiding it under the finger.
  try { canvas.setPointerCapture(e.pointerId); } catch { /* not critical */ }
  drag = { id: e.pointerId, start: at, from: ui.preview ? { ...ui.preview } : at, moved: false };
  if (!ui.preview) ui.preview = at;
  refreshPreview();
});
canvas.addEventListener('pointermove', e => {
  if (!room || !room.game || ui.piece == null) return;
  if (e.pointerType === 'mouse') {
    const at = cellAt(e);
    if (!ui.preview || ui.preview.r !== at.r || ui.preview.c !== at.c) { ui.preview = at; refreshPreview(); }
  } else if (drag && drag.id === e.pointerId) {
    const at = cellAt(e);
    const r = Math.max(0, Math.min(SIZE - 1, drag.from.r + at.r - drag.start.r));
    const c = Math.max(0, Math.min(SIZE - 1, drag.from.c + at.c - drag.start.c));
    if (at.r !== drag.start.r || at.c !== drag.start.c) drag.moved = true;
    if (ui.preview.r !== r || ui.preview.c !== c) { ui.preview = { r, c }; refreshPreview(); }
  }
});
const endDrag = e => {
  if (!drag || drag.id !== e.pointerId) return;
  // A tap without dragging moves the piece to the tapped square.
  if (!drag.moved && e.type === 'pointerup') { ui.preview = drag.start; refreshPreview(); }
  drag = null;
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

function rotate(dir) {
  if (ui.piece == null) return;
  ui.orient = dir > 0 ? rotateCW(ui.orient) : rotateCCW(ui.orient);
  renderTray(); refreshPreview();
}
function flip() {
  if (ui.piece == null) return;
  ui.orient = flipH(ui.orient);
  renderTray(); refreshPreview();
}
$('btn-rot-l').onclick = () => rotate(-1);
$('btn-rot-r').onclick = () => rotate(1);
$('btn-flip').onclick = flip;
$('btn-place').onclick = place;
$('btn-resign').onclick = () => {
  if (confirm('Stop playing this colour? You will pass for the rest of the game, and your unplaced squares count against you.')) action({ type: 'resign', seat: ui.seat });
};

document.addEventListener('keydown', e => {
  if ($('game').hidden || e.target.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if (k === 'r') rotate(e.shiftKey ? -1 : 1);
  else if (k === 'e') rotate(-1);
  else if (k === 'f') flip();
  else if (k === 'escape') { ui.piece = null; ui.preview = null; renderGame(); }
  else if (k === 'enter') place();
});

// ---------- menu ----------
$('btn-menu').onclick = () => {
  const host = isHost();
  $('menu-host').hidden = !host;
  if (host) {
    const box = $('menu-seats');
    box.innerHTML = '';
    room.seats.forEach((s, i) => {
      const sel = el('select', { onchange: e => action({ type: 'kick', seat: i, to: e.target.value }) });
      const opts = [[BOT, 'Computer'], ...Object.entries(room.clients).map(([id, c]) => [id, c.name + (c.connected ? '' : ' (offline)')])];
      if (room.mode === 'local') opts.splice(1, opts.length - 1, [myId, 'Person']);
      for (const [v, label] of opts) {
        const o = el('option', { value: v }, label);
        if (v === s.owner) o.selected = true;
        sel.append(o);
      }
      box.append(el('div', { class: 'menu-seat' }, el('b', { style: `color:${COLORS[i].hex}` }, COLORS[i].name), sel));
    });
  }
  $('menu').hidden = false;
};
$('btn-close-menu').onclick = () => ($('menu').hidden = true);
$('btn-to-lobby').onclick = () => { if (!confirm('End this game for everyone and go back to choosing seats?')) return; $('menu').hidden = true; action({ type: 'lobby' }); };
$('btn-quit').onclick = () => {
  leave();
};

// ---------- main render ----------
function render() {
  if (!room) return;
  if (room.phase === 'lobby') {
    $('overlay').hidden = true;
    renderLobby();
  } else {
    renderGame();
  }
}

addEventListener('resize', () => { sizeBoard(); drawBoard(); });

// ---------- boot ----------
function boot() {
  sizeBoard();
  // A reload of the same tab goes back to what it was doing.
  const active = sessionStorage.getItem(ACTIVE);
  if (active === 'online' && myName) return startOnline();
  if (active === 'local') { const saved = loadLocalSave(); if (saved) return startLocal(saved.state); }
  renderHome();
}

// Re-size once the game screen is visible, since the board's container has no width while hidden.
new ResizeObserver(() => { sizeBoard(); drawBoard(); }).observe(canvas.parentElement);
// Read-only hook for automated tests and debugging in the console.
window.cornerClash = { get room() { return room; }, get ui() { return ui; } };
boot();
