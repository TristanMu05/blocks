// The room authority. It runs on the host's device (or alone for same-screen games), owns the
// lobby and game state, checks every action, and sends the full room to everyone after each change.
import { newGame, applyMove, resign, botMove, PLAYERS } from './engine.js';

export const COLORS = [
  { name: 'Teal', hex: '#17b3a3' },
  { name: 'Coral', hex: '#f2705e' },
  { name: 'Amber', hex: '#f0b429' },
  { name: 'Violet', hex: '#8b6cf0' },
];

export const BOT = 'bot';

export class Room {
  // send(clientId, message) delivers to one client; onChange(room) is called after each change.
  constructor({ code, hostId, mode, send, onChange, botDelay = 700, saved }) {
    this.send = send;
    this.onChange = onChange || (() => {});
    this.botDelay = botDelay;
    this.botTimer = null;
    this.state = saved || {
      code,
      mode, // 'online' or 'local'
      hostId,
      phase: 'lobby',
      seats: Array.from({ length: PLAYERS }, () => ({ owner: null })),
      clients: {},
      game: null,
      round: 0,
    };
    // Nobody is connected right after a reload, except the host who is about to re-join.
    for (const c of Object.values(this.state.clients)) c.connected = false;
    this.scheduleBot();
  }

  get isHost() { return true; }

  broadcast() {
    for (const [id, c] of Object.entries(this.state.clients)) {
      if (c.connected) this.send(id, { type: 'room', room: this.state });
    }
    this.onChange(this.state);
    this.scheduleBot();
  }

  error(id, text) { this.send(id, { type: 'error', text }); }

  connect(id, name) {
    const c = this.state.clients[id];
    const clean = String(name || 'Player').trim().slice(0, 20) || 'Player';
    if (c) { c.connected = true; c.name = clean; }
    else this.state.clients[id] = { name: clean, connected: true };
    this.broadcast();
  }

  disconnect(id) {
    if (this.state.clients[id]) {
      this.state.clients[id].connected = false;
      this.broadcast();
    }
  }

  handle(id, msg) {
    const s = this.state;
    const host = id === s.hostId;
    const seat = s.seats[msg.seat];
    switch (msg.type) {
      case 'hello': return this.connect(id, msg.name);
      case 'sit':
        if (s.phase !== 'lobby' || !seat) return;
        if (seat.owner && seat.owner !== BOT) return this.error(id, 'That seat is taken');
        if (seat.owner === BOT && !host) return this.error(id, 'Only the host can replace a computer player');
        seat.owner = id;
        return this.broadcast();
      case 'stand':
        if (s.phase !== 'lobby' || !seat) return;
        if (seat.owner !== id && !host) return;
        seat.owner = null;
        return this.broadcast();
      case 'bot':
        if (!host || s.phase !== 'lobby' || !seat) return;
        seat.owner = seat.owner === BOT ? null : BOT;
        return this.broadcast();
      case 'kick':
        // The host can hand a seat over, e.g. when a friend dropped and will not return.
        if (!host || !seat) return;
        seat.owner = msg.to === BOT ? BOT : msg.to && s.clients[msg.to] ? msg.to : null;
        if (s.phase !== 'lobby' && !seat.owner) seat.owner = BOT;
        return this.broadcast();
      case 'start':
        if (!host) return;
        if (s.seats.some(x => !x.owner)) return this.error(id, 'Fill every seat with a player or the computer first');
        if (s.seats.every(x => x.owner === BOT)) return this.error(id, 'At least one seat needs a person');
        s.game = newGame();
        s.phase = 'playing';
        s.round++;
        return this.broadcast();
      case 'lobby':
        if (!host) return;
        s.phase = 'lobby';
        s.game = null;
        return this.broadcast();
      case 'move': {
        if (s.phase !== 'playing' || !seat || seat.owner !== id) return this.error(id, 'That is not your colour');
        const err = applyMove(s.game, msg.seat, msg.piece, msg.orient, msg.r, msg.c);
        if (err) return this.error(id, err);
        if (s.game.over) s.phase = 'over';
        return this.broadcast();
      }
      case 'resign': {
        if (s.phase !== 'playing' || !seat || seat.owner !== id) return;
        const err = resign(s.game, msg.seat);
        if (err) return this.error(id, err);
        if (s.game.over) s.phase = 'over';
        return this.broadcast();
      }
    }
  }

  scheduleBot() {
    const s = this.state;
    if (this.botTimer || s.phase !== 'playing') return;
    if (s.seats[s.game.current].owner !== BOT) return;
    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      const g = s.game;
      if (s.phase !== 'playing' || s.seats[g.current].owner !== BOT) return;
      const p = g.current;
      const m = botMove(g, p);
      if (m) applyMove(g, p, m.piece, m.orient, m.r, m.c);
      else resign(g, p);
      if (g.over) s.phase = 'over';
      this.broadcast();
    }, this.botDelay);
  }
}
