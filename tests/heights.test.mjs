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
  return { ...field, at: (x, y) => field.heights[(Math.floor(y * field.cells) * field.cols) + Math.floor(x * field.cells)] };
};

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

test("a level area is all at one height with sheer sides, and has holes", () => {
  const { at, low, high } = heightsOf([{ height: -40, outline: [square, [[4, 4], [6, 4], [6, 6], [4, 6]]] }]);
  assert.deepEqual([at(3, 3), at(5, 5), at(1.5, 5), at(8.2, 5), low, high], [-40, 0, 0, 0, -40, 0]);
  near(at(2.1, 5), -40, 0.01, "just inside");
});

test("heights cross an outline evenly, so sheer sides look smooth", () => {
  const { heights, cols, cells } = heightsOf([{ height: 10, outline: [[1, 1], [9, 2], [9, 9], [1, 9]] }]);
  for ( let x = 2; x < 8; x += 0.37 ) {
    const edge = (1 + ((x - 1) / 8)) * cells, col = Math.floor(x * cells), row = Math.round(edge - 0.5);
    const middle = ((1 + (((col + 0.5) / cells) - 1) / 8) * cells) - (row + 0.5);
    near(heights[(row * cols) + col], 10 * Math.min(1, Math.max(0, 0.5 - ((middle * Math.cos(Math.atan(1 / 8))) / 2))), 0.05, `at ${x}`);
  }
});

test("areas lie on top of the ones before them, measured from the floor", () => {
  const dais = { height: 10, outline: square }, rock = { shape: "rooted", height: 30, circle: [5, 5, 2] };
  const { at } = heightsOf([dais, rock]);
  near(at(5, 5), 30, 1.5, "top of the rock");
  near(at(3.1, 5), 10, 1.5, "its foot is on the dais");
  assert.equal(at(2.5, 2.5), 10);
  const cliff = heightsOf([{ shape: "rooted", height: 30, base: 20, circle: [5, 5, 2] }]);
  near(cliff.at(3.1, 5), 20, 1.5, "a foot at 20");
});

test("steps go up evenly, and an area at the map's edge carries on past it", () => {
  const steps = heightsOf([{ shape: "leaning", height: 20, direction: 270, box: [2, 2, 6, 3] }]);
  near(steps.at(2.1, 3), 20, 0.5); near(steps.at(5, 3), 10, 0.5); near(steps.at(7.9, 3), 0, 0.5);
  const slope = heightsOf([{ shape: "rooted", height: 100, outline: [[-5, -5], [4, -5], [4, 15], [-5, 15]] }]);
  near(slope.at(0, 5), 100, 1.5, "highest at the map's edge");
  near(slope.at(2, 5), 50, 1.5, "half way");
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
