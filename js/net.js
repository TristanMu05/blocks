// Peer-to-peer transport. The host's browser holds the room; friends connect to it directly over
// WebRTC. PeerJS's free public server is only used to introduce the browsers to each other.
const PREFIX = 'cornerclash-v1-';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function randomCode() {
  let s = '';
  for (let i = 0; i < 5; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return s;
}

export function normalizeCode(text) {
  return String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
}

function peerAvailable() {
  if (typeof window.Peer !== 'function') throw new Error('Online play could not load. Check your connection and reload.');
}

// Host: registers the room code and forwards guest messages to the room.
// handlers: { onOpen(code), onMessage(clientId, msg), onLeave(clientId), onStatus(text), onError(text) }
export function hostRoom(code, handlers) {
  peerAvailable();
  const conns = new Map(); // clientId -> DataConnection
  let peer, destroyed = false;

  function open(code) {
    peer = new window.Peer(PREFIX + code, { debug: 1 });
    peer.on('open', () => handlers.onOpen(code));
    peer.on('connection', conn => {
      let clientId = null;
      conn.on('data', msg => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'hello') {
          clientId = String(msg.clientId || '').slice(0, 40);
          if (!clientId) return;
          const old = conns.get(clientId);
          if (old && old !== conn) old.close();
          conns.set(clientId, conn);
        }
        if (clientId) handlers.onMessage(clientId, msg);
      });
      conn.on('close', () => {
        if (clientId && conns.get(clientId) === conn) {
          conns.delete(clientId);
          handlers.onLeave(clientId);
        }
      });
    });
    peer.on('disconnected', () => {
      // Lost the introduction server; existing games keep working, but new joins need it.
      if (!destroyed) setTimeout(() => !destroyed && peer.reconnect(), 2000);
    });
    peer.on('error', err => {
      if (err.type === 'unavailable-id') handlers.onError('That room code is busy. Try creating a new room.');
      else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') handlers.onStatus('Connection to the matchmaking server dropped, retrying...');
      else handlers.onStatus(err.message || String(err));
    });
  }
  open(code);

  return {
    send(clientId, msg) {
      const c = conns.get(clientId);
      if (c && c.open) c.send(msg);
    },
    destroy() { destroyed = true; peer && peer.destroy(); },
  };
}

// Guest: connects to a room by code and reconnects automatically if the link drops.
// handlers: { onMessage(msg), onStatus(text, ok), onFatal(text) }
export function joinRoom(code, clientId, name, handlers) {
  peerAvailable();
  let peer = null, conn = null, destroyed = false, retryTimer = null, everOpened = false, notFound = 0;

  function retry(delay = 2500) {
    if (destroyed || retryTimer) return;
    retryTimer = setTimeout(() => { retryTimer = null; connect(); }, delay);
  }

  function connect() {
    if (destroyed) return;
    if (!peer || peer.destroyed) {
      peer = new window.Peer({ debug: 1 });
      peer.on('open', connect);
      peer.on('disconnected', () => !destroyed && setTimeout(() => peer && !peer.destroyed && peer.reconnect(), 2000));
      peer.on('error', err => {
        if (err.type === 'peer-unavailable') {
          notFound++;
          if (!everOpened && notFound >= 2) return handlers.onFatal(`Room ${code} was not found. Check the code, and make sure the host still has the game open.`);
          handlers.onStatus('Host is not reachable yet, retrying...', false);
          retry(3000);
        } else {
          handlers.onStatus('Connection problem, retrying...', false);
          retry(3000);
        }
      });
      return;
    }
    if (!peer.open) return; // waits for 'open', which calls connect again
    handlers.onStatus('Connecting to the host...', false);
    conn = peer.connect(PREFIX + code, { reliable: true });
    conn.on('open', () => {
      everOpened = true;
      notFound = 0;
      handlers.onStatus('Connected', true);
      conn.send({ type: 'hello', clientId, name });
    });
    conn.on('data', msg => handlers.onMessage(msg));
    conn.on('close', () => {
      if (destroyed) return;
      handlers.onStatus('Lost the host, reconnecting...', false);
      retry();
    });
    conn.on('error', () => retry());
  }
  connect();

  return {
    send(msg) { if (conn && conn.open) conn.send(msg); },
    destroy() { destroyed = true; clearTimeout(retryTimer); peer && peer.destroy(); },
  };
}
