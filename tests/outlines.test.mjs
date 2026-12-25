import { test } from "node:test";
import assert from "node:assert/strict";
import { distanceToLine, inRing } from "../scripts/heights.mjs";
import { areaFor, growRing, outlinesAt, underWalls, wallsArea } from "../tools/outlines.mjs";
import { areaOf, closeGaps, joinRings } from "../tools/outlines/join.mjs";

const pattern = (points, more) => ({ position: "Vector2( 0, 0 )", shape_rotation: 0, scale: "Vector2( 1, 1 )", layer: -100,
  points: `PoolVector2Array( ${points.flat().join(", ")} )`, color: "ff1f2c32", texture: "res://packs/a/textures/Stone.png", ...more });

const object = (name, x, y, scale, more) => ({ position: `Vector2( ${x * 256}, ${y * 256} )`, rotation: 0, scale: `Vector2( ${scale}, ${scale} )`,
  mirror: false, layer: 100, texture: `res://textures/objects/${name}.png`, ...more });
/** Are these numbers, in lists of lists, the same but for rounding? */
const near = (found, wanted) => {
  const [a, b] = [found, wanted].map(list => list.flat(Infinity));
  assert.ok((a.length === b.length) && a.every((value, i) => Math.abs(value - b[i]) < 0.0015), `${JSON.stringify(found)} is not ${JSON.stringify(wanted)}`);
};

const level = {
  patterns: [
    pattern([[0, 0], [512, 1e-3], [1024, 0], [1024, 768], [0, 768]], { color: "ff102030" }),
    pattern([[256, 256], [512, 256], [512, 512], [256, 512]]),
    pattern([[-64, -32], [64, -32], [64, 32], [-64, 32]], { position: "Vector2( 384, 384 )", shape_rotation: Math.PI / 2, layer: 200 })
  ],
  objects: [object("pillar_30", 2, 1.75, 2), object("pillar_stone_30", 7, 1, 2), object("pillar_stone_30", 9, 4, 1.5, { rotation: Math.PI / 2 }),
    object("pillar_stone_28", 7, 5, 2, { rotation: Math.PI / 4 })],
  walls: [
    { points: "PoolVector2Array( 2560, 0, 3072, 0, 3072, 512, 2560, 512 )", texture: "res://packs/a/textures/walls/Old_Wall.png", loop: true },
    { points: "PoolVector2Array( 2304, 0, 3328, 0, 3328, 1024 )", texture: "res://packs/a/textures/walls/Old_Wall.png", loop: false }
  ]
};

test("what is drawn at a spot is listed from the top down", () => {
  const found = outlinesAt(level, 1.5, 1.5);
  assert.deepEqual(found.map(({ what }) => what), [
    "Stone, 0.25 by 0.5 squares, #1f2c32", "pillar_30, an object (read its size off the picture)",
    "Stone, 1 by 1 squares, #1f2c32", "Stone, 4 by 3 squares, #102030"
  ]);
  assert.deepEqual(outlinesAt(level, 3.5, 0.5).map(({ what }) => what), ["Stone, 4 by 3 squares, #102030"]);
  assert.deepEqual(outlinesAt(level, 5, 5), []);
});

test("each comes as an area in squares, without points that a straight line can do without", () => {
  const areas = outlinesAt(level, 1.5, 1.5).map(({ area }) => area);
  assert.deepEqual(areas[1], { name: "pillar_30", height: 0, circle: [2, 1.75, 0.5] });
  assert.deepEqual(areas[2], { name: "Stone", height: 0, outline: [[1, 1], [2, 1], [2, 2], [1, 2]] });
  assert.deepEqual(areas[3].outline, [[0, 0], [4, 0], [4, 3], [0, 3]]);
  assert.deepEqual(new Set(areas[0].outline.map(String)), new Set(["1.625,1.25", "1.625,1.75", "1.375,1.75", "1.375,1.25"]));
});

test("a closed wall around the spot is on the list too, along the middle of its line", () => {
  const [wall, ...others] = outlinesAt(level, 11, 1.5);
  assert.deepEqual([wall.what, others.length], ["Old_Wall, a wall round 2 by 2 squares", 0]);
  assert.deepEqual(wall.area, { name: "Old_Wall", height: 0, outline: [[10, 0], [12, 0], [12, 2], [10, 2]] });
});

test("an outline can be moved to the edge of the line drawn along it", () => {
  const square = [[0, 0], [2, 0], [2, 2], [0, 2]], smaller = [[0.1, 0.1], [1.9, 0.1], [1.9, 1.9], [0.1, 1.9]];
  near(growRing(square, -0.1), smaller);
  near(growRing(square.toReversed(), -0.1), smaller.toReversed());
  near(growRing(square, 0.1), [[-0.1, 0], [0, -0.1], [2, -0.1], [2.1, 0], [2.1, 2], [2, 2.1], [0, 2.1], [-0.1, 2]]);
  const step = [[0, 0], [2, 0], [2, 2], [1, 2], [1, 1], [0, 1]];
  near(growRing(step, -0.1), [[0.1, 0.1], [1.9, 0.1], [1.9, 1.9], [1.1, 1.9], [1.1, 1], [1, 0.9], [0.1, 0.9]]);
  const notched = [[0, 0], [2, 0], [2, 2], [1.05, 2], [1, 1.9], [0.95, 2], [0, 2]];
  assert.ok(growRing(notched, 0.2).every(([, y]) => (y <= 0) || (y >= 2)), "a notch narrower than the line closes");
  assert.equal(growRing(square, 0), square);
});

test("an object that the tool knows comes with the outline of the part that stands up", () => {
  const [round] = outlinesAt(level, 7, 1), [square] = outlinesAt(level, 7, 5);
  assert.deepEqual([round.what, square.what], ["pillar_stone_30, an object 1 squares across", "pillar_stone_28, an object 0.75 squares across"]);
  near(areaFor(level, round).circle, [6.994, 1.002, 0.501]);
  near(areaFor(level, square).outline, [[7, 4.471], [7.529, 5], [7, 5.529], [6.471, 5]]);
});

test("all the objects of a kind fit in one area, each with its own place, size and turn", () => {
  const [round] = outlinesAt(level, 7, 1), other = outlinesAt(level, 2, 1.75).find(({ object }) => object);
  near(areaFor(level, round, { all: true }).circle, [[6.994, 1.002, 0.501], [8.998, 3.996, 0.376]]);
  near(areaFor(level, round, { all: true, size: 0.8 }).circle, [[7, 1, 0.8], [9, 4, 0.6]]);
  near(areaFor(level, other, { size: 0.8 }).circle, [2, 1.75, 0.8]);
  assert.throws(() => areaFor(level, outlinesAt(level, 11, 1.5)[0], { all: true }), /Old_Wall.*only objects/);
});

test("what comes out can be grown at once", () => {
  near(areaFor(level, outlinesAt(level, 11, 1.5)[0], { grow: -0.1 }).outline, [[10.1, 0.1], [11.9, 0.1], [11.9, 1.9], [10.1, 1.9]]);
  near(areaFor(level, outlinesAt(level, 7, 1)[0], { all: true, grow: 0.05 }).circle.map(([, , radius]) => radius), [0.551, 0.426]);
});

/* Painted walls. Without a size of its own, a wall in these tests is 0.2 squares wide. */

const wall = (points, more) => ({ points: `PoolVector2Array( ${points.flat().map(value => 256 * value).join(", ")} )`,
  texture: "res://packs/a/textures/walls/Old_Wall.png", loop: false, joint: 1, portals: [], ...more });
const portal = (name, x, y, radius, more) => ({ position: `Vector2( ${256 * x}, ${256 * y} )`, direction: "Vector2( 1, 0 )", radius: 256 * radius,
  texture: `res://textures/portals/${name}.png`, ...more });
const painted = (walls, options) => wallsArea({ walls }, { across: 20, down: 20, size: 0.2, ...options });
const outlineOf = (walls, options) => painted(walls, options).area.outline;
const room = [[1, 1], [5, 1], [5, 4], [1, 4]];

test("a painted wall ends flat at the end of its line, and its corners are cut off, pointed or round as the file says", () => {
  const corner = [[1, 3], [1, 1], [3, 1]], rest = [[3, 0.9], [3, 1.1], [1.1, 1.1], [1.1, 3], [0.9, 3]];
  near(outlineOf([wall(corner)]), [[[0.9, 1], [1, 0.9], ...rest]]);
  near(outlineOf([wall(corner, { joint: 0 })]), [[[0.9, 0.9], ...rest]]);
  near(outlineOf([wall(corner, { joint: 2 })]), [[[0.9, 1], [0.908, 0.962], [0.929, 0.929], [0.962, 0.908], [1, 0.9], ...rest]]);
});

test("a very sharp bend is cut off even in a wall with pointed corners", () => {
  const reach = joint => Math.max(...outlineOf([wall([[1, 1], [3, 1], [1, 2]], { joint })])[0].map(([x]) => x));
  assert.equal(reach(0), reach(1));
  assert.ok(reach(0) < 3.1);
});

test("a wall that goes back to its start has a hole for what is inside, and is listed in case it is a block", () => {
  const { area, notes } = painted([wall(room, { loop: true })]), [around, inside] = area.outline;
  assert.deepEqual([area.name, area.height, area.outline.length], ["Walls", 0, 2]);
  near(around, [[0.9, 1], [1, 0.9], [5, 0.9], [5.1, 1], [5.1, 4], [5, 4.1], [1, 4.1], [0.9, 4]]);
  near(inside, [[1.1, 1.1], [1.1, 3.9], [4.9, 3.9], [4.9, 1.1]]);
  assert.match(notes.at(-1), /^Closed walls.*: 3,2\.5\./);
});

test("walls that cross or meet become one outline", () => {
  const across = wall([[1, 3], [5, 3]]), rest = [[5, 2.9], [5, 3.1], [3.1, 3.1], [3.1, 5], [2.9, 5], [2.9, 3.1], [1, 3.1]];
  near(outlineOf([across, wall([[3, 1], [3, 5]])]), [[[1, 2.9], [2.9, 2.9], [2.9, 1], [3.1, 1], [3.1, 2.9], ...rest]]);
  near(outlineOf([across, wall([[3, 3], [3, 5]])]), [[[1, 2.9], ...rest]]);
});

test("a gap that is too narrow to draw is closed, a wider one stays", () => {
  near(outlineOf([wall([[1, 1], [3, 1]]), wall([[1, 1.25], [3, 1.25]])]), [[[1, 0.9], [3, 0.9], [3, 1.35], [1, 1.35]]]);
  assert.equal(outlineOf([wall([[1, 1], [3, 1]]), wall([[1, 1.3], [3, 1.3]])]).length, 2);
  // Two walls that end at the same spot leave a wedge open on the outside of the bend. It is closed as far as it is narrow.
  near(outlineOf([wall([[1, 1], [3, 1]]), wall([[3, 1], [5, 2]])]),
    [[[1, 0.9], [3, 0.9], [3.045, 0.911], [5.045, 1.911], [4.955, 2.089], [2.976, 1.1], [1, 1.1]]]);
  near(outlineOf([wall([[1, 1], [3, 1]]), wall([[3, 1], [4.532, 2.286]])])[0].slice(1, 5), [[3, 0.9], [3, 0.909], [3.059, 0.93], [3.064, 0.923]]);
  near(outlineOf([wall([[5, 1], [3, 1]]), wall([[3, 1], [1.468, 2.286]])])[0].slice(1, 5), [[2.936, 0.923], [2.941, 0.93], [3, 0.909], [3, 0.9]]);
  // So is the sharp corner of a room.
  near(outlineOf([wall([[1, 2], [5, 1], [5, 3]], { loop: true })])[1], [[1.537, 1.969], [1.537, 2.031], [4.9, 2.872], [4.9, 1.128]]);
  // The hole in the middle of a tiny triangle isn't narrow, but too small.
  assert.equal(outlineOf([wall([[2, 1.76], [2.208, 2.12], [1.792, 2.12]], { loop: true })]).length, 1);
});

test("walls are left open for doors, but not for windows", () => {
  const line = [[1, 1], [9, 1]], whole = [[1, 0.9], [9, 0.9], [9, 1.1], [1, 1.1]], door = wall(line, { portals: [portal("door_1", 5, 1, 1)] });
  const { area, notes } = painted([door]);
  near(area.outline, [[[1, 0.9], [4, 0.9], [4, 1.1], [1, 1.1]], [[6, 0.9], [9, 0.9], [9, 1.1], [6, 1.1]]]);
  assert.equal(notes[0], "Left open for doors: door_1 at 5,1, 2 squares wide.");
  near(outlineOf([door], { doors: "raised" }), [whole]);
  near(outlineOf([wall(line, { portals: [portal("window_1", 5, 1, 1)] })]), [whole]);
  near(outlineOf([wall(line, { portals: [portal("door_1", 2.03, 1, 1)] })], { doors: "apart" }), [[[3.03, 0.9], [9, 0.9], [9, 1.1], [3.03, 1.1]]]);
});

test("a room with a door in its wall has no hole", () => {
  const { area, notes } = painted([wall(room, { loop: true, portals: [portal("door_1", 3, 1, 1)] })]), [ring, ...others] = area.outline;
  assert.equal(others.length, 0);
  assert.ok(!notes.some(note => note.startsWith("Closed walls")), "it can't be a block");
  near(ring, [[0.9, 1], [1, 0.9], [2, 0.9], [2, 1.1], [1.1, 1.1], [1.1, 3.9], [4.9, 3.9], [4.9, 1.1], [4, 1.1], [4, 0.9], [5, 0.9], [5.1, 1],
    [5.1, 4], [5, 4.1], [1, 4.1], [0.9, 4]]);
});

test("what a door is painted over stays on the ground too, unless the doors are pictures of their own", () => {
  // The first wall ends just past the post. Nothing is left of it there, because that would be too thin.
  const doors = [wall([[1, 1], [1, 3.16]]), wall([[1, 3], [3, 3]], { portals: [portal("door_18", 2, 3, 0.988)] }), wall([[2, 2], [2, 4]])];
  near(outlineOf(doors, { doors: "apart" }), [[[0.9, 1], [1.1, 1], [1.1, 3.16], [0.9, 3.16]], [[1.9, 2], [2.1, 2], [2.1, 4], [1.9, 4]]]);
  near(outlineOf(doors), [[[0.9, 1], [1.1, 1], [1.1, 2.846], [0.996, 2.846], [0.996, 3.16], [0.9, 3.16]],
    [[1.9, 3.105], [2.1, 3.105], [2.1, 4], [1.9, 4]], [[1.9, 2], [2.1, 2], [2.1, 2.895], [1.9, 2.895]]]);
});

test("a window with a thin pane is thin there, unless the map is too large to draw that", () => {
  const window = wall([[1, 1], [9, 1]], { portals: [portal("churchwindow_red", 5, 1, 0.5)] });
  near(outlineOf([window]), [[[1, 0.9], [4.61, 0.9], [4.61, 0.946], [5.39, 0.946], [5.39, 0.9], [9, 0.9], [9, 1.1], [5.39, 1.1], [5.39, 1.059],
    [4.61, 1.059], [4.61, 1.1], [1, 1.1]]]);
  near(outlineOf([window], { across: 100, down: 100 }), [[[1, 0.9], [9, 0.9], [9, 1.1], [1, 1.1]]]);
});

test("the tool knows how wide some walls are painted, and says so if it doesn't", () => {
  const line = [[1, 1], [9, 1]], { area, notes } = painted([wall(line, { texture: "res://a/Weathered_Stone_Wall.png" })], { size: undefined });
  near(area.outline, [[[1, 0.892], [9, 0.892], [9, 1.104], [1, 1.104]]]);
  assert.deepEqual(notes, []);
  const other = painted([wall(line)], { size: undefined });
  near(other.area.outline, [[[1, 0.875], [9, 0.875], [9, 1.125], [1, 1.125]]]);
  assert.match(other.notes[0], /^Not known, so taken to be 0\.25 squares wide: Old_Wall\..*--size/);
  assert.deepEqual(outlineOf([wall(line, { texture: "res://a/shadow.png" })]), []);
});

test("grown walls get thicker on both sides", () => {
  const [around, inside] = outlineOf([wall(room, { loop: true })], { grow: 0.1 }), least = ring => Math.min(...ring.map(([x]) => x));
  near([least(around), least(inside)], [0.8, 1.2]);
  near(inside, [[1.2, 1.2], [1.2, 3.8], [4.8, 3.8], [4.8, 1.2]]);
  assert.equal(outlineOf([wall([[1, 1], [3, 1]]), wall([[1, 1.3], [3, 1.3]])], { grow: 0.02 }).length, 1, "the gap gets too narrow");
});

test("a wall painted over a raised thing is reported, and can be cut off it", () => {
  const map = { ...level, walls: [wall([[5, 1.345], [9, 1.345]])] }, area = areaFor(map, outlinesAt(map, 7, 1)[0], { all: true });
  const { area: same, notes } = underWalls(map, area, { across: 20, down: 20 });
  assert.equal(same, area);
  assert.match(notes[0], /^A painted wall lies over part of it: 6\.99,1 \(23%\)\. --cut/);

  const { area: cut } = underWalls(map, area, { across: 20, down: 20, cut: true });
  near(cut.circle, [[8.998, 3.996, 0.376]]);
  assert.equal(cut.outline.length, 1, "what sticks out on the far side of the wall is too thin");
  assert.ok(cut.outline[0].every(([, y]) => y <= 1.22));
  assert.ok(Math.abs(areaOf(cut.outline[0]) - (0.77 * Math.PI * 0.501 * 0.501)) < 0.005);
  assert.deepEqual(underWalls({ ...map, walls: [] }, area, { across: 20, down: 20, cut: true }), { area, notes: [] });
});

/** The same numbers from 0 to 1 each time. */
const dice = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const edgesOf = rings => rings.flatMap(ring => ring.map((from, i) => [from, ring[(i + 1) % ring.length]]));
const isBeside = (edges, [x, y], away) => edges.every(([from, to]) => distanceToLine(x, y, from, to) > away);
const covers = (rings, [x, y]) => (rings.filter(ring => inRing(ring, x, y)).length % 2) === 1;

/** Do two edges of these outlines cross, or lie on top of each other? */
function isTangled(rings) {
  const edges = edgesOf(rings), sideOf = ([ax, ay], [bx, by], [x, y]) => Math.sign(((bx - ax) * (y - ay)) - ((by - ay) * (x - ax)));
  const cross = ([a, b], [c, d]) => (sideOf(a, b, c) * sideOf(a, b, d) < 0) && (sideOf(c, d, a) * sideOf(c, d, b) < 0);
  return (new Set(edges.map(edge => String([...edge].sort()))).size < edges.length)
    || edges.some((edge, i) => edges.slice(i + 1).some(other => cross(edge, other)));
}

/** Does an outline turn right back somewhere, around next to nothing? */
const hasCrack = rings => rings.some(ring => ring.some(([x, y], i) => {
  const [[ax, ay], [bx, by]] = [ring.at(i - 1), ring[(i + 1) % ring.length]].map(end => [end[0] - x, end[1] - y]);
  return Math.abs(Math.atan2((ax * by) - (ay * bx), (ax * bx) + (ay * by))) < 0.05;
}));

test("no crack is left along a gap that was closed", () => {
  assert.ok(!hasCrack(outlineOf([wall([[7.5, 0.75], [1.5, 1.5], [3.6, 1.5]]), wall([[1, 1], [3.2, 1.49]])])));
});

test("the outlines of a heap of walls cover those and nothing else, and never cross", () => {
  const random = dice(1), spot = () => [1 + (8 * random()), 1 + (8 * random())];
  for ( let heap = 0; heap < 20; heap++ ) {
    // Eight walls between ten spots, so that many share an end or lie on top of each other.
    const spots = Array.from({ length: 10 }, spot), pick = () => spots[Math.floor(10 * random())];
    const lines = Array.from({ length: 8 }, () => [pick(), pick(), pick(), pick()]);
    const rings = outlineOf(lines.map((line, i) => wall(line, { joint: i % 3 })));
    assert.ok(!isTangled(rings) && !hasCrack(rings), `heap ${heap}`);
    const stretches = lines.flatMap(line => line.slice(1).map((to, i) => [line[i], to])).filter(([from, to]) => from !== to);
    for ( const [from, to] of stretches ) {
      for ( const part of [0.1, 0.5, 0.9] ) assert.ok(covers(rings, [0, 1].map(axis => from[axis] + ((to[axis] - from[axis]) * part))), `heap ${heap}`);
    }
    const beside = Array.from({ length: 200 }, spot).filter(at => isBeside(stretches, at, 0.25));
    assert.ok((beside.length > 50) && !beside.some(at => covers(rings, at)), `heap ${heap}`);
  }
});

test("outlines are joined without a mistake even where nearly everything touches", () => {
  // Triangles so tiny that all their corners and crossings are rounded, to a hundred thousandth of a square.
  const random = dice(1), spot = () => [12 * random(), 12 * random()], times = (rings, by) => rings.map(ring => ring.map(point => point.map(value => value * by)));
  for ( let heap = 0; heap < 300; heap++ ) {
    const rings = Array.from({ length: 5 }, () => Array.from({ length: 3 }, () => spot().map(Math.floor))).map(ring => (areaOf(ring) < 0 ? ring.reverse() : ring));
    const joined = times(joinRings(times(rings, 1e-5)), 1e5).map(ring => ring.map(point => point.map(Math.round)));
    assert.ok(!isTangled(joined), `heap ${heap}`);
    for ( const at of Array.from({ length: 20 }, spot).filter(at => isBeside(edgesOf(rings), at, 1)) ) {
      assert.equal(covers(joined, at), rings.some(ring => inRing(ring, ...at)), `heap ${heap}`);
    }
  }
});

test("outlines are joined exactly, however they touch", () => {
  const box = (x, y, wide, high) => [[x, y], [x + wide, y], [x + wide, y + high], [x, y + high]];
  assert.deepEqual(joinRings([box(0, 0, 2, 2), box(0, 0, 2, 2)]), [box(0, 0, 2, 2)]);
  assert.deepEqual(joinRings([box(0, 0, 1, 1), box(1, 0, 1, 1)]).map(areaOf), [2]);
  assert.deepEqual(joinRings([box(0, 0, 1, 1), box(1, 1, 1, 1)]).map(areaOf), [1, 1]);
  assert.deepEqual(joinRings([box(0, 0, 3, 3)], [box(1, 1, 1, 1)]), [box(0, 0, 3, 3), [[1, 1], [1, 2], [2, 2], [2, 1]]]);
  assert.deepEqual(joinRings([box(0, 0, 3, 3)], [box(1, -1, 1, 5)]), [box(0, 0, 1, 3), box(2, 0, 1, 3)]);
  assert.deepEqual(joinRings([box(0, 0, 1, 1)], [box(-1, -1, 3, 3)]), []);
  // Rounding puts the spots along this slanted line a hair beside it.
  assert.deepEqual(joinRings([[[0, 0], [3, 1], [0, 1]], [[0, 0], [3, 0], [3, 1], [2, 2 / 3], [1, 1 / 3]]]), [box(0, 0, 3, 1)]);
  assert.deepEqual(closeGaps([box(0, 0, 1, 1), box(1.05, 0, 1, 1)], 0.1).map(ring => areaOf(ring).toFixed(3)), ["2.050"]);
});
