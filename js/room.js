// Shared game state as a pure reducer. Every device replays the same list of events in the same
// order, so everyone ends up with the same lobby and board without any host. Invalid events (for
// example two people grabbing the same seat at once) are simply ignored.
import { newGame, applyMove, resign, botMove, PLAYERS } from './engine.js?v=5';

export const COLORS = [
  { name: 'Teal', hex: '#17b3a3' },
  { name: 'Coral', hex: '#f2705e' },
  { name: 'Amber', hex: '#f0b429' },
  { name: 'Violet', hex: '#8b6cf0' },
];

export const BOT = 'bot';

export function emptyRoom(mode) {
  return {
    mode, // 'online' or 'local'
    phase: 'lobby',
    seats: Array.from({ length: PLAYERS }, () => ({ owner: null })),
    clients: {},
    game: null,
    round: 0,
  };
}

// Small seeded random generator, so every device makes the same computer moves.
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function runBots(s) {
  while (s.phase === 'playing' && s.seats[s.game.current].owner === BOT) {
    const g = s.game, p = g.current;
    const m = botMove(g, p, seeded(s.round * 7919 + g.history.length));
    if (m) applyMove(g, p, m.piece, m.orient, m.r, m.c);
    else resign(g, p);
    if (g.over) s.phase = 'over';
  }
}

// Applies one event in place. Returns null, or a reason the event was ignored.
export function reduce(s, ev) {
  if (!ev || typeof ev !== 'object' || typeof ev.from !== 'string') return 'Bad event';
  const id = ev.from.slice(0, 40);
  const seat = Number.isInteger(ev.seat) ? s.seats[ev.seat] : undefined;
  const lobby = s.phase === 'lobby';
  let err = null;
  switch (ev.type) {
    case 'hello': {
      const name = String(ev.name || '').trim().slice(0, 20) || 'Player';
      s.clients[id] = { name, connected: true };
      break;
    }
    case 'sit':
      if (!lobby || !seat) return 'You can only change seats between games';
      if (seat.owner && seat.owner !== BOT && seat.owner !== id) return 'That seat is taken';
      seat.owner = id;
      break;
    case 'stand':
      if (!lobby || !seat) return 'You can only change seats between games';
      seat.owner = null;
      break;
    case 'bot':
      if (!lobby || !seat) return 'You can only change seats between games';
      if (seat.owner && seat.owner !== BOT) return 'Someone is sitting there';
      seat.owner = seat.owner === BOT ? null : BOT;
      break;
    case 'kick':
      // Hand a colour to the computer or to someone else, e.g. when a friend has to leave.
      if (!seat) return 'Bad seat';
      seat.owner = ev.to === BOT || !s.clients[ev.to] ? BOT : ev.to;
      break;
    case 'start':
      if (s.phase === 'playing') return 'A game is already running';
      if (s.seats.some(x => !x.owner)) return 'Fill every seat with a player or the computer first';
      if (s.seats.every(x => x.owner === BOT)) return 'At least one seat needs a person';
      s.game = newGame();
      s.phase = 'playing';
      s.round++;
      break;
    case 'lobby':
      s.phase = 'lobby';
      s.game = null;
      break;
    case 'move':
      if (s.phase !== 'playing' || !seat) return 'No game is running';
      if (seat.owner !== id) return 'That is not your colour';
      if (ev.n !== s.game.history.length) return 'The board changed, try again';
      err = applyMove(s.game, ev.seat, ev.piece, ev.orient, ev.r, ev.c);
      if (err) return err;
      if (s.game.over) s.phase = 'over';
      break;
    case 'resign':
      if (s.phase !== 'playing' || !seat || seat.owner !== id) return 'That is not your colour';
      err = resign(s.game, ev.seat);
      if (err) return err;
      if (s.game.over) s.phase = 'over';
      break;
    default:
      return 'Unknown event';
  }
  runBots(s);
  return null;
}
