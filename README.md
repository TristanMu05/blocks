# Corner Clash

A four-player territory game for the browser: take turns placing pieces of 1 to 5 squares, and
make each new piece touch your own colour only at the corners. Plain HTML, CSS and JavaScript,
with no build step, so it runs as is on GitHub Pages.

## Ways to play

- **Online, each person on their own device.** One person presses *Create an online room* and
  shares the 5-letter code or the invite link. Friends join with it and each taps a free colour.
  The host's browser runs the game. Other browsers first try to connect straight to it over WebRTC
  (PeerJS); if a network blocks that, they switch to a relay through free public MQTT brokers over
  secure WebSockets. No server of your own is needed. The host must keep their tab open; if anyone reloads, they rejoin their seat.
- **On one screen.** *Play on this screen* passes the device around.
- **Computer players** can fill any empty seat in either mode.

## Rules

1. Each colour has the same 21 pieces. Colours take turns clockwise from Teal.
2. Your first piece must cover your starting corner.
3. Each later piece must touch one of your own pieces corner to corner, and must not share an edge
   with your own pieces. Touching other colours is fine.
4. A colour with no legal move left sits out the rest of the game automatically.
5. Score: minus 1 per square you could not place; +15 for placing everything, +20 if the single
   square went last.

Controls: pick a piece; R, right-click or the mouse wheel rotates, Shift+R or E rotates back, F flips, click places.
On a phone, tap the board to drop the piece, drag to nudge it, then press Place.

## Publish on GitHub Pages

1. Put these files at the root of a GitHub repository.
2. In the repository, open Settings, then Pages, and choose *Deploy from a branch*, branch `main`,
   folder `/ (root)`.
3. After a minute the game is live at `https://<your-username>.github.io/<repository-name>/`.

To try it locally: `npx http-server .` and open the address it prints (opening `index.html`
directly from disk will not work, because the game uses JavaScript modules).

## Files

- `js/pieces.js` piece shapes and orientations
- `js/engine.js` rules, scoring and the computer player
- `js/room.js` lobby and game authority that runs on the host
- `js/net.js` peer-to-peer connection code
- `js/ui.js` screens, board drawing and input
- `vendor/peerjs.min.js` PeerJS 1.5.5 (MIT licence, see `vendor/peerjs-LICENSE`)
- `vendor/mqtt.esm.js` MQTT.js 5.18.0 (MIT licence, see `vendor/mqtt-LICENSE.md`), loaded only when the relay is needed
