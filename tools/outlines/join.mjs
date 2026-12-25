/**
 * Joins outlines into one, and cuts some off others.
 *
 * It all happens on a fine grid of whole numbers. Sums with those are exact, so it doesn't matter whether outlines cross,
 * touch, lie on top of each other or miss each other by a hair: nothing is lost and no slivers are left over.
 */

/** The steps of that grid in a square. */
const STEPS = 100_000;

/** How large a ring is, in squares on the map. Below 0 if it goes round anticlockwise. */
export const areaOf = ring => ring.reduce((sum, [x, y], i) => sum + (ring.at(i - 1)[0] * y) - (x * ring.at(i - 1)[1]), 0) / 2;

/** On which side of a line a spot is: above 0 is to its right on the map, seen from its start. */
const sideOf = ({ from, to }, [x, y]) => ((to[0] - from[0]) * (y - from[1])) - ((to[1] - from[1]) * (x - from[0]));

/**
 * Cut lines wherever they meet, so that two of them only ever have an end in common, or everything.
 *
 * Where they cross is rounded to the grid, which moves them a little. No line may get to the other side of an end or a crossing
 * by that, so each line that runs through the square of one step around such a spot is led through the spot itself. The
 * squares cover the grid without overlapping: what is right between two of them belongs to the one further right or down.
 */
function cutLines(lines) {
  // They go from left to right here, so that two lines on top of each other are always cut in the same way.
  const sorted = lines.map(({ from, to, kind }) => {
    const back = (from[0] - to[0] || from[1] - to[1]) > 0;
    return { from: back ? to : from, to: back ? from : to, back, kind, top: Math.min(from[1], to[1]), bottom: Math.max(from[1], to[1]) };
  }).sort((a, b) => a.from[0] - b.from[0]);

  const found = new Map(sorted.flatMap(({ from, to }) => [from, to]).map(spot => [String(spot), spot]));
  for ( const [i, a] of sorted.entries() ) {
    for ( let j = i + 1; (j < sorted.length) && (sorted[j].from[0] < a.to[0]); j++ ) {
      const b = sorted[j];
      if ( (b.top >= a.bottom) || (b.bottom <= a.top) ) continue;
      const start = sideOf(b, a.from), end = sideOf(b, a.to);
      if ( (start * end >= 0) || (sideOf(a, b.from) * sideOf(a, b.to) >= 0) ) continue;
      // This has to be exact, because of the crossings that are right between two squares.
      const whole = BigInt(Math.abs(start) + Math.abs(end)), spot = [0, 1].map(axis => {
        const long = a.to[axis] - a.from[axis], [near, part] = (long < 0) ? [a.to[axis], end] : [a.from[axis], start];
        return near + Number(((2n * BigInt(Math.abs(long)) * BigInt(Math.abs(part))) + whole) / (2n * whole));
      });
      found.set(String(spot), spot);
    }
  }

  const spots = [...found.values()].sort((a, b) => a[0] - b[0]);
  let first = 0;
  return sorted.flatMap(line => {
    const { from, to, back, kind, top, bottom } = line, dx = to[0] - from[0], dy = to[1] - from[1], through = [];
    // How far to a side a square may be from a line that runs through it, and from one that only touches its top left corner.
    const most = (Math.abs(dx) + Math.abs(dy)) / 2, corner = (dx - dy) / 2;
    while ( spots[first][0] < from[0] ) first++;
    for ( let i = first; (i < spots.length) && (spots[i][0] <= to[0]); i++ ) {
      const [x, y] = spots[i], side = sideOf(line, spots[i]);
      if ( (y < top) || (y > bottom) || ((Math.abs(side) >= most) && (side !== corner)) ) continue;
      through.push({ spot: spots[i], far: (x * dx) + (y * dy) });
    }
    through.sort((a, b) => a.far - b.far);
    if ( back ) through.reverse();
    return through.slice(1).map(({ spot }, i) => ({ from: through[i].spot, to: spot, kind }));
  });
}

/**
 * The outlines of everything that lies in any of these rings, and in none of those to cut off.
 * @param {[number, number][][]} rings    They go round clockwise on the map. A hole in one is a ring that goes the other way.
 * @param {[number, number][][]} [cut]
 * @returns {[number, number][][]}        In the same way. Each starts at its corner that is furthest to the left.
 */
export function joinRings(rings, cut = []) {
  const lines = [rings, cut].flatMap((list, kind) => list.flatMap(ring => {
    const spots = ring.map(point => point.map(value => Math.round(value * STEPS)));
    return spots.map((from, i) => ({ from, to: spots[(i + 1) % spots.length], kind })).filter(({ from, to }) => String(from) !== String(to));
  }));

  // Lines on top of each other become one, with how often they go from its left end to its right end, less how often they go
  // back.
  const joined = new Map();
  for ( const { from, to, kind } of cutLines(lines) ) {
    const back = (from[0] - to[0] || from[1] - to[1]) > 0, [a, b] = back ? [to, from] : [from, to], key = `${a},${b}`;
    if ( !joined.has(key) ) joined.set(key, { from: a, to: b, times: [0, 0] });
    joined.get(key).times[kind] += back ? -1 : 1;
  }
  const all = [...joined.values()].filter(({ times }) => times[0] || times[1]).map(line => {
    const [least, most] = [Math.min, Math.max].map(end => [0, 1].map(axis => end(line.from[axis], line.to[axis])));
    return { ...line, least, most };
  });

  // A line is part of the outline if only one side of it is inside. To find out, go from its middle to the edge of the map,
  // and count how often the rings go round on that side of it: down from a level line, and to the right from an upright one.
  const isInside = ([times, cutOff]) => (times > 0) && !(cutOff > 0);
  const leaving = new Map(), kept = [];
  for ( const line of all ) {
    const { from, to, times } = line, axis = (from[0] === to[0]) ? 1 : 0;
    const middle = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], beside = [0, 0];
    for ( const other of all ) {
      if ( (middle[axis] < other.least[axis]) || (middle[axis] >= other.most[axis]) || (other === line) ) continue;
      const way = axis ? Math.sign(other.to[1] - other.from[1]) : -1;
      if ( sideOf(other, middle) * way <= 0 ) continue;
      beside[0] += way * other.times[0];
      beside[1] += way * other.times[1];
    }
    const sides = [beside, beside.map((count, i) => count + (axis ? times[i] : -times[i]))].map(isInside);
    if ( sides[0] === sides[1] ) continue;
    const next = (sides[0] === !axis) ? { from, to } : { from: to, to: from };
    kept.push(next);
    leaving.set(String(next.from), [...(leaving.get(String(next.from)) ?? []), next]);
  }

  // Follow them round. Where two parts touch, the sharpest turn inwards keeps them apart.
  const found = [];
  for ( let line of kept ) {
    if ( line.done ) continue;
    const ring = [];
    while ( !line.done ) {
      line.done = true;
      ring.push(line.from.map(value => value / STEPS));
      const { from, to } = line, dx = to[0] - from[0], dy = to[1] - from[1];
      const turn = ({ to: [x, y] }) => Math.atan2((dx * (y - to[1])) - (dy * (x - to[0])), (dx * (x - to[0])) + (dy * (y - to[1])));
      line = leaving.get(String(to)).reduce((best, next) => (turn(next) > turn(best) ? next : best));
    }
    const corner = ring.reduce((best, [x, y], i) => ((x - ring[best][0] || y - ring[best][1]) < 0 ? i : best), 0);
    found.push([...ring.slice(corner), ...ring.slice(0, corner)]);
  }
  return found;
}

/**
 * The places where the outsides of two edges face each other and are closer together than this, as outlines. They reach over
 * both edges by a hair, so that no crack is left along those when they are filled.
 */
function gapsIn(rings, width) {
  const edges = rings.flatMap(ring => ring.map((from, i) => {
    const to = ring[(i + 1) % ring.length], long = Math.hypot(to[0] - from[0], to[1] - from[1]);
    return { from, to, way: [(to[0] - from[0]) / long, (to[1] - from[1]) / long] };
  }));
  const found = [];
  for ( const [i, a] of edges.entries() ) {
    for ( let j = i + 1; j < edges.length; j++ ) {
      const b = edges[j];
      if ( (a.way[0] * b.way[0]) + (a.way[1] * b.way[1]) > -0.5 ) continue;

      // Look at both along the way that is halfway between them. The outside of an edge is on its left.
      const [dx, dy] = [a.way[0] - b.way[0], a.way[1] - b.way[1]], size = Math.hypot(dx, dy), way = [dx / size, dy / size];
      const along = ([x, y]) => (x * way[0]) + (y * way[1]), out = ([x, y]) => (x * way[1]) - (y * way[0]);
      let from = Math.max(along(a.from), along(b.to)), to = Math.min(along(a.to), along(b.from));
      if ( to <= from ) continue;
      const at = (edge, place) => {
        const part = (place - along(edge.from)) / (along(edge.to) - along(edge.from));
        return [0, 1].map(axis => edge.from[axis] + ((edge.to[axis] - edge.from[axis]) * part));
      };
      const gap = place => out(at(b, place)) - out(at(a, place)), [first, last] = [gap(from), gap(to)];
      if ( (Math.min(first, last) < -1 / STEPS) || (Math.min(first, last) >= width) ) continue;
      const edgeOf = from + (((to - from) * (width - first)) / (last - first));
      if ( first > width ) from = edgeOf;
      if ( last > width ) to = edgeOf;
      const over = ([x, y], hair) => [x + (hair * way[1]), y - (hair * way[0])], hair = 3 / STEPS;
      found.push([over(at(a, from), -hair), over(at(b, from), hair), over(at(b, to), hair), over(at(a, to), -hair)]);
    }
  }
  return found;
}

/** Only the rings that aren't too small to draw something this wide. */
const large = (rings, width) => rings.filter(ring => Math.abs(areaOf(ring)) > width * width);

/**
 * Fill the gaps that are narrower than this, such as the wedge that is left open where two lines meet end to end.
 * @param {[number, number][][]} rings    As joinRings returns them
 * @param {number} width
 * @returns {[number, number][][]}
 */
export const closeGaps = (rings, width) => large(joinRings([...rings, ...gapsIn(rings, width)]), width);

/** The other way round: leave out what is thinner than this, such as the slivers beside something that was cut off. */
export const dropSlivers = (rings, width) => large(joinRings(rings, gapsIn(rings.map(ring => ring.toReversed()), width)), width);
