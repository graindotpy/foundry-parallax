import { test } from "node:test";
import assert from "node:assert/strict";
import { outlinesAt } from "../tools/outlines.mjs";

const pattern = (points, more) => ({ position: "Vector2( 0, 0 )", shape_rotation: 0, scale: "Vector2( 1, 1 )", layer: -100,
  points: `PoolVector2Array( ${points.flat().join(", ")} )`, color: "ff1f2c32", texture: "res://packs/a/textures/Stone.png", ...more });

const level = {
  patterns: [
    pattern([[0, 0], [512, 1e-3], [1024, 0], [1024, 768], [0, 768]], { color: "ff102030" }),
    pattern([[256, 256], [512, 256], [512, 512], [256, 512]]),
    pattern([[-64, -32], [64, -32], [64, 32], [-64, 32]], { position: "Vector2( 384, 384 )", shape_rotation: Math.PI / 2, layer: 200 })
  ],
  objects: [{ position: "Vector2( 512, 448 )", scale: "Vector2( 2, 2 )", layer: 100, texture: "res://textures/objects/pillar_30.png" }]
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
