/**
 * Finds outlines in a Dungeondraft map, which is quicker and closer than tracing them from its picture:
 *
 *   node tools/outlines.mjs map.dungeondraft_map across,down[,number]... [--all] [--cut] [--grow n] [--size n] [--level name]
 *   node tools/outlines.mjs map.dungeondraft_map --walls [--doors=apart|raised] [--grow n] [--size n] [--level name]
 *
 * For each spot, in squares from the map's top left corner, it lists the closed walls and patterns around it and the
 * objects next to it, starting with what lies on top. Add the number of one of them, as in 6,9,3, to get it as an area for
 * a plan. With --walls, all the painted walls come as one area. README.md says what the options do.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { cellsPerSquare, distanceToLine, inRing, labelSpot } from "../scripts/heights.mjs";
import { readArea } from "../scripts/plan.mjs";
import { areaOf, closeGaps, dropSlivers, joinRings } from "./outlines/join.mjs";
import { isWindow, knowsWall, paintDoor, paintWall, UNKNOWN_WALL } from "./outlines/walls.mjs";

/** Dungeondraft's units in a square. */
const SQUARE = 256;

/** How far an outline may be from the drawn one, in squares: far less than the width of a drawn line... */
const CLOSE = 0.005;

/** ...and that of a wall, on top of what a hand-drawn edge is off anyway. */
const CLOSER = 0.002;

/** How near an object has to be to count as next to a spot. */
const NEAR = 1;

/** The radius that an object gets as long as nobody knows better. */
const UNKNOWN = 0.5;

/**
 * The part of some of Dungeondraft's own objects that stands up, without their feet, at a scale of 1: the middle and the
 * radius of a round one, or the middle and half the width of a square one. Measured on pictures, up to the outer edge of
 * the line drawn around it.
 */
const BODIES = Object.freeze({
  altar_04: { round: [0, 0, 0.496] },
  cauldron_03: { round: [0, 0.0045, 0.293] },
  pillar_stone_28: { square: [0, 0, 0.187] },
  pillar_stone_30: { round: [-0.003, 0.0012, 0.2505] },
  pillar_stone_33: { round: [-0.0069, 0.0044, 0.249] }
});

const round = value => Math.round(value * 1000) / 1000;
const inWords = value => String(Number(value.toFixed(2)));
const nameOf = ({ texture }) => path.posix.basename(texture, path.posix.extname(texture));

/** The numbers in a value such as "Vector2( 1, 2 )". */
const numbers = text => text.slice(text.indexOf("(")).match(/-?[\d.]+(e[-+]?\d+)?/g)?.map(Number) ?? [];

/** The points in a list of numbers, across and down in turn. */
const points = flat => Array.from({ length: flat.length / 2 }, (_, i) => [flat[2 * i], flat[(2 * i) + 1]]);

/* -------------------------------------------- */
/*  Outlines                                    */
/* -------------------------------------------- */

/** Leave out the points that a line can do without. */
function simplify(line, close) {
  let furthest = 0, most = close;
  line.forEach(([x, y], i) => {
    const away = distanceToLine(x, y, line[0], line.at(-1));
    if ( away > most ) [furthest, most] = [i, away];
  });
  if ( !furthest ) return [line[0], line.at(-1)];
  return [...simplify(line.slice(0, furthest + 1), close), ...simplify(line.slice(furthest), close).slice(1)];
}

const tidy = (ring, close = CLOSE) => simplify([...ring, ring[0]], close).slice(0, -1).map(point => point.map(round));

/** A spot well inside an outline. */
const spotIn = ring => labelSpot([ring]).map(inWords).join(",");

/** What is narrower than this can't be drawn, a wall as little as a gap in one: two cells of the sheet of heights. */
const leastDrawn = (across, down) => 2 / cellsPerSquare(across, down);

/** How wide and how high an outline is. */
const sizeOf = ring => [0, 1].map(axis => ring.map(point => point[axis])).map(values => inWords(Math.max(...values) - Math.min(...values)));

/** The outline of a pattern, in squares. */
function patternRing({ position, shape_rotation: turn, scale, points: list }) {
  const [left, top] = numbers(position), [wide, tall] = numbers(scale);
  return points(numbers(list)).map(([px, py]) => {
    const x = px * wide, y = py * tall;
    return [left + (x * Math.cos(turn)) - (y * Math.sin(turn)), top + (x * Math.sin(turn)) + (y * Math.cos(turn))].map(value => value / SQUARE);
  });
}

/**
 * Move an outline to the edge of a line that is drawn along it. Where the corners of such a line open up, Dungeondraft cuts
 * them off.
 * @param {[number, number][]} ring
 * @param {number} by                  How far outwards, in squares; below 0 is inwards
 * @returns {[number, number][]}
 */
export function growRing(ring, by) {
  if ( !by ) return ring;
  const next = i => ring[(i + 1) % ring.length], out = by * Math.sign(areaOf(ring));
  let edges = ring.flatMap(([x, y], i) => {
    const [a, b] = next(i), length = Math.hypot(a - x, b - y);
    if ( length < 1e-6 ) return [];
    const way = [(a - x) / length, (b - y) / length], [dx, dy] = [way[1] * out, -way[0] * out];
    return [{ from: [x + dx, y + dy], to: [a + dx, b + dy], way }];
  });
  while ( edges.length > 2 ) {
    const corners = edges.map((edge, i) => {
      const { from, to, way } = edges.at(i - 1), bend = (way[0] * edge.way[1]) - (way[1] * edge.way[0]);
      if ( Math.abs(bend) < 1e-6 ) return [edge.from];
      if ( bend * out > 0 ) return [to, edge.from];
      const along = (((edge.from[0] - from[0]) * edge.way[1]) - ((edge.from[1] - from[1]) * edge.way[0])) / bend;
      return [[from[0] + (along * way[0]), from[1] + (along * way[1])]];
    });
    // An edge that comes out the wrong way round was too short to be left over.
    const gone = edges.findIndex(({ way }, i) => {
      const [x, y] = corners[i].at(-1), [a, b] = corners[(i + 1) % edges.length][0];
      return ((a - x) * way[0]) + ((b - y) * way[1]) < 0;
    });
    if ( gone < 0 ) return corners.flat().map(point => point.map(round));
    edges = edges.filter((_, i) => i !== gone);
  }
  return [];
}

/* -------------------------------------------- */
/*  Painted walls                               */
/* -------------------------------------------- */

/** A wall in the file, in squares, with its doors and windows. */
function readWall({ points: line, loop, joint, portals = [], ...wall }) {
  const inSquares = text => numbers(text).map(value => value / SQUARE);
  const openings = portals.map(portal => ({
    name: nameOf(portal), at: inSquares(portal.position), way: numbers(portal.direction), radius: portal.radius / SQUARE
  }));
  return { name: nameOf(wall), line: points(inSquares(line)), loop, joint, openings };
}

/**
 * All the painted walls of a level as one area for a plan, and what to know about it.
 * @param {object} level
 * @param {object} options
 * @param {number} options.across               The map's size in squares
 * @param {number} options.down
 * @param {number} [options.size]               How wide a wall is painted that the tool doesn't know
 * @param {number} [options.grow]
 * @param {"apart"|"raised"} [options.doors]    Are the doors pictures of their own, or raised along with the walls? If left
 *   out, they are painted on the map's picture and stay on the ground.
 * @returns {{area: object, notes: string[]}}
 */
export function wallsArea(level, { across, down, size, grow = 0, doors }) {
  const least = leastDrawn(across, down), notes = [];
  // Dungeondraft can draw a shadow as a wall.
  const walls = (level.walls ?? []).map(readWall).filter(({ name }) => name !== "shadow");
  const doorways = walls.flatMap(wall => wall.openings).filter(opening => !isWindow(opening));
  const paint = walls.flatMap(wall => {
    const openings = (doors === "raised") ? wall.openings.filter(isWindow) : wall.openings;
    return paintWall({ ...wall, openings }, { size, least });
  });
  let rings = closeGaps(joinRings(paint), least);
  if ( !doors ) rings = dropSlivers(joinRings(rings, doorways.flatMap(paintDoor)), least);
  if ( grow ) rings = closeGaps(joinRings(rings.map(ring => growRing(ring, areaOf(ring) < 0 ? -grow : grow))), least);
  const outline = rings.filter(ring => Math.abs(areaOf(ring)) > least * least).map(ring => tidy(ring, CLOSER));

  if ( doorways.length ) {
    const where = doorways.map(({ name, at, radius }) => `${name} at ${at.map(inWords)}, ${inWords(2 * radius)} squares wide`).join("; ");
    notes.push(`${(doors === "raised") ? "Doors that are raised with the walls" : "Left open for doors"}: ${where}.`);
  }
  const strange = [...new Set(walls.map(({ name }) => name))].filter(name => !knowsWall(name));
  if ( strange.length ) {
    const hint = size ? "" : " Read the width off the picture, and give it with --size.";
    notes.push(`Not known, so taken to be ${size ?? UNKNOWN_WALL} squares wide: ${strange.join(", ")}.${hint}`);
  }
  const closed = walls.filter(({ loop, openings }) => loop && !openings.length).map(({ line }) => spotIn(line));
  if ( closed.length ) {
    notes.push(`Closed walls, which stay on the ground inside: ${closed.join("; ")}. If one is a solid block, list it as an area of its own after the walls.`);
  }
  return { area: { name: "Walls", height: 0, outline }, notes };
}

/* -------------------------------------------- */
/*  What is on the map                          */
/* -------------------------------------------- */

/** The part of an object that stands up, as the circle or outline of an area. */
function bodyOf({ position, scale, rotation = 0, mirror }, body) {
  const [x, y] = numbers(position).map(value => value / SQUARE), [size] = numbers(scale);
  const spot = (dx, dy) => {
    const across = size * (mirror ? -dx : dx), down = size * dy;
    return [x + (across * Math.cos(rotation)) - (down * Math.sin(rotation)), y + (across * Math.sin(rotation)) + (down * Math.cos(rotation))];
  };
  if ( body.square ) {
    const [dx, dy, half] = body.square;
    return { outline: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([across, down]) => spot(dx + (across * half), dy + (down * half)).map(round)) };
  }
  const [dx, dy, radius] = body.round;
  return { circle: [...spot(dx, dy), size * radius].map(round) };
}

/**
 * Find what is drawn at a spot.
 * @typedef {{what: string, area: object, object?: object}} Found    With the object in the file, if it is one
 * @param {object} level    A level of a Dungeondraft file
 * @param {number} x        In squares from the map's top left corner
 * @param {number} y
 * @returns {Found[]}
 */
export function outlinesAt(level, x, y) {
  const walls = [], found = [];
  for ( const wall of level.walls ?? [] ) {
    const ring = points(numbers(wall.points)).map(point => point.map(value => value / SQUARE));
    if ( !wall.loop || !inRing(ring, x, y) ) continue;
    walls.push({ what: `${nameOf(wall)}, a wall round ${sizeOf(ring).join(" by ")} squares`, area: { name: nameOf(wall), height: 0, outline: tidy(ring) } });
  }
  for ( const pattern of level.patterns ) {
    const ring = patternRing(pattern);
    if ( !inRing(ring, x, y) ) continue;
    found.push({
      layer: pattern.layer, what: `${nameOf(pattern)}, ${sizeOf(ring).join(" by ")} squares, #${pattern.color.slice(-6)}`,
      area: { name: nameOf(pattern), height: 0, outline: tidy(ring) }
    });
  }
  for ( const object of level.objects ) {
    const [across, down] = numbers(object.position).map(value => value / SQUARE), body = BODIES[nameOf(object)];
    if ( Math.hypot(across - x, down - y) > NEAR ) continue;
    const size = body && inWords(2 * numbers(object.scale)[0] * Object.values(body)[0][2]);
    found.push({
      layer: object.layer, object, what: `${nameOf(object)}, an object ${body ? `${size} squares across` : "(read its size off the picture)"}`,
      area: { name: nameOf(object), height: 0, ...(body ? bodyOf(object, body) : { circle: [round(across), round(down), UNKNOWN] }) }
    });
  }
  return [...walls, ...found.reverse().sort((a, b) => b.layer - a.layer).map(({ layer, ...rest }) => rest)];
}

/**
 * See which outlines of an area a painted wall lies over. Raised, they would take that part of the wall along.
 * @param {object} level
 * @param {object} area
 * @param {object} options
 * @param {number} options.across    The map's size in squares
 * @param {number} options.down
 * @param {boolean} [options.cut]    Leave that part out of the area
 * @returns {{area: object, notes: string[]}}
 */
export function underWalls(level, area, { across, down, cut = false }) {
  const { circle, outline, ...rest } = area, kind = circle ? "circle" : "outline", shapes = area[kind];
  const least = leastDrawn(across, down), walls = wallsArea(level, { across, down }).area.outline;
  const pieces = (Array.isArray(circle ? circle[0] : outline[0][0]) ? shapes : [shapes]).map(shape => {
    const [[ring]] = readArea({ [kind]: shape }).parts, whole = areaOf(ring) < 0 ? ring.toReversed() : ring;
    const left = dropSlivers(joinRings([whole], walls), least);
    return { shape, left, covered: 1 - (left.reduce((sum, part) => sum + areaOf(part), 0) / areaOf(whole)), spot: spotIn(ring) };
  });
  const under = pieces.filter(({ covered }) => covered > 0.005);
  const others = pieces.filter(piece => !under.includes(piece)).map(({ shape }) => shape);
  if ( !under.length ) return { area, notes: [] };
  const where = under.map(({ spot, covered }) => `${spot} (${Math.round(100 * covered)}%)`).join("; ");
  if ( !cut ) return { area, notes: [`A painted wall lies over part of it: ${where}. --cut leaves that part out.`] };
  const parts = under.flatMap(({ left }) => left).filter(ring => Math.abs(areaOf(ring)) > least * least).map(ring => tidy(ring, CLOSER));
  return {
    area: { ...rest, outline: circle ? parts : [...others, ...parts], ...(circle && others.length ? { circle: others } : {}) },
    notes: [`Cut off along the painted walls: ${where}.`]
  };
}

/** Do this to a value, or to each of them if there are several. */
const each = (value, several, change) => (several ? value.map(change) : change(value));

/**
 * Make one of the things found into an area for a plan.
 * @param {object} level
 * @param {Found} found
 * @param {object} [options]
 * @param {boolean} [options.all]    With every other object of the same kind in it
 * @param {number} [options.size]    An object's radius in squares, read off the picture. The others get theirs by their scale.
 * @param {number} [options.grow]    Move the outline this many squares outwards, or inwards if it is below 0
 * @returns {object}
 */
export function areaFor(level, { what, area, object }, { all = false, size, grow = 0 } = {}) {
  let { outline, circle } = area;
  if ( all || size ) {
    if ( !object ) throw new Error(`${what}: only objects have copies and a size.`);
    const body = (!size && BODIES[nameOf(object)]) || { round: [0, 0, (size || UNKNOWN) / numbers(object.scale)[0]] };
    const bodies = level.objects.filter(copy => all ? copy.texture === object.texture : copy === object).map(copy => bodyOf(copy, body));
    [outline, circle] = ["outline", "circle"].map(key => bodies[0][key] && (all ? bodies.map(copy => copy[key]) : bodies[0][key]));
  }
  if ( outline ) outline = each(outline, Array.isArray(outline[0][0]), ring => growRing(ring, grow));
  if ( circle ) circle = each(circle, Array.isArray(circle[0]), ([x, y, radius]) => [x, y, round(radius + grow)]);
  return { name: area.name, height: 0, ...(outline ? { outline } : { circle }) };
}

/* -------------------------------------------- */

function main() {
  const { values, positionals: [file, ...spots] } = parseArgs({
    allowPositionals: true,
    options: {
      walls: { type: "boolean" }, all: { type: "boolean" }, cut: { type: "boolean" }, doors: { type: "string" },
      grow: { type: "string" }, size: { type: "string" }, level: { type: "string" }
    }
  });
  if ( !file || !(spots.length || values.walls) ) {
    throw new Error(`Which map, and where?
  node tools/outlines.mjs map.dungeondraft_map across,down[,number]... [--all] [--cut] [--grow n] [--size n] [--level name]
  node tools/outlines.mjs map.dungeondraft_map --walls [--doors=apart|raised] [--grow n] [--size n] [--level name]`);
  }
  const { width, height, levels } = JSON.parse(readFileSync(file, "utf8")).world;
  const names = Object.values(levels).map(level => level.label);
  const level = Object.values(levels).find(({ label }) => label === (values.level ?? names[0]));
  if ( !level ) throw new Error(`There is no level "${values.level}". The levels are: ${names.join("; ")}.`);
  const [grow, size] = [values.grow, values.size].map(value => value && Number(value));
  if ( Number.isNaN(grow) || Number.isNaN(size) ) throw new Error("--grow and --size take a number of squares, such as --grow=-0.1");
  if ( values.doors && !["apart", "raised"].includes(values.doors) ) throw new Error("--doors is either apart or raised.");

  // An area goes to where it can be sent on, and what to know about it to the screen.
  const show = ({ area, notes }) => { console.log(JSON.stringify(area)); notes.forEach(note => console.error(note)); };
  if ( values.walls ) {
    const found = wallsArea(level, { across: width, down: height, size, grow, doors: values.doors });
    if ( !found.area.outline.length ) throw new Error(`There are no painted walls on "${level.label}".`);
    show(found);
  }
  for ( const spot of spots ) {
    const [x, y, wanted] = spot.split(",").map(Number);
    const found = outlinesAt(level, x, y);
    if ( wanted ) {
      if ( !found[wanted - 1] ) throw new Error(`There is no number ${wanted} at ${x},${y}.`);
      const area = areaFor(level, found[wanted - 1], { all: values.all, size, grow });
      show(found[wanted - 1].object ? underWalls(level, area, { across: width, down: height, cut: values.cut }) : { area, notes: [] });
    }
    else {
      const lines = found.length ? found.map(({ what }, i) => `${i + 1}. ${what}`) : ["Nothing is drawn here."];
      console.log([`${level.label} (${width} by ${height} squares), at ${spot}:`, ...lines].join("\n"));
    }
  }
}

if ( process.argv[1] && (path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) ) {
  try { main(); }
  catch ( error ) { console.error(error.message); process.exitCode = 1; }
}
