// Pure game rules. State is plain JSON so it can be sent over the network as is.
import { PIECES } from './pieces.js?v=5';

export const SIZE = 20;
export const PLAYERS = 4;
// Players take turns clockwise starting from the top-left corner.
export const START_CORNERS = [[0, 0], [0, SIZE - 1], [SIZE - 1, SIZE - 1], [SIZE - 1, 0]];

export function newGame() {
  return {
    board: new Array(SIZE * SIZE).fill(-1),
    remaining: Array.from({ length: PLAYERS }, () => PIECES.map(p => p.index)),
    placedAny: new Array(PLAYERS).fill(false),
    out: new Array(PLAYERS).fill(false), // true once a player has no legal moves left
    lastPiece: new Array(PLAYERS).fill(null),
    current: 0,
    history: [],
    over: false,
  };
}

const inside = (r, c) => r >= 0 && r < SIZE && c >= 0 && c < SIZE;
const at = (s, r, c) => s.board[r * SIZE + c];

export function cellsFor(pieceIndex, orient, r, c) {
  return PIECES[pieceIndex].orients[orient].map(([dr, dc]) => [r + dr, c + dc]);
}

// Returns null when the move is legal, otherwise a short reason.
export function checkMove(s, player, pieceIndex, orient, r, c) {
  if (s.over) return 'The game is over';
  if (s.current !== player) return 'Not your turn';
  if (!s.remaining[player].includes(pieceIndex)) return 'Piece already used';
  if (!(orient >= 0 && orient < 8)) return 'Bad orientation';
  return checkCells(s, player, cellsFor(pieceIndex, orient, r, c));
}

function checkCells(s, player, cells) {
  let corner = false;
  const [sr, sc] = START_CORNERS[player];
  for (const [r, c] of cells) {
    if (!inside(r, c)) return 'Off the board';
    if (at(s, r, c) !== -1) return 'Square is taken';
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (inside(r + dr, c + dc) && at(s, r + dr, c + dc) === player) return 'Your pieces cannot share an edge';
    }
    if (!s.placedAny[player]) {
      if (r === sr && c === sc) corner = true;
    } else {
      for (const [dr, dc] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        if (inside(r + dr, c + dc) && at(s, r + dr, c + dc) === player) corner = true;
      }
    }
  }
  if (!corner) return s.placedAny[player] ? 'Must touch one of your pieces at a corner' : 'First piece must cover your corner';
  return null;
}

// Empty squares where this player's next piece could touch at a corner.
export function anchors(s, player) {
  if (!s.placedAny[player]) {
    const [r, c] = START_CORNERS[player];
    return at(s, r, c) === -1 ? [[r, c]] : [];
  }
  const out = [];
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      if (at(s, r, c) !== -1) continue;
      let edge = false, diag = false;
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (inside(r + dr, c + dc) && at(s, r + dr, c + dc) === player) edge = true;
      }
      if (edge) continue;
      for (const [dr, dc] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        if (inside(r + dr, c + dc) && at(s, r + dr, c + dc) === player) diag = true;
      }
      if (diag) out.push([r, c]);
    }
  }
  return out;
}

// Calls fn(move) for every legal move; stops early if fn returns true.
export function forEachMove(s, player, fn, pieceFilter) {
  const anc = anchors(s, player);
  if (!anc.length) return;
  const seen = new Set();
  for (const pi of s.remaining[player]) {
    if (pieceFilter && !pieceFilter(pi)) continue;
    const piece = PIECES[pi];
    for (const o of piece.unique) {
      const shape = piece.orients[o];
      for (const [ar, ac] of anc) {
        for (const [dr, dc] of shape) {
          const r = ar - dr, c = ac - dc;
          const k = pi * 100000 + o * 10000 + (r + 10) * 100 + (c + 10);
          if (seen.has(k)) continue;
          seen.add(k);
          if (!checkCells(s, player, cellsFor(pi, o, r, c))) {
            if (fn({ piece: pi, orient: o, r, c })) return;
          }
        }
      }
    }
  }
}

export function hasMove(s, player, pieceFilter) {
  let found = false;
  forEachMove(s, player, () => (found = true), pieceFilter);
  return found;
}

// Moves to the next player who can still move; marks players out and ends the game as needed.
function advance(s) {
  for (let i = 1; i <= PLAYERS; i++) {
    const p = (s.current + i) % PLAYERS;
    if (s.out[p]) continue;
    if (!hasMove(s, p)) {
      s.out[p] = true;
      s.history.push({ player: p, out: true });
      continue;
    }
    s.current = p;
    return;
  }
  s.over = true;
}

// Applies a move in place. Returns null on success or a reason string.
export function applyMove(s, player, pieceIndex, orient, r, c) {
  const err = checkMove(s, player, pieceIndex, orient, r, c);
  if (err) return err;
  for (const [cr, cc] of cellsFor(pieceIndex, orient, r, c)) s.board[cr * SIZE + cc] = player;
  s.remaining[player] = s.remaining[player].filter(p => p !== pieceIndex);
  s.placedAny[player] = true;
  s.lastPiece[player] = pieceIndex;
  s.history.push({ player, piece: pieceIndex, orient, r, c });
  if (!s.remaining[player].length) {
    s.out[player] = true;
    s.history.push({ player, out: true, done: true });
  }
  advance(s);
  return null;
}

// A player may give up their remaining turns voluntarily.
export function resign(s, player) {
  if (s.over || s.current !== player) return 'Not your turn';
  s.out[player] = true;
  s.history.push({ player, out: true, resigned: true });
  advance(s);
  return null;
}

// Standard scoring: minus one per unplaced square; +15 for placing everything, +5 more if the
// single square went last.
export function scores(s) {
  return s.remaining.map((rem, p) => {
    if (!rem.length) return 15 + (s.lastPiece[p] === 0 ? 5 : 0);
    return -rem.reduce((sum, pi) => sum + PIECES[pi].size, 0);
  });
}

export function squaresPlaced(s) {
  const counts = new Array(PLAYERS).fill(0);
  for (const v of s.board) if (v >= 0) counts[v]++;
  return counts;
}

// A simple computer player: prefer big pieces, then moves that open new corners and block others.
export function botMove(s, player, rand = Math.random) {
  let best = null, bestScore = -Infinity;
  const maxSize = Math.max(...s.remaining[player].map(pi => PIECES[pi].size));
  for (let size = maxSize; size >= 1 && !best; size--) {
    forEachMove(s, player, m => {
      const cells = cellsFor(m.piece, m.orient, m.r, m.c);
      let score = size * 100 + rand() * 10;
      for (const [r, c] of cells) {
        // Reaching toward the centre early helps; touching opponents' corners blocks them.
        score -= (Math.abs(r - 9.5) + Math.abs(c - 9.5)) * 0.8;
        for (const [dr, dc] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const v = inside(r + dr, c + dc) ? at(s, r + dr, c + dc) : -2;
          if (v >= 0 && v !== player) score += 2;
        }
      }
      if (score > bestScore) { bestScore = score; best = m; }
    }, pi => PIECES[pi].size === size);
  }
  return best;
}
