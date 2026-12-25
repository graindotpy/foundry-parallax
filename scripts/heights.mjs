/**
 * How high every spot is, worked out from outlines. There are no Foundry globals here, so it can be unit tested and
 * used by the preview tool.
 *
 * Heights are in the scene's own units (such as feet), and positions and lengths are in grid squares.
 */

/** The most cells a map's sheet of heights has, and the most along one side of a square. */
const MOST_CELLS = 2_500_000;
const FINEST = 32;

/** The most cells along one side of the sheet: there are graphics cards that can't hold a longer picture. */
const LONGEST = 4096;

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

/** The spots halfway from the middle of an edge to the nearest of these lines straight across from it, on both sides of the edge. */
function halfwayAcross([[x1, y1], [x2, y2]], lines) {
  const x = (x1 + x2) / 2, y = (y1 + y2) / 2, dx = y1 - y2, dy = x2 - x1;
  const away = lines.map(([[a, b], [c, d]]) => {
    const turn = (dx * (d - b)) - (dy * (c - a)), along = (((a - x) * dy) - ((b - y) * dx)) / turn;
    return (along >= 0) && (along <= 1) ? (((a - x) * (d - b)) - ((b - y) * (c - a))) / turn : 0;
  });
  return [Math.max(...away.filter(t => t < -1e-9)), Math.min(...away.filter(t => t > 1e-9))].filter(Number.isFinite)
    .map(t => [x + ((t * dx) / 2), y + ((t * dy) / 2)]);
}

/** A spot with this much of the most room that there is for a label will do, if it is nearer the middle. */
const ROOMY = 0.8;

/**
 * A spot well inside a part, for its label: of a grid of spots, those that are about as far from the part's outline and
 * holes as any, and of these the one nearest the middle. What is so thin that the whole grid misses it gets its label
 * halfway across.
 * @param {[number, number][][]} rings        The part
 * @param {[number, number][][][]} [above]    Parts that may lie on top of it, to keep clear of if there is room
 * @returns {[number, number]}
 */
export function labelSpot(rings, above = []) {
  const steps = Array.from({ length: 23 }, (_, i) => (i + 1) / 24);
  const reach = ([ring]) => [0, 1].map(axis => ring.map(point => point[axis])).flatMap(values => [Math.min(...values), Math.max(...values)]);
  const [left, right, top, bottom] = reach(rings), across = right - left, down = bottom - top, middle = [left + (across / 2), top + (down / 2)];
  const covers = above.filter(part => { const [l, r, t, b] = reach(part); return (l < right) && (r > left) && (t < bottom) && (b > top); });
  const edges = [rings, ...covers].flat().flatMap(ring => ring.map((from, i) => [from, ring[(i + 1) % ring.length]]));
  const isOn = (part, x, y) => part.filter(ring => inRing(ring, x, y)).length === 1;
  const clear = spots => spots.filter(([x, y]) => isOn(rings, x, y) && !covers.some(part => isOn(part, x, y)))
    .map(([x, y]) => ({ at: [x, y], room: Math.min(...edges.map(([from, to]) => distanceToLine(x, y, from, to))), off: Math.hypot(x - middle[0], y - middle[1]) }));
  let spots = clear(steps.flatMap(u => steps.map(v => [left + (across * u), top + (down * v)])));
  if ( !spots.length ) spots = clear(edges.flatMap(edge => halfwayAcross(edge, edges)));
  if ( !spots.length ) return covers.length ? labelSpot(rings) : middle;
  const enough = ROOMY * Math.max(...spots.map(({ room }) => room));
  return spots.filter(({ room }) => room >= enough).reduce((best, spot) => (spot.off < best.off ? spot : best)).at;
}

/**
 * The names and heights to write on a map: one for each part of an area, and one for a whole flight of stairs.
 * @param {ReturnType<import("./plan.mjs").readArea>[]} areas
 * @returns {{name: string, height: number, spot: [number, number]}[]}
 */
export function areaLabels(areas) {
  const labels = [];
  for ( const [i, { name, shape, height, parts }] of areas.entries() ) {
    const above = areas.slice(i + 1).flatMap(area => area.parts), middle = Math.floor(parts.length / 2);
    for ( const [n, part] of parts.entries() ) {
      if ( (shape === "stairs") && (n !== middle) ) continue;
      labels.push({ name, height, spot: labelSpot(part, [...parts.slice(n + 1), ...above]) });
    }
  }
  return labels;
}

/** How finely to divide a map of this many squares into cells: the number of cells along one side of a square. */
export function cellsPerSquare(across, down) {
  const most = Math.min(LONGEST / Math.ceil(Math.max(across, down)), Math.sqrt(MOST_CELLS / (across * down)));
  return Math.min(FINEST, Math.max(1, Math.floor(most)));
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
 * What a step stands on right beside its outline. A sheer side is read from both sides of its outline, and there can be a
 * wall beside the stairs, so that goes by the nearest cells of the step itself.
 * @param {Float32Array} depth    From depthInside
 * @param {number} w
 * @param {number} h
 * @param {number} x              The cell beside the step
 * @param {number} y
 * @param {(x: number, y: number) => number} foot    What a cell of the step stands on
 * @returns {number|null}         Null if there are none, in a step that is thinner than a cell
 */
function footBeside(depth, w, h, x, y, foot) {
  let sum = 0, count = 0;
  for ( let v = Math.max(0, y - 2); v <= Math.min(h - 1, y + 2); v++ ) {
    for ( let u = Math.max(0, x - 2); u <= Math.min(w - 1, x + 2); u++ ) {
      if ( depth[(v * w) + u] >= 0 ) { sum += foot(u, v); count++; }
    }
  }
  return count ? sum / count : null;
}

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
 * @returns {{sheet: Float32Array, cols: number, rows: number, cells: number, low: number, high: number, walled: boolean}}
 *   walled: does any raised part belong to a wall that blocks sight?
 */
export function mapHeights({ across, down, areas, origin = [0, 0], ground, walls = [] }) {
  const cells = cellsPerSquare(across, down);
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
    // Stairs without a base stand on what was there before them, which each step covers for the ones after it.
    const covered = ((shape === "stairs") && (base === undefined)) ? new Float32Array(cols * rows).fill(NaN) : null;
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
      const climbed = (climb * (n + 1)) / parts.length;
      const foot = (x, y) => { const i = ((top + y) * cols) + left + x; return Number.isNaN(covered[i]) ? heightOf(sheet, 4 * i) : covered[i]; };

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
          const under = heightOf(sheet, i);
          const from = base ?? (covered && ((deep >= 0) ? foot(x, y) : footBeside(depth, w, h, x, y, foot))) ?? under;
          const own = from + climbed + ((height - from - climb) * (rise ? rise[k] : 1));
          if ( covered && (deep >= 0) ) covered[i / 4] = from;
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

/**
 * Which walls can belong to a raised part? The others make no difference to the sheet of heights, so a change to them is no
 * reason to work it out again.
 * @param {[number, number, number, number][]} walls    Across and down of both ends, in squares from the map's corner
 * @param {ReturnType<import("./plan.mjs").readArea>[]} areas
 * @param {[number, number]} origin                     Where the areas' positions are measured from
 */
export function wallsBeside(walls, areas, origin) {
  const parts = areas.filter(({ shape, height }) => (shape === "level") && (height > 0)).flatMap(area => area.parts);
  const isBeside = (x, y) => parts.some(rings => (rings.filter(ring => inRing(ring, x, y)).length === 1)
    || rings.some(ring => ring.some((from, i) => distanceToLine(x, y, from, ring[(i + 1) % ring.length]) < 2 * WALL_REACH)));
  return walls.filter(([x1, y1, x2, y2]) => {
    // Spots at most a square apart don't miss anything within WALL_REACH.
    const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1)) || 1;
    return Array.from({ length: steps + 1 }, (_, i) => i / steps)
      .some(t => isBeside(x1 + ((x2 - x1) * t) - origin[0], y1 + ((y2 - y1) * t) - origin[1]));
  });
}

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
