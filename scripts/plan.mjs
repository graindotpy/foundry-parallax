/**
 * A map's parallax as one readable list, the plan: the parts of the map that are raised or lowered, and how each tile
 * stands up. A plan is what is saved on the scene, shown in its settings, and read and written by scripts, so changing
 * a map comes down to changing a line of text. README.md describes it.
 *
 * Positions and lengths are in grid squares from the map's top left corner. Heights are in the scene's own units (such
 * as feet) and are measured from the floor that tokens stand on, which is 0.
 *
 * There are no Foundry globals here, so it can be unit tested and used by the preview tool.
 */
import { inRing, labelSpot, splitParts } from "./heights.mjs";

export const MOD = "grainserver-parallax";

/**
 * How a raised or lowered area is shaped.
 * - level: all of it is at one height
 * - rooted: its outline stays on the ground and it rises (or sinks) towards its middle
 * - leaning: one end is on the ground and it rises evenly to the other end
 * - stairs: a flight of steps. The front of each step stands up and its back lies on the ground, so a flight can join two
 *   floors that are both flat. With a climb, each step is also a little higher than the one before.
 */
export const AREA_SHAPES = Object.freeze(["level", "rooted", "leaning", "stairs"]);

/** The shapes with which a tile has a height of its own. */
const STANDING_SHAPES = Object.freeze(["level", "block", "rooted", "leaning"]);

/**
 * How a tile stands up: like an area that is level, rooted or leaning, or
 * - auto: a tile lying on the floor follows the heights of the map under it, and an overhead tile is flat
 * - flat: it never moves
 * - block: its top is at one height, and its sides go straight down to the ground
 */
export const TILE_SHAPES = Object.freeze(["auto", "flat", ...STANDING_SHAPES]);

/** The settings that some shapes have on top of a height. */
const EXTRAS = Object.freeze({
  level: [], block: ["base"], rooted: ["base", "slope"], leaning: ["base", "direction"], stairs: ["base", "direction", "steps", "climb"]
});
const TILE_NUMBERS = Object.freeze(["height", "base", "slope", "direction"]);
const NUMBERS = Object.freeze([...TILE_NUMBERS, "steps", "climb"]);

/** The most steps that an outline can be cut into. */
const MOST_STEPS = 100;
const OUTLINES = Object.freeze(["outline", "circle", "box"]);

const AREA_KEYS = Object.freeze(["name", "shape", ...NUMBERS, ...OUTLINES, "remove"]);
const TILE_KEYS = Object.freeze(["tile", "shape", ...TILE_NUMBERS]);

/** The settings of the scene itself, and what they are until someone changes them. */
const SCENE_SETTINGS = Object.freeze({ origin: [0, 0], backdrop: 0, doors: null, picture: "", white: 0, black: 0 });
const SCENE_KEYS = Object.freeze(["areas", "tiles", ...Object.keys(SCENE_SETTINGS)]);

/** What readPlan adds for the reader. It is ignored when the plan is sent back. */
const SCENE_NOTES = Object.freeze(["scene", "id", "size", "square", "units", "map"]);
const TILE_NOTES = Object.freeze(["picture", "at", "rotation", "elevation", "overhead", "hidden"]);

/* -------------------------------------------- */
/*  Checking values                             */
/* -------------------------------------------- */

const isNumber = value => (typeof value === "number") && Number.isFinite(value);
const isNumbers = count => value => Array.isArray(value) && (value.length === count) && value.every(isNumber);
const isPoint = isNumbers(2);
const isRing = value => Array.isArray(value) && (value.length >= 3) && value.every(isPoint);
const isCircle = value => isNumbers(3)(value) && (value[2] > 0);
const isBox = value => isNumbers(4)(value) && (value[2] > 0) && (value[3] > 0);

/** The height of all doors, or null to let each go by the walls beside it. */
const isDoors = value => (value === null) || (isNumber(value) && (value >= 0));

/** One value or a list of them, as a list. Null when anything in it is wrong. */
function many(value, test) {
  if ( test(value) ) return [value];
  return Array.isArray(value) && value.length && value.every(test) ? value : null;
}

const OUTLINE_TESTS = Object.freeze({ outline: isRing, circle: isCircle, box: isBox });

/** A circle as a ring of points, close enough that no corners show. */
function circleRing([x, y, radius]) {
  return Array.from({ length: 48 }, (_, i) => {
    const angle = (i * Math.PI) / 24;
    return [x + (radius * Math.cos(angle)), y + (radius * Math.sin(angle))];
  });
}

const boxRing = ([x, y, width, height]) => [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];

/** The part of a ring from this far along a direction on. */
function ringBeyond(ring, [dx, dy], from) {
  const along = ([x, y]) => (x * dx) + (y * dy) - from;
  return ring.flatMap((point, i) => {
    const next = ring[(i + 1) % ring.length], a = along(point), b = along(next);
    const crossing = ((a < 0) !== (b < 0)) ? [[0, 1].map(axis => point[axis] + ((next[axis] - point[axis]) * (a / (a - b))))] : [];
    return [...(a < 0 ? [] : [point]), ...crossing];
  });
}

/** The rings of a flight's steps, from the lowest step up. Each ring can go on under the steps above it. */
function stepRings(rings, { steps = 1, direction = 0 }) {
  if ( (rings.length > 1) || (steps === 1) ) return rings;
  const angle = (direction * Math.PI) / 180, up = [Math.sin(angle), -Math.cos(angle)];
  const along = rings[0].map(([x, y]) => (x * up[0]) + (y * up[1])), foot = Math.min(...along), length = Math.max(...along) - foot;
  return Array.from({ length: steps }, (_, i) => i ? ringBeyond(rings[0], up, foot + ((length * i) / steps)) : rings[0]);
}

/* -------------------------------------------- */
/*  Reading saved settings                      */
/* -------------------------------------------- */

/** The settings that matter for a shape, tidied up: numbers only, and a direction from 0 to 360. */
function readShape(data) {
  const { shape } = data;
  const settings = { shape, height: Number(data.height) || 0 };
  for ( const key of EXTRAS[shape] ) {
    const value = (data[key] === null) || (data[key] === "") ? NaN : Number(data[key]);
    if ( !Number.isFinite(value) ) continue;
    if ( key === "direction" ) settings.direction = ((value % 360) + 360) % 360;
    else if ( key === "steps" ) settings.steps = Math.min(MOST_STEPS, Math.max(1, Math.round(value)));
    else if ( (key !== "slope") || (value > 0) ) settings[key] = value;
  }
  return settings;
}

/**
 * Get a saved area ready to draw.
 * @param {object} data
 * @returns {{name: string, shape: string, height: number, base?: number, slope?: number, direction?: number, climb?: number,
 *   parts: [number, number][][][]}|null}    Null when there is nothing to draw. Each part is a ring and the holes in it, or
 *   for stairs one step, from the lowest one up.
 */
export function readArea(data) {
  const shape = data?.shape || "level";
  if ( !AREA_SHAPES.includes(shape) ) return null;
  const settings = readShape({ ...data, shape }), outlines = many(data?.outline, isRing) ?? [];
  const others = [...(many(data?.circle, isCircle) ?? []).map(circleRing), ...(many(data?.box, isBox) ?? []).map(boxRing)];
  const parts = (shape === "stairs") ? stepRings([...outlines, ...others], settings).map(ring => [ring])
    : [...splitParts(outlines), ...others.map(ring => [ring])];
  return parts.length ? { name: data.name, ...settings, parts } : null;
}

/**
 * Get a tile's saved settings ready to draw.
 * @param {object} [data]       The module's flags on the tile
 * @param {boolean} [overhead]  Does the tile hang above the tokens, or is it on another level than the map?
 * @returns {ReturnType<typeof readShape>|null}   Null when Foundry can draw it as it is
 */
export function readTile(data, overhead = false) {
  const shape = data?.shape || "auto";
  if ( shape === "auto" ) return overhead ? null : { shape };
  if ( !STANDING_SHAPES.includes(shape) ) return null;
  const settings = readShape(data);
  return settings.height || settings.base ? settings : null;
}

/**
 * Get a scene's saved settings ready to draw.
 * @param {object} [data]    The module's flags on the scene
 * @returns {{areas: ReturnType<typeof readArea>[], origin: [number, number], backdrop: number, doors: number|null,
 *   picture: string, white: number, black: number}}
 */
export function readScene(data = {}) {
  return {
    areas: (Array.isArray(data.areas) ? data.areas : []).map(readArea).filter(Boolean),
    origin: isPoint(data.origin) ? data.origin : [0, 0],
    backdrop: Number(data.backdrop) || 0,
    doors: isDoors(data.doors) ? data.doors : null,
    picture: String(data.picture ?? "").trim(),
    white: Number(data.white) || 0,
    black: Number(data.black) || 0
  };
}

/* -------------------------------------------- */
/*  Reading a plan                              */
/* -------------------------------------------- */

/**
 * The parts of a scene that a plan needs. A Scene document fits. From Foundry v14 on, firstLevel takes the place of
 * background and foregroundElevation.
 * @typedef {object} SceneData
 * @property {string} _id
 * @property {string} name
 * @property {{id: string, background: {src: string}, elevation: {bottom: number, top: number}}} [firstLevel]
 * @property {{src: string}} [background]
 * @property {number} [foregroundElevation]
 * @property {{size: number, distance: number, units: string}} grid
 * @property {Iterable<object>} tiles
 * @property {Iterable<object>} tokens
 * @property {object} flags
 */

const round = value => Math.round(value * 100) / 100;

/** The file name at the end of a path. */
export function fileName(path) {
  const name = String(path ?? "").split(/[?#]/)[0].split("/").pop();
  try { return decodeURIComponent(name); }
  catch { return name; }
}

/**
 * The level that a scene's heights belong to: the one it was made with, which holds the picture of the map. The scenes of
 * Foundry v13 have no levels, and most of those in v14 have only this one.
 * @param {SceneData} scene
 */
export const mapLevel = scene => scene.firstLevel ?? null;

/** The path of the picture of the map. */
export const mapPicture = scene => (mapLevel(scene) ?? scene).background?.src ?? "";

/** The elevation of the floor of the map, and the one from which on things hang above the tokens. */
function elevations(scene) {
  const above = scene.grid.distance * 4, level = mapLevel(scene);
  if ( !level ) return { floor: 0, ceiling: scene.foregroundElevation || above };
  const { bottom, top } = level.elevation; // Both can be endless. Without a bottom, this is where Foundry puts new things.
  const floor = isNumber(bottom) ? bottom : isNumber(top) ? Math.min(top, 0) : 0;
  return { floor, ceiling: isNumber(top) && (top > floor) ? top : floor + above };
}

/** How high a tile is above the floor of the map. */
export const heightAboveFloor = (tile, scene) => tile.elevation - elevations(scene).floor;

/** Does this tile hang above the tokens? */
export const isOverhead = (tile, scene) => tile.elevation >= elevations(scene).ceiling;

/** Is this tile or wall on the level of the map? Without any levels of its own it is on all of them. */
export function isOnMapLevel({ levels }, scene) {
  const level = mapLevel(scene);
  return !level || !levels?.size || levels.has(level.id);
}

/** Does this tile lie on the floor of the map, so that it follows the map's heights if it has none of its own? */
export const liesOnFloor = (tile, scene) => !isOverhead(tile, scene) && isOnMapLevel(tile, scene);

/**
 * The box of a tile before it is turned around its middle, in scene pixels. In Foundry v13 a tile's position is the top
 * left corner of that box. From v14 on it is the tile's anchor, around which it turns as well.
 * @returns {{x: number, y: number, width: number, height: number}}
 */
export function tileBox({ x, y, width, height, rotation, shape }) {
  if ( !shape ) return { x, y, width, height };
  const angle = ((rotation || 0) * Math.PI) / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const dx = (0.5 - (shape.anchorX ?? 0)) * width, dy = (0.5 - (shape.anchorY ?? 0)) * height;
  return { x: x + (dx * cos) - (dy * sin) - (width / 2), y: y + (dx * sin) + (dy * cos) - (height / 2), width, height };
}

/** The saved settings of an area or tile, without the ones its shape has no use for. */
function tidy(data) {
  const kept = readShape(data);
  return Object.fromEntries(Object.entries(kept).map(([key, value]) => [key, isNumber(value) ? round(value) : value]));
}

function describeArea(data) {
  const outlines = OUTLINES.filter(key => data[key]).map(key => [key, data[key]]);
  return { name: data.name, ...tidy({ ...data, shape: data.shape || "level" }), ...Object.fromEntries(outlines) };
}

/** The areas in a scene's flags, tidied up. */
const savedAreas = saved => (Array.isArray(saved.areas) ? saved.areas : []).filter(readArea).map(describeArea);

function describeTile(tile) {
  const shape = tile.flags?.[MOD]?.shape || "auto";
  return STANDING_SHAPES.includes(shape) ? tidy(tile.flags[MOD]) : { shape };
}

/**
 * Write down a scene's parallax.
 * @param {SceneData} scene
 * @param {{x: number, y: number, width: number, height: number}} map    Where the map is on the scene, in pixels
 * @returns {object}    The plan, with some notes on the scene and its tiles to help the reader
 */
export function readPlan(scene, map) {
  const { size, distance, units } = scene.grid;
  const saved = scene.flags?.[MOD] ?? {};
  const settings = Object.keys(SCENE_SETTINGS).filter(key => String(saved[key] ?? SCENE_SETTINGS[key]) !== String(SCENE_SETTINGS[key]));
  return {
    scene: scene.name,
    id: scene._id,
    size: [round(map.width / size), round(map.height / size)],
    square: distance,
    units,
    map: fileName(mapPicture(scene)),
    ...Object.fromEntries(settings.map(key => [key, saved[key]])),
    areas: savedAreas(saved),
    tiles: Array.from(scene.tiles, tile => {
      const box = tileBox(tile);
      return {
        tile: tile._id,
        picture: fileName(tile.texture.src),
        at: [(box.x - map.x) / size, (box.y - map.y) / size, box.width / size, box.height / size].map(round),
        ...(tile.rotation ? { rotation: tile.rotation } : {}),
        elevation: tile.elevation,
        overhead: !liesOnFloor(tile, scene),
        ...(tile.hidden ? { hidden: true } : {}),
        ...describeTile(tile)
      };
    })
  };
}

/** Write a plan as text, with each area and each tile on a line of its own. */
export function writePlan(plan) {
  const write = value => (Array.isArray(value) && (value[0]?.constructor === Object))
    ? `[\n${value.map(item => `    ${JSON.stringify(item)}`).join(",\n")}\n  ]` : JSON.stringify(value);
  return `{\n${Object.entries(plan).map(([key, value]) => `  ${JSON.stringify(key)}: ${write(value)}`).join(",\n")}\n}\n`;
}

/* -------------------------------------------- */
/*  Changing a plan                             */
/* -------------------------------------------- */

/** Thrown when a plan can't be used. Nothing has been changed then. */
export class PlanError extends Error {
  /** @param {{key: string, data: object}[]} problems    What is wrong, as keys under GSPX.Problem in the language file */
  constructor(problems) {
    super(problems.map(({ key, data }) => `${key} ${JSON.stringify(data)}`).join("\n"));
    this.name = "PlanError";
    this.problems = problems;
  }
}

/** Check the settings that areas and tiles share. */
function checkShape(given, shape, shapes, item, problem) {
  if ( !shapes.includes(shape) ) return problem("Shape", { item, shape, shapes: shapes.join(", ") });
  for ( const key of NUMBERS ) {
    if ( [undefined, null].includes(given[key]) ) continue;
    if ( !isNumber(given[key]) ) problem("Number", { item, key, value: JSON.stringify(given[key]) });
    else if ( (key !== "height") && !EXTRAS[shape]?.includes(key) ) {
      problem("NotForShape", { item, key, shape, shapes: shapes.filter(s => EXTRAS[s]?.includes(key)).join(", ") });
    }
  }
}

function checkKeys(given, known, item, problem) {
  for ( const key of Object.keys(given) ) {
    if ( !known.includes(key) ) problem("Unknown", { item, key, known: known.join(", ") });
  }
}

/**
 * Work out what to save so that a scene follows a plan. Areas are matched by name and tiles by id or picture, and only
 * the settings in the plan change, or everything with `replace`. Nothing is saved here.
 * @param {SceneData} scene
 * @param {{x: number, y: number, width: number, height: number}} map    Where the map is on the scene, in pixels
 * @param {object} plan
 * @param {object} [options]
 * @param {boolean} [options.replace=false]    Also remove the areas and settings that the plan leaves out
 * @returns {{flags: object, tiles: {_id: string, flags: object}[],
 *   report: {settings: string[], added: string[], changed: string[], removed: string[], tiles: string[],
 *     warnings: {key: string, data: object}[]}}}    What to save, and what changes: the scene's own settings, areas and tiles
 * @throws {PlanError}
 */
export function changePlan(scene, map, plan, { replace = false } = {}) {
  const problems = [];
  const problem = (key, data) => { problems.push({ key, data }); };
  if ( (plan?.constructor !== Object) || !["areas", "tiles"].every(key => Array.isArray(plan[key] ?? [])) ) {
    throw new PlanError([{ key: "NotAPlan", data: {} }]);
  }
  checkKeys(plan, [...SCENE_KEYS, ...SCENE_NOTES], "plan", problem);

  // The scene itself.
  const size = [round(map.width / scene.grid.size), round(map.height / scene.grid.size)];
  if ( plan.size && (String(plan.size) !== String(size)) ) {
    if ( isPoint(plan.size) ) problem("OtherMap", { width: size[0], height: size[1], planned: plan.size.join(" x ") });
    else problem("Size", { item: "plan", value: JSON.stringify(plan.size) });
  }
  const saved = scene.flags?.[MOD] ?? {};
  const flags = {};
  for ( const [key, initial] of Object.entries(SCENE_SETTINGS) ) {
    if ( plan[key] === undefined ) {
      if ( replace && (String(saved[key] ?? initial) !== String(initial)) ) flags[key] = initial;
      continue;
    }
    const value = plan[key] ?? initial;
    const fits = (key === "origin") ? isPoint(value) : (key === "picture") ? (typeof value === "string") : (key === "doors") ? isDoors(value) : isNumber(value);
    if ( fits && (String(value) !== String(saved[key] ?? initial)) ) flags[key] = value;
    else if ( !fits ) problem((key === "origin") ? "Origin" : "Number", { item: "plan", key, value: JSON.stringify(value) });
  }
  const origin = flags.origin ?? readScene(saved).origin;

  // The areas.
  const before = new Map(savedAreas(saved).map(area => [area.name, area]));
  const after = new Map(replace ? [] : before);
  const report = { settings: Object.keys(flags), added: [], changed: [], removed: [], tiles: [], warnings: [] };
  const seen = new Set();
  for ( const given of plan.areas ?? [] ) {
    const name = given?.name;
    if ( (typeof name !== "string") || !name.trim() ) { problem("NoName", { area: JSON.stringify(given) }); continue; }
    if ( seen.has(name) ) problem("SameName", { item: name });
    seen.add(name);
    checkKeys(given, AREA_KEYS, name, problem);
    if ( given.remove ) {
      if ( !before.has(name) ) problem("NoSuchArea", { item: name, areas: [...before.keys()].join(", ") });
      after.delete(name);
      continue;
    }

    // A new outline takes the place of the old one.
    const old = Object.entries((!replace && before.get(name)) || {});
    const kept = OUTLINES.some(key => given[key]) ? old.filter(([key]) => !OUTLINES.includes(key)) : old;
    const area = { shape: "level", ...Object.fromEntries(kept), ...given };
    checkShape(given, area.shape, AREA_SHAPES, name, problem);
    if ( !AREA_SHAPES.includes(area.shape) ) continue;
    if ( [undefined, null].includes(area.height) ) problem("NoHeight", { item: name });
    for ( const key of OUTLINES ) {
      if ( given[key] && !many(given[key], OUTLINE_TESTS[key]) ) problem(`Bad.${key}`, { item: name });
    }
    if ( !OUTLINES.some(key => area[key]) ) problem("NoOutline", { item: name });
    const points = readArea(area)?.parts.flatMap(([ring]) => ring) ?? [];
    const spans = [0, 1].map(axis => {
      const along = points.map(point => point[axis] + origin[axis]);
      return [Math.min(...along), Math.max(...along)];
    });
    if ( points.length && spans.some(([least, most], axis) => (most <= 0) || (least >= size[axis])) ) {
      problem("OffTheMap", { item: name, width: size[0], height: size[1] });
    }
    after.set(name, describeArea(area));
  }
  for ( const name of before.keys() ) {
    if ( !after.has(name) ) report.removed.push(name);
    else if ( JSON.stringify(before.get(name)) !== JSON.stringify(after.get(name)) ) report.changed.push(name);
  }
  report.added.push(...[...after.keys()].filter(name => !before.has(name)));
  const areas = [...after.values()];
  if ( JSON.stringify([...before.values()]) !== JSON.stringify(areas) ) flags.areas = areas;

  // The tiles.
  const tiles = Array.from(scene.tiles);
  const planned = new Map(tiles.map(tile => [tile, replace ? { shape: "auto" } : describeTile(tile)]));
  const told = new Map();
  for ( const given of plan.tiles ?? [] ) {
    const wanted = given?.tile;
    const found = tiles.filter(tile => (tile._id === wanted) || [fileName(tile.texture.src), tile.texture.src].includes(wanted));
    if ( !found.length ) {
      problem("NoSuchTile", { item: String(wanted), tiles: [...new Set(tiles.map(tile => fileName(tile.texture.src)))].join(", ") });
      continue;
    }
    checkKeys(given, [...TILE_KEYS, ...TILE_NOTES], wanted, problem);
    const settings = Object.fromEntries(TILE_KEYS.slice(1).filter(key => given[key] !== undefined).map(key => [key, given[key]]));
    if ( told.has(wanted) && (told.get(wanted) !== JSON.stringify(settings)) ) problem("SameTile", { item: wanted });
    told.set(wanted, JSON.stringify(settings));
    for ( const tile of found ) {
      const next = { ...planned.get(tile), ...settings };
      planned.set(tile, next);
      checkShape(settings, next.shape, TILE_SHAPES, wanted, problem);
      if ( STANDING_SHAPES.includes(next.shape) && [undefined, null].includes(next.height) ) problem("NoHeight", { item: wanted });
    }
  }
  if ( problems.length ) throw new PlanError(problems);
  const none = Object.fromEntries(TILE_NUMBERS.map(key => [key, null]));
  const updates = [];
  for ( const [tile, next] of planned ) {
    const now = STANDING_SHAPES.includes(next.shape) ? tidy(next) : { shape: next.shape };
    if ( JSON.stringify(describeTile(tile)) === JSON.stringify(now) ) continue;
    updates.push({ _id: tile._id, flags: { [MOD]: { ...none, ...now } } });
    report.tiles.push(fileName(tile.texture.src));
  }

  const shapes = areas.map(readArea);
  const holds = (x, y) => area => area?.parts.some(rings => rings.filter(ring => inRing(ring, x, y)).length === 1);
  // The floor at the top of stairs that hold this spot. Without a base they stand on what is listed before them.
  const topOf = (stairs, x, y) => round((stairs.base ?? shapes.slice(0, shapes.indexOf(stairs)).findLast(holds(x, y))?.height ?? 0) + (stairs.climb ?? 0));

  // Tokens stay flat, so a floor that is more than a square up or down seems to slide about under their feet.
  for ( const token of scene.tokens ?? [] ) {
    if ( mapLevel(scene) && (token.level !== mapLevel(scene).id) ) continue; // It stands on another floor.
    const x = ((token.x - map.x) / scene.grid.size) + (token.width / 2) - origin[0];
    const y = ((token.y - map.y) / scene.grid.size) + (token.height / 2) - origin[1];
    const under = shapes.findLast(holds(x, y)), height = (under?.shape === "stairs") ? topOf(under, x, y) : under?.height;
    if ( Math.abs(height) > scene.grid.distance ) report.warnings.push({ key: "TokenOnArea", data: { token: token.name, area: under.name } });
  }
  for ( const stairs of shapes.filter(area => area?.shape === "stairs") ) {
    const { name, height } = stairs, top = topOf(stairs, ...labelSpot(stairs.parts[0]));
    if ( height < top ) report.warnings.push({ key: "LowStairs", data: { area: name, height, top } });
  }

  return { flags, tiles: updates, report };
}
