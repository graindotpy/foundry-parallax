import test from "node:test";
import assert from "node:assert/strict";
import { readArea } from "../scripts/plan.mjs";
import {
  cellsPerSquare, edgeDistance, greyHeights, inRing, labelSpot, leaningRise, liesNearHeights, mapHeights, nearbyHeights, placeOnSheet,
  rootedRise, splitParts, tileRise, toHalfFloats
} from "../scripts/heights.mjs";

const near = (actual, expected, slack, what) => assert.ok(Math.abs(actual - expected) <= slack, `${what ?? "value"}: ${actual}, expected ${expected}`);
const square = [[2, 2], [8, 2], [8, 8], [2, 8]];
const heightsOf = (areas, across = 10, down = 10, more = {}) => {
  const field = mapHeights({ across, down, areas: areas.map(area => readArea({ name: "A", ...area })), ...more });
  return { ...field, at: (x, y) => heightAt(field, x, y) };
};

/** The height of a spot the way the graphics card reads it from the sheet: between the four cells around it. */
function heightAt({ sheet, cols, rows, cells }, x, y) {
  const [u, v] = [(x * cells) - 0.5, (y * cells) - 0.5], [col, row] = [Math.floor(u), Math.floor(v)];
  const [inside, outside, depth] = [0, 1, 2].map(value => {
    const of = (c, r) => sheet[(4 * ((Math.min(rows - 1, Math.max(0, r)) * cols) + Math.min(cols - 1, Math.max(0, c)))) + value];
    const between = (a, b, part) => a + ((b - a) * part);
    return between(between(of(col, row), of(col + 1, row), u - col), between(of(col, row + 1), of(col + 1, row + 1), u - col), v - row);
  });
  return depth < 0 ? outside : inside;
}

test("distances to the edge match a slow search", () => {
  const cols = 23, rows = 17, size = { cellWidth: 0.5, cellHeight: 0.75 };
  let seed = 7;
  const solid = Array.from({ length: cols * rows }, () => ((seed = ((seed * 16807) % 2147483647)) % 10) > 0);
  const distance = edgeDistance(solid, cols, rows, size);
  for ( let y = 0; y < rows; y++ ) {
    for ( let x = 0; x < cols; x++ ) {
      let least = solid[(y * cols) + x] ? Infinity : 0;
      for ( let v = -1; v <= rows; v++ ) for ( let u = -1; u <= cols; u++ ) {
        const inside = (u >= 0) && (v >= 0) && (u < cols) && (v < rows) && solid[(v * cols) + u];
        if ( !inside ) least = Math.min(least, Math.hypot((x - u) * 0.5, (y - v) * 0.75));
      }
      near(distance[(y * cols) + x], least ? least - 0.25 : 0, 1e-5, `${x}, ${y}`);
    }
  }
});

test("a rooted piece rises from its foot to its middle, or over its slope", () => {
  const distance = Float32Array.from([0, 1, 2, 3, 4, 3, 2, 1, 0]);
  assert.deepEqual([...rootedRise(distance)], [0, 0.25, 0.5, 0.75, 1, 0.75, 0.5, 0.25, 0]);
  assert.deepEqual([...rootedRise(distance, { slope: 2 })], [0, 0.5, 1, 1, 1, 1, 1, 0.5, 0]);
  assert.deepEqual([...rootedRise(distance, { foot: 2 })], [0, 0, 0, 0.5, 1, 0.5, 0, 0, 0]);
  assert.deepEqual([...rootedRise(new Float32Array(3))], [0, 0, 0]);
});

test("a leaning piece rises towards its raised end", () => {
  const solid = [0, 1, 1, 1, 0];
  [0, 0, 0.5, 1, 1].forEach((value, i) => near(leaningRise(solid, 5, 1, { direction: 90 })[i], value, 1e-6));
  [1, 1, 0.5, 0, 0].forEach((value, i) => near(leaningRise(solid, 5, 1, { direction: 270 })[i], value, 1e-6));
  assert.deepEqual([...leaningRise([1, 1, 1], 1, 3)], [1, 0.5, 0]);
});

test("rings inside other rings are holes, and islands in holes are parts of their own", () => {
  const ring = r => [[-r, -r], [r, -r], [r, r], [-r, r]];
  const parts = splitParts([ring(4), ring(3), ring(2), ring(1), [[10, 0], [11, 0], [11, 1]]]);
  assert.deepEqual(parts.map(part => part.length), [2, 2, 1]);
  assert.equal(inRing(ring(1), 0.5, -0.5), true);
  assert.equal(inRing(ring(1), 1.5, 0), false);
});

test("a label sits well inside its part, even in a bent one or around a hole", () => {
  const bend = [[0, 0], [10, 0], [10, 2], [2, 2], [2, 10], [0, 10]];
  const [x, y] = labelSpot([bend]);
  assert.ok(inRing(bend, x, y) && (Math.min(x, y) >= 0.75), `${x}, ${y}`);
  const [u, v] = labelSpot([square, [[3, 3], [8, 3], [8, 8], [3, 8]].map(([a, b]) => [a - 0.5, b - 0.5])]);
  assert.ok(!((u > 2.5) && (u < 7.5) && (v > 2.5) && (v < 7.5)), `${u}, ${v}`);
  for ( const [x, y, width, height] of [[0, 0, 10, 10], [12, 9.5, 5, 3], [18, 6, 2, 3]] ) {
    const [across, down] = labelSpot([[[x, y], [x + width, y], [x + width, y + height], [x, y + height]]]);
    assert.ok(Math.hypot(across - x - (width / 2), down - y - (height / 2)) < 1e-9, `the middle of a box: ${across}, ${down}`);
  }
});

test("a label keeps clear of what lies on top of its part, if there is room", () => {
  const box = (x, y, width, height) => [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];
  const [x, y] = labelSpot([square], [[box(4, 4, 4, 4)], [box(20, 20, 2, 2)]]);
  assert.ok((Math.min(x, y) >= 3) && (Math.min(x, y) <= 3.25), `in the part that shows: ${x}, ${y}`);
  assert.deepEqual(labelSpot([square], [[box(1, 1, 9, 9)]]), [5, 5], "covered whole");
  assert.deepEqual(labelSpot([square], [[box(1, 1, 9, 9), box(4, 4, 2, 2)]]), [5, 5], "seen through a hole");
});

test("a level area is all at one height with sheer sides, and has holes", () => {
  const { at, low, high } = heightsOf([{ height: -40, outline: [square, [[4, 4], [6, 4], [6, 6], [4, 6]]] }]);
  assert.deepEqual([at(3, 3), at(5, 5), at(1.5, 5), at(8.2, 5), low, high], [-40, 0, 0, 0, -40, 0]);
  near(at(2.1, 5), -40, 0.01, "just inside");
});

test("a sheer side is exactly at the outline, between cells too", () => {
  // The top side slopes a little, the right side a lot. Go along them in small steps, a tenth of a cell to either side.
  const { at, cells } = heightsOf([{ height: 10, outline: [[1, 1], [6, 2], [9, 9], [1, 9]] }]), off = 0.1 / cells;
  for ( const [[x1, y1], [x2, y2]] of [[[1, 1], [6, 2]], [[6, 2], [9, 9]]] ) {
    const length = Math.hypot(x2 - x1, y2 - y1), [ax, ay] = [(x2 - x1) / length, (y2 - y1) / length];
    for ( let along = 0.2; along < length - 0.2; along += 0.007 ) {
      const x = x1 + (along * ax), y = y1 + (along * ay);
      assert.equal(at(x - (off * ay), y + (off * ax)), 10, `just inside at ${x}, ${y}`);
      assert.equal(at(x + (off * ay), y - (off * ax)), 0, `just outside at ${x}, ${y}`);
    }
  }
});

test("areas that share a side meet there exactly", () => {
  const { at } = heightsOf([{ height: 20, outline: [[1, 1], [5, 1], [7, 9], [1, 9]] }, { height: 40, outline: [[5, 1], [9, 1], [9, 9], [7, 9]] }]);
  for ( let y = 1.3; y < 8.7; y += 0.011 ) {
    const x = 5 + ((y - 1) / 4);
    assert.equal(at(x + 0.004, y), 40, `just right of the side at ${y}`);
    near(at(x - 0.02, y), 20, 0.01, `just left of the side at ${y}`);
    for ( let u = -0.2; u < 0.2; u += 0.013 ) assert.ok((at(x + u, y) >= 9) && (at(x + u, y) <= 40), `no gap between them at ${x + u}, ${y}`);
  }
});

test("areas lie on top of the ones before them, measured from the floor", () => {
  const dais = { height: 10, outline: square }, rock = { shape: "rooted", height: 30, circle: [5, 5, 2] };
  const { at } = heightsOf([dais, rock]);
  near(at(5, 5), 30, 1.5, "top of the rock");
  near(at(3.1, 5), 10, 1.5, "its foot is on the dais");
  assert.equal(at(2.5, 2.5), 10);
  const cliff = heightsOf([{ shape: "rooted", height: 30, base: 20, circle: [5, 5, 2] }]);
  near(cliff.at(3.02, 5), 20, 1, "a foot at 20");
  assert.equal(cliff.at(2.98, 5), 0);
});

test("a rock that lies across a sheer side leaves it in its place", () => {
  const { at } = heightsOf([{ height: 10, outline: [[2, 2], [7, 2], [9, 8], [2, 8]] }, { shape: "rooted", height: 30, circle: [8, 5, 2] }]);
  for ( let y = 3.4; y < 6.6; y += 0.013 ) {
    const x = 7 + ((y - 2) / 3), rise = (2 - Math.hypot(x - 8, y - 5)) / 2;
    near(at(x - 0.004, y) - at(x + 0.004, y), 10 * (1 - rise), 0.5, `the side at ${y}`);
  }
});

test("steps go up evenly, and an area at the map's edge carries on past it", () => {
  const steps = heightsOf([{ shape: "leaning", height: 20, direction: 270, box: [2, 2, 6, 3] }]);
  near(steps.at(2.1, 3), 20, 0.5); near(steps.at(5, 3), 10, 0.5); near(steps.at(7.9, 3), 0, 0.5);
  const slope = heightsOf([{ shape: "rooted", height: 100, outline: [[-5, -5], [4, -5], [4, 15], [-5, 15]] }]);
  near(slope.at(0, 5), 100, 1.5, "highest at the map's edge");
  near(slope.at(2, 5), 50, 1.5, "half way");
});

test("each step of a flight of stairs stands up at its front, and both ends of the flight lie on the ground", () => {
  const { at, low, high } = heightsOf([{ shape: "stairs", height: 5, steps: 4, box: [2, 2, 3, 4] }]);
  for ( const front of [6, 5, 4, 3] ) {
    near(at(3.5, front - 0.03), 5, 0.4, `the front of the step at ${front}`);
    near(at(3.5, front - 0.5), 2.5, 0.2, `the middle of the step at ${front}`);
    near(at(3.5, front - 0.97), 0, 0.4, `the back of the step at ${front}`);
  }
  assert.deepEqual([at(3.5, 6.02), at(3.5, 1.98), at(1.98, 3.95), low], [0, 0, 0, 0]);
  near(high, 5, 0.2);
  const turned = heightsOf([{ shape: "stairs", height: 5, steps: 4, direction: 90, box: [2, 2, 4, 3] }]);
  near(turned.at(3.03, 3), 5, 0.4); near(turned.at(2.97, 3), 0, 0.4);
});

test("stairs can climb, stand on something, and have steps of their own", () => {
  const { at } = heightsOf([{ shape: "stairs", height: 28, base: 10, climb: 15, direction: 90, box: [[2, 2, 1, 3], [3, 2, 2, 3], [5, 2, 1, 3]] }]);
  near(at(2.97, 3), 15, 0.3); near(at(3.03, 3), 23, 0.3); near(at(4, 3), 21.5, 0.2); near(at(5.97, 3), 25, 0.3);
  assert.equal(at(6.03, 3), 0);
});

test("a curved step is as high all along its front", () => {
  // Rings that go on under each other, as they come out of a drawing program.
  const { at } = heightsOf([{ shape: "stairs", height: 5, circle: [[5, 5, 4], [5, 5, 3], [5, 5, 2]] }]);
  for ( const angle of [50, 70, 90, 110, 130] ) {
    const spot = r => [5 + (r * Math.cos((angle * Math.PI) / 180)), 5 + (r * Math.sin((angle * Math.PI) / 180))];
    near(at(...spot(3.96)), 5, 0.5, `front at ${angle}`); near(at(...spot(3.04)), 0, 0.5, `back at ${angle}`); near(at(...spot(2.96)), 5, 0.5, `next at ${angle}`);
  }
});

/** What the sheet says about seeing a spot of a raised part: which wall that blocks sight it belongs to, if any. */
function wallAt({ sheet, wallTable, cols, cells }, x, y) {
  const number = sheet[(4 * ((Math.floor(y * cells) * cols) + Math.floor(x * cells))) + 3], i = 4 * (number - 1);
  if ( number < 1 ) return number;
  const [half, off] = wallTable.subarray((wallTable.length / 2) + i);
  return { ends: [...wallTable.subarray(i, i + 4)], half, off };
}

test("a raised wall along one that blocks sight is known, with the line it goes by", () => {
  const wall = { height: 20, box: [4.9, 1, 0.2, 6] }, line = [[5, 1, 5, 7]];
  const field = heightsOf([wall], 10, 10, { walls: [[1, 1, 1, 9], ...line] });
  assert.equal(field.walled, true);
  for ( const at of [4.92, 5, 5.08] ) {
    const { ends, half, off } = wallAt(field, at, 4);
    assert.deepEqual([ends, half, off], [line[0], 0, 0]);
  }
  assert.deepEqual([wallAt(field, 5.5, 4), wallAt(field, 2, 4)], [0, 0]);
  const kinds = {
    "no walls": [[wall], []], "a wall far off": [[wall], [[8, 1, 8, 7]]], "a floor with a wall along it": [[{ height: 5, box: [5, 1, 4, 6] }], line],
    "a pit": [[{ height: -20, box: [4.9, 1, 0.2, 6] }], line], "a slope": [[{ ...wall, shape: "rooted" }], line]
  };
  for ( const [kind, [areas, walls]] of Object.entries(kinds) ) assert.equal(heightsOf(areas, 10, 10, { walls }).walled, false, kind);
});

test("a bend, a corner and a wall that starts at another one go by the nearest line", () => {
  const field = heightsOf([{ height: 20, box: [[2.9, 2.9, 5.2, 0.2], [2.9, 3, 0.2, 4], [5.9, 3, 0.2, 4]] }], 10, 10, { walls: [[3, 3, 8, 3], [3, 3, 3, 7], [6, 3, 6, 7]] });
  const lineAt = (x, y) => wallAt(field, x, y).ends;
  assert.deepEqual([lineAt(4, 3.05), lineAt(3.05, 5), lineAt(6.05, 5)], [[3, 3, 8, 3], [3, 3, 3, 7], [6, 3, 6, 7]]);
  assert.deepEqual([lineAt(6, 2.95), lineAt(6.02, 3.09)], [[3, 3, 8, 3], [6, 3, 6, 7]], "on both sides of where they meet");
  for ( const [x, y] of [[4, 3.05], [3.05, 5], [6.05, 5]] ) assert.equal(wallAt(field, x, y).half, 0, "nothing is behind another wall");
});

test("a thick wall or a pillar with walls on both sides is known by its middle", () => {
  for ( const across of [1, 0.2] ) {
    const box = [5 - (across / 2), 1, across, 8], walls = [[box[0], 1, box[0], 9], [box[0] + across, 9, box[0] + across, 1]];
    const field = heightsOf([{ height: 20, box }], 10, 10, { walls });
    for ( const at of [0.1, 0.9] ) {
      const { ends: [x, from, , to], half, off } = wallAt(field, box[0] + (at * across), 5);
      near(half, across / 2, 0.03); near(x + (((from < to) ? 1 : -1) * off), 5, 0.03, "its middle"); // Down the map, the left is on the right.
    }
  }
  const pillar = heightsOf([{ height: 20, box: [4, 4, 1.5, 1.5] }], 10, 10, { walls: [[4, 4, 5.5, 4], [5.5, 4, 5.5, 5.5], [5.5, 5.5, 4, 5.5], [4, 5.5, 4, 4]] });
  for ( const [x, y] of [[4.75, 4.1], [5.4, 4.75], [4.75, 5.4], [4.1, 4.75]] ) near(wallAt(pillar, x, y).half, 0.75, 0.06, `${x}, ${y}`);
  const along = heightsOf([{ height: 20, box: [4.5, 1, 1, 8] }], 10, 10, { walls: [[5, 1, 5, 9]] });
  assert.deepEqual([wallAt(along, 4.6, 5).half, wallAt(along, 5.4, 5).off], [0, 0], "one wall along the middle");
});

test("a thin wall is whole up to the platform that it meets, and no part of a platform is a wall", () => {
  const long = heightsOf([{ height: 20, box: [4.9, 0, 0.2, 10] }], 10, 10, { walls: [[5, 0, 5, 5]] });
  for ( const y of [2, 4.4, 4.9] ) assert.deepEqual(wallAt(long, 5, y).ends, [5, 0, 5, 5], `${y} down, beside a stretch that nothing blocks sight along`);
  assert.ok(wallAt(long, 5, 8) < 1);
  const platform = heightsOf([{ height: 5, box: [3, 3, 4, 4] }], 10, 10, { walls: [[3, 3, 7, 3], [7, 3, 7, 7], [7, 7, 3, 7], [3, 7, 3, 3]] });
  assert.equal(platform.walled, false);
  for ( const [x, y] of [[3.05, 3.05], [3.1, 5], [3.9, 5], [5, 5], [6.9, 5]] ) assert.equal(wallAt(platform, x, y), 0, `${x}, ${y}`);
  const outline = [[0, 0], [10, 0], [10, 3], [5.1, 3], [5.1, 10], [4.9, 10], [4.9, 3], [0, 3]];
  const joined = heightsOf([{ height: 20, outline }], 10, 10, { walls: [[0, 3, 10, 3], [5, 3, 5, 10]] });
  for ( const y of [3.05, 3.2, 3.6, 5] ) {
    const { ends, half } = wallAt(joined, 5, y);
    assert.deepEqual([ends, half], [[5, 3, 5, 10], 0], `${y} down`);
  }
  for ( const [x, y] of [[5, 2.9], [5.6, 2.95], [2, 2.5], [9.9, 0.1]] ) assert.equal(wallAt(joined, x, y), 0, `${x}, ${y}`);
});

test("a thin wall that goes on along the side of a platform ends where that begins, straight across", () => {
  const outline = [[0.9, 1], [1.1, 1], [1.1, 6], [5, 6], [5, 10], [0.9, 10]], line = [1, 1, 1, 10];
  for ( const walls of [[line], [line, [1, 6, 5, 6]]] ) {
    const field = heightsOf([{ height: 20, outline }], 10, 10, { walls });
    for ( const x of [0.89, 0.92, 1, 1.08] ) { // The first is right outside it.
      for ( const y of [2, 4, 5, 5.5, 5.95] ) assert.ok(wallAt(field, x, y).ends, `the wall at ${x}, ${y}`);
      for ( const y of [6.2, 6.5, 7, 9] ) assert.equal(wallAt(field, x, y), 0, `the platform at ${x}, ${y}`);
    }
  }
});

test("what lies on top of a raised wall is no wall, and walls go by the place of the map", () => {
  const field = heightsOf([{ height: 20, box: [2.9, 0, 0.2, 6] }, { name: "B", height: 0, box: [2, 2, 2, 2] }], 10, 10, { origin: [2, 1], walls: [[5, 1, 5, 7]] });
  assert.deepEqual(wallAt(field, 5, 2).ends, [5, 1, 5, 7]);
  assert.equal(wallAt(field, 5, 4), 0);
});

test("what stands close to a wall that blocks sight goes by the ground under it, less so further off", () => {
  const field = heightsOf([{ height: 20, box: [5.2, 2, 2, 2] }, { shape: "stairs", height: 8, steps: 4, box: [2, 6, 2.95, 2] }, { height: -5, box: [5.2, 6, 2, 2] }], 10, 10, { walls: [[5, 1, 5, 9]] });
  assert.equal(field.walled, false);
  const foot = (x, y) => wallAt(field, x, y);
  assert.ok((foot(5.25, 3) > 0.99) && (foot(5.25, 3) < 1), `beside the wall: ${foot(5.25, 3)}`);
  near(foot(5.75, 3), 0.5, 0.05); assert.deepEqual([foot(6.1, 3), foot(5.1, 3), foot(5.3, 7)], [0, 0, 0]);
  assert.ok(foot(4.9, 7) > 0.99, "stairs too");
});

test("positions can be measured from somewhere else, and a sheet of heights can lie underneath", () => {
  const moved = heightsOf([{ height: 10, box: [0, 0, 2, 2] }], 10, 10, { origin: [6, 3] });
  assert.deepEqual([moved.at(1, 1), moved.at(7, 4)], [0, 10]);
  const ground = heightsOf([{ shape: "rooted", height: 30, circle: [5, 5, 2] }], 10, 10, { ground: (cols, rows) => new Float32Array(cols * rows).fill(12) });
  assert.equal(ground.at(1, 1), 12);
  near(ground.at(5, 5), 30, 1.5);
});

test("big maps get coarser cells and stay within the limit", () => {
  assert.equal(cellsPerSquare(20, 15), 32);
  for ( const [across, down] of [[108, 97], [68, 71], [400, 300], [3000, 3000]] ) {
    const cells = cellsPerSquare(across, down);
    assert.ok((cells === 1) || (across * down * cells * cells <= 2_500_000));
  }
});

test("flat ground far from anything raised or lowered is known to be flat", () => {
  const field = heightsOf([{ height: 100, box: [2, 2, 1, 1] }, { height: -100, box: [20, 10, 1, 1] }], 30, 20);
  const { cols, rows, range } = nearbyHeights(field, 0.1 / 5);
  const at = (x, y) => [...range.slice(2 * ((y * cols) + x), (2 * ((y * cols) + x)) + 2)];
  assert.deepEqual([cols, rows], [30, 20]);
  assert.deepEqual([at(2, 2), at(5, 2), at(7, 2), at(12, 2)], [[0, 100], [0, 100], [0, 0], [0, 0]]);
  assert.deepEqual([at(20, 10), at(16, 10), at(14, 10)], [[-100, 0], [-100, 0], [0, 0]]);
});

test("half floats keep heights to a fraction of a foot", () => {
  const unpack = b => ((b & 0x8000) ? -1 : 1) * ((b & 0x7c00) ? (2 ** (((b >> 10) & 31) - 15)) * (1 + ((b & 1023) / 1024)) : 0);
  for ( const value of [0, 1, -1, 0.5, 30, 120.3, -60.7, 1000, 1.9999] ) near(unpack(toHalfFloats([value])[0]), value, Math.abs(value) / 1500);
  assert.equal(unpack(toHalfFloats([1e9])[0]), 65504);
});

test("a tile's soft edge stays on the ground, unless the tile carries on past the map", () => {
  const solid = new Uint8Array(400).fill(1), tile = { shape: "rooted", across: 4, down: 4 };
  const rise = tileRise(solid, 20, 20, tile), open = tileRise(solid, 20, 20, { ...tile, open: { left: true } });
  assert.deepEqual([rise[0], rise[21], rise[200], open[200], rise[210]].map(Math.round), [0, 0, 0, 1, 1]);
  near(rise[21], 0, 1e-6, "one cell in from the edge");
});

test("a picture is found in the sheet of heights, and one far from any heights is left alone", () => {
  const field = heightsOf([{ height: 50, box: [2, 2, 1, 1] }], 20, 10);
  const near = nearbyHeights(field, 0.1 / 5);
  const sheet = (x, y, w, h) => placeOnSheet(field, [x, y, x + w, y, x + w, y + h, x, y + h]);
  assert.deepEqual(sheet(5, 5, 10, 5), [0.25, 0.5, 0.5, 0, 0, 0.5]);
  assert.deepEqual([sheet(0, 0, 20, 10), sheet(4, 2, 1, 1), sheet(12, 2, 4, 4), sheet(-9, -9, 3, 3)].map(s => liesNearHeights(near, s)), [true, true, false, false]);
});

test("a grey picture goes from the height of black to that of white", () => {
  const [black, grey, white] = greyHeights([0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255], -20, 80);
  near(black, -20, 1e-4); near(grey, 30, 0.3); near(white, 80, 1e-4);
});
