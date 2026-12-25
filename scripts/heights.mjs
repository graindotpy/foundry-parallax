/**
 * How high every spot is, worked out from outlines. There are no Foundry globals here, so it can be unit tested and
 * used by the preview tool.
 *
 * Heights are in the scene's own units (such as feet), and positions and lengths are in grid squares.
 */

/** The most cells a map's sheet of heights has, and the most along one side of a square. */
const MOST_CELLS = 2_500_000;
const FINEST = 32;

/** The same for the sheet of a block. That is fine enough for a candle, and BEHIND in view.mjs stays within AROUND. */
const MOST_BLOCK_CELLS = 512 * 512;
const FINEST_BLOCK = 128;

/* -------------------------------------------- */
/*  How a piece rises                           */
/* -------------------------------------------- */

const FAR = 1e12;

/**
 * How far each cell of a picture is from the edge of the solid part, 0 outside it (an exact distance transform:
 * Felzenszwalb and Huttenlocher, "Distance Transforms of Sampled Functions").
 * @param {ArrayLike<number|boolean>} solid   For each cell, row by row: is there anything there?
 * @param {number} cols
 * @param {number} rows
 * @param {object} [options]
 * @param {number} [options.cellWidth=1]      The size of a cell, which sets the unit of the result
 * @param {number} [options.cellHeight=1]
 * @param {{top?: boolean, right?: boolean, bottom?: boolean, left?: boolean}} [options.open]   Sides it carries on past
 * @returns {Float32Array}
 */
export function edgeDistance(solid, cols, rows, { cellWidth = 1, cellHeight = 1, open = {} } = {}) {
  // One more cell all round: empty, except on the open sides.
  const w = cols + 2, h = rows + 2;
  const squared = new Float64Array(w * h);
  for ( let y = 0, i = 0; y < h; y++ ) {
    const besideY = (y === 0) ? !!open.top : (y === h - 1) ? !!open.bottom : true;
    for ( let x = 0; x < w; x++, i++ ) {
      const besideX = (x === 0) ? !!open.left : (x === w - 1) ? !!open.right : true;
      const inside = (x > 0) && (x <= cols) && (y > 0) && (y <= rows);
      squared[i] = (inside ? solid[((y - 1) * cols) + x - 1] : (besideX && besideY)) ? FAR : 0;
    }
  }

  const n = Math.max(w, h);
  const line = new Float64Array(n), from = new Float64Array(n + 1), owner = new Int32Array(n);
  const spread = (start, step, count, size) => {
    for ( let i = 0; i < count; i++ ) line[i] = squared[start + (i * step)];
    let last = 0;
    owner[0] = 0; from[0] = -Infinity; from[1] = Infinity;
    for ( let i = 1; i < count; i++ ) {
      const crossing = j => ((line[i] - line[j]) / (2 * size * (i - j))) + ((size * (i + j)) / 2);
      let at = crossing(owner[last]);
      while ( at <= from[last] ) at = crossing(owner[--last]);
      owner[++last] = i; from[last] = at; from[last + 1] = Infinity;
    }
    for ( let i = 0, k = 0; i < count; i++ ) {
      while ( from[k + 1] < i * size ) k++;
      squared[start + (i * step)] = ((size * (i - owner[k])) ** 2) + line[owner[k]];
    }
  };
  for ( let y = 0; y < h; y++ ) spread(y * w, 1, w, cellWidth);
  for ( let x = 0; x < w; x++ ) spread(x, w, h, cellHeight);

  // Cells are measured from their middles, so the edge itself is half a cell nearer.
  const half = Math.min(cellWidth, cellHeight) / 2;
  const distance = new Float32Array(cols * rows);
  for ( let y = 0, i = 0; y < rows; y++ ) {
    for ( let x = 0; x < cols; x++, i++ ) {
      const d = squared[((y + 1) * w) + x + 1];
      distance[i] = d ? Math.sqrt(d) - half : 0;
    }
  }
  return distance;
}

/**
 * How a rooted piece rises: its outline stays on the ground and it reaches its full height further in.
 * @param {Float32Array} distance    From edgeDistance
 * @param {object} [options]
 * @param {number} [options.slope=0] How far in from the outline it reaches its full height; 0 is all the way to the middle
 * @param {number} [options.foot=0]  How much of the outline stays on the ground
 * @returns {Float32Array}           0 (the foot) to 1 (the top) for each cell
 */
export function rootedRise(distance, { slope = 0, foot = 0 } = {}) {
  const middle = distance.reduce((most, d) => Math.max(most, d), 0);
  const reach = Math.max(1e-6, Math.min(slope > 0 ? slope + foot : Infinity, middle) - foot);
  return distance.map(d => Math.min(1, Math.max(0, (d - foot) / reach)));
}

/**
 * How a leaning piece rises: one end is on the ground and it goes up evenly to the other end.
 * @param {ArrayLike<number|boolean>} solid
 * @param {number} cols
 * @param {number} rows
 * @param {object} [options]
 * @param {number} [options.cellWidth=1]
 * @param {number} [options.cellHeight=1]
 * @param {number} [options.direction=0]    Where the raised end points: 0 is the top of the picture, 90 its right side
 * @returns {Float32Array}
 */
export function leaningRise(solid, cols, rows, { cellWidth = 1, cellHeight = 1, direction = 0 } = {}) {
  const angle = (direction * Math.PI) / 180;
  const ax = Math.sin(angle) * cellWidth, ay = -Math.cos(angle) * cellHeight;
  let foot = Infinity, top = -Infinity;
  for ( let y = 0, i = 0; y < rows; y++ ) {
    for ( let x = 0; x < cols; x++, i++ ) {
      if ( !solid[i] ) continue;
      const along = (x * ax) + (y * ay);
      foot = Math.min(foot, along); top = Math.max(top, along);
    }
  }
  const length = Math.max(1e-6, top - foot);
  const rise = new Float32Array(cols * rows);
  for ( let y = 0, i = 0; y < rows; y++ ) {
    for ( let x = 0; x < cols; x++, i++ ) {
      rise[i] = Math.min(1, Math.max(0, ((x * ax) + (y * ay) - foot) / length));
    }
  }
  return rise;
}

/**
 * How one step of a flight of stairs rises: its back lies on the ground and it goes up evenly to its front, which faces
 * down the stairs. The step can be curved.
 * @param {ArrayLike<number|boolean>} solid
 * @param {number} cols
 * @param {number} rows
 * @param {number} [direction=0]    Which way the stairs go up: 0 is the top of the map, 90 its right side
 * @returns {Float32Array}          0 (the back) to 1 (the front) for each cell of the step and those right around it
 */
export function stepRise(solid, cols, rows, direction = 0) {
  const angle = (direction * Math.PI) / 180, up = [Math.sin(angle), -Math.cos(angle)];
  const holds = (x, y) => (x >= 0) && (y >= 0) && (x < cols) && (y < rows) && !!solid[(y * cols) + x];
  const reach = (x, y, way) => {
    let far = 1;
    while ( holds(Math.round(x + (way * far * up[0])), Math.round(y + (way * far * up[1]))) ) far++;
    return far - 0.5;
  };
  let rise = new Float32Array(cols * rows).fill(-1);
  for ( let y = 0, i = 0; y < rows; y++ ) {
    for ( let x = 0; x < cols; x++, i++ ) {
      if ( !solid[i] ) continue;
      const back = reach(x, y, 1), front = reach(x, y, -1);
      rise[i] = back / (back + front);
    }
  }
  // The cells around it go by the ones next to them, because a sheer side is read from both sides of its outline.
  for ( let pass = 0; pass < 2; pass++ ) {
    const known = rise;
    rise = known.slice();
    for ( let y = 0, i = 0; y < rows; y++ ) {
      for ( let x = 0; x < cols; x++, i++ ) {
        if ( known[i] >= 0 ) continue;
        let sum = 0, count = 0;
        for ( let v = Math.max(0, y - 1); v <= Math.min(rows - 1, y + 1); v++ ) {
          for ( let u = Math.max(0, x - 1); u <= Math.min(cols - 1, x + 1); u++ ) {
            const beside = known[(v * cols) + u];
            if ( beside >= 0 ) { sum += beside; count++; }
          }
        }
        if ( count ) rise[i] = sum / count;
      }
    }
  }
  return rise.map(value => Math.max(0, value));
}

/** How much of a tile's outline stays on the ground, in cells, so that its soft edge does too. */
const FOOT = 1.5;

/**
 * How a standing tile rises.
 * @param {ArrayLike<number|boolean>} solid    For each cell of its picture, row by row: is there anything there?
 * @param {number} cols
 * @param {number} rows
 * @param {object} tile
 * @param {string} tile.shape           rooted or leaning
 * @param {number} tile.across          Its size in squares
 * @param {number} tile.down
 * @param {number} [tile.slope]
 * @param {number} [tile.direction]
 * @param {object} [tile.open]          Sides where it carries on past the map's edge, from openSides
 * @returns {Float32Array}              0 (the foot) to 1 (the top) for each cell
 */
export function tileRise(solid, cols, rows, { shape, across, down, slope, direction, open }) {
  const cell = { cellWidth: across / cols, cellHeight: down / rows };
  if ( shape === "leaning" ) return leaningRise(solid, cols, rows, { ...cell, direction });
  const foot = FOOT * Math.min(cell.cellWidth, cell.cellHeight);
  return rootedRise(edgeDistance(solid, cols, rows, { ...cell, open }), { slope, foot });
}

/* -------------------------------------------- */
/*  The heights of a map                        */
/* -------------------------------------------- */

/** Is a point inside a ring? */
export function inRing(ring, x, y) {
  let inside = false;
  for ( let i = 0, j = ring.length - 1; i < ring.length; j = i++ ) {
    const [x1, y1] = ring[i], [x2, y2] = ring[j];
    if ( ((y1 > y) !== (y2 > y)) && (x < x1 + (((y - y1) * (x2 - x1)) / (y2 - y1))) ) inside = !inside;
  }
  return inside;
}

/**
 * Sort rings into separate parts: an outer ring together with the holes in it.
 * @param {[number, number][][]} rings
 * @returns {[number, number][][][]}
 */
export function splitParts(rings) {
  const holds = (outer, ring) => (outer !== ring) && (2 * ring.filter(([x, y]) => inRing(outer, x, y)).length > ring.length);
  const depth = new Map(rings.map(ring => [ring, rings.filter(outer => holds(outer, ring)).length]));
  return rings.filter(ring => !(depth.get(ring) % 2))
    .map(outer => [outer, ...rings.filter(ring => (depth.get(ring) === depth.get(outer) + 1) && holds(outer, ring))]);
}

/** How far a spot is from the line between two points. */
export function distanceToLine(x, y, [x1, y1], [x2, y2]) {
  const dx = x2 - x1, dy = y2 - y1;
  const along = Math.min(1, Math.max(0, (((x - x1) * dx) + ((y - y1) * dy)) / ((dx * dx) + (dy * dy) || 1)));
  return Math.hypot(x - x1 - (along * dx), y - y1 - (along * dy));
}

/**
 * A spot well inside a part, for its label: of a grid of spots, the one furthest from the part's outline and holes.
 * @param {[number, number][][]} rings        The part
 * @param {[number, number][][][]} [above]    Parts that may lie on top of it, to keep clear of if there is room
 * @returns {[number, number]}
 */
export function labelSpot(rings, above = []) {
  // From the middle outwards, so that of equally good spots the one nearest the middle is taken.
  const steps = Array.from({ length: 23 }, (_, i) => 0.5 + (((i % 2) ? -(i + 1) : i) / 48));
  const reach = ([ring]) => [0, 1].map(axis => ring.map(point => point[axis])).flatMap(values => [Math.min(...values), Math.max(...values)]);
  const [left, right, top, bottom] = reach(rings), across = right - left, down = bottom - top;
  const covers = above.filter(part => { const [l, r, t, b] = reach(part); return (l < right) && (r > left) && (t < bottom) && (b > top); });
  const edges = [rings, ...covers].flat().flatMap(ring => ring.map((from, i) => [from, ring[(i + 1) % ring.length]]));
  const isOn = (part, x, y) => part.filter(ring => inRing(ring, x, y)).length === 1;
  let best = null, most = 0;
  for ( const u of steps ) {
    for ( const v of steps ) {
      const x = left + (across * u), y = top + (down * v);
      if ( !isOn(rings, x, y) || covers.some(part => isOn(part, x, y)) ) continue;
      const away = Math.min(...edges.map(([from, to]) => distanceToLine(x, y, from, to)));
      if ( away > most + 1e-9 ) { most = away; best = [x, y]; }
    }
  }
  return best ?? (covers.length ? labelSpot(rings) : [left + (across / 2), top + (down / 2)]);
}

/**
 * How finely to divide a map of this many squares into cells: the number of cells along one side of a square.
 * @param {number} across
 * @param {number} down
 * @param {number} [most]      For a block: the most cells in all, and along one side of a square
 * @param {number} [finest]
 */
export function cellsPerSquare(across, down, most = MOST_CELLS, finest = FINEST) {
  return Math.min(finest, Math.max(1, Math.floor(Math.sqrt(most / (across * down)))));
}

/** Cells this near a sheer side have the height on both sides of it, so that the side is exactly at the outline... */
const BESIDE = 1.5;

/** ...and out to here they know which side of it they are on. */
const AROUND = 3;

/**
 * How deep inside a part the middle of each cell is, in cells: below 0 outside it, and never more than AROUND either way.
 * @param {[number, number][][]} rings    The part's outline and the holes in it, in cells
 * @param {number} left                   The first column and row to look at, and how many
 * @param {number} top
 * @param {number} cols
 * @param {number} rows
 * @returns {Float32Array}
 */
function depthInside(rings, left, top, cols, rows) {
  const depth = new Float32Array(cols * rows).fill(AROUND);
  const edges = rings.flatMap(ring => ring.map((from, i) => [from, ring[(i + 1) % ring.length]]));

  // How far are the cells along the outline from it?
  for ( const [from, to] of edges ) {
    const [[x1, y1], [x2, y2]] = [from, to], dy = y2 - y1;
    const reach = dy ? (AROUND * Math.hypot(x2 - x1, dy)) / Math.abs(dy) : Infinity;
    const first = Math.max(0, Math.floor(Math.min(y1, y2) - AROUND - top)), last = Math.min(rows - 1, Math.ceil(Math.max(y1, y2) + AROUND - top));
    for ( let row = first; row <= last; row++ ) {
      const y = top + row + 0.5, on = dy ? x1 + (((y - y1) * (x2 - x1)) / dy) : x1;
      const start = Math.max(0, Math.floor(Math.max(Math.min(x1, x2) - AROUND, on - reach) - left - 0.5));
      const end = Math.min(cols - 1, Math.ceil(Math.min(Math.max(x1, x2) + AROUND, on + reach) - left - 0.5));
      for ( let col = start, i = (row * cols) + start; col <= end; col++, i++ ) {
        depth[i] = Math.min(depth[i], distanceToLine(left + col + 0.5, y, from, to));
      }
    }
  }

  // Which cells have their middle outside?
  const crossings = [];
  for ( let row = 0; row < rows; row++ ) {
    const y = top + row + 0.5;
    crossings.length = 0;
    for ( const [[x1, y1], [x2, y2]] of edges ) {
      if ( (y1 > y) !== (y2 > y) ) crossings.push(x1 + (((y - y1) * (x2 - x1)) / (y2 - y1)) - left - 0.5);
    }
    crossings.sort((a, b) => a - b).push(cols);
    for ( let i = 0, col = 0; i < crossings.length; i++ ) {
      const next = Math.min(cols, Math.max(0, Math.ceil(crossings[i])));
      for ( ; col < next; col++ ) if ( !(i % 2) ) depth[(row * cols) + col] *= -1;
    }
  }
  return depth;
}

/** A raised part that goes further than this from the walls that block sight, in squares, is a floor and not a wall. */
const WALL_REACH = 1;

/** The corner of a platform is this far from the part of it that is no wall, and a little: the diagonal of WALL_REACH. */
const ROUND_CORNER = 1.5 * WALL_REACH;

/** How close to such a wall a raised part has to come to belong to it. */
const TOUCHES = 0.1;

/** How much further than the wall to look for what is seen and lit beside it. Light stops a little before a wall. */
const PAST_WALL = 0.2;

/** How far each cell of a map is from the nearest of these lines, in squares, up to a little over WALL_REACH. */
function lineDistances(lines, cols, rows, cells) {
  const reach = WALL_REACH * cells, away = new Float32Array(cols * rows).fill(2 * WALL_REACH);
  for ( const line of lines ) {
    const [x1, y1, x2, y2] = line.map(value => value * cells);
    const left = Math.max(0, Math.floor(Math.min(x1, x2) - reach)), right = Math.min(cols, Math.ceil(Math.max(x1, x2) + reach));
    const top = Math.max(0, Math.floor(Math.min(y1, y2) - reach)), bottom = Math.min(rows, Math.ceil(Math.max(y1, y2) + reach));
    for ( let y = top; y < bottom; y++ ) {
      for ( let x = left, i = (y * cols) + left; x < right; x++, i++ ) {
        away[i] = Math.min(away[i], distanceToLine(x + 0.5, y + 0.5, [x1, y1], [x2, y2]) / cells);
      }
    }
  }
  return away;
}

/**
 * Which cells of a raised part are a wall, or a pillar with walls around it? What goes further than WALL_REACH from the
 * walls that block sight is not, and neither is what lies around that: the rim and the corners of a platform are floor
 * like the rest of it. A stretch of a long wall that nothing blocks sight along doesn't change the rest of that wall.
 * @param {Float32Array} depth     From depthInside
 * @param {number} w
 * @param {number} h
 * @param {(x: number, y: number) => number} away    How far a cell is from the nearest wall that blocks sight, in squares
 * @param {{cellWidth: number, cellHeight: number}} cell
 * @returns {Float32Array|null}    For each cell of a wall how far around it to look for the floor beside it, in squares, and 0
 *   for the others. Null if there are none. It is the same all across a wall, so that its lit part ends in a straight line.
 */
function wallCells(depth, w, h, away, cell) {
  const near = new Uint8Array(w * h).fill(1), far = new Float32Array(w * h);
  let nearest = Infinity, floor = false;
  for ( let k = 0; k < near.length; k++ ) {
    if ( depth[k] < 0 ) continue;
    far[k] = away(k % w, Math.floor(k / w));
    nearest = Math.min(nearest, far[k]);
    if ( far[k] > WALL_REACH ) { near[k] = 0; floor = true; }
  }
  if ( nearest > TOUCHES ) return null;
  const size = { ...cell, open: { left: true, top: true, right: true, bottom: true } };
  const toFloor = floor ? edgeDistance(near, w, h, size) : null;
  const inside = edgeDistance(Uint8Array.from(depth, d => (d < 0 ? 0 : 1)), w, h, size);
  let any = false;
  const reach = new Float32Array(w * h);
  for ( let k = 0; k < reach.length; k++ ) {
    if ( toFloor && (toFloor[k] <= ROUND_CORNER) ) continue;
    reach[k] = Math.min(WALL_REACH, (depth[k] < 0 ? away(k % w, Math.floor(k / w)) : far[k]) + inside[k]) + PAST_WALL;
    any ||= depth[k] >= 0;
  }
  return any ? reach : null;
}

/** The height of a cell on a sheet from mapHeights, of which the values start at i. */
const heightOf = (sheet, i) => sheet[i + 2] < 0 ? sheet[i + 1] : sheet[i];

/**
 * Work out the height of every spot on a map. A later area lies on top of the earlier ones.
 *
 * A cell of the sheet has four values: the height inside the nearest sheer side, the height outside it, how deep inside it
 * the cell is (below 0 is outside), and for a raised wall how far around the cell to look for the floor beside it, in
 * squares, or 0. That is how the tops of walls get seen and lit along with the floor (sight.mjs). Read between cells like
 * any picture, they put sheer sides exactly at their outline, at any angle, where a single height would make them jagged.
 * @param {object} map
 * @param {number} map.across             The map's size in squares
 * @param {number} map.down
 * @param {ReturnType<import("./plan.mjs").readArea>[]} map.areas
 * @param {[number, number]} [map.origin] Where the areas' positions are measured from, in squares
 * @param {(cols: number, rows: number) => Float32Array} [map.ground]   The heights underneath the areas, if not all 0
 * @param {[number, number, number, number][]} [map.walls]   The walls that block sight: across and down of both ends, in squares
 * @param {number} [map.cells]           How finely to divide it, from cellsPerSquare
 * @returns {{sheet: Float32Array, cols: number, rows: number, cells: number, low: number, high: number, walled: boolean}}
 *   walled: does any raised part belong to a wall that blocks sight?
 */
export function mapHeights({ across, down, areas, origin = [0, 0], ground, walls = [], cells = cellsPerSquare(across, down) }) {
  const cols = Math.ceil(across) * cells, rows = Math.ceil(down) * cells;
  const sheet = new Float32Array(4 * cols * rows), floor = ground?.(cols, rows);
  for ( let i = 0; i < sheet.length; i += 4 ) {
    if ( floor ) sheet[i] = sheet[i + 1] = floor[i / 4];
    sheet[i + 2] = -AROUND;
  }

  const away = walls.length ? lineDistances(walls, cols, rows, cells) : null;
  let walled = false;
  const inCells = part => part.map(ring => ring.map(([x, y]) => [(x + origin[0]) * cells, (y + origin[1]) * cells]));
  for ( const { shape, height, base, slope, direction, climb = 0, parts } of areas ) {
    for ( const [n, part] of parts.entries() ) {
      const rings = inCells(part);
      const xs = rings[0].map(p => p[0]), ys = rings[0].map(p => p[1]);
      const left = Math.max(0, Math.floor(Math.min(...xs)) - AROUND), right = Math.min(cols, Math.ceil(Math.max(...xs)) + AROUND);
      const top = Math.max(0, Math.floor(Math.min(...ys)) - AROUND), bottom = Math.min(rows, Math.ceil(Math.max(...ys)) + AROUND);
      const w = right - left, h = bottom - top;
      if ( (w <= 0) || (h <= 0) ) continue;

      const depth = depthInside(rings, left, top, w, h);
      const cell = { cellWidth: 1 / cells, cellHeight: 1 / cells };
      let rise = null;
      if ( shape !== "level" ) {
        const solid = Uint8Array.from(depth, d => (d < 0 ? 0 : 1));
        if ( (shape === "stairs") && parts[n + 1] ) {
          depthInside(inCells(parts[n + 1]), left, top, w, h).forEach((d, i) => { if ( d >= 0 ) solid[i] = 0; });
        }
        const open = { left: !left, top: !top, right: right >= Math.floor(across * cells), bottom: bottom >= Math.floor(down * cells) };
        rise = (shape === "leaning") ? leaningRise(solid, w, h, { ...cell, direction })
          : (shape === "stairs") ? stepRise(solid, w, h, direction)
          : rootedRise(edgeDistance(solid, w, h, { ...cell, open }), { slope });
      }
      // The heights of a step's back and front, which don't depend on the steps below it.
      const step = (shape === "stairs") ? { back: (base ?? 0) + ((climb * (n + 1)) / parts.length), rise: height - (base ?? 0) - climb } : null;

      const wall = (away && (shape === "level") && (height > 0)) ? wallCells(depth, w, h, (x, y) => away[((top + y) * cols) + left + x], cell) : null;
      walled ||= !!wall;

      const rooted = (shape === "rooted") && (base === undefined);
      for ( let y = 0, k = 0; y < h; y++ ) {
        for ( let x = 0, i = 4 * (((top + y) * cols) + left); x < w; x++, k++, i += 4 ) {
          const deep = depth[k];
          if ( rooted ) {
            // It has no sheer sides of its own, and raises both sides of any that it stands on.
            if ( deep >= 0 ) for ( const j of [i, i + 1] ) sheet[j] += (height - sheet[j]) * rise[k];
            continue;
          }
          if ( deep <= -AROUND ) continue;
          const beside = Math.abs(deep) < BESIDE;
          if ( (deep < 0) && !beside && (Math.abs(sheet[i + 2]) < BESIDE) ) continue; // Another side is nearer.
          // What lies underneath here, and just outside the outline? That can be on the far side of an earlier area's side.
          const under = heightOf(sheet, i), from = base ?? under;
          const own = step ? step.back + (step.rise * rise[k]) : from + ((height - from) * (rise ? rise[k] : 1));
          const shared = (deep >= 0) && (Math.abs(sheet[i + 2]) < deep + 0.5);
          const outside = shared ? sheet[i + (sheet[i + 2] < 0 ? 0 : 1)] : under;
          sheet[i] = (beside || (deep >= 0)) ? own : under;
          sheet[i + 1] = (beside || (deep < 0)) ? outside : own;
          sheet[i + 2] = deep;
          if ( beside || (deep >= 0) ) sheet[i + 3] = wall?.[k] ?? 0;
        }
      }
    }
  }

  let low = 0, high = 0;
  for ( let i = 0; i < sheet.length; i += 4 ) {
    const height = heightOf(sheet, i);
    if ( height < low ) low = height;
    else if ( height > high ) high = height;
  }
  return { sheet, cols, rows, cells, low, high, walled };
}

/**
 * The lowest and highest height that can be seen in each square of a map, allowing for how far things lean. Where both
 * are 0 the map looks flat, so there is nothing to work out.
 * @param {ReturnType<typeof mapHeights>} field
 * @param {number} lean    How far something one unit high leans at most, in squares
 * @returns {{cols: number, rows: number, range: Float32Array}}    For each square, row by row: lowest, highest
 */
export function nearbyHeights({ sheet, cols, rows, cells }, lean) {
  const across = cols / cells, down = rows / cells;
  const own = new Float32Array(across * down * 2);
  for ( let y = 0, i = 0; y < rows; y++ ) {
    const row = Math.floor(y / cells) * across;
    for ( let x = 0; x < cols; x++, i += 4 ) {
      const at = 2 * (row + Math.floor(x / cells)), height = heightOf(sheet, i);
      if ( height < own[at] ) own[at] = height;
      else if ( height > own[at + 1] ) own[at + 1] = height;
    }
  }
  const range = new Float32Array(own.length);
  const spread = (x, y, height, side, most) => {
    const reach = Math.ceil((lean * Math.abs(height) * (height < 0 ? 1.5 : 1)) + 0.1);
    for ( let row = Math.max(0, y - reach); row <= Math.min(down - 1, y + reach); row++ ) {
      for ( let col = Math.max(0, x - reach); col <= Math.min(across - 1, x + reach); col++ ) {
        const at = (2 * ((row * across) + col)) + side;
        range[at] = most(range[at], height);
      }
    }
  };
  for ( let y = 0, i = 0; y < down; y++ ) {
    for ( let x = 0; x < across; x++, i += 2 ) {
      if ( own[i] ) spread(x, y, own[i], 0, Math.min);
      if ( own[i + 1] ) spread(x, y, own[i + 1], 1, Math.max);
    }
  }
  return { cols: across, rows: down, range };
}

/**
 * Where a picture is in the map's sheet of heights, for Piece.sheet.
 * @param {ReturnType<typeof mapHeights>} field
 * @param {ArrayLike<number>} corners    The picture's corners, in squares from the map's top left corner
 */
export function placeOnSheet({ cols, rows, cells }, corners) {
  const [x0, y0, x1, y1, , , x3, y3] = Array.from(corners, (value, i) => (value * cells) / (i % 2 ? rows : cols));
  return [x0, y0, x1 - x0, y1 - y0, x3 - x0, y3 - y0];
}

/**
 * Is any part of the map that is raised or lowered close enough to change how a picture lying there looks?
 * @param {ReturnType<typeof nearbyHeights>} near
 * @param {number[]} sheet    From placeOnSheet
 */
export function liesNearHeights({ cols, rows, range }, [x, y, ax, ay, bx, by]) {
  const xs = [x, x + ax, x + bx, x + ax + bx].map(value => Math.floor(value * cols));
  const ys = [y, y + ay, y + by, y + ay + by].map(value => Math.floor(value * rows));
  for ( let row = Math.max(0, Math.min(...ys)); row <= Math.min(rows - 1, Math.max(...ys)); row++ ) {
    for ( let col = Math.max(0, Math.min(...xs)); col <= Math.min(cols - 1, Math.max(...xs)); col++ ) {
      const at = 2 * ((row * cols) + col);
      if ( range[at] || range[at + 1] ) return true;
    }
  }
  return false;
}

/* -------------------------------------------- */
/*  A block                                     */
/* -------------------------------------------- */

/** The outline of a picture leaves out points that are less than this from a straight line, in pixels. */
const STRAIGHT = 0.2;

/** Leave out the points of a line that are hardly to the side of it (Douglas and Peucker). */
function straighten(points) {
  const [from, to] = [points[0], points.at(-1)];
  let most = STRAIGHT, at = 0;
  for ( const [i, [x, y]] of points.entries() ) {
    const off = distanceToLine(x, y, from, to);
    if ( off > most ) { most = off; at = i; }
  }
  return at ? [...straighten(points.slice(0, at + 1)).slice(0, -1), ...straighten(points.slice(at))] : [from, to];
}

/**
 * The outline of what is in a picture: where it is half see-through, to a small part of a pixel.
 * @param {ArrayLike<number>} alpha    How solid each pixel is, row by row, from 0 to 255
 * @param {number} width
 * @param {number} height
 * @returns {[number, number][][][]}   Its parts, in pixels: each an outer ring together with the holes in it
 */
export function traceOutline(alpha, width, height) {
  const solid = (x, y) => (((x >= 0) && (y >= 0) && (x < width) && (y < height)) ? alpha[(y * width) + x] : 0) - 127.5;
  const next = new Map(), points = new Map();
  for ( let y = -1; y < height; y++ ) {
    for ( let x = -1; x < width; x++ ) {
      // Go round the middles of four pixels. The outline runs from where that goes out of the picture to where it goes back in.
      const four = [solid(x, y), solid(x + 1, y), solid(x + 1, y + 1), solid(x, y + 1)];
      if ( four.every(value => value < 0) || four.every(value => value >= 0) ) continue;
      for ( let i = 0, out = null; i < 8; i++ ) {
        const from = four[i % 4], to = four[(i + 1) % 4];
        if ( (from < 0) === (to < 0) ) continue;
        const [ax, ay, bx, by] = [[x, y, x + 1, y], [x + 1, y, x + 1, y + 1], [x + 1, y + 1, x, y + 1], [x, y + 1, x, y]][i % 4];
        const key = `${Math.min(ax, bx)},${Math.min(ay, by)},${ay === by}`, part = from / (from - to);
        points.set(key, [ax + 0.5 + (part * (bx - ax)), ay + 0.5 + (part * (by - ay))]);
        if ( to < 0 ) out = key;
        else if ( out ) next.set(out, key);
      }
    }
  }
  const rings = [];
  for ( const start of next.keys() ) {
    const ring = [points.get(start)];
    for ( let key = start, to; (to = next.get(key)); key = to ) {
      ring.push(points.get(to));
      next.delete(key);
    }
    const line = straighten(ring);
    let area = 0;
    for ( let i = 1; i < line.length; i++ ) area += ((line[i - 1][0] * line[i][1]) - (line[i][0] * line[i - 1][1])) / 2;
    if ( Math.abs(area) > 1 ) rings.push({ ring: line.slice(1), area }); // Smaller ones are only specks.
  }

  // Holes run the other way round. Rings never cross, so from the largest to the smallest a hole is in the last one around it.
  const parts = [];
  for ( const { ring, area } of rings.sort((a, b) => Math.abs(b.area) - Math.abs(a.area)) ) {
    if ( area > 0 ) parts.push([ring]);
    else parts.findLast(([outer]) => inRing(outer, ...ring[0]))?.push(ring);
  }
  return parts;
}

/**
 * The heights of a block: a small map with one area on it, which is 1 high and has the outline of what is in a picture.
 * @param {ArrayLike<number>} alpha    How solid each pixel of the picture is, row by row, from 0 to 255
 * @param {number} width
 * @param {number} height
 * @param {{across: number, down: number}} size    The tile's size in squares, which can stretch its picture
 * @returns {ReturnType<typeof mapHeights> & {place: number[]}}    With where the picture is on the sheet, for Piece.sheet
 */
export function blockHeights(alpha, width, height, { across, down }) {
  // There is a little room around it, or its sides would be cut off where it goes up to the edge of the picture.
  const cells = cellsPerSquare(across + 1, down + 1, MOST_BLOCK_CELLS, FINEST_BLOCK), room = (2 * AROUND) / cells;
  const inSquares = ring => ring.map(([x, y]) => [room + ((x * across) / width), room + ((y * down) / height)]);
  const parts = traceOutline(alpha, width, height).map(part => part.map(inSquares));
  const map = mapHeights({ across: across + (2 * room), down: down + (2 * room), cells, areas: [{ shape: "level", height: 1, parts }] });
  const [left, top, right, bottom] = [room, room, room + across, room + down];
  return { ...map, place: placeOnSheet(map, [left, top, right, top, right, bottom, left, bottom]) };
}

/* -------------------------------------------- */

/** The heights in a picture, from black to white. */
export function greyHeights(pixels, black, white) {
  return Float32Array.from({ length: pixels.length / 4 }, (_, i) => {
    const bright = ((0.2126 * pixels[4 * i]) + (0.7152 * pixels[(4 * i) + 1]) + (0.0722 * pixels[(4 * i) + 2])) / 255;
    return black + ((white - black) * bright);
  });
}

/** Pack numbers into half floats, the smallest kind that every graphics card can blend between. */
export function toHalfFloats(values) {
  const bits = new Int32Array(new Float32Array(values).buffer), halves = new Uint16Array(bits.length);
  for ( let i = 0; i < bits.length; i++ ) {
    const f = bits[i], sign = (f >>> 16) & 0x8000, exponent = ((f >>> 23) & 0xff) - 112;
    if ( exponent <= 0 ) halves[i] = sign;
    else if ( exponent >= 31 ) halves[i] = sign | 0x7bff;
    else halves[i] = sign | Math.min(0x7bff, ((exponent << 10) | ((f >>> 13) & 0x3ff)) + ((f >>> 12) & 1));
  }
  return halves;
}
