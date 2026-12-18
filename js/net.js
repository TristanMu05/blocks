// Online play through ntfy.sh, a free public message service that works over the normal secure web
// port. Each game is one topic: devices post small events to it and replay the topic's history
// (kept for 12 hours) to rebuild the game, so there is no host and no room code.
const SERVER = window.__ccServer || 'https://ntfy.sh'; // overridable for tests

// One shared game per site address. ?game=name in the link starts a separate game.
export function topicFor(loc = location) {
  const extra = new URLSearchParams(loc.search).get('game') || '';
  const text = loc.host + loc.pathname.replace(/index\.html$/, '') + '|' + extra;
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return 'cornerclash-v2-' + (h >>> 0).toString(36);
}

// handlers: { onEvent(ev), onReady(), onStatus(text, ok) }
export function connectGame(topic, handlers) {
  const seen = new Set();
  let lastId = null, source = null, closed = false, retryTimer = null, ready = false;

  function handle(msg) {
    if (!msg || msg.event !== 'message' || seen.has(msg.id)) return;
    seen.add(msg.id);
    lastId = msg.id;
    let ev;
    try { ev = JSON.parse(msg.message); } catch { return; }
    handlers.onEvent(ev);
  }

  async function loadHistory() {
    handlers.onStatus('Loading the game...', null);
    try {
      const res = await fetch(`${SERVER}/${topic}/json?poll=1&since=all`, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        try { handle(JSON.parse(line)); } catch { /* skip bad line */ }
      }
    } catch (e) {
      if (closed) return;
      handlers.onStatus('Cannot reach the game server, retrying...', false);
      retryTimer = setTimeout(loadHistory, 4000);
      return;
    }
    if (closed) return;
    ready = true;
    handlers.onReady();
    listen();
  }

  // Events are applied only in the order the live stream delivers them, which is the same order
  // for every device, so nobody's board can drift from anyone else's.
  function listen() {
    if (closed) return;
    const url = `${SERVER}/${topic}/sse?since=` + (lastId ? encodeURIComponent(lastId) : 'all');
    source = new EventSource(url);
    source.onopen = () => handlers.onStatus('Online', true);
    source.onmessage = e => { try { handle(JSON.parse(e.data)); } catch { /* ignore */ } };
    source.onerror = () => {
      // Reconnect ourselves so we resume right after the last event we saw.
      source.close();
      if (closed) return;
      handlers.onStatus('Reconnecting...', false);
      clearTimeout(retryTimer);
      retryTimer = setTimeout(listen, 3000);
    };
  }

  loadHistory();

  return {
    get ready() { return ready; },
    async publish(ev) {
      const res = await fetch(`${SERVER}/${topic}`, { method: 'POST', body: JSON.stringify(ev) });
      if (!res.ok) throw new Error(res.status === 429 ? 'Too many actions too fast, wait a few seconds' : 'Could not reach the game server');
    },
    close() { closed = true; clearTimeout(retryTimer); if (source) source.close(); },
  };
}
