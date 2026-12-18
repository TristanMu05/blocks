// Online transport. The host's browser holds the room. Friends first try to connect straight to it
// over WebRTC (PeerJS; its free public server only introduces the browsers). When a network blocks
// that direct link, they fall back to a relay: free public MQTT brokers over secure WebSockets,
// which work almost anywhere a normal website does.
const PREFIX = 'cornerclash-v1-';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const P2P_TIMEOUT = 7000; // how long a guest waits for the direct link before using the relay

// The host listens on all of these; a guest uses the first one that answers.
const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
];
const topicHost = code => `cornerclash/v1/${code}/host`;
const topicClient = (code, id) => `cornerclash/v1/${code}/c/${id}`;

export function randomCode() {
  let s = '';
  for (let i = 0; i < 5; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return s;
}

export function normalizeCode(text) {
  return String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
}

const PEER_OPTIONS = {
  debug: 1,
  config: {
    iceServers: [
      { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun2.l.google.com:19302'] },
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' },
    ],
    sdpSemantics: 'unified-plan',
  },
};

const hasPeer = () => typeof window.Peer === 'function';

let mqttPromise = null;
function loadMqtt() {
  if (window.__ccMqtt) return Promise.resolve(window.__ccMqtt); // test hook
  mqttPromise = mqttPromise || import('../vendor/mqtt.esm.js').then(m => m.default || m);
  return mqttPromise;
}

function mqttConnect(mqtt, url) {
  return mqtt.connect(url, {
    clientId: 'cc_' + Math.random().toString(36).slice(2, 12),
    clean: true,
    keepalive: 30,
    reconnectPeriod: 4000,
    connectTimeout: 8000,
  });
}

const parse = buf => { try { return JSON.parse(typeof buf === 'string' ? buf : new TextDecoder().decode(buf)); } catch { return null; } };

// ---------------------------------------------------------------------------------------------
// Host: accepts guests over WebRTC and over every relay broker.
// handlers: { onOpen(code), onMessage(clientId, msg), onLeave(clientId), onStatus(text), onError(text) }
export function hostRoom(code, handlers) {
  const routes = new Map(); // clientId -> { kind: 'p2p', conn } | { kind: 'relay', client }
  const lastSeen = new Map(); // relay clientId -> time of last message
  const relays = [];
  let peer = null, destroyed = false, idRetries = 0, opened = false;

  const markOpen = () => { if (!opened) { opened = true; handlers.onOpen(code); } };

  function deliver(id, msg, route) {
    if (msg.type === 'hello') {
      const old = routes.get(id);
      if (old && old.kind === 'p2p' && old.conn !== route.conn) old.conn.close();
      routes.set(id, route);
    }
    const cur = routes.get(id);
    if (!cur) return;
    if (route.kind === 'p2p' ? cur.conn !== route.conn : cur.client !== route.client) return;
    if (msg.type !== 'ping') handlers.onMessage(id, msg);
  }

  function leave(id) {
    routes.delete(id);
    lastSeen.delete(id);
    handlers.onLeave(id);
  }

  // Direct WebRTC.
  function openPeer() {
    if (!hasPeer()) return;
    peer = new window.Peer(PREFIX + code, PEER_OPTIONS);
    peer.on('open', () => { idRetries = 0; markOpen(); });
    peer.on('connection', conn => {
      let clientId = null;
      conn.on('data', msg => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'hello') clientId = String(msg.clientId || '').slice(0, 40) || null;
        if (clientId) deliver(clientId, msg, { kind: 'p2p', conn });
      });
      conn.on('close', () => {
        const cur = clientId && routes.get(clientId);
        if (cur && cur.kind === 'p2p' && cur.conn === conn) leave(clientId);
      });
    });
    peer.on('disconnected', () => {
      if (!destroyed) setTimeout(() => !destroyed && !peer.destroyed && peer.reconnect(), 2000);
    });
    peer.on('error', err => {
      if (err.type === 'unavailable-id') {
        // After a reload the server can hold the old registration for up to a minute.
        if (++idRetries <= 20 && !destroyed) {
          peer.destroy();
          setTimeout(() => !destroyed && openPeer(), 3000);
        }
      }
    });
  }

  // Relays.
  async function openRelays() {
    let mqtt;
    try { mqtt = await loadMqtt(); } catch { return; }
    if (destroyed) return;
    for (const url of BROKERS) {
      const client = mqttConnect(mqtt, url);
      relays.push(client);
      client.on('connect', () => { client.subscribe(topicHost(code), { qos: 1 }); markOpen(); });
      client.on('message', (topic, payload) => {
        const m = parse(payload);
        if (!m || typeof m !== 'object' || !m.from || !m.msg || typeof m.msg !== 'object') return;
        const id = String(m.from).slice(0, 40);
        lastSeen.set(id, Date.now());
        if (m.msg.type === 'hello') m.msg.clientId = id;
        else if (!routes.has(id)) {
          // A guest we don't know yet (e.g. this tab just reloaded): ask it to introduce itself.
          client.publish(topicClient(code, id), JSON.stringify({ type: 'hello?' }), { qos: 1 });
          return;
        }
        deliver(id, m.msg, { kind: 'relay', client });
      });
      client.on('error', () => {});
    }
  }

  // Relay guests have no "closed" event, so use heartbeats both ways.
  const beat = setInterval(() => {
    const now = Date.now();
    for (const [id, r] of routes) {
      if (r.kind !== 'relay') continue;
      if (now - (lastSeen.get(id) || 0) > 20000) leave(id);
      else send(id, { type: 'ping' });
    }
  }, 5000);

  function send(id, msg) {
    const r = routes.get(id);
    if (!r) return;
    if (r.kind === 'p2p') { if (r.conn.open) r.conn.send(msg); }
    else if (r.client.connected) r.client.publish(topicClient(code, id), JSON.stringify(msg), { qos: 1 });
  }

  openPeer();
  openRelays();
  setTimeout(() => { if (!opened && !destroyed) handlers.onStatus('Still opening the room. Check your internet connection.'); }, 12000);

  return {
    send,
    destroy() {
      destroyed = true;
      clearInterval(beat);
      if (peer) peer.destroy();
      relays.forEach(c => c.end(true));
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Guest: tries the direct link, falls back to the relay, and reconnects if the link drops.
// handlers: { onMessage(msg), onStatus(text, ok), onFatal(text) }
export function joinRoom(code, clientId, name, handlers) {
  let destroyed = false;
  let mode = 'p2p'; // 'p2p' until the direct link fails once, then 'relay' for good
  let everConnected = false;

  // ----- direct -----
  let peer = null, conn = null, retryTimer = null, openTimer = null;

  function retryP2P(delay = 2500) {
    if (destroyed || mode !== 'p2p' || retryTimer) return;
    retryTimer = setTimeout(() => { retryTimer = null; connectP2P(); }, delay);
  }

  function connectP2P() {
    if (destroyed || mode !== 'p2p') return;
    if (!hasPeer()) return switchToRelay();
    if (!peer || peer.destroyed) {
      peer = new window.Peer(PEER_OPTIONS);
      peer.on('open', connectP2P);
      peer.on('disconnected', () => !destroyed && setTimeout(() => peer && !peer.destroyed && peer.reconnect(), 2000));
      peer.on('error', err => {
        // The room may still be reachable over the relay (e.g. the introduction server is down).
        if (!everConnected) return switchToRelay();
        handlers.onStatus('Connection problem, retrying...', false);
        retryP2P(3000);
      });
      // If the introduction server itself cannot be reached, don't wait long.
      openTimer = setTimeout(() => { if (!everConnected && mode === 'p2p') switchToRelay(); }, P2P_TIMEOUT + 3000);
      return;
    }
    if (!peer.open) return; // waits for 'open', which calls connectP2P again
    handlers.onStatus('Connecting to the host...', false);
    const attempt = conn = peer.connect(PREFIX + code, { reliable: true });
    clearTimeout(openTimer);
    openTimer = setTimeout(() => {
      if (destroyed || conn !== attempt || attempt.open) return;
      if (!everConnected) return switchToRelay();
      try { attempt.close(); } catch { /* ignore */ }
      retryP2P(500);
    }, P2P_TIMEOUT);
    attempt.on('open', () => {
      if (conn !== attempt || mode !== 'p2p') return;
      clearTimeout(openTimer);
      everConnected = true;
      handlers.onStatus('Connected', true);
      attempt.send({ type: 'hello', clientId, name });
    });
    attempt.on('data', msg => { if (conn === attempt) handlers.onMessage(msg); });
    attempt.on('close', () => {
      if (destroyed || conn !== attempt || mode !== 'p2p') return;
      handlers.onStatus('Lost the host, reconnecting...', false);
      retryP2P();
    });
    attempt.on('error', () => retryP2P());
  }

  // ----- relay -----
  let client = null, brokerIndex = 0, lastHeard = 0, relayLive = false, pingTimer = null, answerTimer = null, tried = 0;

  function switchToRelay() {
    if (destroyed || mode === 'relay') return;
    mode = 'relay';
    clearTimeout(openTimer);
    clearTimeout(retryTimer);
    if (peer) { peer.destroy(); peer = null; }
    handlers.onStatus('Connecting through the relay...', false);
    connectRelay();
  }

  async function connectRelay() {
    let mqtt;
    try { mqtt = await loadMqtt(); } catch {
      return handlers.onFatal('Online play could not load. Check your connection and reload.');
    }
    if (destroyed) return;
    if (client) client.end(true);
    relayLive = false;
    const url = BROKERS[brokerIndex % BROKERS.length];
    const c = client = mqttConnect(mqtt, url);
    const hello = () => c.publish(topicHost(code), JSON.stringify({ from: clientId, msg: { type: 'hello', clientId, name } }), { qos: 1 });
    c.on('connect', () => {
      c.subscribe(topicClient(code, clientId), { qos: 1 }, () => hello());
    });
    c.on('message', (topic, payload) => {
      if (c !== client) return;
      const msg = parse(payload);
      if (!msg || typeof msg !== 'object') return;
      lastHeard = Date.now();
      if (!relayLive) {
        relayLive = true;
        everConnected = true;
        tried = 0;
        clearTimeout(answerTimer);
        handlers.onStatus('Connected (relay)', true);
      }
      if (msg.type === 'hello?') return hello();
      if (msg.type !== 'ping') handlers.onMessage(msg);
    });
    c.on('error', () => {});
    // No answer from the host on this broker: try the next one.
    clearTimeout(answerTimer);
    answerTimer = setTimeout(() => {
      if (destroyed || c !== client || relayLive) return;
      tried++;
      if (!everConnected && tried >= BROKERS.length * 2) {
        return handlers.onFatal(`Room ${code} was not found. Check the code, and make sure the host still has the game open.`);
      }
      handlers.onStatus('Looking for the host...', false);
      brokerIndex++;
      connectRelay();
    }, 7000);
    clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (c !== client || destroyed) return clearInterval(pingTimer);
      if (relayLive && Date.now() - lastHeard > 20000) {
        // The host went quiet: keep saying hello until it answers again.
        relayLive = false;
        handlers.onStatus('Lost the host, reconnecting...', false);
      }
      if (c.connected) {
        if (relayLive) c.publish(topicHost(code), JSON.stringify({ from: clientId, msg: { type: 'ping' } }), { qos: 0 });
        else hello();
      }
    }, 5000);
  }

  connectP2P();

  return {
    send(msg) {
      if (mode === 'p2p') { if (conn && conn.open) conn.send(msg); }
      else if (client && client.connected) client.publish(topicHost(code), JSON.stringify({ from: clientId, msg }), { qos: 1 });
    },
    destroy() {
      destroyed = true;
      clearTimeout(retryTimer); clearTimeout(openTimer); clearTimeout(answerTimer); clearInterval(pingTimer);
      if (peer) peer.destroy();
      if (client) client.end(true);
    },
  };
}
