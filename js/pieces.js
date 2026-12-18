// The 21 free polyominoes of size 1 to 5. Each shape is drawn with '#' for a filled square.
const SHAPES = [
  ['1', ['#']],
  ['2', ['##']],
  ['I3', ['###']],
  ['V3', ['#.', '##']],
  ['I4', ['####']],
  ['L4', ['#.', '#.', '##']],
  ['T4', ['###', '.#.']],
  ['S4', ['.##', '##.']],
  ['O4', ['##', '##']],
  ['F', ['.##', '##.', '.#.']],
  ['I5', ['#####']],
  ['L5', ['#.', '#.', '#.', '##']],
  ['N', ['.#', '.#', '##', '#.']],
  ['P', ['##', '##', '#.']],
  ['T5', ['###', '.#.', '.#.']],
  ['U', ['#.#', '###']],
  ['V5', ['#..', '#..', '###']],
  ['W', ['#..', '##.', '.##']],
  ['X', ['.#.', '###', '.#.']],
  ['Y', ['.#', '##', '.#', '.#']],
  ['Z', ['##.', '.#.', '.##']],
];

function parse(rows) {
  const cells = [];
  rows.forEach((row, r) => [...row].forEach((ch, c) => { if (ch === '#') cells.push([r, c]); }));
  return cells;
}

function normalize(cells) {
  const minR = Math.min(...cells.map(p => p[0]));
  const minC = Math.min(...cells.map(p => p[1]));
  return cells.map(([r, c]) => [r - minR, c - minC]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

const key = cells => cells.map(p => p.join(',')).join(';');
const rotate = cells => cells.map(([r, c]) => [c, -r]); // 90 degrees clockwise
const flip = cells => cells.map(([r, c]) => [r, -c]); // mirror left-right

// Orientation index o = flipped * 4 + rotations. All 8 are kept (some may repeat) so that
// rotate/flip buttons behave predictably; `unique` lists the distinct ones for move search.
function orientations(base) {
  const all = [];
  for (let f = 0; f < 2; f++) {
    let cur = f ? flip(base) : base;
    for (let r = 0; r < 4; r++) {
      all.push(normalize(cur));
      cur = rotate(cur);
    }
  }
  const seen = new Set();
  const unique = [];
  all.forEach((cells, i) => {
    const k = key(cells);
    if (!seen.has(k)) { seen.add(k); unique.push(i); }
  });
  return { all, unique };
}

export const PIECES = SHAPES.map(([id, rows], index) => {
  const base = normalize(parse(rows));
  const { all, unique } = orientations(base);
  return { index, id, size: base.length, orients: all, unique };
});

export const TOTAL_SQUARES = PIECES.reduce((s, p) => s + p.size, 0); // 89

// Orientation helpers used by the rotate / flip controls.
export const rotateCW = o => (o & 4) | ((o + 1) & 3);
export const rotateCCW = o => (o & 4) | ((o + 3) & 3);
export const flipH = o => (o ^ 4) & 4 | ((4 - (o & 3)) & 3);
