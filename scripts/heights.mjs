/**
 * How high every spot is, worked out from outlines. There are no Foundry globals here, so it can be unit tested and
 * used by the preview tool.
 *
 * Heights are in the scene's own units (such as feet), and positions and lengths are in grid squares.
 */

/** The most cells a map's sheet of heights has, and the most along one side of a square. */
const MOST_CELLS = 2_500_000;
const FINEST = 32;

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

/** How finely to divide a map of this many squares into cells: the number of cells along one side of a square. */
export function cellsPerSquare(across, down) {
  return Math.min(FINEST, Math.max(1, Math.floor(Math.sqrt(MOST_CELLS / (across * down)))));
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

/** A wall that starts at a platform is thinner than twice this, in squares. */
const THIN = 0.5 * WALL_REACH;

/** How close to such a wall a raised part has to come to belong to it. */
const TOUCHES = 0.1;

/** A raised part goes on past the middle between two walls by more than this, in squares, if both of them are its sides. */
const TWO_SIDES = 0.07;

/** The most walls that can be told apart. Their numbers are kept as half floats, which are exact up to here. */
const MOST_WALLS = 2048;

/**
 * How far each cell of a map is from the nearest of these lines, in squares, up to a little over WALL_REACH, and which one that
 * is. Where two of them meet, the first one counts for the cells that are as near to both.
 */
function nearestLines(lines, cols, rows, cells) {
  const reach = WALL_REACH * cells, away = new Float32Array(cols * rows).fill(2 * WALL_REACH), nearest = new Uint32Array(cols * rows);
  for ( const [n, line] of lines.entries() ) {
    const [x1, y1, x2, y2] = line.map(value => value * cells);
    const left = Math.max(0, Math.floor(Math.min(x1, x2) - reach)), right = Math.min(cols, Math.ceil(Math.max(x1, x2) + reach));
    const top = Math.max(0, Math.floor(Math.min(y1, y2) - reach)), bottom = Math.min(rows, Math.ceil(Math.max(y1, y2) + reach));
    for ( let y = top; y < bottom; y++ ) {
      for ( let x = left, i = (y * cols) + left; x < right; x++, i++ ) {
        const distance = distanceToLine(x + 0.5, y + 0.5, [x1, y1], [x2, y2]) / cells;
        if ( distance < away[i] - 1e-4 ) { away[i] = distance; nearest[i] = n; }
      }
    }
  }
  return { away, nearest };
}

/**
 * Which cells of a raised part are a wall, or a pillar with walls around it, and to which of the walls that block sight does
 * each belong? What goes further than WALL_REACH from those is not a wall, and neither is what lies around that: the rim and
 * the corners of a platform are floor like the rest of it. But a thin wall that starts at a platform is whole up to there.
 * @param {{depth: Float32Array, left: number, top: number, w: number, h: number}} part    Its cells, with their depthInside
 * @param {object} map
 * @param {Float32Array} map.away             From nearestLines
 * @param {Uint32Array} map.nearest
 * @param {[number, number, number, number][]} map.walls    The walls that block sight, in squares
 * @param {number} map.cols
 * @param {number} map.cells
 * @param {number[][]} table    The walls found so far, to which this adds. For each one: across and down of both ends, half of how
 *   far it is to the walls on the other side of the raised part, or 0 if there are none, and how far to the left that is
 * @returns {Uint16Array|null}    For each cell the number of its wall in the table, from 1 on, or 0. Null if the part doesn't touch any.
 */
function wallCells({ depth, left, top, w, h }, { away, nearest, walls, cols, cells }, table) {
  const on = k => ((top + Math.floor(k / w)) * cols) + left + (k % w);
  /** The wall nearest to a cell, how far along that is, and how far to the left of it the cell is, in squares. */
  const beside = k => {
    const n = nearest[on(k)], [x1, y1, x2, y2] = walls[n], length = Math.hypot(x2 - x1, y2 - y1) || 1, dx = (x2 - x1) / length, dy = (y2 - y1) / length;
    const x = ((left + (k % w) + 0.5) / cells) - x1, y = ((top + Math.floor(k / w) + 0.5) / cells) - y1;
    return { n, along: Math.min(length, Math.max(0, (x * dx) + (y * dy))), off: (x * dy) - (y * dx) };
  };
  const own = new Uint8Array(w * h), near = new Uint8Array(w * h).fill(1);
  let least = Infinity, floor = false;
  for ( let k = 0; k < own.length; k++ ) {
    if ( depth[k] < 0 ) continue;
    own[k] = 1;
    const far = away[on(k)];
    least = Math.min(least, far);
    if ( far > WALL_REACH ) { near[k] = 0; floor = true; }
  }
  if ( least > TOUCHES ) return null;
  const size = { cellWidth: 1 / cells, cellHeight: 1 / cells, open: { left: true, top: true, right: true, bottom: true } };
  const inside = edgeDistance(own, w, h, size);
  if ( floor ) {
    const toFloor = edgeDistance(near, w, h, size), toThick = edgeDistance(Uint8Array.from(inside, far => (far < THIN) ? 1 : 0), w, h, size);
    const place = k => { const { n, along } = beside(k); return (n * 1e5) + Math.round(along * cells); }, thick = new Set();
    let end = [];
    for ( let k = 0; k < own.length; k++ ) {
      if ( !own[k] || (toFloor[k] > ROUND_CORNER) ) { if ( own[k] ) end.push(k); continue; }
      own[k] = 0;
      if ( toThick[k] <= THIN ) thick.add(place(k));
    }
    // A thin wall that starts at the platform goes on from here, which a corner doesn't. Take that back, up to the first place
    // along it where something is thick, so that it ends straight across.
    while ( end.length ) {
      end = end.flatMap(k => [k - 1, k + 1, k - w, k + w]).filter(k => (depth[k] >= 0) && !own[k] && (away[on(k)] <= THIN) && !thick.has(place(k)) && (own[k] = 1));
    }
  }

  // Does the raised part end to the left and to the right of each of the walls, or at other walls? Then its cells only go up to
  // the middle, and the floor on that side is past the others.
  const sides = new Map();
  for ( let k = 0; k < own.length; k++ ) {
    if ( !own[k] ) continue;
    const { n, off } = beside(k), side = (off > 0) ? 0 : 2, far = sides.get(n) ?? [0, 0, 0, 0];
    far[side] = Math.max(far[side], Math.abs(off));
    far[side + 1] = Math.max(far[side + 1], Math.abs(off) + inside[k]);
    sides.set(n, far);
  }
  const numbers = new Map();
  for ( const [n, far] of sides ) {
    const [one, other] = [0, 2].map(side => (far[side + 1] - far[side] > TWO_SIDES) ? Math.min(2 * WALL_REACH, far[side + 1]) : 0);
    if ( table.length < MOST_WALLS ) numbers.set(n, table.push([...walls[n], (one + other) / 2, (one - other) / 2]));
  }
  // The cells right around it too, because a sheer side is read from both sides of its outline.
  const next = k => (depth[k] < 0) && (depth[k] > -BESIDE) && [-w - 1, -w, 1 - w, -1, 1, w - 1, w, w + 1].some(step => own[k + step]);
  return Uint16Array.from(own, (is, k) => (is || next(k)) ? numbers.get(nearest[on(k)]) ?? 0 : 0);
}

/**
 * How much what stands on the ground close to a wall that blocks sight goes by the ground right under it, by how far away the
 * wall is: 0 to a little under 1. Something tall can lean over the wall there, to where it is dark.
 */
const standsBy = away => 0.999 * Math.min(1, Math.max(0, 2 * (1 - (away / WALL_REACH))));

/** The height of a cell on a sheet from mapHeights, of which the values start at i. */
const heightOf = (sheet, i) => sheet[i + 2] < 0 ? sheet[i + 1] : sheet[i];

/**
 * Work out the height of every spot on a map. A later area lies on top of the earlier ones.
 *
 * A cell of the sheet has four values: the height inside the nearest sheer side, the height outside it, how deep inside it
 * the cell is (below 0 is outside), and how it is seen and lit (sight.mjs). From 1 on that is the number of the wall that a bit
 * of raised wall belongs to: read it from the cell itself. Between 0 and 1 it is for what else stands close to a wall that
 * blocks sight and can lean over it: how much it goes by the ground right under it. Read between cells like any picture, the
 * first three put sheer sides exactly at their outline, at any angle, where a single height would make them jagged.
 * @param {object} map
 * @param {number} map.across             The map's size in squares
 * @param {number} map.down
 * @param {ReturnType<import("./plan.mjs").readArea>[]} map.areas
 * @param {[number, number]} [map.origin] Where the areas' positions are measured from, in squares
 * @param {(cols: number, rows: number) => Float32Array} [map.ground]   The heights underneath the areas, if not all 0
 * @param {[number, number, number, number][]} [map.walls]   The walls that block sight: across and down of both ends, in squares
 * @returns {{sheet: Float32Array, cols: number, rows: number, cells: number, low: number, high: number, walled: boolean, wallTable: Float32Array}}
 *   walled: does any raised part belong to a wall that blocks sight? wallTable: those walls, four values each for all of them,
 *   across and down of both ends, and then four more each, of which the first two are described at wallCells
 */
export function mapHeights({ across, down, areas, origin = [0, 0], ground, walls = [] }) {
  const cells = cellsPerSquare(across, down);
  const cols = Math.ceil(across) * cells, rows = Math.ceil(down) * cells;
  const sheet = new Float32Array(4 * cols * rows), floor = ground?.(cols, rows);
  for ( let i = 0; i < sheet.length; i += 4 ) {
    if ( floor ) sheet[i] = sheet[i + 1] = floor[i / 4];
    sheet[i + 2] = -AROUND;
  }

  const blocked = walls.length ? { ...nearestLines(walls, cols, rows, cells), walls, cols, cells } : null, table = [];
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

      const wall = (blocked && (shape === "level") && (height > 0)) ? wallCells({ depth, left, top, w, h }, blocked, table) : null;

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
          if ( beside || (deep >= 0) ) sheet[i + 3] = wall ? wall[k] : (blocked && (height > 0)) ? standsBy(blocked.away[i / 4]) : 0;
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
  const ends = table.flatMap(row => row.slice(0, 4)), sizes = table.flatMap(row => [...row.slice(4), 0, 0]);
  return { sheet, cols, rows, cells, low, high, walled: table.length > 0, wallTable: Float32Array.from([...ends, ...sizes]) };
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
