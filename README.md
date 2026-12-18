# Corner Clash

A four-player territory game for the browser: take turns placing pieces of 1 to 5 squares, and
make each new piece touch your own colour only at the corners. Plain HTML, CSS and JavaScript,
with no build step, so it runs as is on GitHub Pages.

## Ways to play

- **Online, each person on their own device.** There is one shared game at the site's address:
  everyone who opens the page, presses *Play online with friends* and taps a free colour is in it.
  No rooms, codes or host. Devices exchange small move messages through ntfy.sh, a free public
  message service on the normal secure web port, and each device replays the same move list, so
  everyone sees the same board. Reloading puts you back in your seat. Add `?game=anything` to the
  link for a separate game. Messages are kept by ntfy.sh for 12 hours.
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

Controls: pick a piece; R or the mouse wheel rotates, Shift+R or E rotates back, F or right-click flips, click places.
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
- `js/room.js` shared lobby and game state, rebuilt from the move list
- `js/net.js` connection to ntfy.sh
- `js/ui.js` screens, board drawing and input
