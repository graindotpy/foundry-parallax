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

/** How far a ring reaches: to the left, right, top and bottom. */
const reachOf = ring => [0, 1].map(axis => ring.map(point => point[axis])).flatMap(values => [Math.min(...values), Math.max(...values)]);

/** Do two of these lie over each other? That is quick to tell, and most things on a map are well apart. */
const overlap = ([left, right, top, bottom], [l, r, t, b]) => (l < right) && (r > left) && (t < bottom) && (b > top);

/**
 * Sort rings into separate parts: an outer ring together with the holes in it.
 * @param {[number, number][][]} rings
 * @returns {[number, number][][][]}
 */
export function splitParts(rings) {
  const reach = new Map(rings.map(ring => [ring, reachOf(ring)]));
  const holds = (outer, ring) => (outer !== ring) && overlap(reach.get(outer), reach.get(ring))
    && (2 * ring.filter(([x, y]) => inRing(outer, x, y)).length > ring.length);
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
  const reach = reachOf(rings[0]), [left, right, top, bottom] = reach, across = right - left, down = bottom - top, middle = [left + (across / 2), top + (down / 2)];
  const covers = above.filter(([ring]) => overlap(reach, reachOf(ring)));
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

/**
 * How finely to divide a map of this many squares into cells: the number of cells along one side of a square.
 * @param {number} across
 * @param {number} down
 * @param {number} [most]      For a block: the most cells in all, and along one side of a square
 * @param {number} [finest]
 */
export function cellsPerSquare(across, down, most = MOST_CELLS, finest = FINEST) {
  const fit = Math.min(LONGEST / Math.ceil(Math.max(across, down)), Math.sqrt(most / (across * down)));
  return Math.min(finest, Math.max(1, Math.floor(fit)));
}

/** Cells this near a sheer side have the height on both sides of it, so that the side is exactly at the outline... */
const BESIDE = 1.5;

/** ...and out to here they know which side of it they are on. */
const AROUND = 3;

/** Where an outline bends less than this (35 degrees), its sides are shaded as one curve. A sharper bend is a corner. */
const CURVE = 0.82;

/** How far that shading goes on along a straight stretch, in squares. */
const BLEND = 0.6;

/**
 * The edges of a part: where they start and end, and which way is into the part: along the edge (inwards), and at both its
 * ends, where that is halfway between the two edges that meet there unless they make a corner.
 * @param {[number, number][][]} rings    The part's outline and the holes in it
 */
function edgesOf(rings) {
  return rings.flatMap((ring, hole) => {
    // Where a rounded ring closes, it can go back for less than half a cell. That bit would face the wrong way.
    const points = ring.filter(([x, y], i) => {
      const [x1, y1] = ring.at(i - 1), [x2, y2] = ring[(i + 1) % ring.length], before = Math.hypot(x - x1, y - y1);
      return (before > 0.5) || (((x - x1) * (x2 - x)) + ((y - y1) * (y2 - y)) >= -0.5 * before * Math.hypot(x2 - x, y2 - y));
    });
    let area = 0;
    let edges = points.map(([x1, y1], i) => {
      const [x2, y2] = points[(i + 1) % points.length], length = Math.hypot(x2 - x1, y2 - y1);
      area += (x1 * y2) - (x2 * y1);
      return { x1, y1, x2, y2, length, inwards: [(y1 - y2) / length, (x2 - x1) / length] };
    });
    edges = edges.filter(({ length }) => length > 0);
    if ( (area < 0) !== (hole > 0) ) for ( const edge of edges ) edge.inwards = edge.inwards.map(value => -value);
    const meet = ({ inwards: [ax, ay] }, { inwards: [bx, by] }) => {
      const cos = (ax * bx) + (ay * by), size = Math.sqrt(2 + (2 * cos));
      return (cos > CURVE) ? [(ax + bx) / size, (ay + by) / size] : [ax, ay];
    };
    for ( const [i, edge] of edges.entries() ) {
      edge.start = meet(edge, edges.at(i - 1));
      edge.end = meet(edge, edges[(i + 1) % edges.length]);
    }
    return edges;
  });
}

/**
 * How deep inside a part the middle of each cell is, in cells: below 0 outside it, and never more than AROUND either way.
 * @param {ReturnType<typeof edgesOf>} edges    The part's edges, in cells
 * @param {number} left                   The first column and row to look at, and how many
 * @param {number} top
 * @param {number} cols
 * @param {number} rows
 * @returns {{depth: Float32Array, nearest: Int32Array}}    With the number of the nearest edge, for cells nearer than AROUND
 */
function depthInside(edges, left, top, cols, rows) {
  const depth = new Float32Array(cols * rows).fill(AROUND * AROUND), nearest = new Int32Array(cols * rows);

  // How far are the cells along the outline from it, squared?
  for ( const [n, { x1, y1, x2, y2, length }] of edges.entries() ) {
    const dx = x2 - x1, dy = y2 - y1, slant = dy ? (AROUND * length) / Math.abs(dy) : Infinity;
    const first = Math.max(0, Math.floor(Math.min(y1, y2) - AROUND - top)), last = Math.min(rows - 1, Math.ceil(Math.max(y1, y2) + AROUND - top));
    for ( let row = first; row <= last; row++ ) {
      const y = top + row + 0.5, on = dy ? x1 + (((y - y1) * dx) / dy) : x1;
      const start = Math.max(0, Math.floor(Math.max(Math.min(x1, x2) - AROUND, on - slant) - left - 0.5));
      const end = Math.min(cols - 1, Math.ceil(Math.min(Math.max(x1, x2) + AROUND, on + slant) - left - 0.5));
      for ( let col = start, i = (row * cols) + start; col <= end; col++, i++ ) {
        const x = left + col + 0.5, along = Math.min(1, Math.max(0, (((x - x1) * dx) + ((y - y1) * dy)) / (length * length)));
        const offX = x - x1 - (along * dx), offY = y - y1 - (along * dy), away = (offX * offX) + (offY * offY);
        if ( away < depth[i] ) { depth[i] = away; nearest[i] = n; }
      }
    }
  }

  // Which cells have their middle outside?
  const crossings = [];
  for ( let row = 0, i = 0; row < rows; row++ ) {
    const y = top + row + 0.5;
    crossings.length = 0;
    for ( const { x1, y1, x2, y2 } of edges ) {
      if ( (y1 > y) !== (y2 > y) ) crossings.push(x1 + (((y - y1) * (x2 - x1)) / (y2 - y1)) - left - 0.5);
    }
    crossings.sort((a, b) => a - b).push(cols);
    for ( let n = 0, col = 0; n < crossings.length; n++ ) {
      const next = Math.min(cols, Math.max(0, Math.ceil(crossings[n])));
      for ( ; col < next; col++, i++ ) depth[i] = (n % 2 ? 1 : -1) * Math.sqrt(depth[i]);
    }
  }
  return { depth, nearest };
}

/**
 * Note down which way the sheer side near a cell faces, for its light and its colour. A side belongs to the higher one of what
 * meets there: a raised part, or what lies around a pit. The cells of that near the side get to know it, and those right in
 * front of it. If there are two, the one that goes up higher counts, or else the nearer one.
 *
 * What is noted is an arrow into the thing, across and down, with 128 for 0 and 127 for 1. Along a curve it turns evenly. Its
 * length tells how deep in the thing the cell is: 0.5 is right at the side, 1 is AROUND.
 * @param {object} notes
 * @param {Uint8Array} notes.faces      Four numbers for each cell, of which these are the first two
 * @param {Float32Array} notes.tops     How high the side goes that a cell has noted
 * @param {number} notes.blend          BLEND, in cells
 * @param {number} i                    The cell
 * @param {ReturnType<typeof edgesOf>[number]} edge    The nearest edge of the part
 * @param {number} x                    The middle of the cell
 * @param {number} y
 * @param {number} depth                How deep inside the part the cell is
 * @param {number} own                  The height of the part there, and of what lies underneath
 * @param {number} under
 */
function noteSide({ faces, tops, blend }, i, { x1, y1, x2, y2, length, inwards, start, end }, x, y, depth, own, under) {
  const top = Math.max(own, under), away = Math.abs(depth), way = (own > under) ? 1 : -1, deep = way * (depth || 1) > 0 ? away : -away;
  if ( (own === under) || (deep <= -BESIDE) ) return;
  if ( top <= tops[i] ) {
    const before = Math.abs((Math.hypot(faces[4 * i] - 128, faces[(4 * i) + 1] - 128) / 127) - 0.5) * 2 * AROUND;
    if ( (top === tops[i]) ? (away >= before) : (depth < before + 0.25) ) return; // A lower one counts where its part covers the other side.
  }
  tops[i] = top;
  const along = Math.min(length, Math.max(0, (((x - x1) * (x2 - x1)) + ((y - y1) * (y2 - y1))) / length));
  const reach = Math.min(blend, length / 2), [bend, off] = (along < length / 2) ? [start, along] : [end, length - along];
  const part = Math.min(1, off / reach), across = bend[0] + ((inwards[0] - bend[0]) * part), down = bend[1] + ((inwards[1] - bend[1]) * part);
  const size = (127 * way * (0.5 + (deep / (2 * AROUND)))) / Math.hypot(across, down);
  faces[4 * i] = 128 + Math.round(across * size);
  faces[(4 * i) + 1] = 128 + Math.round(down * size);
}

/**
 * How one step of a flight of stairs rises: its back lies on the ground and it goes up evenly to its front, which faces
 * down the stairs. The step can be curved, and the sides of the flight can be slanted, such as along a wall.
 * @param {ReturnType<typeof edgesOf>} edges    The edges of the step
 * @param {ReturnType<typeof edgesOf>} next     Those of the next step, which can lie over the back of this one
 * @param {number} direction                    Which way the stairs go up: 0 is the top of the map, 90 its right side
 * @returns {(x: number, y: number) => number}  0 (the back) to 1 (the front) for a spot on the step or beside it
 */
function stepRise(edges, next, direction) {
  // Turn everything so that the stairs go straight up.
  const angle = (direction * Math.PI) / 180, sin = Math.sin(angle), cos = Math.cos(angle);
  const turn = (x, y) => [(x * cos) + (y * sin), (x * sin) - (y * cos)];
  /** How far up the front (1) or the back (-1) of a step is, straight up or down from a spot. */
  const lineOf = (edges, end) => {
    // Edges that face much more to the side than others are at the side of the flight.
    const facing = edges.map(({ inwards: [x, y] }) => end * ((x * sin) - (y * cos))), most = Math.max(...facing);
    const lines = edges.filter((edge, i) => facing[i] > most / 2).map(({ x1, y1, x2, y2 }) => [turn(x1, y1), turn(x2, y2)].sort((a, b) => a[0] - b[0]));
    if ( !lines.length ) return () => Infinity;
    // Sorted by how far to the side they are, because there can be many of them.
    const from = Math.min(...lines.map(([a]) => a[0])), to = Math.max(...lines.map(([, b]) => b[0]));
    const beside = Array.from({ length: Math.floor(to - from) + 1 }, (_, i) => {
      const near = lines.filter(([a, b]) => (a[0] <= from + i + 1) && (b[0] >= from + i));
      return near.length ? near : lines;
    });
    return (side, up) => {
      let least = Infinity, line = 0;
      for ( const [[side1, up1], [side2, up2]] of beside[Math.max(0, Math.min(beside.length - 1, Math.floor(side - from)))] ) {
        const on = Math.max(side1, Math.min(side2, side)), there = up1 + (((on - side1) * (up2 - up1)) / ((side2 - side1) || 1));
        const away = (100 * Math.abs(side - on)) + Math.abs(up - there);
        if ( away < least ) { least = away; line = there; }
      }
      return line;
    };
  };
  const frontAt = lineOf(edges, 1), backAt = lineOf(edges, -1), nextAt = lineOf(next, 1);
  return (x, y) => {
    const [side, up] = turn(x, y), covered = nextAt(side, up);
    if ( up >= covered ) return 0; // The next step lies there.
    const front = frontAt(side, up), back = Math.min(backAt(side, up), covered);
    return Math.max(0, Math.min(1, (back - up) / Math.max(0.001, back - front)));
  };
}

/** A raised part that goes further than this from the walls that block sight, in squares, is a floor and not a wall. */
const WALL_REACH = 1;

/** The corner of a platform is this far from the part of it that is no wall, and a little: the diagonal of WALL_REACH. */
const ROUND_CORNER = 1.5 * WALL_REACH;

/** A wall that starts at a platform is thinner than twice this, in squares. */
const THIN = 0.5 * WALL_REACH;

/** How close to such a wall a raised part has to come to belong to it. */
const TOUCHES = 0.1;

/** A raised part is a pillar and not a bit of wall if its middle is this deep inside it, for its length. For a square on its tip that is 0.35. */
const STOUT = 0.28;

/** A raised part goes on past the middle between two walls by more than this, in squares, if both of them are its sides. */
const TWO_SIDES = 0.07;

/**
 * How near to its ends, or to where another one crosses it, a wall can look thicker than it is, because the two are one there, in
 * squares. That is for a right angle or a wider one: at a sharper corner they are one for longer.
 */
const CORNER = 0.25;

/** People draw walls by hand: one that ends this close to another, in squares, ends at it. */
const MEETS = 0.05;

/** Two walls that meet at an angle this wide, in radians, go straight on. */
const GOES_ON = 2.9;

/** The most pieces of walls that can be told apart. Their numbers are kept as half floats, which are exact up to here. */
const MOST_WALLS = 2048;

/** The rows of wallTable: what the sight filter (sight.mjs) reads about each piece of a wall. See wallCells and joinTops. */
export const WALL_ROWS = Object.freeze(["ends", "thick", "corners", "top", "first", "last"]);

/** The most other pieces that it goes by where walls meet: they are in one pixel of a row. */
const MOST_OTHERS = 4;

/**
 * For each of these lines, the numbers of the ones that can touch it. It is one of them too.
 * @param {number[][]} lines    Across and down of both ends of each, in squares
 */
function closeTo(lines) {
  const cells = new Map(), size = 2, cell = value => Math.floor(value / size);
  const places = lines.map(([x1, y1, x2, y2]) => {
    // In each row of cells only the part of the line that is there, or a long one that slants would be in very many far from it.
    const list = [], across = down => x1 + ((x2 - x1) * Math.min(1, Math.max(0, (down - y1) / ((y2 - y1) || 1e-9))));
    for ( let y = cell(Math.min(y1, y2) - MEETS); y <= cell(Math.max(y1, y2) + MEETS); y++ ) {
      const from = across((y * size) - MEETS), to = across(((y + 1) * size) + MEETS);
      for ( let x = cell(Math.min(from, to) - MEETS); x <= cell(Math.max(from, to) + MEETS); x++ ) list.push(`${x},${y}`);
    }
    return list;
  });
  for ( const [n, list] of places.entries() ) {
    for ( const place of list ) cells.has(place) ? cells.get(place).push(n) : cells.set(place, [n]);
  }
  return places.map(list => [...new Set(list.flatMap(place => cells.get(place)))]);
}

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
 * Cut walls where others end at them or cross them. Then each of the pieces has one room on either side of it.
 * @param {number[][]} walls    Across and down of both ends of each wall, in squares
 * @returns {{wall: number[], line: number[], from: number, to: number, corners: number[], others: {piece: number, angle: number}[][],
 *   merged: number[]}[]}    Each piece: the wall that it is from, its own ends, and how far along the wall those are. Corners: the
 *   angle with the next piece in radians, at both ends on the left, then on the right. It is 0 if there is nothing on that side
 *   or if they go straight on. Others: the pieces that it meets, at both ends, each with that angle. Merged: how far from both
 *   ends it can look thicker than it is because of those, which leaves at least a fifth of it
 */
function cutWalls(walls) {
  const close = closeTo(walls), pieces = walls.flatMap((wall, n) => {
    const [x1, y1, x2, y2] = wall, length = Math.hypot(x2 - x1, y2 - y1), dx = (x2 - x1) / (length || 1), dy = (y2 - y1) / (length || 1), cuts = [];
    for ( const [a, b, c, d] of close[n].map(k => walls[k]) ) {
      // How far both ends of the other wall are from this one, and how far along it.
      const one = ((a - x1) * dy) - ((b - y1) * dx), other = ((c - x1) * dy) - ((d - y1) * dx), starts = Math.abs(one) < MEETS, ends = Math.abs(other) < MEETS;
      if ( !starts && !ends && (one * other > 0) ) continue;
      const from = ((a - x1) * dx) + ((b - y1) * dy), to = ((c - x1) * dx) + ((d - y1) * dy);
      if ( starts ) cuts.push(from);
      if ( ends ) cuts.push(to);
      if ( !starts && !ends ) cuts.push(from + (((to - from) * one) / (one - other)));
    }
    const at = cuts.filter(far => (far > MEETS) && (far < length - MEETS)).sort((a, b) => a - b).filter((far, i, all) => !i || (far - all[i - 1] > MEETS));
    return [...at, length].map((to, i) => {
      const from = at[i - 1] ?? 0;
      return { wall, line: [from, to].flatMap(far => [x1 + (far * dx), y1 + (far * dy)]), from, to, corners: [0, 0, 0, 0], others: [[], []] };
    });
  });

  const ends = pieces.flatMap(({ line: [x1, y1, x2, y2] }) => [[x1, y1, x2 - x1, y2 - y1], [x2, y2, x1 - x2, y1 - y2]]);
  const apart = (n, k) => Math.hypot(ends[n][0] - ends[k][0], ends[n][1] - ends[k][1]);
  for ( const [n, list] of closeTo(ends.map(([x, y]) => [x, y, x, y])).entries() ) {
    const [x, y, dx, dy] = ends[n], { corners, others } = pieces[n >> 1], second = n % 2;
    for ( const k of list ) {
      const next = ends[k];
      if ( (k >> 1 === n >> 1) || (Math.abs(next[0] - x) > 2 * MEETS) || (Math.abs(next[1] - y) > 2 * MEETS) ) continue;
      // Both ends of a very short piece can be that close to this one, or to the end of the other. Only the nearer of them meets it.
      if ( Math.min(apart(n ^ 1, k), apart(n, k ^ 1)) < apart(n, k) ) continue;
      const angle = Math.atan2((next[2] * dy) - (next[3] * dx), (next[2] * dx) + (next[3] * dy)), wide = Math.abs(angle);
      if ( wide < 0.1 ) continue; // They lie on each other.
      others[second].push({ piece: k >> 1, angle: wide });
      if ( wide > GOES_ON ) continue;
      const side = second + (((angle > 0) === !second) ? 0 : 2); // From its second end the piece goes the other way, and left is right.
      corners[side] = Math.min(corners[side] || wide, wide);
    }
  }
  for ( const piece of pieces ) {
    const far = piece.others.map(list => CORNER / Math.tan(Math.min(Math.PI / 2, ...list.map(({ angle }) => angle)) / 2));
    piece.merged = far.map(value => value * Math.min(1, (0.8 * (piece.to - piece.from)) / (far[0] + far[1])));
  }
  return pieces;
}

/**
 * Which cells of a raised part are a wall, and to which of the walls that block sight does each belong? What goes further than
 * WALL_REACH from those is not a wall, and neither is what lies around that: the rim and the corners of a platform are floor
 * like the rest of it. But a thin wall that starts at a platform is whole up to there.
 *
 * A pillar is seen and lit as a whole, however many walls end at it, run through it or go around it. So it counts as a thick
 * wall of its own, along its middle.
 * @param {{depth: Float32Array, left: number, top: number, w: number, h: number}} part    Its cells, with their depthInside
 * @param {object} map
 * @param {Float32Array} map.away             From nearestLines
 * @param {Uint32Array} map.nearest
 * @param {ReturnType<cutWalls>} map.walls    The walls that block sight, in pieces
 * @param {number} map.cols
 * @param {number} map.cells
 * @param {object[]} table                    The pieces found so far, to which this adds. Each has these, of four values each.
 *   Ends: across and down of both ends of the whole wall. Thick: half of how far that is from the walls on the other side of the
 *   raised part, or 0 if there are none; how far to the left that is; and from where to where along the wall this piece goes.
 *   Corners: from cutWalls. The rest is from joinTops, for which it also notes its number in walls (-1 for a pillar), and how
 *   far the raised part goes to the left and to the right of it
 * @returns {Uint16Array|null}    For each cell the number of its piece in the table, from 1 on, or 0. Null if the part doesn't touch any.
 */
function wallCells({ depth, left, top, w, h }, { away, nearest, walls, cols, cells }, table) {
  const on = k => ((top + Math.floor(k / w)) * cols) + left + (k % w);
  /** The piece of a wall nearest to a cell, how far along the wall that is, and how far to the left of it the cell is, in squares. */
  const beside = k => {
    const n = nearest[on(k)], [x1, y1, x2, y2] = walls[n].wall, length = Math.hypot(x2 - x1, y2 - y1) || 1, dx = (x2 - x1) / length, dy = (y2 - y1) / length;
    const x = ((left + (k % w) + 0.5) / cells) - x1, y = ((top + Math.floor(k / w) + 0.5) / cells) - y1;
    return { n, length, along: Math.min(length, Math.max(0, (x * dx) + (y * dy))), off: (x * dy) - (y * dx) };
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
  // The cells right around it too, because a sheer side is read from both sides of its outline.
  const next = k => (depth[k] < 0) && (depth[k] > -BESIDE) && [-w - 1, -w, 1 - w, -1, 1, w - 1, w, w + 1].some(step => own[k + step]);
  const numbered = numberOf => Uint16Array.from(own, (is, k) => (is || next(k)) ? numberOf(k) : 0);
  const pillar = !floor && (table.length < MOST_WALLS) && pillarIn(own, inside, w, h, cells);
  if ( pillar ) {
    const [x, y, wide, tall] = pillar, half = Math.min(wide, tall) / 2, [dx, dy] = (wide > tall) ? [wide / 2, 0] : [0, tall / 2], length = Math.max(wide, tall);
    const middle = [(left / cells) + x, (top / cells) + y];
    table.push({
      ends: [middle[0] - dx, middle[1] - dy, middle[0] + dx, middle[1] + dy], thick: [half, 0, 0, length], corners: [0, 0, 0, 0], n: -1, wide: [half, half]
    });
    return numbered(() => table.length);
  }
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
  // the middle, and the floor on that side is past the others. The ends don't tell: at a corner it goes on along the next wall.
  const sides = new Map(), numbers = new Map();
  for ( let k = 0; k < own.length; k++ ) {
    if ( !own[k] ) continue;
    const { n, along, length, off } = beside(k), { wall, from, to, merged } = walls[n], side = (off > 0) ? 0 : 1, far = sides.get(wall) ?? [[0, 0, 0], [0, 0, 0]];
    sides.set(wall, far);
    if ( !numbers.has(n) && (table.length + numbers.size < MOST_WALLS) ) numbers.set(n, table.length + numbers.size + 1);
    const [middle, edge, any] = far[side], atEnd = (along - from < merged[0]) || (to - along < merged[1]) || (Math.min(along, length - along) < Math.min(CORNER, 0.4 * length));
    far[side] = [Math.max(middle, atEnd ? 0 : Math.abs(off)), Math.max(edge, atEnd ? 0 : Math.abs(off) + inside[k]), Math.max(any, Math.abs(off))];
  }
  for ( const n of numbers.keys() ) {
    const { wall, from, to, corners } = walls[n], far = sides.get(wall);
    const [one, other] = far.map(([middle, edge]) => (edge - middle > TWO_SIDES) ? Math.min(2 * WALL_REACH, edge) : 0);
    table.push({ ends: wall, thick: [(one + other) / 2, (one - other) / 2, from, to], corners, n, wide: far.map(([, edge, any]) => edge || any) });
  }
  return numbered(k => numbers.get(nearest[on(k)]) ?? 0);
}

/**
 * Is this raised part a pillar? Then where is its middle, and how wide and tall is it, in squares?
 * @param {Uint8Array} own         1 for each of its cells
 * @param {Float32Array} inside    From edgeDistance
 * @param {number} w
 * @param {number} h
 * @param {number} cells
 * @returns {[number, number, number, number]|null}
 */
function pillarIn(own, inside, w, h, cells) {
  let left = w, right = -1, top = h, bottom = -1, deepest = 0;
  for ( let k = 0; k < own.length; k++ ) {
    if ( !own[k] ) continue;
    const x = k % w, y = Math.floor(k / w);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = y;
    deepest = Math.max(deepest, inside[k]);
  }
  const wide = (right + 1 - left) / cells, tall = (bottom + 1 - top) / cells, longest = Math.max(wide, tall);
  if ( (longest > 2 * WALL_REACH) || (deepest < STOUT * longest) ) return null;
  return [(left / cells) + (wide / 2), (top / cells) + (tall / 2), wide, tall];
}

/**
 * Where walls meet, their tops lie on each other. Work out how far each of them goes there, and which ones they are.
 * @param {ReturnType<cutWalls>} walls    The walls that block sight, in pieces
 * @param {object[]} table                The pieces with a raised part, from wallCells. This adds four values each. Top: how far
 *   it goes to the left and to the right of the wall, and how far on past the first and the last end of this piece, over the ones
 *   that it meets there. First, last: the numbers of those in the table, from 1 on, and 0 where there are no more
 */
function joinTops(walls, table) {
  // A piece can be in the table more than once, for each of the raised parts on it. The widest counts: the others can be a corner
  // of the next wall.
  const numbers = new Map(), width = piece => piece ? piece.wide[0] + piece.wide[1] : 0;
  for ( const [i, piece] of table.entries() ) {
    if ( width(piece) >= width(table[numbers.get(piece.n) - 1]) ) numbers.set(piece.n, i + 1);
  }
  for ( const piece of table ) {
    // Those that go straight on come last: they don't lie on this one. A very short one can meet it with both of its ends.
    const met = (walls[piece.n]?.others ?? [[], []]).map(list => list.filter(other => numbers.has(other.piece)).sort((a, b) => a.angle - b.angle)
      .filter((other, i, all) => all.findIndex(({ piece }) => piece === other.piece) === i)), own = Math.max(...piece.wide);
    // Up to the far side of the other wall, or the tip of the corner.
    const past = met.map(list => Math.max(0, ...list.filter(({ angle }) => angle <= GOES_ON).map(other => {
      const across = Math.max(...table[numbers.get(other.piece) - 1].wide);
      return Math.min((across + (own * Math.cos(other.angle))) / Math.sin(other.angle), 4 * Math.max(across, own));
    })));
    piece.top = [...piece.wide, ...past];
    [piece.first, piece.last] = met.map(list => Array.from({ length: MOST_OTHERS }, (_, i) => numbers.get(list[i]?.piece) ?? 0));
  }
}

/**
 * How much what stands on the ground close to a wall that blocks sight goes by the ground right under it, by how far away the
 * wall is: 0 to a little under 1. Something tall can lean over the wall there, to where it is dark.
 */
const standsBy = away => 0.999 * Math.min(1, Math.max(0, 2 * (1 - (away / WALL_REACH))));

/** The height of a cell on a sheet from mapHeights, of which the values start at i. */
const heightOf = (sheet, i) => sheet[i + 2] < 0 ? sheet[i + 1] : sheet[i];

/** Where the sides of areas meet, at most this many areas are told apart between four cells. The shader counts on it too. */
const LAYERS = 4;

/** How many of those places lie next to each other in the texture with their layers. */
const PLACES = 256;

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
 * the cell is (below 0 is outside), and how it is seen and lit (sight.mjs). From 1 on that is the number of the wall that a bit
 * of raised wall belongs to: read it from the cell itself. Between 0 and 1 it is for what else stands close to a wall that
 * blocks sight and can lean over it: how much it goes by the ground right under it. Up to BESIDE from a side it is about the
 * higher of the two there. Read between cells like any picture, the first three put sheer sides exactly at their outline, at
 * any angle, where a single height would make them jagged.
 *
 * Where the sides of two areas are close together, or one ends at another, that isn't enough: a cell knows one side. The
 * places between four cells where it would go wrong get a description of their own, which has the height and the depth of each
 * area there. See tellApart, and layersAt() in shader.mjs.
 * @param {object} map
 * @param {number} map.across             The map's size in squares
 * @param {number} map.down
 * @param {ReturnType<import("./plan.mjs").readArea>[]} map.areas
 * @param {[number, number]} [map.origin] Where the areas' positions are measured from, in squares
 * @param {(cols: number, rows: number) => Float32Array} [map.ground]   The heights underneath the areas, if not all 0
 * @param {[number, number, number, number][]} [map.walls]   The walls that block sight: across and down of both ends, in squares
 * @param {number} [map.cells]           How finely to divide it, from cellsPerSquare
 * @returns {{sheet: Float32Array, faces: Uint8Array, layers: {numbers: Float32Array, cols: number, rows: number}, cols: number,
 *   rows: number, cells: number, low: number, high: number, walled: boolean, wallTable: Float32Array}}
 *   faces: for each cell which way its sheer side faces (see noteSide), and the number of its place in the layers, or 0.
 *   walled: does any raised part belong to a wall that blocks sight? wallTable: those walls, as a picture of six rows with a
 *   pixel for each piece of them, see WALL_ROWS
 */
export function mapHeights({ across, down, areas, origin = [0, 0], ground, walls = [], cells = cellsPerSquare(across, down) }) {
  const cols = Math.ceil(across) * cells, rows = Math.ceil(down) * cells;
  const sheet = new Float32Array(4 * cols * rows), floor = ground?.(cols, rows);
  for ( let i = 0; i < sheet.length; i += 4 ) {
    if ( floor ) sheet[i] = sheet[i + 1] = floor[i / 4];
    sheet[i + 2] = -AROUND;
  }
  const faces = new Uint8Array(sheet.length), sides = new Uint8Array(cols * rows), laid = [];
  new Uint32Array(faces.buffer).fill(0x8080); // 128 and 128 for each cell: no arrow, see noteSide.
  const notes = { faces, tops: new Float32Array(cols * rows).fill(-Infinity), blend: BLEND * cells };

  const pieces = cutWalls(walls), table = [];
  const blocked = walls.length ? { ...nearestLines(pieces.map(({ line }) => line), cols, rows, cells), walls: pieces, cols, cells } : null;
  const inCells = part => part.map(ring => ring.map(([x, y]) => [(x + origin[0]) * cells, (y + origin[1]) * cells]));
  for ( const { shape, height, base, slope, direction, climb = 0, parts } of areas ) {
    // Stairs without a base stand on what was there before them, which each step covers for the ones after it.
    const covered = ((shape === "stairs") && (base === undefined)) ? new Float32Array(cols * rows).fill(NaN) : null;
    for ( const [n, part] of parts.entries() ) {
      const rings = inCells(part), edges = edgesOf(rings);
      const xs = rings[0].map(p => p[0]), ys = rings[0].map(p => p[1]);
      const left = Math.max(0, Math.floor(Math.min(...xs)) - AROUND), right = Math.min(cols, Math.ceil(Math.max(...xs)) + AROUND);
      const top = Math.max(0, Math.floor(Math.min(...ys)) - AROUND), bottom = Math.min(rows, Math.ceil(Math.max(...ys)) + AROUND);
      const w = right - left, h = bottom - top;
      if ( (w <= 0) || (h <= 0) ) continue;

      const { depth, nearest } = depthInside(edges, left, top, w, h);
      const cell = { cellWidth: 1 / cells, cellHeight: 1 / cells };
      let rise = null;
      if ( shape === "stairs" ) {
        const riseAt = stepRise(edges, edgesOf(inCells(parts[n + 1] ?? [])), direction ?? 0);
        rise = depth.map((deep, k) => (deep > -AROUND) ? riseAt(left + (k % w) + 0.5, top + Math.floor(k / w) + 0.5) : 0);
      }
      else if ( shape !== "level" ) {
        const solid = Uint8Array.from(depth, d => (d < 0 ? 0 : 1));
        const open = { left: !left, top: !top, right: right >= Math.floor(across * cells), bottom: bottom >= Math.floor(down * cells) };
        rise = (shape === "leaning") ? leaningRise(solid, w, h, { ...cell, direction }) : rootedRise(edgeDistance(solid, w, h, { ...cell, open }), { slope });
      }
      const climbed = (climb * (n + 1)) / parts.length;
      const foot = (x, y) => { const i = ((top + y) * cols) + left + x; return Number.isNaN(covered[i]) ? heightOf(sheet, 4 * i) : covered[i]; };

      const wall = (blocked && (shape === "level") && (height > 0)) ? wallCells({ depth, left, top, w, h }, blocked, table) : null;

      const rooted = (shape === "rooted") && (base === undefined);
      const heights = (rooted || (shape === "level")) ? null : new Float32Array(w * h);
      laid.push({ left, top, w, h, depth, height, heights, lift: rooted ? rise : null });
      for ( let y = 0, k = 0; y < h; y++ ) {
        for ( let x = 0, i = 4 * (((top + y) * cols) + left); x < w; x++, k++, i += 4 ) {
          const deep = depth[k];
          if ( rooted ) {
            // It has no sheer sides of its own, and raises both sides of any that it stands on.
            if ( deep >= 0 ) for ( const j of [i, i + 1] ) sheet[j] += (height - sheet[j]) * rise[k];
            continue;
          }
          if ( deep <= -AROUND ) continue;
          // What lies underneath here, and just outside the outline? That can be on the far side of an earlier area's side.
          const under = heightOf(sheet, i);
          const from = base ?? (covered && ((deep >= 0) ? foot(x, y) : footBeside(depth, w, h, x, y, foot))) ?? under;
          const own = from + climbed + ((height - from - climb) * (rise ? rise[k] : 1));
          if ( covered && (deep >= 0) ) covered[i / 4] = from;
          if ( heights ) heights[k] = own;
          if ( deep < AROUND ) {
            sides[i / 4] = Math.min(2, sides[i / 4] + 1);
            noteSide(notes, i / 4, edges[nearest[k]], left + x + 0.5, top + y + 0.5, deep, own, under);
          }
          const beside = Math.abs(deep) < BESIDE;
          if ( (deep < 0) && !beside && (Math.abs(sheet[i + 2]) < BESIDE) ) continue; // Another side is nearer.
          const shared = (deep >= 0) && (Math.abs(sheet[i + 2]) < deep + 0.5);
          const outside = shared ? sheet[i + (sheet[i + 2] < 0 ? 0 : 1)] : under;
          sheet[i] = (beside || (deep >= 0)) ? own : under;
          sheet[i + 1] = (beside || (deep < 0)) ? outside : own;
          sheet[i + 2] = deep;
          // A sheer side is read from both sides of its outline, and what it shows there belongs to whatever is higher.
          const higher = own - outside;
          if ( (deep >= BESIDE) || (beside && ((higher > 0) || (!higher && (deep >= 0)))) ) {
            sheet[i + 3] = wall ? wall[k] : (blocked && (height > 0)) ? standsBy(blocked.away[i / 4]) : 0;
          }
        }
      }
    }
  }
  const layers = tellApart({ sheet, faces, cols, rows, sides, laid, floor });

  let low = 0, high = 0;
  for ( let i = 0; i < sheet.length; i += 4 ) {
    const height = heightOf(sheet, i);
    if ( height < low ) low = height;
    else if ( height > high ) high = height;
  }
  joinTops(pieces, table);
  const wallTable = Float32Array.from(WALL_ROWS.flatMap(what => table.flatMap(wall => wall[what])));
  return { sheet, faces, layers, cols, rows, cells, low, high, walled: table.length > 0, wallTable };
}

/**
 * Find the places between four cells where the sheet is wrong, because a cell knows only one side, and describe the areas that
 * meet there one by one, from the top one down. The number of the place goes into the faces of its first cell.
 * @param {object} field
 * @param {Uint8Array} field.sides    How many parts have their outline near each cell: 0, 1, or 2 for more
 * @param {object[]} field.laid       Each part of the areas in the order they lie on each other: where its cells are, how
 *   deep inside it they are, and its height there. Or the lift it gives to what lies underneath.
 * @returns {{numbers: Float32Array, cols: number, rows: number}}    Height and depth for each of four cells and each layer
 */
function tellApart({ sheet, faces, cols, rows, sides, laid, floor }) {
  const places = [], most = laid.length + 1;
  const heights = new Float32Array(4 * most), depths = new Float32Array(4 * most), used = new Uint8Array(most);
  const between = (values, i, u, v) => (((values[i] * (1 - u)) + (values[i + 1] * u)) * (1 - v)) + (((values[i + 2] * (1 - u)) + (values[i + 3] * u)) * v);
  const own = [0, 1, 2].map(() => new Float32Array(4));
  for ( let y = 0; y < rows - 1; y++ ) {
    if ( !sides.subarray(y * cols, (y + 2) * cols).includes(2) ) continue;
    const near = laid.filter(({ top, h }) => (y >= top - 1) && (y < top + h));
    for ( let x = 0, i = y * cols; x < cols - 1; x++, i++ ) {
      if ( Math.max(sides[i], sides[i + 1], sides[i + cols], sides[i + cols + 1]) < 2 ) continue;
      const four = [i, i + 1, i + cols, i + cols + 1];

      // The areas here, from the bottom up.
      let count = 1;
      for ( let c = 0; c < 4; c++ ) { heights[c] = floor ? floor[four[c]] : 0; depths[c] = AROUND; }
      for ( const part of near ) {
        const at = x - part.left, down = y - part.top;
        if ( (at < -1) || (at >= part.w) ) continue;
        let least = AROUND, deepest = -AROUND;
        for ( let c = 0; c < 4; c++ ) {
          const col = at + (c & 1), row = down + (c >> 1), k = (row * part.w) + col;
          const inside = (col >= 0) && (row >= 0) && (col < part.w) && (row < part.h), depth = inside ? part.depth[k] : -AROUND;
          depths[(4 * count) + c] = depth;
          heights[(4 * count) + c] = inside && part.heights ? part.heights[k] : part.height;
          least = Math.min(least, depth);
          deepest = Math.max(deepest, depth);
          if ( part.lift && (depth >= 0) ) for ( let j = c; j < 4 * count; j += 4 ) heights[j] += (part.height - heights[j]) * part.lift[k];
        }
        if ( part.lift || (deepest <= 0) ) continue;
        // Nothing shows from under one that covers all four.
        if ( least >= 0 ) {
          for ( let c = 0; c < 4; c++ ) { heights[c] = heights[(4 * count) + c]; depths[c] = AROUND; }
          count = 1;
        }
        else count++;
      }

      // Is what the sheet says right? Look at 16 spots, and at the cells themselves: an outline can cut off just a corner.
      for ( let c = 0; c < 4; c++ ) for ( let j = 0; j < 3; j++ ) own[j][c] = sheet[(4 * four[c]) + j];
      let wrong = false;
      used.fill(0, 0, count);
      for ( let spot = 0; spot < 20; spot++ ) {
        const u = (spot < 16) ? (0.5 + (spot % 4)) / 4 : spot & 1, v = (spot < 16) ? (0.5 + (spot >> 2)) / 4 : (spot >> 1) & 1;
        let n = count - 1;
        while ( n && (between(depths, 4 * n, u, v) < 0) ) n--;
        used[n] = 1;
        const is = between(own[between(own[2], 0, u, v) < 0 ? 1 : 0], 0, u, v), should = between(heights, 4 * n, u, v);
        wrong ||= Math.abs(is - should) > 0.02 * (Math.abs(is) + Math.abs(should));
      }
      if ( !wrong || (places.length >= 65535) ) continue;

      const place = new Float32Array(8 * LAYERS).fill(-AROUND);
      const show = Array.from({ length: count }, (_, n) => count - 1 - n).filter(n => used[n]);
      if ( show.length > LAYERS ) show.splice(LAYERS - 1, show.length - LAYERS);
      for ( const [layer, n] of show.entries() ) {
        for ( let c = 0; c < 4; c++ ) {
          place[(8 * layer) + (2 * c)] = heights[(4 * n) + c];
          place[(8 * layer) + (2 * c) + 1] = (layer === show.length - 1) ? AROUND : depths[(4 * n) + c];
        }
      }
      places.push(place);
      faces[(4 * i) + 2] = places.length & 255;
      faces[(4 * i) + 3] = places.length >> 8;
    }
  }

  // In the texture a layer is 2 by 2 numbers, and the layers of a place are below each other.
  const across = 2 * PLACES, tall = 2 * LAYERS * Math.max(1, Math.ceil(places.length / PLACES)), numbers = new Float32Array(2 * across * tall);
  for ( const [n, place] of places.entries() ) {
    const start = 2 * ((2 * LAYERS * Math.floor(n / PLACES) * across) + (2 * (n % PLACES)));
    for ( let j = 0; j < 2 * LAYERS; j++ ) numbers.set(place.subarray(4 * j, 4 * (j + 1)), start + (2 * j * across));
  }
  return { numbers, cols: across, rows: tall };
}

/** Where to look for the walls beside a door, in squares: past its ends and a little before them, and to both sides of it. */
const DOORPOST = Object.freeze({ past: 0.5, before: 0.25, aside: 0.25, step: 0.05 });

/**
 * What a door stands on, and how high the walls are that it stands between.
 *
 * Only raised walls count, and not a platform or stairs next to the door. A door is no higher than what it hangs in, so of the
 * walls at its two ends the lower one counts, and without a raised wall at both ends it has none.
 * @param {ReturnType<typeof mapHeights>} field
 * @param {[number, number, number, number]} door    Across and down of both its ends, in squares from the map's top left corner
 * @returns {{floor: number, wall: number}}          The height of the floor, and that of the walls or 0
 */
export function besideDoor({ sheet, cols, rows, cells }, [x1, y1, x2, y2]) {
  const length = Math.hypot(x2 - x1, y2 - y1), along = [(x2 - x1) / length, (y2 - y1) / length];
  /** What is this far along the door from its first end, and this far to the side? */
  const at = (far, aside) => {
    const col = Math.floor((x1 + (far * along[0]) - (aside * along[1])) * cells);
    const row = Math.floor((y1 + (far * along[1]) + (aside * along[0])) * cells);
    if ( !((col >= 0) && (row >= 0) && (col < cols) && (row < rows)) ) return { height: 0, isWall: false };
    const i = 4 * ((row * cols) + col);
    return { height: heightOf(sheet, i), isWall: sheet[i + 3] >= 1 };
  };
  const wallAt = (end, way) => {
    const { past, before, aside, step } = DOORPOST;
    let most = 0;
    for ( let far = -before; far <= past; far += step ) {
      for ( let off = -aside; off <= aside; off += step ) {
        const { height, isWall } = at(end + (way * far), off);
        if ( isWall ) most = Math.max(most, height);
      }
    }
    return most;
  };
  // Most of the doorway decides, so that a post in the middle doesn't count.
  const floorAt = aside => [0.3, 0.4, 0.5, 0.6, 0.7].map(part => at(part * length, aside).height).sort((a, b) => a - b)[2];
  // On the edge of a platform or a pit it stands on the ground beside that.
  const [one, other] = [floorAt(-0.05), floorAt(0.05)];
  return { floor: (Math.abs(one) < Math.abs(other)) ? one : other, wall: Math.min(wallAt(0, -1), wallAt(length, 1)) };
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
 * Which walls are close to something raised? The others make no difference to the sheet of heights, so a change to them is no
 * reason to work it out again.
 * @param {[number, number, number, number][]} walls    Across and down of both ends, in squares from the map's corner
 * @param {ReturnType<import("./plan.mjs").readArea>[]} areas
 * @param {[number, number]} origin                     Where the areas' positions are measured from
 */
export function wallsBeside(walls, areas, origin) {
  const near = 2 * WALL_REACH, parts = areas.filter(({ height }) => height > 0).flatMap(area => area.parts).map(rings => ({ rings, reach: reachOf(rings.flat()) }));
  const isBeside = (rings, x, y) => (rings.filter(ring => inRing(ring, x, y)).length === 1)
    || rings.some(ring => ring.some((from, i) => distanceToLine(x, y, from, ring[(i + 1) % ring.length]) < near));
  return walls.filter(wall => {
    const [x1, y1, x2, y2] = wall.map((value, i) => value - origin[i % 2]);
    const around = [Math.min(x1, x2) - near, Math.max(x1, x2) + near, Math.min(y1, y2) - near, Math.max(y1, y2) + near];
    // Spots at most a square apart don't miss anything within WALL_REACH.
    const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1)) || 1, along = Array.from({ length: steps + 1 }, (_, i) => i / steps);
    return parts.some(({ rings, reach }) => overlap(reach, around) && along.some(t => isBeside(rings, x1 + ((x2 - x1) * t), y1 + ((y2 - y1) * t))));
  });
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

/**
 * The sheet of heights for the graphics card. There the fourth value of the cells around a place with layers is below 0, so that
 * whoever reads the sheet knows where to look for those: minus what it was, or minus 1/1024 if it was 0.
 * @param {ReturnType<typeof mapHeights>} field
 * @returns {Uint16Array}    As from toHalfFloats
 */
export function sheetForCard({ sheet, faces, cols }) {
  const halves = toHalfFloats(sheet);
  for ( let i = 0; i < faces.length; i += 4 ) {
    if ( !faces[i + 2] && !faces[i + 3] ) continue;
    for ( const at of [i, i + 4, i + (4 * cols), i + (4 * cols) + 4] ) halves[at + 3] = 0x8000 | Math.max(0x1400, halves[at + 3]);
  }
  return halves;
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
