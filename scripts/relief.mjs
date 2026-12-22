/**
 * The maths behind the parallax, with no Foundry globals so it can be unit tested and used by the preview tool.
 *
 * The map is seen by a camera hanging above the middle of the screen. Something that stands above the ground looks as
 * if it leans away from the middle of the screen, more so the higher it is and the further out it is; something below
 * the ground leans towards the middle. A spot p that leans by `lean` is seen at c + (p - c) * (1 + lean), where c is
 * the middle of the screen. Every picture uses the same rule, so things of the same height stay lined up.
 *
 * Positions inside a picture run from 0 to 1, across and down from its top left corner. Heights are in the scene's own
 * units (such as feet), and lengths along the ground are in grid squares.
 */

/** How far something one square high leans in the corner of the screen, in squares, at 100% strength. */
export const LEAN = 0.1;

/** Nothing leans further than this towards the middle of the screen, however deep it is. */
export const DEEPEST = -0.9;

/** The most cells a map's sheet of heights has, and the most along one side of a square. */
const MOST_CELLS = 2_500_000;
const FINEST = 32;

/* -------------------------------------------- */
/*  The view                                    */
/* -------------------------------------------- */

/**
 * How the map is seen.
 * @typedef {object} View
 * @property {number} x           The middle of the screen, in screen pixels
 * @property {number} y
 * @property {number} width       The screen's size in pixels
 * @property {number} height
 * @property {number} unit        How many screen pixels one unit of height is (a foot, say) along the ground
 * @property {number} strength    1 is normal, 0 is flat
 */

/**
 * How much something leans for each unit of its height. In the corner of the screen that comes to LEAN times its
 * height, at any zoom: zooming out is like the camera rising.
 * @param {View} view
 */
export function leanPerUnit({ width, height, unit, strength }) {
  const corner = Math.hypot(width, height) / 2;
  return corner > 0 ? (LEAN * strength * unit) / corner : 0;
}

/**
 * Where a point is inside a picture.
 * @param {ArrayLike<number>} corners   The picture's corners [x, y, ...]: top left, top right, bottom right, bottom left
 * @param {number} x
 * @param {number} y
 * @returns {[number, number]}
 */
export function toPicture(corners, x, y) {
  const [ox, oy] = corners;
  const ax = corners[2] - ox, ay = corners[3] - oy;
  const bx = corners[6] - ox, by = corners[7] - oy;
  const area = (ax * by) - (ay * bx);
  if ( !area ) return [0, 0];
  const dx = x - ox, dy = y - oy;
  return [((dx * by) - (dy * bx)) / area, ((ax * dy) - (ay * dx)) / area];
}

/** The reverse of toPicture. */
export function fromPicture(corners, u, v) {
  const [ox, oy] = corners;
  return [
    ox + (u * (corners[2] - ox)) + (v * (corners[6] - ox)),
    oy + (u * (corners[3] - oy)) + (v * (corners[7] - oy))
  ];
}

/**
 * The part of the ground that a leaning picture can cover, in the picture's own coordinates.
 * @param {[number, number]} centre   The middle of the screen, inside the picture
 * @param {number} low                The lean of the picture's lowest part
 * @param {number} high               The lean of its highest part
 * @returns {[number, number, number, number]}    left, top, right, bottom
 */
export function coveredArea([cx, cy], low, high) {
  const grow = c => {
    const ends = [low, high].flatMap(lean => [c - (c * (1 + lean)), c + ((1 - c) * (1 + lean))]);
    return [Math.min(...ends), Math.max(...ends)];
  };
  const [left, right] = grow(cx);
  const [top, bottom] = grow(cy);
  return [left, top, right, bottom];
}

/**
 * Everything the shader needs to know about where a picture is in the current view.
 * @param {ArrayLike<number>} corners   The picture's corners on the screen, as for toPicture
 * @param {View} view
 * @param {object} heights
 * @param {number} heights.low          The lowest height in the picture
 * @param {number} heights.high         The highest
 * @param {number} [heights.foot]       The height of the ground that its outline stands on, if it does. Anything lower
 *                                      than that can only be seen within the outline.
 * @param {boolean} [heights.endless]   Does it go on past its edges? Then it is only drawn within them.
 * @returns {{perUnit: number, range: [number, number], centre: number[], quad: number[]}}   How much each unit of
 *   height leans, the least and most anything leans, the middle of the screen, and the corners of the part of the
 *   screen the picture covers: each on the screen, then inside the picture
 */
export function placePicture(corners, view, { low, high, foot = low, endless = false }) {
  const perUnit = leanPerUnit(view);
  const [least, most, own] = [low, high, foot].map(height => Math.max(DEEPEST, height * perUnit));
  const centre = toPicture(corners, view.x, view.y);
  const [left, top, right, bottom] = endless ? [0, 0, 1, 1] : coveredArea(centre, own, most);
  const quad = [[left, top], [right, top], [right, bottom], [left, bottom]]
    .flatMap(([u, v]) => [...fromPicture(corners, u, v), u, v]);
  return { perUnit, range: [least, most], centre: [view.x, view.y, ...centre], quad };
}

/**
 * Which sides of a picture run off the edge of the map? The piece carries on past them, so they are not its foot.
 * @param {ArrayLike<number>} corners   The picture's corners in the scene
 * @param {{left: number, top: number, right: number, bottom: number}} map    The scene's edges
 * @param {number} [slack=2]            How close to the edge counts as on it, in pixels
 * @returns {{top: boolean, right: boolean, bottom: boolean, left: boolean}}
 */
export function openSides(corners, map, slack = 2) {
  const off = [
    (x, y) => x <= map.left + slack, (x, y) => x >= map.right - slack,
    (x, y) => y <= map.top + slack, (x, y) => y >= map.bottom - slack
  ];
  const side = (i, j) => off.some(past => past(corners[2 * i], corners[(2 * i) + 1]) && past(corners[2 * j], corners[(2 * j) + 1]));
  return { top: side(0, 1), right: side(1, 2), bottom: side(2, 3), left: side(3, 0) };
}

/** Does a picture lie wholly on the map? Then it is cut off at the map's edge when it leans over it. */
export function liesOnMap(corners, map, slack = 2) {
  for ( let i = 0; i < 8; i += 2 ) {
    if ( (corners[i] < map.left - slack) || (corners[i] > map.right + slack) ) return false;
    if ( (corners[i + 1] < map.top - slack) || (corners[i + 1] > map.bottom + slack) ) return false;
  }
  return true;
}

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
 * @param {ReturnType<typeof openSides>} [options.open]   Sides the piece carries on past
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

/** How finely to divide a map of this many squares into cells: the number of cells along one side of a square. */
export function cellsPerSquare(across, down) {
  return Math.min(FINEST, Math.max(1, Math.floor(Math.sqrt(MOST_CELLS / (across * down)))));
}

/**
 * How much of each cell belongs to a part, from 0 outside it to 1 inside. It goes evenly from one to the other across
 * the outline, so that the sides of a sheer drop are smooth when they are seen stretched out.
 * @param {[number, number][][]} rings    The part's outline and the holes in it, in cells
 * @param {number} left                   The first column and row to look at, and how many
 * @param {number} top
 * @param {number} cols
 * @param {number} rows
 * @returns {Float32Array}
 */
function coverage(rings, left, top, cols, rows) {
  const BAND = 1; // How far from the outline it is still in between, in cells
  const cover = new Float32Array(cols * rows);
  const edges = rings.flatMap(ring => ring.map((from, i) => [from, ring[(i + 1) % ring.length]]));

  // Which cells have their middle inside?
  const crossings = [];
  for ( let row = 0; row < rows; row++ ) {
    const y = top + row + 0.5;
    crossings.length = 0;
    for ( const [[x1, y1], [x2, y2]] of edges ) {
      if ( (y1 > y) !== (y2 > y) ) crossings.push(x1 + (((y - y1) * (x2 - x1)) / (y2 - y1)) - left - 0.5);
    }
    crossings.sort((a, b) => a - b);
    for ( let i = 0; i + 1 < crossings.length; i += 2 ) {
      const from = Math.max(0, Math.ceil(crossings[i])), to = Math.min(cols, Math.ceil(crossings[i + 1]));
      if ( to > from ) cover.fill(1, (row * cols) + from, (row * cols) + to);
    }
  }

  // How far are the cells along the outline from it?
  const distance = new Map();
  for ( const [[x1, y1], [x2, y2]] of edges ) {
    const dx = x2 - x1, dy = y2 - y1, length = Math.hypot(dx, dy);
    if ( !length ) continue;
    const reach = dy ? (BAND * length) / Math.abs(dy) : Infinity;
    const first = Math.max(0, Math.floor(Math.min(y1, y2) - BAND - top)), last = Math.min(rows - 1, Math.ceil(Math.max(y1, y2) + BAND - top));
    for ( let row = first; row <= last; row++ ) {
      const y = top + row + 0.5, on = dy ? x1 + (((y - y1) * dx) / dy) : x1;
      const from = Math.max(0, Math.floor(Math.max(Math.min(x1, x2) - BAND, on - reach) - left - 0.5));
      const to = Math.min(cols - 1, Math.ceil(Math.min(Math.max(x1, x2) + BAND, on + reach) - left - 0.5));
      for ( let col = from; col <= to; col++ ) {
        const x = left + col + 0.5;
        const along = Math.min(1, Math.max(0, (((x - x1) * dx) + ((y - y1) * dy)) / (length * length)));
        const away = Math.hypot(x - x1 - (along * dx), y - y1 - (along * dy));
        const at = (row * cols) + col;
        if ( away < (distance.get(at) ?? BAND) ) distance.set(at, away);
      }
    }
  }
  for ( const [at, away] of distance ) cover[at] = 0.5 + ((cover[at] ? away : -away) / (2 * BAND));
  return cover;
}

/**
 * Work out the height of every spot on a map. A later area lies on top of the earlier ones.
 * @param {object} map
 * @param {number} map.across             The map's size in squares
 * @param {number} map.down
 * @param {ReturnType<import("./plan.mjs").readArea>[]} map.areas
 * @param {[number, number]} [map.origin] Where the areas' positions are measured from, in squares
 * @param {(cols: number, rows: number) => Float32Array} [map.ground]   The heights underneath the areas, if not all 0
 * @returns {{heights: Float32Array, cols: number, rows: number, cells: number, low: number, high: number}}
 */
export function mapHeights({ across, down, areas, origin = [0, 0], ground }) {
  const cells = cellsPerSquare(across, down);
  const cols = Math.ceil(across) * cells, rows = Math.ceil(down) * cells;
  const heights = ground?.(cols, rows) ?? new Float32Array(cols * rows);

  for ( const { shape, height, base, slope, direction, parts } of areas ) {
    for ( const part of parts ) {
      const rings = part.map(ring => ring.map(([x, y]) => [(x + origin[0]) * cells, (y + origin[1]) * cells]));
      const xs = rings[0].map(p => p[0]), ys = rings[0].map(p => p[1]);
      const left = Math.max(0, Math.floor(Math.min(...xs)) - 1), right = Math.min(cols, Math.ceil(Math.max(...xs)) + 1);
      const top = Math.max(0, Math.floor(Math.min(...ys)) - 1), bottom = Math.min(rows, Math.ceil(Math.max(...ys)) + 1);
      const w = right - left, h = bottom - top;
      if ( (w <= 0) || (h <= 0) ) continue;

      const cover = coverage(rings, left, top, w, h);
      const cell = { cellWidth: 1 / cells, cellHeight: 1 / cells };
      let rise = null;
      if ( shape !== "level" ) {
        const solid = Uint8Array.from(cover, c => (c >= 0.5 ? 1 : 0));
        const open = { left: !left, top: !top, right: right >= Math.floor(across * cells), bottom: bottom >= Math.floor(down * cells) };
        rise = (shape === "leaning") ? leaningRise(solid, w, h, { ...cell, direction })
          : rootedRise(edgeDistance(solid, w, h, { ...cell, open }), { slope });
      }
      for ( let y = 0, i = 0; y < h; y++ ) {
        for ( let x = 0, k = ((top + y) * cols) + left; x < w; x++, i++, k++ ) {
          if ( !cover[i] ) continue;
          const under = heights[k], from = base ?? under;
          heights[k] += (from + ((height - from) * (rise ? rise[i] : 1)) - under) * cover[i];
        }
      }
    }
  }

  let low = 0, high = 0;
  for ( const height of heights ) {
    if ( height < low ) low = height;
    else if ( height > high ) high = height;
  }
  return { heights, cols, rows, cells, low, high };
}

/** Below this lean a sunken spot can be seen further away than nearbyHeights allows for. */
export const SKIP_DOWN_TO = -1 / 3;

/**
 * The lowest and highest height that can be seen in each square of a map, allowing for how far things lean. Where both
 * are 0 the map looks flat, so there is nothing to work out.
 * @param {ReturnType<typeof mapHeights>} field
 * @param {number} lean    How far something one unit high leans at most, in squares
 * @returns {{cols: number, rows: number, range: Float32Array}}    For each square, row by row: lowest, highest
 */
export function nearbyHeights({ heights, cols, rows, cells }, lean) {
  const across = cols / cells, down = rows / cells;
  const own = new Float32Array(across * down * 2);
  for ( let y = 0, i = 0; y < rows; y++ ) {
    const row = Math.floor(y / cells) * across;
    for ( let x = 0; x < cols; x++, i++ ) {
      const at = 2 * (row + Math.floor(x / cells));
      if ( heights[i] < own[at] ) own[at] = heights[i];
      else if ( heights[i] > own[at + 1] ) own[at + 1] = heights[i];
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

/** Pack numbers into half floats, the smallest kind that every graphics card can blend between. */
export function toHalfFloats(values) {
  const bits = new Uint32Array(Float32Array.from(values).buffer);
  return Uint16Array.from(bits, f => {
    const sign = (f >>> 16) & 0x8000, exponent = ((f >>> 23) & 0xff) - 112;
    if ( exponent <= 0 ) return sign;
    if ( exponent >= 31 ) return sign | 0x7bff;
    return sign | Math.min(0x7bff, ((exponent << 10) | ((f >>> 13) & 0x3ff)) + ((f >>> 12) & 1));
  });
}
