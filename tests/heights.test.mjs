import test from "node:test";
import assert from "node:assert/strict";
import { readArea } from "../scripts/plan.mjs";
import {
  WALL_ROWS, areaLabels, besideDoor, blockHeights, cellsPerSquare, edgeDistance, greyHeights, inRing, labelSpot, leaningRise,
  liesNearHeights, mapHeights, nearbyHeights, placeOnSheet, rootedRise, sheetForCard, splitParts, tileRise, toHalfFloats,
  traceOutline, wallsBeside
} from "../scripts/heights.mjs";

const near = (actual, expected, slack, what) => assert.ok(Math.abs(actual - expected) <= slack, `${what ?? "value"}: ${actual}, expected ${expected}`);
const square = [[2, 2], [8, 2], [8, 8], [2, 8]];
const heightsOf = (areas, across = 10, down = 10, more = {}) => {
  const field = mapHeights({ across, down, areas: areas.map(area => readArea({ name: "A", ...area })), ...more });
  return { ...field, at: (x, y) => heightAt(field, x, y) };
};

/** The height of a spot the way the graphics card reads it from the sheet: between the four cells around it. */
function heightAt({ sheet, faces, layers, cols, rows, cells }, x, y) {
  const [u, v] = [(x * cells) - 0.5, (y * cells) - 0.5], [col, row] = [Math.floor(u), Math.floor(v)];
  const between = values => {
    const [a, b, c, d] = values, [top, bottom] = [a + ((b - a) * (u - col)), c + ((d - c) * (u - col))];
    return top + ((bottom - top) * (v - row));
  };
  const four = [[col, row], [col + 1, row], [col, row + 1], [col + 1, row + 1]].map(([c, r]) => 4 * ((Math.min(rows - 1, Math.max(0, r)) * cols) + Math.min(cols - 1, Math.max(0, c))));
  const place = faces[four[0] + 2] + (256 * faces[four[0] + 3]) - 1;
  if ( place >= 0 ) {
    // Several areas meet here. The first one that has the spot inside its outline is on top.
    for ( let layer = 0; ; layer++ ) {
      const start = 2 * ((((8 * Math.floor(place / 256)) + (2 * layer)) * layers.cols) + (2 * (place % 256)));
      const [height, depth] = [0, 1].map(value => between([0, 2, 2 * layers.cols, (2 * layers.cols) + 2].map(at => layers.numbers[start + at + value])));
      if ( depth >= 0 ) return height;
    }
  }
  const [inside, outside, depth] = [0, 1, 2].map(value => between(four.map(i => sheet[i + value])));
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
  assert.equal(splitParts([ring(1), [[-1, 0], [-1, 0.5], [-2, 0]]]).length, 2, "one that only touches another is no hole in it");
  assert.equal(inRing(ring(1), 0.5, -0.5), true);
  assert.equal(inRing(ring(1), 1.5, 0), false);
});

test("a map with very many outlines is quick to sort into parts, and to compare with its walls", () => {
  const round = (x, y, radius, corners) => Array.from({ length: corners }, (_, i) => [x + (radius * Math.cos((i * 2 * Math.PI) / corners)), y + (radius * Math.sin((i * 2 * Math.PI) / corners))]);
  // Blocks in rows, inside a long wall that goes round all of them. Each of them has a hole, with a stone in it.
  const blocks = Array.from({ length: 600 }, (_, i) => [(i % 30) + 0.5, Math.floor(i / 30) + 0.5]).flatMap(([x, y]) => [0.4, 0.3, 0.2].map(radius => round(x, y, radius, 16)));
  const rings = [round(15, 10, 30, 200), round(15, 10, 29, 200), ...blocks], started = performance.now(), parts = splitParts(rings);
  assert.deepEqual([parts.length, parts.filter(part => part.length === 2).length], [1201, 601]);
  assert.ok(performance.now() - started < 2000, `${Math.round(performance.now() - started)} ms`); // It took half a minute when every corner was held against every outline.
  const walls = Array.from({ length: 1000 }, (_, i) => [100 + (i % 50), i / 25, 103 + (i % 50), i / 25]), again = performance.now();
  assert.deepEqual(wallsBeside([...walls, [14, 9, 14, 10]], [{ height: 5, parts }], [0, 0]), [[14, 9, 14, 10]]);
  assert.ok(performance.now() - again < 2000, `${Math.round(performance.now() - again)} ms`);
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

test("a label sits near the middle of a frame, beside its hole", () => {
  const box = (x, y, width, height) => [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];
  // The last one is as wide all round, but the spots that are tried come closer to the middle of its top.
  for ( const [width, height] of [[10, 20], [20, 10], [10, 24]] ) {
    const [x, y] = labelSpot([box(0, 0, width, height), box(2, 2, width - 4, height - 4)]);
    assert.ok(Math.hypot(x - (width / 2), y - (height / 2)) < 4.5, `${width} by ${height}: ${x}, ${y}`);
  }
});

test("a label sits inside a ring that is very thin for its size", () => {
  const box = (x, y, width, height) => [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];
  const turn = ring => ring.map(([x, y]) => [(0.8 * x) - (0.6 * y), (0.6 * x) + (0.8 * y)]);
  const rings = { "a ledge around a pit": [box(0, 0, 32, 32), box(1, 1, 30, 30)], "a turned wall": [turn(box(0, 0, 60, 20)), turn(box(0.2, 0.2, 59.6, 19.6))] };
  for ( const [name, [outer, hole]] of Object.entries(rings) ) {
    for ( const part of [[outer, hole], [outer.toReversed(), hole]] ) {
      const spot = labelSpot(part);
      assert.ok(inRing(outer, ...spot) && !inRing(hole, ...spot), `${name}: ${spot}`);
    }
  }
  // A lid that leaves only a thin rim of what is under it to be seen.
  const [x, y] = labelSpot([box(0, 0, 32, 32)], [[box(1, 1, 30, 30)]]);
  assert.ok(Math.min(x, y, 32 - x, 32 - y) < 1, `on the rim: ${x}, ${y}`);
});

test("a label keeps clear of what lies on top of its part, if there is room", () => {
  const box = (x, y, width, height) => [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];
  const [x, y] = labelSpot([square], [[box(4, 4, 4, 4)], [box(20, 20, 2, 2)]]);
  assert.ok((Math.min(x, y) >= 3) && (Math.min(x, y) <= 3.25), `in the part that shows: ${x}, ${y}`);
  assert.deepEqual(labelSpot([square], [[box(1, 1, 9, 9)]]), [5, 5], "covered whole");
  assert.deepEqual(labelSpot([square], [[box(1, 1, 9, 9), box(4, 4, 2, 2)]]), [5, 5], "seen through a hole");
});

test("each pillar gets a label, and a flight of stairs one, about halfway up", () => {
  const flight = { name: "Stairs", shape: "stairs", height: 5, direction: 90 };
  const areas = [
    { name: "Pillars", height: 20, circle: [[2, 2, 0.5], [8, 2, 0.5]] }, { ...flight, steps: 7, box: [2, 10, 7, 4] },
    { ...flight, box: Array.from({ length: 7 }, (_, i) => [12 + i, 10, 1, 4]) }
  ].map(readArea);
  const labels = areaLabels(areas);
  assert.deepEqual(labels.map(({ name, height }) => [name, height]), [["Pillars", 20], ["Pillars", 20], ["Stairs", 5], ["Stairs", 5]]);
  for ( const [i, middle] of [[0, [2, 2]], [1, [8, 2]], [2, [5.5, 12]], [3, [15.5, 12]]] ) {
    const [x, y] = labels[i].spot;
    assert.ok(Math.hypot(x - middle[0], y - middle[1]) < 0.3, `${labels[i].name}: ${x}, ${y}`);
  }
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

/** Go across a map along a line in small steps, and check every height that isn't right at one of these sides, within 0.05 cells. */
function checkAcross({ at, cells }, y, sides, expected) {
  for ( let x = 1; x < 9; x += 0.13 / cells ) {
    if ( sides.some(side => Math.abs(side - x) < 0.05 / cells) ) continue;
    near(at(x, y), expected(x), 0.05, `at ${x}, ${y}`);
  }
}

test("two sheer sides that are close together keep what lies between them", () => {
  for ( const gap of [0.3, 1, 1.7, 2, 3, 4, 4.5, 6].map(cells => cells / 32) ) {
    const pillar = heightsOf([{ height: 10, box: [2, 2, 6, 6] }, { height: 30, box: [2 + gap, 3, 2, 4] }]);
    checkAcross(pillar, 5.01, [2, 2 + gap, 4 + gap, 8], x => ((x < 2) || (x > 8)) ? 0 : ((x > 2 + gap) && (x < 4 + gap)) ? 30 : 10);
    const walls = heightsOf([{ height: 20, box: [3, 2, 1, 6] }, { height: 15, box: [4 + gap, 2, 1, 6] }]);
    checkAcross(walls, 5.01, [3, 4, 4 + gap, 5 + gap], x => ((x > 3) && (x < 4)) ? 20 : ((x > 4 + gap) && (x < 5 + gap)) ? 15 : 0);
    const lid = heightsOf([{ height: -10, box: [3, 3, 3, 3] }, { height: 5, box: [3 - gap, 3 - gap, 3 + (2 * gap), 3 + (2 * gap)] }]);
    checkAcross(lid, 5.01, [3 - gap, 6 + gap], x => ((x > 3 - gap) && (x < 6 + gap)) ? 5 : 0);
  }
});

test("what ends at a wall or goes on under it leaves its side whole", () => {
  const wall = { height: 20, outline: [[5, 0], [5.4, 0], [6.4, 10], [6, 10]] }, side = y => 5 + (y / 10);
  const stairs = { shape: "stairs", height: 5, steps: 4, outline: [[2, 7], [side(7), 7], [side(3), 3], [2, 3]] };
  for ( const areas of [[wall, stairs], [stairs, wall]] ) {
    const { at, cells } = heightsOf(areas);
    for ( let y = 1; y < 9; y += 0.17 / cells ) {
      near(at(side(y) + (0.1 / cells), y), 20, 0.05, `the wall at ${y}`);
      const step = ((y > 3) && (y < 7)) ? 5 * ((y - 3) % 1) : 0;
      if ( Math.abs(y - Math.round(y)) > 0.02 ) near(at(side(y) - (0.1 / cells), y), step, 0.2, `beside the wall at ${y}`);
    }
  }
  const plinth = heightsOf([{ height: 3, circle: [5, 5, 1] }, { height: 20, box: [0, 2, 10, 3] }]);
  for ( let x = 1; x < 9; x += 0.004 ) near(plinth.at(x, 4.997), 20, 0.05, `the wall above the plinth at ${x}`);
});

test("the front of a step is sharp right up to the wall that it ends at", () => {
  for ( let shift = 0; shift < 0.04; shift += 0.004 ) {
    const { at, cells } = heightsOf([{ height: 5, outline: [[1, 1], [7, 1], [7, 4.6 + shift], [1, 4.5 + shift]] }, { height: 20, outline: [[4, 0], [9, 0], [9, 10], [6.5, 10]] }]);
    for ( let x = 4.9; x < 5.13; x += 0.1 / cells ) { // The wall starts at 5.14 there.
      const front = 4.5 + shift + ((x - 1) / 60);
      near(at(x, front - (0.05 / cells)), 5, 0.01, `the step at ${x}, ${front}`);
      near(at(x, front + (0.05 / cells)), 0, 0.01, `in front of it at ${x}, ${front}`);
    }
  }
});

test("cells where several sides meet are marked for the graphics card, and keep what they say about sight", () => {
  const field = heightsOf([{ height: 3, box: [2, 2, 3, 6] }, { height: 20, box: [5, 1, 0.2, 8] }], 10, 10, { walls: [[5.1, 1, 5.1, 9]] });
  const card = sheetForCard(field), plain = toHalfFloats(field.sheet), marked = [...card.keys()].filter(i => card[i] !== plain[i]);
  assert.ok(marked.length && marked.every(i => (i % 4 === 3) && (card[i] & 0x8000)));
  for ( const i of marked ) assert.equal(card[i] & 0x7fff, plain[i] || 0x1400);
  const places = [...field.faces.keys()].filter(i => (i % 4 === 2) && (field.faces[i] || field.faces[i + 1]));
  assert.ok(places.length && places.every(i => [1, 5, (4 * field.cols) + 1, (4 * field.cols) + 5].every(next => card[i + next] & 0x8000)));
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

test("stairs without a base stand on what lies underneath, and not on their own steps or on what is beside them", () => {
  const under = {
    "a dais": [[{ height: 10, box: [1, 1, 5, 6] }]], "ground from a picture": [[], { ground: (cols, rows) => new Float32Array(cols * rows).fill(10) }],
    "a pit": [[{ height: -20, box: [1, 1, 5, 6] }], {}, -20], "the floor, beside a wall": [[{ height: 40, box: [1, 1, 1, 6] }], {}, 0]
  };
  for ( const [name, [areas, more, foot = 10]] of Object.entries(under) ) {
    const { at } = heightsOf([...areas, { shape: "stairs", height: foot + 7, climb: 2, steps: 4, box: [2, 2, 3, 4] }], 10, 10, more);
    for ( const [n, front] of [6, 5, 4, 3].entries() ) {
      // Steps of 5 high, at half a foot above each other.
      for ( const x of [2.005, 3.5] ) for ( const back of [0.1, 0.9] ) {
        near(at(x, front - back), foot + (0.5 * (n + 1)) + (5 * (1 - back)), 0.3, `${name}: step ${n + 1}, ${back} from its front, at ${x}`);
      }
    }
  }
});

test("a curved step is as high all along its front", () => {
  // Rings that go on under each other, as they come out of a drawing program.
  const { at } = heightsOf([{ shape: "stairs", height: 5, circle: [[5, 5, 4], [5, 5, 3], [5, 5, 2]] }]);
  for ( const angle of [50, 70, 90, 110, 130] ) {
    const spot = r => [5 + (r * Math.cos((angle * Math.PI) / 180)), 5 + (r * Math.sin((angle * Math.PI) / 180))];
    near(at(...spot(3.96)), 5, 0.5, `front at ${angle}`); near(at(...spot(3.04)), 0, 0.5, `back at ${angle}`); near(at(...spot(2.96)), 5, 0.5, `next at ${angle}`);
  }
});

test("a step is as high along a slanted wall as in the middle of the stairs", () => {
  const { at } = heightsOf([{ shape: "stairs", height: 6, steps: 3, outline: [[1, 8], [9, 8], [7, 2], [3, 2]] }]);
  for ( const y of [7.9, 7.5, 7, 6.5, 6.1, 5.9, 5, 4.1, 3.9, 3, 2.2] ) {
    const side = 1 + ((8 - y) / 3), rise = 3 * (((y - 2) % 2) || 2);
    for ( const x of [side + 0.05, 5, 10 - side - 0.05] ) near(at(x, y), rise, 0.2, `at ${x}, ${y}`);
  }
});

test("a step falls to its own back if the next one starts further on, and has a height with any outline", () => {
  const { at } = heightsOf([{ shape: "stairs", height: 6, box: [[2, 6, 4, 2], [2, 3, 4, 2]] }]);
  near(at(4, 7.95), 6, 0.3); near(at(4, 7), 3, 0.2); near(at(4, 6.05), 0, 0.3); assert.equal(at(4, 5.5), 0);
  const jagged = heightsOf([{ shape: "stairs", height: 6, outline: [[2, 8], [3, 5], [4, 8], [4.5, 7], [8, 8], [8, 2], [2, 2]] }]);
  assert.ok(jagged.sheet.every(value => Number.isFinite(value) && (value >= -3) && (value <= 6)));
});

test("a rounded outline that goes back by a hair where it closes leaves no groove in a step", () => {
  const { at } = heightsOf([{ shape: "stairs", height: 6, outline: [[5.01, 8], [8, 8], [8, 2], [2, 2], [2, 8], [5.02, 8]] }]);
  for ( const y of [7.9, 5, 2.1] ) near(at(5.015, y), at(4, y), 0.01, `at ${y}`);
});

/** The sheer side near a spot, as its cell knows it: the way into the thing it belongs to, in degrees (0 is right, 90 down), and how deep in it the cell is. */
function sideNear({ faces, cols, cells }, x, y) {
  const i = 4 * ((Math.floor(y * cells) * cols) + Math.floor(x * cells)), [across, down] = [(faces[i] - 128) / 127, (faces[i + 1] - 128) / 127];
  const size = Math.hypot(across, down);
  return size < 0.2 ? null : { way: Math.round((Math.atan2(down, across) * 180) / Math.PI), deep: (size - 0.5) * 6 };
}

test("a sheer side knows which way it faces, up to a corner, and whose it is", () => {
  const box = heightsOf([{ height: 20, box: [3, 3, 4, 4] }]), at = (field, x, y) => sideNear(field, x, y)?.way;
  assert.deepEqual([[3.02, 5], [6.98, 5], [5, 3.02], [5, 6.98]].map(([x, y]) => at(box, x, y)), [0, 180, 90, -90], "into the box");
  assert.deepEqual([at(box, 3.02, 3.08), at(box, 3.08, 3.02), at(box, 2.98, 5), at(box, 5, 5), at(box, 2, 5)], [0, 90, 0, undefined, undefined]);
  near(sideNear(box, 3.05, 5).deep, 1.5, 0.05); near(sideNear(box, 2.98, 5).deep, -0.5, 0.05);
  const pit = heightsOf([{ height: -20, box: [3, 3, 4, 4] }]);
  assert.deepEqual([at(pit, 2.98, 5), at(pit, 3.02, 5)], [180, 180], "into the floor around a pit");
  const both = [{ height: 3, box: [1, 1, 4, 8] }, { height: 20, box: [5, 1, 1, 8] }];
  for ( const areas of [both, both.toReversed()] ) assert.deepEqual([at(heightsOf(areas), 5.02, 5), at(heightsOf(areas), 4.98, 5)], [0, 0], "the wall and not the dais that ends there");
});

test("round a gentle bend a sheer side turns evenly", () => {
  const round = heightsOf([{ height: 20, outline: Array.from({ length: 16 }, (_, i) => [5 + (3 * Math.cos((i * Math.PI) / 8)), 5 + (3 * Math.sin((i * Math.PI) / 8))]) }]);
  for ( let angle = -175; angle < 180; angle += 3 ) {
    const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)], away = 2.98 * Math.cos(((((angle + 360) % 22.5) - 11.25) * Math.PI) / 180) ** -1 * Math.cos(Math.PI / 16);
    near(Math.abs(((sideNear(round, 5 + (away * cos), 5 + (away * sin)).way - angle + 540) % 360) - 180), 180, 4.5, `at ${angle}`);
  }
});

/** What the sheet says about seeing a spot of a raised part: which wall that blocks sight it belongs to, if any, and which piece of it. */
function wallAt({ sheet, wallTable, cols, cells }, x, y) {
  const number = sheet[(4 * ((Math.floor(y * cells) * cols) + Math.floor(x * cells))) + 3], row = wallTable.length / WALL_ROWS.length;
  if ( number < 1 ) return number;
  const [ends, [half, off, from, to], corners, top, first, last] = WALL_ROWS.map((_, n) => [...wallTable.subarray((n * row) + (4 * (number - 1)), (n * row) + (4 * number))]);
  return { number, ends, half, off, from, to, corners: corners.map(angle => Math.round((angle * 180) / Math.PI)), top, meets: [first, last].map(list => list.filter(other => other).sort()) };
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

test("a thin wall isn't thick at a sharp corner", () => {
  // Two walls that meet at twice this angle. Close to the corner they are one, up to more than half of their length in the sharpest.
  for ( const turn of [0.155, 0.23, 0.35, 0.46] ) {
    for ( const [cells, length] of [[15, 1.5], [28, 1.4], [32, 3]] ) {
      const [cos, sin] = [Math.cos(turn), Math.sin(turn)], [x, y] = [6 - (length * cos), length * sin];
      const upper = [[x + (0.1 * sin), 5 - y - (0.1 * cos)], [6 + (0.1 * sin), 5 - (0.1 * cos)]], lower = [[6 - (0.1 / sin), 5], [x - (0.1 * sin), 5 - y + (0.1 * cos)]];
      const outline = [...upper, ...upper.toReversed().map(([across, down]) => [across, 10 - down]), [lower[1][0], 10 - lower[1][1]], ...lower];
      const field = heightsOf([{ height: 20, outline }], 10, 10, { cells, walls: [[x, 5 - y, 6, 5], [6, 5, x, 5 + y]] });
      for ( const side of [-1, 1] ) {
        for ( const at of [0.1, 0.5, 0.9] ) {
          assert.equal(wallAt(field, x + (at * length * cos), 5 + (side * (1 - at) * y)).half, 0, `${turn} to a side, ${cells} cells, ${length} long, ${at} along`);
        }
      }
    }
  }
});

test("a thin wall isn't thicker where others cross it", () => {
  const posts = [2.5, 3, 3.5, 4], side = to => posts.flatMap(x => [[x - 0.15, 5 + (0.15 * to)], [x - 0.15, 5 + to], [x + 0.15, 5 + to], [x + 0.15, 5 + (0.15 * to)]]);
  const outline = [[2, 4.85], ...side(-1), [4.5, 4.85], [4.5, 5.15], ...side(1).reverse(), [2, 5.15]];
  const field = heightsOf([{ height: 20, outline }], 10, 10, { walls: [[2, 5, 4.5, 5], ...posts.map(x => [x, 4, x, 6])] });
  for ( const at of [2.25, 2.75, 3.25, 3.75, 4.25] ) {
    const { half, top } = wallAt(field, at, 5);
    assert.equal(half, 0, `at ${at}`);
    assert.ok(Math.max(top[0], top[1]) < 0.17, `at ${at} it goes ${top.slice(0, 2)} to its sides`);
  }
});

test("walls are cut where others end or cross, and know how wide the corner is on either side", () => {
  const strip = [[2.9, 2.9, 5.2, 0.2], [5.9, 3, 0.2, 5]], walls = [[3, 3, 8, 3], [6, 3.02, 6, 8]];
  const joined = heightsOf([{ height: 20, box: strip }], 10, 10, { walls }), piece = (x, y) => { const { ends, from, to, corners } = wallAt(joined, x, y); return [ends, from, to, corners]; };
  // Across the map the left is up, and down the map it is on the right.
  assert.deepEqual(piece(4, 3), [[3, 3, 8, 3], 0, 3, [0, 0, 0, 90]]);
  assert.deepEqual(piece(7, 3), [[3, 3, 8, 3], 3, 5, [0, 0, 90, 0]]);
  assert.deepEqual(piece(6, 6).slice(2), [wallAt(joined, 6, 6).to, [90, 0, 90, 0]]);
  const crossed = heightsOf([{ height: 20, box: [[1, 4.9, 8, 0.2], [4.9, 1, 0.2, 8]] }], 10, 10, { walls: [[1, 5, 9, 5], [5, 1, 5, 9]] });
  assert.deepEqual([[2, 5], [8, 5], [5, 2], [5, 8]].map(([x, y]) => { const { from, to } = wallAt(crossed, x, y); return [from, to]; }), [[0, 4], [4, 8], [0, 4], [4, 8]]);
  for ( const [x, y] of [[2, 5], [5, 2]] ) assert.deepEqual(wallAt(crossed, x, y).corners, [0, 90, 0, 90]);
  const bent = heightsOf([{ height: 20, box: [[0.9, 4.9, 8.2, 0.2]] }], 10, 10, { walls: [[1, 5, 5, 5], [5, 5, 9, 5.05]] });
  assert.deepEqual(wallAt(bent, 2, 5).corners, [0, 0, 0, 0], "it goes straight on");
});

test("where walls meet, the top of each goes on to the far side of the others, and it knows which those are", () => {
  const tops = (areas, walls, places) => { const field = heightsOf(areas, 10, 10, { walls }); return places.map(([x, y]) => wallAt(field, x, y)); };
  const goesOn = (piece, before, after, what) => piece.top.forEach((far, i) => near(far, [0.1, 0.1, before, after][i], 0.04, `${what}, ${i}`));
  const along = { height: 20, box: [2.9, 2.9, 5.2, 0.2] }, down = { name: "B", height: 20, box: [5.9, 3, 0.2, 5] }, walls = [[3, 3, 8, 3], [6, 3.02, 6, 8]];
  for ( const areas of [[{ ...along, box: [along.box, down.box] }], [along, down], [down, along]] ) {
    const [left, right, middle] = tops(areas, walls, [[4, 3], [7, 3], [6, 6]]);
    goesOn(left, 0, 0.1, "left of where a wall ends at it"); goesOn(right, 0.1, 0, "right of that"); goesOn(middle, 0.1, 0, "the one that ends there");
    assert.deepEqual([left.meets, right.meets, middle.meets], [[[], [right.number, middle.number].sort()], [[left.number, middle.number].sort(), []], [[left.number, right.number].sort(), []]]);
  }
  // At a sharp corner, up to its tip.
  const [one, other] = tops([{ height: 20, outline: [[1, 4.9], [6.241, 4.9], [2.071, 9.071], [1.929, 8.929], [5.759, 5.1], [1, 5.1]] }], [[1, 5, 6, 5], [6, 5, 2, 9]], [[3, 5], [4, 7]]);
  goesOn(one, 0, 0.241, "along"); goesOn(other, 0.241, 0, "slanting");
  const [straight] = tops([{ height: 20, box: [0.9, 4.9, 8.2, 0.2] }], [[1, 5, 5, 5], [5, 5, 9, 5]], [[2, 5]]);
  goesOn(straight, 0, 0, "goes straight on"); assert.equal(straight.meets[1].length, 1);
  // There is only room for four: the one that goes straight on is left out first, because it doesn't lie on this one.
  const star = [180, 0, 60, 90, 120, 270].map(turn => [5, 5, 5 + (4 * Math.cos((turn * Math.PI) / 180)), 5 + (4 * Math.sin((turn * Math.PI) / 180))]);
  const [west, east, ...others] = tops([{ height: 20, outline: star.map(([, , x, y]) => { // A strip along each of them.
    const [dx, dy] = [(5 - y) / 40, (x - 5) / 40];
    return [[5 - dx, 5 - dy], [x - dx, y - dy], [x + dx, y + dy], [5 + dx, 5 + dy]];
  }) }], star, star.map(([, , x, y]) => [(x + 5) / 2, (y + 5) / 2]));
  assert.deepEqual([west.meets[0], east.meets[0]], Array(2).fill(others.map(({ number }) => number).sort()));
});

test("a very short wall meets the ones before and after it at one end each", () => {
  // Walls along a curve, with a bit between two of them. Both of its ends are close to both of theirs.
  const walls = [[1, 5, 4.96, 5], [4.96, 5, 5.03, 5.01], [5.03, 5.01, 9, 5.7]], outline = [[1, 4.9], [5, 4.9], [9, 5.6], [9, 5.8], [5, 5.1], [1, 5.1]];
  const field = heightsOf([{ height: 20, outline }], 10, 10, { walls });
  const [left, short, right] = [[3, 5], [5, 4.95], [7, 5.35]].map(([x, y]) => wallAt(field, x, y));
  assert.deepEqual([left, short, right].map(({ ends }) => ends.map(value => Math.round(100 * value) / 100)), walls);
  assert.deepEqual(short.meets, [[left.number], [right.number]]);
  for ( const { corners, top } of [left, short, right] ) assert.deepEqual([corners, top.slice(2)], [[0, 0, 0, 0], [0, 0]], "it goes on almost straight");
});

test("a pillar is seen and lit as a whole, whichever walls run up to it, through it or around it", () => {
  const around = [[4.6, 4.6, 5.4, 4.6], [5.4, 4.6, 5.4, 5.4], [5.4, 5.4, 4.6, 5.4], [4.6, 5.4, 4.6, 4.6]];
  const shapes = { round: { circle: [5, 5, 0.4] }, square: { box: [4.6, 4.6, 0.8, 0.8] }, "on its tip": { outline: [[5, 4.6], [5.4, 5], [5, 5.4], [4.6, 5]] } };
  const lines = { "along its side": [[4.55, 1, 4.55, 9]], "through it": [[1, 5, 9, 5]], "with a corner in it": [[1, 5, 5, 5], [5, 5, 5.02, 9]], "at its edge": [[5.4, 5, 9, 5], [5, 5.4, 5, 9]], around };
  for ( const [shape, area] of Object.entries(shapes) ) {
    for ( const [which, walls] of Object.entries(lines) ) {
      const field = heightsOf([{ height: 20, ...area }], 10, 10, { walls }), what = `a ${shape} one, ${which}`;
      const [middle, ...others] = [[5, 5], [4.7, 5], [5.3, 5], [5, 4.7], [5, 5.3], [5.13, 5.13]].map(([x, y]) => wallAt(field, x, y));
      for ( const other of others ) assert.deepEqual(other, middle, what);
      const { ends: [x1, y1, x2, y2], half, off, corners, top, meets } = middle;
      near(half, 0.4, 0.04, what); near((x1 + x2) / 2, 5, 0.04, what); near((y1 + y2) / 2, 5, 0.04, what); near(Math.hypot(x2 - x1, y2 - y1), 0.8, 0.07, what);
      assert.deepEqual([off, corners, top.slice(2), meets], [0, [0, 0, 0, 0], [0, 0], [[], []]], what);
    }
  }
  // Walls that meet beside one go by each other, and not by how wide it is.
  const corner = heightsOf([{ height: 20, box: [[1, 4.9, 4.1, 0.2], [4.9, 5, 0.2, 4]] }, { height: 20, circle: [5.45, 5.5, 0.4] }], 10, 10, { walls: [[1, 5, 5, 5], [5, 5, 5, 9]] });
  const [along, down, pillar] = [[3, 5], [5, 8], [5.5, 5.5]].map(([x, y]) => wallAt(corner, x, y));
  near(pillar.half, 0.4, 0.04); assert.deepEqual([along.meets, down.meets], [[[], [down.number]], [[along.number], []]]); near(along.top[3], 0.1, 0.04);
  // A bit of wall is no pillar, and neither is a platform.
  const stub = heightsOf([{ height: 20, box: [4.9, 4, 0.2, 0.6] }], 10, 10, { walls: [[5, 1, 5, 9]] });
  assert.deepEqual([wallAt(stub, 5, 4.3).ends, wallAt(stub, 5, 4.3).half], [[5, 1, 5, 9], 0]);
  assert.equal(heightsOf([{ height: 5, box: [3, 3, 4, 4] }], 10, 10, { walls: [[3, 3, 7, 3]] }).walled, false);
});

test("a map with very many walls is quick to work out", () => {
  const walls = Array.from({ length: 80 * 80 }, (_, i) => [i % 80, Math.floor(i / 80)]).flatMap(([x, y]) => [[x, y, x + 1, y], [x, y, x, y + 1]]);
  const started = performance.now();
  mapHeights({ across: 80, down: 80, cells: 8, walls, areas: [{ shape: "level", height: 20, parts: [[[[1, 0.9], [3, 0.9], [3, 1.1], [1, 1.1]]]] }] });
  assert.ok(performance.now() - started < 3000, `${Math.round(performance.now() - started)} ms`); // It takes half a second, and took 6 s when each wall was compared with all others.
  // Long ones that cross. They took 11 s when each was compared with all that are somewhere in the box around it.
  const long = Array.from({ length: 200 }, (_, i) => (i % 2) ? [i / 2, 0.5, 99 - (i / 2), 99.5] : [99 - (i / 2), 0.5, i / 2, 99.5]), again = performance.now();
  mapHeights({ across: 100, down: 100, cells: 4, walls: long, areas: [] });
  assert.ok(performance.now() - again < 4000, `${Math.round(performance.now() - again)} ms`);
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

test("what ends at a raised wall leaves it the number of its wall, up to its very edge", () => {
  const wall = { height: 20, box: [4.9, 1, 0.2, 8] }, walls = [[5, 1, 5, 9]], alone = heightsOf([wall], 10, 10, { walls });
  const later = { "a platform": { height: 2 }, "bare floor": { height: 0 }, "a pit": { height: -20 }, "stairs": { shape: "stairs", height: 5, steps: 4 }, "a pillar as high": { height: 20 } };
  for ( const [what, area] of Object.entries(later) ) {
    const field = heightsOf([wall, { ...area, box: [5.1, 2, 3, 5] }], 10, 10, { walls });
    // The cell nearest to a spot on the wall can be past its edge. That is the wall's too, unless something as high stands there.
    for ( let x = 4.901; x < ((area.height === 20) ? 5.09 : 5.1); x += 0.011 ) assert.deepEqual(wallAt(field, x, 4), wallAt(alone, x, 4), `beside ${what} at ${x}`);
    assert.ok(wallAt(field, 5.2, 4) < 1, `${what} itself`);
  }
  const post = heightsOf([{ height: 3, box: [4.9, 1, 0.2, 8] }, { height: 20, box: [5.1, 2, 3, 5] }], 10, 10, { walls });
  assert.ok(wallAt(post, 5.101, 4) < 1, "but the side of something higher belongs to that");
});

test("what stands close to a wall that blocks sight goes by the ground under it, less so further off", () => {
  const field = heightsOf([{ height: 20, box: [5.2, 2, 2, 2] }, { shape: "stairs", height: 8, steps: 4, box: [2, 6, 2.95, 2] }, { height: -5, box: [5.2, 6, 2, 2] }], 10, 10, { walls: [[5, 1, 5, 9]] });
  assert.equal(field.walled, false);
  const foot = (x, y) => wallAt(field, x, y);
  assert.ok((foot(5.25, 3) > 0.99) && (foot(5.25, 3) < 1), `beside the wall: ${foot(5.25, 3)}`);
  near(foot(5.75, 3), 0.5, 0.05); assert.deepEqual([foot(6.1, 3), foot(5.1, 3), foot(5.3, 7)], [0, 0, 0]);
  assert.ok(foot(4.9, 7) > 0.99, "stairs too");
});

test("a door finds the raised walls that it stands between, and the lower one counts", () => {
  // A wall from left to right along y = 5 with a doorway from 4 to 6.
  const beside = (areas, door = [4, 5, 6, 5], lines = [[0, 5, 4, 5], [4, 5, 6, 5], [6, 5, 10, 5]]) => besideDoor(heightsOf(areas, 10, 10, { walls: lines }), door);
  const left = { height: 20, box: [0, 4.9, 4, 0.2] }, right = { name: "B", height: 30, box: [6, 4.9, 4, 0.2] };
  assert.deepEqual(beside([left, right]), { floor: 0, wall: 20 });
  assert.deepEqual(beside([left, right], [6, 5, 4, 5]), { floor: 0, wall: 20 }, "drawn the other way round");
  assert.deepEqual(beside([{ ...left, box: [0, 4.9, 3.6, 0.2] }, right]), { floor: 0, wall: 20 }, "with a little wall left flat");
  assert.deepEqual(beside([left]), { floor: 0, wall: 0 }, "a raised wall at one end only");
  assert.deepEqual(beside([]), { floor: 0, wall: 0 });
  assert.deepEqual(beside([{ height: 10, box: [0, 5, 10, 5] }]), { floor: 0, wall: 0 }, "a platform along it is no wall");
  assert.deepEqual(beside([left, right], [4, 5, 4, 5]), { floor: 0, wall: 0 }, "no length");
  assert.deepEqual(beside([{ ...left, box: [0, 0, 1, 10] }, right], [14, 5, 16, 5], [[0, 0, 0, 10]]), { floor: 0, wall: 0 }, "off the map");
  const slanted = { height: 20, outline: [[[1.9, 2.1], [2.1, 1.9], [4.1, 3.9], [3.9, 4.1]], [[5.9, 6.1], [6.1, 5.9], [8.1, 7.9], [7.9, 8.1]]] };
  assert.deepEqual(beside([slanted], [4, 4, 6, 6], [[2, 2, 4, 4], [6, 6, 8, 8]]), { floor: 0, wall: 20 }, "at a slant");
});

test("a door stands on the floor that is under it", () => {
  const walls = [{ height: 20, box: [0, 4.9, 4, 0.2] }, { name: "B", height: 20, box: [6, 4.9, 4, 0.2] }];
  const floor = (...areas) => besideDoor(heightsOf([...areas, ...walls], 10, 10, { walls: [[0, 5, 10, 5]] }), [4, 5, 6, 5]).floor;
  assert.equal(floor({ height: 5, box: [3, 3, 4, 4] }), 5, "in the middle of a platform");
  assert.equal(floor({ height: 5, box: [3, 5, 4, 4] }), 0, "on its edge");
  assert.equal(floor({ height: -30, box: [3, 2, 4, 3] }), 0, "on the edge of a pit");
  assert.equal(floor({ height: 20, box: [4.9, 4.9, 0.2, 0.2] }), 0, "around a post");
  assert.equal(floor({ height: 20, box: [4, 4.9, 2, 0.2] }), 20, "on a wall that goes on across the doorway");
});

test("only walls beside something raised count, and the others make no difference to the sheet", () => {
  const areas = [{ height: 20, box: [4, 0, 0.2, 6] }, { height: 20, circle: [8, 2, 0.4] }, { height: 5, box: [0, 8, 9, 4] }, { height: -20, box: [0, 0, 1, 1] }, { shape: "rooted", height: 40, circle: [1, 5, 1] }]
    .map(area => readArea({ name: "A", ...area }));
  const along = [5.1, 1, 5.1, 7], across = [-9, 4, 19, 4], byPillar = [8.5, 3, 9.5, 3], onPlatform = [4, 11, 5, 11], onRock = [2, 6, 1.5, 7];
  const walls = [along, across, byPillar, onPlatform, onRock], others = [[1, 1, 2, 1], [8, 6, 12, 6], [12, 0, 12, 12]];
  assert.deepEqual(wallsBeside([...others, ...walls], areas, [1, 1]), walls);
  assert.deepEqual(wallsBeside([...others, ...walls], [areas[3]], [1, 1]), [], "a pit isn't raised");
  const sheetWith = walls => mapHeights({ across: 14, down: 14, areas, origin: [1, 1], walls }).sheet;
  assert.deepEqual(sheetWith(walls), sheetWith([...others, ...walls]));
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

test("the sheet of a long, thin map isn't longer than every graphics card can hold", () => {
  for ( const [across, down] of [[200, 10], [10, 200], [204.7, 10]] ) {
    const { cols, rows, cells } = heightsOf([], across, down);
    assert.ok(Math.max(cols, rows) <= 4096, `${across} by ${down}: ${cols} by ${rows}`);
    assert.ok(Math.max(cols, rows) + Math.max(across, down) > 4096, `${across} by ${down} could have more than ${cells} cells`);
  }
  assert.equal(cellsPerSquare(6000, 1), 1);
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

/** How solid each pixel of a picture is, 0 to 255, from how far inside its outline the middle of the pixel is. */
const drawn = (width, height, inside) => Uint8Array.from({ length: width * height }, (_, i) => (
  Math.min(255, Math.max(0, 127.5 + (255 * inside((i % width) + 0.5, Math.floor(i / width) + 0.5))))
));

test("the outline of a picture runs along its soft edge, and what is inside a hole is a part of its own", () => {
  const away = (x, y) => Math.hypot(x - 40, y - 30);
  const rings = drawn(80, 60, (x, y) => { const r = away(x, y); return Math.max(8 - r, Math.min(r - 14, 25 - r)); });
  const parts = traceOutline(rings, 80, 60);
  assert.deepEqual(parts.map(part => part.length), [2, 1]);
  for ( const [ring, radius] of [[parts[0][0], 25], [parts[0][1], 14], [parts[1][0], 8]] ) {
    for ( const [x, y] of ring ) near(away(x, y), radius, 0.1, `the ring of ${radius}`);
    assert.ok(ring.length > 10);
  }
});

test("a straight side needs no points of its own, specks are left out, and an empty picture has no outline", () => {
  const [[box]] = traceOutline(drawn(300, 200, (x, y) => ((x > 20) && (x < 280) && (y > 30) ? 1 : -1)), 300, 200);
  assert.ok(box.length <= 8, `${box.length} points`);
  assert.deepEqual([0, 1].flatMap(axis => [Math.min, Math.max].map(end => end(...box.map(point => point[axis])))), [20, 280, 30, 200], "up to the edge of the picture");
  assert.equal(traceOutline(drawn(50, 50, (x, y) => (((x % 10) < 1) && ((y % 10) < 1) ? 1 : -1)), 50, 50).length, 0);
  const { low, high } = blockHeights(new Uint8Array(100), 10, 10, { across: 1, down: 1 });
  assert.deepEqual([low, high], [0, 0]);
});

test("a block is 1 high exactly up to its outline, in a stretched picture and in a tiny one too", () => {
  const ring = drawn(100, 100, (x, y) => { const r = Math.hypot(x - 50, y - 50); return Math.min(r - 20, 48 - r); });
  for ( const [across, down] of [[3, 1], [0.3, 0.3], [12, 9]] ) {
    const block = blockHeights(ring, 100, 100, { across, down }), [left, top, width, , , height] = block.place;
    const at = (u, v) => heightAt(block, (left + (u * width)) * (block.cols / block.cells), (top + (v * height)) * (block.rows / block.cells));
    for ( let angle = 0; angle < 6.28; angle += 0.1 ) {
      const spot = r => [0.5 + (r * Math.cos(angle)), 0.5 + (r * Math.sin(angle))];
      assert.deepEqual([0.19, 0.21, 0.35, 0.47, 0.49].map(r => at(...spot(r))), [0, 1, 1, 1, 0], `${across} by ${down}, at ${angle}`);
    }
  }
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
