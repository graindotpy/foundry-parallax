import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  MOD, PlanError, changePlan, fileName, heightAboveFloor, isOverhead, liesOnFloor, readArea, readPlan, readScene, readTile, tileBox, writePlan
} from "../scripts/plan.mjs";

/** A map of 30 by 20 squares with a margin of 5 squares around it, two floor tiles and an overhead one. */
const map = { x: 500, y: 500, width: 3000, height: 2000 };
const tile = (_id, src, [x, y, width, height], elevation = 0, flags = {}) => ({
  _id, texture: { src }, x: 500 + (x * 100), y: 500 + (y * 100), width: width * 100, height: height * 100,
  elevation, rotation: 0, hidden: false, flags
});
const makeScene = (flags = {}, extra = {}) => ({
  _id: "scene1", name: "Frozen Throne", background: { src: "worlds/w/The%20Throne.webp" },
  grid: { size: 100, distance: 5, units: "ft" }, foregroundElevation: 20, tokens: [],
  tiles: [tile("t1", "art/chains.webp", [5, 8, 4, 6], 20), tile("t2", "art/rug.webp", [10, 10, 2, 2]), tile("t3", "art/rug.webp", [20, 10, 2, 2])],
  flags: { [MOD]: flags }, ...extra
});
const pit = { name: "Pit", height: -40, outline: [[1, 1], [5, 1], [5, 5], [1, 5]] };

/** Put a change back into the scene, as Foundry would. */
function save(scene, { flags, tiles }) {
  const next = structuredClone(scene);
  Object.assign(next.flags[MOD], flags);
  for ( const { _id, flags } of tiles ) {
    const found = next.tiles.find(t => t._id === _id);
    found.flags[MOD] = { ...found.flags[MOD], ...flags[MOD] };
  }
  return next;
}

/** The keys of the problems with a plan. */
function problems(plan, scene = makeScene(), options) {
  try { changePlan(scene, map, plan, options); }
  catch ( error ) {
    assert.ok(error instanceof PlanError, error.stack);
    return error.problems.map(problem => problem.key);
  }
  return [];
}

test("a plan lists the scene, its areas and every tile, in squares from the map's corner", () => {
  const plan = readPlan(makeScene({ areas: [pit] }), map);
  assert.deepEqual([plan.scene, plan.size, plan.square, plan.units, plan.map], ["Frozen Throne", [30, 20], 5, "ft", "The Throne.webp"]);
  assert.deepEqual(plan.areas, [{ name: "Pit", shape: "level", height: -40, outline: pit.outline }]);
  assert.deepEqual(plan.tiles[0], { tile: "t1", picture: "chains.webp", at: [5, 8, 4, 6], elevation: 20, overhead: true, shape: "auto" });
  assert.equal(plan.tiles[1].overhead, false);
});

/** The same scene as Foundry v14 has it: a level holds the picture of the map, and tiles sit on their anchor. */
function withLevels(elevation = { bottom: 0, top: 20 }, extra = {}) {
  const scene = makeScene({ areas: [pit] }, extra);
  delete scene.background;
  delete scene.foregroundElevation;
  scene.firstLevel = { id: "map", background: { src: "worlds/w/The%20Throne.webp" }, elevation };
  for ( const tile of scene.tiles ) {
    Object.assign(tile, { x: tile.x + (tile.width / 2), y: tile.y + (tile.height / 2), shape: { anchorX: 0.5, anchorY: 0.5 }, levels: new Set() });
  }
  return scene;
}

test("a scene of Foundry v14 gives the same plan as it did in v13", () => {
  assert.deepEqual(readPlan(withLevels(), map), readPlan(makeScene({ areas: [pit] }), map));
});

test("a turned tile has the same box wherever its anchor is", () => {
  const near = (a, b) => ["x", "y", "width", "height"].forEach(key => assert.ok(Math.abs(a[key] - b[key]) < 1e-9, `${key}: ${a[key]}, ${b[key]}`));
  const box = { x: 100, y: 200, width: 400, height: 100 };
  near(tileBox({ ...box, rotation: 90 }), box);
  near(tileBox({ ...box, x: 300, y: 250, rotation: 90, shape: { anchorX: 0.5, anchorY: 0.5 } }), box);
  // Turned a quarter around its middle, its own top left corner is at the top right.
  near(tileBox({ ...box, x: 350, y: 50, rotation: 90, shape: { anchorX: 0, anchorY: 0 } }), box);
});

test("on a scene with levels, only tiles on the floor of the map's own level follow its heights", () => {
  const scene = withLevels({ bottom: 10, top: 30 });
  const [chains, rug] = scene.tiles;
  Object.assign(rug, { elevation: 10 });
  assert.ok(!isOverhead(chains, scene) && liesOnFloor(chains, scene)); // It is at 20, below this level's top.
  assert.equal(heightAboveFloor(chains, scene), 10);
  assert.ok(liesOnFloor(rug, scene));
  rug.levels = new Set(["map", "cellar"]);
  assert.ok(liesOnFloor(rug, scene));
  rug.levels = new Set(["cellar"]);
  assert.ok(!isOverhead(rug, scene) && !liesOnFloor(rug, scene));
  assert.deepEqual(readPlan(scene, map).tiles.map(tile => tile.overhead), [false, true, false]);
  for ( const top of [null, Infinity] ) {
    const open = withLevels({ bottom: 10, top });
    assert.deepEqual([29, 30].map(elevation => isOverhead({ elevation }, open)), [false, true]);
  }
});

test("a level without a bottom, or without any height, has its floor where Foundry puts things on it, and nothing there is overhead", () => {
  for ( const [bottom, top, floor, ceiling] of [[-Infinity, 0, 0, 20], [null, -10, -10, 10], [null, 30, 0, 30], [null, null, 0, 20], [5, 5, 5, 25]] ) {
    const scene = withLevels({ bottom, top }), at = elevation => ({ ...scene.tiles[1], elevation });
    assert.equal(heightAboveFloor(at(floor), scene), 0, `the floor from ${bottom} to ${top}`);
    assert.deepEqual([floor, ceiling - 1, ceiling].map(elevation => liesOnFloor(at(elevation), scene)), [true, true, false], `on the floor from ${bottom} to ${top}`);
  }
});

test("areas and tiles are added, and the same plan again changes nothing", () => {
  const plan = { areas: [pit], tiles: [{ tile: "chains.webp", shape: "level", height: 30 }] };
  const scene = makeScene();
  const change = changePlan(scene, map, plan);
  assert.deepEqual(change.report, { settings: [], added: ["Pit"], changed: [], removed: [], tiles: ["chains.webp"], warnings: [] });
  assert.deepEqual(change.tiles, [{ _id: "t1", flags: { [MOD]: { shape: "level", height: 30, base: null, slope: null, direction: null } } }]);
  const saved = save(scene, change);
  assert.deepEqual(changePlan(saved, map, plan), { flags: {}, tiles: [], report: { settings: [], added: [], changed: [], removed: [], tiles: [], warnings: [] } });
});

test("a change of the scene's own settings is reported too", () => {
  const scene = makeScene({ areas: [pit], backdrop: -50, white: 30 });
  const told = (plan, options) => changePlan(scene, map, plan, options).report.settings;
  assert.deepEqual(told({ backdrop: -50, origin: [1, 1], picture: "heights.webp", areas: [{ name: "Pit", height: -30 }] }), ["origin", "picture"]);
  assert.deepEqual(told({ areas: [pit] }, { replace: true }), ["backdrop", "white"]);
});

test("a plan that was read can be sent back as it is", () => {
  const scene = save(makeScene(), changePlan(makeScene(), map, {
    origin: [2, 3], backdrop: -100, areas: [pit, { name: "Rock", shape: "rooted", slope: 2, height: 10, circle: [9, 9, 2] }],
    tiles: [{ tile: "t1", shape: "leaning", height: 20, direction: 45 }]
  }));
  for ( const options of [{}, { replace: true }] ) {
    const { flags, tiles } = changePlan(scene, map, readPlan(scene, map), options);
    assert.deepEqual([flags, tiles], [{}, []]);
  }
});

test("only the settings that a plan mentions change", () => {
  const scene = makeScene({ areas: [pit, { name: "Rock", shape: "rooted", slope: 2, height: 10, circle: [9, 9, 2] }] });
  const { flags, report } = changePlan(scene, map, { areas: [{ name: "Rock", height: 15 }] });
  assert.deepEqual(report.changed, ["Rock"]);
  assert.deepEqual(flags.areas, [{ ...pit, shape: "level" }, { name: "Rock", shape: "rooted", slope: 2, height: 15, circle: [9, 9, 2] }]);
});

test("areas can be removed, one at a time or by replacing the plan", () => {
  const scene = makeScene({ areas: [pit, { ...pit, name: "Old pit" }], backdrop: -50 });
  scene.tiles[0].flags[MOD] = { shape: "level", height: 30 };
  const one = changePlan(scene, map, { areas: [{ name: "Old pit", remove: true }] });
  assert.deepEqual([one.report.removed, one.flags.areas.map(area => area.name), one.tiles], [["Old pit"], ["Pit"], []]);
  const all = changePlan(scene, map, { areas: [{ ...pit, name: "New pit" }] }, { replace: true });
  assert.deepEqual([all.report.added, all.report.removed, all.report.tiles, all.flags.backdrop], [["New pit"], ["Pit", "Old pit"], ["chains.webp"], 0]);
  assert.equal(all.tiles[0].flags[MOD].shape, "auto");
});

test("a new outline takes the place of the old one, whatever kind it is", () => {
  const scene = makeScene({ areas: [pit] });
  const { flags } = changePlan(scene, map, { areas: [{ name: "Pit", circle: [10, 10, 2] }] });
  assert.deepEqual(flags.areas, [{ name: "Pit", shape: "level", height: -40, circle: [10, 10, 2] }]);
  const both = changePlan(scene, map, { areas: [{ name: "Pit", outline: pit.outline, circle: [10, 10, 2] }] });
  assert.deepEqual(both.flags.areas, [{ name: "Pit", shape: "level", height: -40, outline: pit.outline, circle: [10, 10, 2] }]);
});

test("doors go by the walls until they get a height, and 0 is one too", () => {
  const heightOf = scene => readScene(scene.flags[MOD]).doors;
  const scene = makeScene({ areas: [pit] }), before = readPlan(scene, map);
  assert.deepEqual(["doors" in before, heightOf(scene)], [false, null]);
  for ( const doors of [0, 12] ) {
    const changed = save(scene, changePlan(scene, map, { doors }));
    assert.deepEqual([heightOf(changed), readPlan(changed, map).doors], [doors, doors]);
    assert.deepEqual(changePlan(changed, map, readPlan(changed, map), { replace: true }).flags, {}, "the same plan again");
    assert.deepEqual(changePlan(changed, map, { areas: [pit] }).flags, {}, "a plan that says nothing about them");
    for ( const [plan, options] of [[{ doors: null }, {}], [before, { replace: true }]] ) {
      assert.deepEqual(readPlan(save(changed, changePlan(changed, map, plan, options)), map), before);
    }
  }
  assert.deepEqual(problems({ doors: -5 }), ["Number"]);
  assert.deepEqual(problems({ doors: "high" }), ["Number"]);
  for ( const doors of ["", "12", -5, NaN, undefined] ) assert.equal(readScene({ doors }).doors, null);
});

test("replacing with the plan from before puts everything back", () => {
  const scene = makeScene({ areas: [{ name: "Hill", shape: "rooted", height: 20, box: [1, 1, 4, 4] }, pit] });
  scene.tiles[0].flags[MOD] = { shape: "rooted", height: 20 };
  const before = readPlan(scene, map);
  const changed = save(scene, changePlan(scene, map, {
    origin: [1, 1], backdrop: -50, picture: "heights.webp", white: 30,
    areas: [{ name: "Hill", base: 10, slope: 1, circle: [8, 8, 2] }, { name: "Pit", remove: true }, { name: "New", height: 5, box: [9, 9, 1, 1] }],
    tiles: [{ tile: "t1", base: 5, slope: 2 }, { tile: "t2", shape: "level", height: 10 }]
  }));
  assert.notDeepEqual(readPlan(changed, map), before);
  assert.deepEqual(readPlan(save(changed, changePlan(changed, map, before, { replace: true })), map), before);
});

test("when two lines of a plan are about the same tile, the last one counts", () => {
  const scene = makeScene();
  scene.tiles[1].flags[MOD] = { shape: "flat" };
  const { tiles } = changePlan(scene, map, { tiles: [{ tile: "rug.webp", shape: "level", height: 5 }, { tile: "t2", shape: "flat" }] });
  assert.deepEqual(tiles.map(t => t._id), ["t3"]);
});

test("the order of a replaced plan is kept, because later areas lie on top", () => {
  const rock = { name: "Rock", shape: "rooted", height: 10, circle: [3, 3, 1] };
  const scene = makeScene({ areas: [rock, pit] });
  const { flags } = changePlan(scene, map, { areas: [pit, rock] }, { replace: true });
  assert.deepEqual(flags.areas.map(area => area.name), ["Pit", "Rock"]);
});

test("a picture's name changes every tile that uses it", () => {
  const { tiles } = changePlan(makeScene(), map, { tiles: [{ tile: "rug.webp", shape: "flat" }] });
  assert.deepEqual(tiles.map(t => t._id), ["t2", "t3"]);
});

test("changing a shape clears the settings that only the old one used", () => {
  const scene = makeScene({ areas: [{ name: "Ramp", shape: "leaning", direction: 90, height: 10, box: [1, 1, 4, 2] }] });
  scene.tiles[0].flags[MOD] = { shape: "leaning", height: 20, direction: 90 };
  const { flags, tiles } = changePlan(scene, map, { areas: [{ name: "Ramp", shape: "level" }], tiles: [{ tile: "t1", shape: "level" }] });
  assert.equal("direction" in flags.areas[0], false);
  assert.deepEqual([tiles[0].flags[MOD].height, tiles[0].flags[MOD].direction], [20, null]);
});

test("every mistake is reported at once, and nothing is changed", () => {
  assert.deepEqual(problems([]), ["NotAPlan"]);
  assert.deepEqual(problems({ areas: {} }), ["NotAPlan"]);
  assert.deepEqual(problems({ area: [] }), ["Unknown"]);
  assert.deepEqual(problems({ size: [31, 23] }), ["OtherMap"]);
  assert.deepEqual([{ size: "20x20" }, { size: 30 }, { size: [30] }, { size: { width: 30, height: 20 } }].flatMap(plan => problems(plan)), Array(4).fill("Size"));
  assert.deepEqual(problems({ origin: 3, backdrop: "deep" }), ["Origin", "Number"]);
  assert.deepEqual(problems({ areas: [{ height: 5 }, null] }), ["NoName", "NoName"]);
  assert.deepEqual(problems({ areas: [pit, pit] }), ["SameName"]);
  assert.deepEqual(problems({ areas: [{ ...pit, heigth: 5 }] }), ["Unknown"]);
  assert.deepEqual(problems({ areas: [{ ...pit, height: "40 ft" }] }), ["Number"]);
  assert.deepEqual([undefined, null].flatMap(height => problems({ areas: [{ ...pit, height }] })), ["NoHeight", "NoHeight"]);
  assert.deepEqual(problems({ areas: [{ ...pit, shape: "round" }] }), ["Shape"]);
  assert.deepEqual(problems({ areas: [{ ...pit, slope: 2 }] }), ["NotForShape"]);
  assert.deepEqual(problems({ areas: [{ name: "Pit", height: 5 }] }), ["NoOutline"]);
  assert.deepEqual(problems({ areas: [{ ...pit, outline: [[1, 1], [2, 2]] }] }), ["Bad.outline"]);
  assert.deepEqual(problems({ areas: [{ name: "A", height: 5, circle: [1, 1, 0], box: [1, 1, 2] }] }), ["Bad.circle", "Bad.box"]);
  assert.deepEqual(problems({ areas: [{ name: "Pit", remove: true }] }), ["NoSuchArea"]);
  assert.deepEqual(problems({ tiles: [{ tile: "chain.webp", shape: "level", height: 5 }] }), ["NoSuchTile"]);
  assert.deepEqual([undefined, null].flatMap(height => problems({ tiles: [{ tile: "t1", shape: "level", height }] })), ["NoHeight", "NoHeight"]);
  assert.deepEqual(problems({ tiles: [{ tile: "t1", shape: "auto", slope: 1 }] }), ["NotForShape"]);
  const rug = { tile: "rug.webp", shape: "level", height: 5 };
  assert.deepEqual(problems({ tiles: [rug, { ...rug, height: 10 }] }), ["SameTile"]);
  assert.deepEqual(problems({ tiles: [rug, { ...rug, at: [1, 1, 2, 2] }, { tile: "t2", height: 10 }] }), []);
});

test("a setting that a shape has no use for is refused with the shapes that do, of those that the thing can have", () => {
  const shapes = plan => { try { changePlan(makeScene(), map, plan); } catch ( { problems } ) { return problems[0].data.shapes.split(", "); } };
  assert.deepEqual(shapes({ areas: [{ ...pit, direction: 90 }] }), ["leaning", "stairs"]);
  assert.deepEqual(shapes({ tiles: [{ tile: "t1", shape: "level", height: 5, direction: 90 }] }), ["leaning"]);
});

test("a tile can be a block that stands on something, and an area can't", () => {
  const block = { shape: "block", height: 12, base: 3 }, plan = { tiles: [{ tile: "t1", ...block }] };
  const { height, base, shape } = readPlan(save(makeScene(), changePlan(makeScene(), map, plan)), map).tiles[0];
  assert.deepEqual({ shape, height, base }, block);
  assert.deepEqual(readTile({ ...block, slope: 2, direction: null }, true), block);
  assert.deepEqual(problems({ areas: [{ ...pit, shape: "block" }] }), ["Shape"]);
  assert.throws(() => changePlan(makeScene(), map, { tiles: [{ tile: "t1", shape: "level", height: 5, base: 3 }] }),
    ({ problems: [{ key, data }] }) => (key === "NotForShape") && (data.shapes === "block, rooted, leaning"));
});

test("positions in pixels are caught, and an area may run off the map's edge", () => {
  assert.deepEqual(problems({ areas: [{ name: "A", height: 5, circle: [900, 700, 50] }] }), ["OffTheMap"]);
  assert.deepEqual(problems({ areas: [{ name: "A", height: 5, circle: [-1, 3, 2] }] }), []);
  assert.deepEqual(problems({ origin: [20, 0], areas: [{ name: "A", height: 5, circle: [12, 3, 1] }] }), ["OffTheMap"]);
});

test("a token on a raised or lowered floor gives a warning", () => {
  const tokens = [{ name: "Ghoul", x: 700, y: 700, width: 1, height: 1 }, { name: "Guard", x: 2000, y: 700, width: 1, height: 1 }];
  const { report } = changePlan(makeScene({}, { tokens }), map, { areas: [pit] });
  assert.deepEqual(report.warnings, [{ key: "TokenOnArea", data: { token: "Ghoul", area: "Pit" } }]);
  const ring = { ...pit, outline: [pit.outline, [[2, 2], [4, 2], [4, 4], [2, 4]]] };
  assert.deepEqual(changePlan(makeScene({}, { tokens }), map, { areas: [ring] }).report.warnings, []);
  assert.deepEqual(changePlan(makeScene({}, { tokens }), map, { areas: [{ ...pit, height: -5 }] }).report.warnings, [], "nobody notices one square");
  const upstairs = withLevels(undefined, { tokens: ["map", "attic"].map(level => ({ ...tokens[0], name: level, level })) });
  assert.deepEqual(changePlan(upstairs, map, { areas: [pit] }).report.warnings.map(({ data }) => data.token), ["map"], "only those on the map's own level");
});

test("a flight of stairs keeps its own settings, and only areas can be one", () => {
  const stairs = { name: "Stairs", shape: "stairs", height: 8, direction: 90, steps: 6, climb: 3, box: [2, 2, 3, 3] };
  const scene = save(makeScene(), changePlan(makeScene(), map, { areas: [stairs] }));
  assert.deepEqual(readPlan(scene, map).areas, [stairs]);
  assert.equal(readArea(stairs).parts.length, 6);
  assert.throws(() => changePlan(makeScene(), map, { tiles: [{ tile: "t1", shape: "stairs", height: 5 }] }), ({ problems }) => problems[0].key === "Shape");
  assert.throws(() => changePlan(makeScene(), map, { areas: [{ ...pit, steps: 3 }] }), ({ problems }) => problems[0].key === "NotForShape");
});

test("a token on stairs only gives a warning if they climb far", () => {
  const tokens = [{ name: "Ghoul", x: 700, y: 700, width: 1, height: 1 }], outline = pit.outline;
  const warned = (climb, ...below) => changePlan(makeScene({}, { tokens }), map, { areas: [...below, { name: "Stairs", shape: "stairs", height: climb + 15, climb, outline }] }).report.warnings.length;
  assert.deepEqual([warned(0), warned(5), warned(10)], [0, 0, 1]);
  assert.deepEqual([warned(0, { ...pit, height: 5 }), warned(0, { ...pit, height: 10 })], [0, 1], "or stand on something high");
});

test("stairs that are lower than the floor at their top give a warning", () => {
  const stairs = { name: "Stairs", shape: "stairs", height: 8, box: [2, 2, 2, 2] }, dais = { name: "Dais", height: 10, box: [1, 1, 6, 6] };
  const warnings = areas => changePlan(makeScene(), map, { areas }).report.warnings;
  const low = (top, height = 8) => [{ key: "LowStairs", data: { area: "Stairs", height, top } }];
  assert.deepEqual(warnings([{ ...stairs, climb: 9 }]), low(9));
  assert.deepEqual(warnings([{ ...stairs, base: 5, climb: 4 }]), low(9));
  assert.deepEqual(warnings([dais, stairs]), low(10), "on a dais");
  assert.deepEqual(warnings([{ ...stairs, height: -5 }]), low(0, -5));
  assert.deepEqual(warnings([{ ...stairs, climb: 8 }]), [], "steps that are level, each higher than the one before");
  assert.deepEqual(warnings([stairs, dais]), [], "what is listed later lies on top of them");
});

test("floor tiles follow the map, and overhead tiles stay flat unless they are told otherwise", () => {
  assert.deepEqual(readTile(undefined, false), { shape: "auto" });
  assert.equal(readTile(undefined, true), null);
  assert.equal(readTile({ shape: "flat" }, false), null);
  assert.equal(readTile({ shape: "level", height: 0 }, true), null);
  assert.deepEqual(readTile({ shape: "leaning", height: "15", direction: -90, slope: 3, base: null }, true), { shape: "leaning", height: 15, direction: 270 });
});

test("saved settings that make no sense are left out instead of breaking the scene", () => {
  const areas = [null, 5, {}, { name: "A", shape: "odd", height: 3, circle: [1, 1, 1] }, { ...pit, outline: "x" }];
  assert.deepEqual(readScene({ areas, origin: "x", backdrop: null }), { areas: [], origin: [0, 0], backdrop: 0, doors: null, picture: "", white: 0, black: 0 });
  assert.deepEqual(readPlan(makeScene({ areas }), map).areas, []);
  assert.equal(readArea({ name: "Two", height: 3, circle: [[1, 1, 1], [5, 5, 1]] }).parts.length, 2);
});

test("file names are read from paths and web addresses", () => {
  assert.equal(fileName("a/b/The%20Throne.webp?123"), "The Throne.webp");
  assert.equal(fileName("a/100%.webp"), "100%.webp");
  assert.equal(fileName(null), "");
});

test("a written plan has one line for each area and tile, and reads back the same", () => {
  const plan = readPlan(makeScene({ areas: [pit, { ...pit, name: "Two" }] }), map);
  const text = writePlan(plan);
  assert.deepEqual(JSON.parse(text), plan);
  assert.equal(text.split("\n").filter(line => line.includes('"name"')).length, 2);
});

test("every string the code uses is in the language file", () => {
  const strings = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url)));
  const code = ["labels", "main", "pieces", "plan", "sheets"].map(name => readFileSync(new URL(`../scripts/${name}.mjs`, import.meta.url), "utf8")).join("\n");
  const keys = [
    ...[...code.matchAll(/["`]GSPX\.([\w.]+)["`]/g)].map(match => match[1]),
    ...[...code.matchAll(/\b(?:say|button)\("([\w.]+)"/g)].map(match => match[1]),
    ...[...code.matchAll(/\bproblem\((?:\([^)]*\) \? )?"(\w+)"/g)].map(match => `Problem.${match[1]}`),
    ...[...code.matchAll(/warnings\.push\({ key: "(\w+)"/g)].map(match => `Warning.${match[1]}`),
    ...["outline", "circle", "box"].map(key => `Problem.Bad.${key}`),
    ...["auto", "flat", "level", "block", "rooted", "leaning", "stairs"].map(shape => `Shape.${shape}`)
  ];
  assert.ok(keys.length > 40);
  const find = key => key.split(".").reduce((at, part) => at?.[part], strings.GSPX);
  assert.deepEqual(keys.filter(key => typeof find(key) !== "string"), []);
});
