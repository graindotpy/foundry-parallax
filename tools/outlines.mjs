/**
 * Finds outlines in a Dungeondraft map, which is quicker and closer than tracing them from its picture:
 *
 *   node tools/outlines.mjs map.dungeondraft_map across,down[,number]... [--level name]
 *
 * For each spot, in squares from the map's top left corner, it lists the patterns that cover it and the objects next to
 * it, starting with what lies on top. Add the number of one of them, as in 6,9,3, to get it as an area for a plan.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { distanceToLine, inRing } from "../scripts/heights.mjs";

/** Dungeondraft's units in a square. */
const SQUARE = 256;

/** How far an outline may be from the drawn one, in squares: far less than the width of a drawn line. */
const CLOSE = 0.005;

/** How near an object has to be to count as next to a spot. */
const NEAR = 1;

const round = value => Math.round(value * 1000) / 1000;

/** The numbers in a value such as "Vector2( 1, 2 )". */
const numbers = text => text.slice(text.indexOf("(")).match(/-?[\d.]+(e[-+]?\d+)?/g)?.map(Number) ?? [];

/** Leave out the points that a line can do without. */
function simplify(points) {
  let furthest = 0, most = CLOSE;
  points.forEach(([x, y], i) => {
    const away = distanceToLine(x, y, points[0], points.at(-1));
    if ( away > most ) [furthest, most] = [i, away];
  });
  if ( !furthest ) return [points[0], points.at(-1)];
  return [...simplify(points.slice(0, furthest + 1)), ...simplify(points.slice(furthest)).slice(1)];
}

/** The outline of a pattern, in squares. */
function patternRing({ position, shape_rotation: turn, scale, points }) {
  const [left, top] = numbers(position), [wide, tall] = numbers(scale), flat = numbers(points);
  const ring = [];
  for ( let i = 0; i < flat.length; i += 2 ) {
    const x = flat[i] * wide, y = flat[i + 1] * tall;
    ring.push([left + (x * Math.cos(turn)) - (y * Math.sin(turn)), top + (x * Math.sin(turn)) + (y * Math.cos(turn))]
      .map(value => value / SQUARE));
  }
  return ring;
}

/**
 * Find what is drawn at a spot.
 * @param {object} level    A level of a Dungeondraft file
 * @param {number} x        In squares from the map's top left corner
 * @param {number} y
 * @returns {{what: string, area: object}[]}
 */
export function outlinesAt(level, x, y) {
  const found = [];
  const add = (item, note, area) => {
    const name = path.posix.basename(item.texture, path.posix.extname(item.texture));
    found.push({ layer: item.layer, what: `${name}, ${note}`, area: { name, height: 0, ...area } });
  };
  for ( const pattern of level.patterns ) {
    const ring = patternRing(pattern);
    if ( !inRing(ring, x, y) ) continue;
    const [width, height] = [0, 1].map(axis => {
      const along = ring.map(point => point[axis]);
      return Number((Math.max(...along) - Math.min(...along)).toFixed(2));
    });
    const outline = simplify([...ring, ring[0]]).slice(0, -1).map(point => point.map(round));
    add(pattern, `${width} by ${height} squares, #${pattern.color.slice(-6)}`, { outline });
  }
  for ( const object of level.objects ) {
    const [across, down] = numbers(object.position).map(value => value / SQUARE);
    if ( Math.hypot(across - x, down - y) > NEAR ) continue;
    add(object, "an object (read its size off the picture)", { circle: [round(across), round(down), 0.5] });
  }
  return found.reverse().sort((a, b) => b.layer - a.layer).map(({ what, area }) => ({ what, area }));
}

function main() {
  const { values, positionals: [file, ...spots] } = parseArgs({ allowPositionals: true, options: { level: { type: "string" } } });
  if ( !spots.length ) throw new Error("Which map, and where? node tools/outlines.mjs map.dungeondraft_map across,down[,number]... [--level name]");
  const { width, height, levels } = JSON.parse(readFileSync(file, "utf8")).world;
  const names = Object.values(levels).map(level => level.label);
  const level = Object.values(levels).find(({ label }) => label === (values.level ?? names[0]));
  if ( !level ) throw new Error(`There is no level "${values.level}". The levels are: ${names.join("; ")}.`);
  for ( const spot of spots ) {
    const [x, y, wanted] = spot.split(",").map(Number);
    const found = outlinesAt(level, x, y);
    if ( wanted > found.length ) throw new Error(`There is no number ${wanted} at ${x},${y}.`);
    if ( wanted ) console.log(JSON.stringify(found[wanted - 1].area));
    else console.log([`${level.label} (${width} by ${height} squares), at ${spot}:`, ...found.map(({ what }, i) => `${i + 1}. ${what}`)].join("\n"));
  }
}

if ( process.argv[1] && (path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) ) {
  try { main(); }
  catch ( error ) { console.error(error.message); process.exitCode = 1; }
}
