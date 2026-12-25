/**
 * What Dungeondraft paints for a wall, as outlines.
 *
 * It lays a strip of the wall's picture along the wall's line. Where the line bends, a wedge of the strip fills the corner,
 * which is cut off, pointed or round. The paint fills only the middle of the strip, in the wedges as well, so its outline
 * runs at the same place across the strip all the way.
 */
import { areaOf } from "./join.mjs";

/**
 * How wide the walls that the tool knows are painted, in squares: the whole strip, and how far the paint reaches from the
 * wall's line, on the left and on the right of somebody who follows it. Measured on pictures, as far out as the line drawn
 * around the wall is solid on average, so that it is raised too, but no floor beside it. Where a wall has blocks that stick
 * out, it is up to those.
 */
const PAINT = Object.freeze({
  Weathered_Stone_Wall: { strip: 0.25, left: 0.108, right: 0.104 },
  Crenellated_Stone_Wall: { strip: 0.25, left: 0.108, right: 0.107 },
  battlements: { strip: 0.28, left: 0.128, right: 0.128 }
});

/** How wide a wall is taken to be as long as nobody knows better. */
export const UNKNOWN_WALL = 0.25;

/** Does the tool know how wide a wall with this picture is painted? */
export const knowsWall = name => name in PAINT;

/** The windows with a thin pane between two posts: how long each half of the pane is, and how thick on its left and right. */
const PANES = Object.freeze({ churchwindow_red: { long: 0.39, left: 0.054, right: 0.059 } });

/**
 * The doors whose posts are painted over the walls beside them: from where to where the posts are, measured from the middle
 * of the door, half of how wide they are, and half of how thick the door between them is.
 */
const DOORS = Object.freeze({
  door_16: { from: 1.363, to: 1.487, post: 0.268, leaf: 0.115 },
  door_18: { from: 0.871, to: 1.004, post: 0.154, leaf: 0.105 }
});

/** What a corner is like in the file. Any other is cut off. */
const POINTED = 0, ROUND = 2;

/** A corner that bends more than this is cut off, even if it should be pointed. */
const SHARPEST = (2 * Math.PI) / 3;

/** A round corner is painted in steps of this angle. */
const ARC = Math.PI / 8;

/** The least length of a stretch: points closer together than this are one point. */
const LEAST = 1e-5;

const along = ([x, y], way, by) => [x + (way[0] * by), y + (way[1] * by)];
const beside = ([x, y], way, by) => [x + (way[1] * by), y - (way[0] * by)];
const between = (a, b, part) => [a[0] + ((b[0] - a[0]) * part), a[1] + ((b[1] - a[1]) * part)];

/** How far it is from one point to the next, and which way. */
function stretch(from, to) {
  const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
  return { from, to, long, way: [(to[0] - from[0]) / long, (to[1] - from[1]) / long] };
}

/**
 * How a strip turns a corner: the cuts across it where the stretch before the corner ends and the one after it starts, and
 * those on both sides of each wedge in between. A cut goes from the strip's left edge to its right one.
 */
function turn(before, after, half, joint) {
  const [[ax, ay], [bx, by]] = [before.way, after.way], bend = Math.atan2((ax * by) - (ay * bx), (ax * bx) + (ay * by));
  const point = before.to, inside = bend < 0 ? half : -half, back = half * Math.tan(Math.abs(bend) / 2);
  const cut = (inner, outer) => (bend < 0 ? { left: inner, right: outer } : { left: outer, right: inner });

  // On the inside both stretches end where their edges meet, unless they are too short for that.
  const meet = back <= Math.min(before.long, after.long), end = beside(point, before.way, inside);
  const inner = meet ? along(end, before.way, -back) : end;
  if ( meet && (joint === POINTED) && (Math.abs(bend) <= SHARPEST) ) {
    const whole = cut(inner, between(inner, point, 2));
    return { end: whole, start: whole, wedges: [] };
  }
  const steps = (joint === ROUND) ? Math.ceil(Math.abs(bend) / ARC) : 1;
  const cuts = Array.from({ length: steps + 1 }, (_, i) => {
    const angle = (i === steps) ? bend : i * ARC * Math.sign(bend), [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    return cut(inner, beside(point, [(ax * cos) - (ay * sin), (ax * sin) + (ay * cos)], -inside));
  });
  return {
    end: cuts[0], start: meet ? cuts.at(-1) : cut(beside(point, after.way, inside), beside(point, after.way, -inside)),
    wedges: cuts.slice(1).map((next, i) => [cuts[i], next])
  };
}

/**
 * The outlines of the paint along a line, in pieces that overlap or touch.
 * @param {[number, number][]} line
 * @param {{strip: number, left: number, right: number}} paint
 * @param {object} [options]
 * @param {number} [options.joint]
 * @param {boolean} [options.loop]      Does the line go back to its start?
 * @returns {[number, number][][]}      They go round clockwise on the map
 */
export function paintLine(line, { strip, left, right }, { joint, loop = false } = {}) {
  const spots = line.filter(([x, y], i) => !i || (Math.hypot(x - line[i - 1][0], y - line[i - 1][1]) > LEAST));
  const parts = [...spots.slice(1), ...(loop ? [spots[0]] : [])].map((to, i) => stretch(spots[i], to)).filter(({ long }) => long > LEAST);
  if ( !parts.length ) return [];
  const half = strip / 2, flat = ({ way }, point) => ({ left: beside(point, way, half), right: beside(point, way, -half) });
  const corners = parts.map((part, i) => (i || loop) ? turn(parts.at(i - 1), part, half, joint) : { start: flat(part, part.from), wedges: [] });
  const pieces = parts.flatMap((part, i) => {
    const next = corners[i + 1] ?? (loop ? corners[0] : { end: flat(part, part.to) });
    return [...corners[i].wedges, [corners[i].start, next.end]];
  });

  // Each piece is painted as two triangles, so between two cuts that aren't level the paint goes by way of a third.
  const [near, far] = [(half - left) / strip, (half + right) / strip];
  return pieces.flatMap(([from, to]) => [[from, { left: from.left, right: to.right }], [{ left: from.left, right: to.right }, to]]).map(([a, b]) => {
    const ring = [between(a.left, a.right, near), between(b.left, b.right, near), between(b.left, b.right, far), between(a.left, a.right, far)];
    return areaOf(ring) < 0 ? ring.reverse() : ring;
  });
}

/** The part of a line from one length along it to another. */
function partOf(line, from, to) {
  const part = [];
  let done = 0;
  for ( const [i, end] of line.slice(1).entries() ) {
    const start = line[i], { long } = stretch(start, end), [first, last] = [Math.max(from - done, 0), Math.min(to - done, long)];
    if ( first < last ) part.push(...(part.length ? [] : [between(start, end, first / long)]), between(start, end, last / long));
    done += long;
  }
  return part;
}

/** How far along a line it comes closest to a spot. */
function placeOn(line, [x, y]) {
  let done = 0, place = 0, least = Infinity;
  for ( const [i, end] of line.slice(1).entries() ) {
    const { from, long, way } = stretch(line[i], end);
    if ( long < LEAST ) continue;
    const at = Math.min(Math.max(((x - from[0]) * way[0]) + ((y - from[1]) * way[1]), 0), long), [px, py] = along(from, way, at);
    const away = Math.hypot(x - px, y - py);
    if ( away < least ) [least, place] = [away, done + at];
    done += long;
  }
  return place;
}

/** What is left of a wall's line between its openings, apart from bits that are shorter than this. */
function linesBetween({ line, loop }, openings, least) {
  let whole = loop ? [...line, line[0]] : line;
  const long = whole.slice(1).reduce((sum, point, i) => sum + stretch(whole[i], point).long, 0), cuts = [];
  if ( loop ) {
    // Let a closed wall start and end in the middle of one of them, so that it is a line with two ends as well.
    const start = placeOn(whole, openings[0].at);
    whole = [...partOf(whole, start, long), ...partOf(whole, 0, start)];
    cuts.push(...[0, long].map(at => ({ at, radius: openings[0].radius })));
  }
  cuts.push(...openings.slice(cuts.length ? 1 : 0).map(({ at, radius }) => ({ at: placeOn(whole, at), radius })), { at: long, radius: 0 });
  const lines = [];
  let from = 0;
  for ( const { at, radius } of cuts.sort((a, b) => (a.at - a.radius) - (b.at - b.radius)) ) {
    if ( at - radius - from > least ) lines.push(partOf(whole, from, at - radius));
    from = Math.max(from, at + radius);
  }
  return lines;
}

/** Is this opening a window, which is as high as the wall around it, and no door? */
export const isWindow = ({ name }) => /window/i.test(name);

/** The outlines of a door's picture, if that lies on the walls beside it. */
export function paintDoor({ name, at, way }) {
  if ( !DOORS[name] ) return [];
  const { from, to, post, leaf } = DOORS[name];
  return [[-to, -from, post], [-from, from, leaf], [from, to, post]].flatMap(([start, end, half]) => {
    return paintLine([along(at, way, start), along(at, way, end)], { strip: 1, left: half, right: half });
  });
}

/**
 * The outlines of the paint of a wall, without its doors.
 * @typedef {object} Wall
 * @property {string} name                What its picture is called
 * @property {[number, number][]} line    In squares
 * @property {boolean} loop               Does the line go back to its start?
 * @property {number} joint               What its corners are like
 * @property {{name: string, at: [number, number], way: [number, number], radius: number}[]} openings    Its doors and windows
 *
 * @param {Wall} wall
 * @param {object} options
 * @param {number} [options.size]         How wide it is painted, if the tool doesn't know it
 * @param {number} options.least          What is thinner or shorter than this can't be drawn
 * @returns {[number, number][][]}        In pieces that overlap or touch. They go round clockwise on the map.
 */
export function paintWall(wall, { size = UNKNOWN_WALL, least }) {
  const { name, joint, openings } = wall, paint = PAINT[name] ?? { strip: size, left: size / 2, right: size / 2 };

  // Dungeondraft leaves the wall out under a door or a window. A window counts as wall if the tool doesn't know its pane, or
  // if that is too thin for the map.
  const open = openings.filter(opening => {
    const { left = 0, right = 0 } = PANES[opening.name] ?? {};
    return !isWindow(opening) || (left + right > least);
  });
  if ( !open.length ) return paintLine(wall.line, paint, { joint, loop: wall.loop });
  return [
    ...linesBetween(wall, open, least).flatMap(line => paintLine(line, paint, { joint })),
    ...open.filter(isWindow).flatMap(({ name: kind, at, way, radius }) => {
      const { long, ...pane } = PANES[kind], [start, first, last, end] = [-radius, -long, long, radius].map(by => along(at, way, by));
      return [[start, first], [last, end]].flatMap(post => paintLine(post, paint)).concat(paintLine([first, last], { ...paint, ...pane }));
    })
  ];
}
