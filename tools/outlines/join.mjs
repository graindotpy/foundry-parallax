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

const same = (a, b) => (a[0] === b[0]) && (a[1] === b[1]);

/** Is a spot on a line, between its ends, as closely as the grid can tell? */
function isOn(line, spot) {
  const { from, to } = line, dx = to[0] - from[0], dy = to[1] - from[1], long = Math.hypot(dx, dy);
  const along = ((spot[0] - from[0]) * dx) + ((spot[1] - from[1]) * dy);
  return (along > 0) && (along < long * long) && (Math.abs(sideOf(line, spot)) < 0.75 * long) && !same(spot, from) && !same(spot, to);
}

/** Where two lines meet, for each of them, apart from its own ends. */
function meetings(a, b) {
  const onA = [b.from, b.to].filter(spot => isOn(a, spot)), onB = [a.from, a.to].filter(spot => isOn(b, spot));
  if ( onA.length || onB.length ) return [onA, onB];
  const [start, end] = [sideOf(b, a.from), sideOf(b, a.to)], [first, last] = [sideOf(a, b.from), sideOf(a, b.to)];
  if ( (start * end >= 0) || (first * last >= 0) ) return [[], []];
  const crossing = [0, 1].map(axis => Math.round(a.from[axis] + ((a.to[axis] - a.from[axis]) * (start / (start - end)))));
  return [a, b].map(line => [crossing].filter(spot => !same(spot, line.from) && !same(spot, line.to)));
}

/** Cut lines wherever they meet, until two of them only ever have an end in common, or everything. */
function cutLines(lines) {
  const box = line => Object.assign(line, {
    left: Math.min(line.from[0], line.to[0]), right: Math.max(line.from[0], line.to[0]),
    top: Math.min(line.from[1], line.to[1]), bottom: Math.max(line.from[1], line.to[1]), cuts: []
  });
  for ( let cut = true; cut; ) {
    cut = false;
    lines = lines.map(box).sort((a, b) => a.left - b.left);
    for ( const [i, a] of lines.entries() ) {
      for ( let j = i + 1; (j < lines.length) && (lines[j].left <= a.right + 1); j++ ) {
        const b = lines[j];
        if ( (b.top > a.bottom + 1) || (b.bottom < a.top - 1) ) continue;
        const [onA, onB] = meetings(a, b);
        a.cuts.push(...onA);
        b.cuts.push(...onB);
      }
    }
    lines = lines.flatMap(line => {
      if ( !line.cuts.length ) return [line];
      cut = true;
      const { from, to, kind } = line, far = spot => ((spot[0] - from[0]) * (to[0] - from[0])) + ((spot[1] - from[1]) * (to[1] - from[1]));
      const spots = [from, ...line.cuts.sort((a, b) => far(a) - far(b)), to];
      return spots.slice(1).map((spot, i) => ({ from: spots[i], to: spot, kind })).filter(part => !same(part.from, part.to));
    });
  }
  return lines;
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
    return spots.map((from, i) => ({ from, to: spots[(i + 1) % spots.length], kind })).filter(({ from, to }) => !same(from, to));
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
  for ( const first of kept ) {
    if ( first.done ) continue;
    const ring = [];
    let line = first;
    do {
      line.done = true;
      ring.push(line.from.map(value => value / STEPS));
      const { from, to } = line, dx = to[0] - from[0], dy = to[1] - from[1];
      const turn = ({ to: [x, y] }) => Math.atan2((dx * (y - to[1])) - (dy * (x - to[0])), (dx * (x - to[0])) + (dy * (y - to[1])));
      line = leaving.get(String(to)).reduce((best, next) => (turn(next) > turn(best) ? next : best));
    } while ( line !== first );
    const corner = ring.reduce((best, [x, y], i) => ((x - ring[best][0] || y - ring[best][1]) < 0 ? i : best), 0);
    found.push([...ring.slice(corner), ...ring.slice(0, corner)]);
  }
  return found;
}

/** The places where the outsides of two edges face each other and are closer together than this, as outlines. */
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
      found.push([at(a, from), at(b, from), at(b, to), at(a, to)]);
    }
  }
  return found;
}

/**
 * Fill the gaps that are narrower than this, such as the wedge that is left open where two lines meet end to end.
 * @param {[number, number][][]} rings    As joinRings returns them
 * @param {number} width
 * @returns {[number, number][][]}
 */
export const closeGaps = (rings, width) => joinRings([...rings, ...gapsIn(rings, width)]);

/** The other way round: leave out what is thinner than this, such as the slivers beside something that was cut off. */
export const dropSlivers = (rings, width) => joinRings(rings, gapsIn(rings.map(ring => ring.toReversed()), width));
