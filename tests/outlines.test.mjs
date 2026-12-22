import { test } from "node:test";
import assert from "node:assert/strict";
import { areaFor, growRing, outlinesAt } from "../tools/outlines.mjs";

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
