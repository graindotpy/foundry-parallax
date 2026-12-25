import test from "node:test";
import assert from "node:assert/strict";
import { readArea } from "../scripts/plan.mjs";
import {
  areaLabels, cellsPerSquare, edgeDistance, greyHeights, inRing, labelSpot, leaningRise, liesNearHeights, mapHeights, nearbyHeights, placeOnSheet,
  rootedRise, splitParts, tileRise, toHalfFloats, wallsBeside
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

test("a raised wall along one that blocks sight is known, with how far around it to look for the floor", () => {
  const wall = { height: 20, box: [4.9, 1, 0.2, 6] }, line = [[5, 1, 5, 7]];
  const reachAt = ({ sheet, cols, cells }, x, y) => sheet[(4 * ((Math.floor(y * cells) * cols) + Math.floor(x * cells))) + 3];
  const field = heightsOf([wall], 10, 10, { walls: line });
  assert.equal(field.walled, true);
  for ( const at of [4.92, 5, 5.08] ) near(reachAt(field, at, 4), 0.3, 0.04, `at ${at}`);
  assert.deepEqual([reachAt(field, 5.5, 4), reachAt(field, 2, 4)], [0, 0]);
  const kinds = {
    "no walls": [[wall], []], "a wall far off": [[wall], [[8, 1, 8, 7]]], "a floor with a wall along it": [[{ height: 5, box: [5, 1, 4, 6] }], line],
    "a pit": [[{ height: -20, box: [4.9, 1, 0.2, 6] }], line], "a slope": [[{ ...wall, shape: "rooted" }], line]
  };
  for ( const [kind, [areas, walls]] of Object.entries(kinds) ) assert.equal(heightsOf(areas, 10, 10, { walls }).walled, false, kind);
});

test("a stretch of wall that nothing blocks sight along doesn't change the rest, and no part of a platform is a wall", () => {
  const reachAt = ({ sheet, cols, cells }, x, y) => sheet[(4 * ((Math.floor(y * cells) * cols) + Math.floor(x * cells))) + 3];
  const long = heightsOf([{ height: 20, box: [4.9, 0, 0.2, 10] }], 10, 10, { walls: [[5, 0, 5, 5]] });
  near(reachAt(long, 5, 2), 0.3, 0.04);
  assert.equal(reachAt(long, 5, 8), 0);
  const platform = heightsOf([{ height: 5, box: [3, 3, 4, 4] }], 10, 10, { walls: [[3, 3, 7, 3], [7, 3, 7, 7], [7, 7, 3, 7], [3, 7, 3, 3]] });
  assert.equal(platform.walled, false);
  assert.equal(reachAt(platform, 3.05, 3.05), 0, "its corner");
  const joined = heightsOf([{ height: 20, outline: [[0, 0], [10, 0], [10, 3], [5.1, 3], [5.1, 10], [4.9, 10], [4.9, 3], [0, 3]] }], 10, 10, { walls: [[0, 3, 10, 3], [5, 3, 5, 10]] });
  near(reachAt(joined, 5, 3.6), 0.3, 0.04, "a thin wall that meets a thick one");
  for ( const at of [3.1, 3.9, 5, 6.9] ) assert.equal(reachAt(platform, at, 5), 0);
});

test("what lies on top of a raised wall is no wall, and walls go by the place of the map", () => {
  const reachAt = ({ sheet, cols, cells }, x, y) => sheet[(4 * ((Math.floor(y * cells) * cols) + Math.floor(x * cells))) + 3];
  const field = heightsOf([{ height: 20, box: [2.9, 0, 0.2, 6] }, { name: "B", height: 0, box: [2, 2, 2, 2] }], 10, 10, { origin: [2, 1], walls: [[5, 1, 5, 7]] });
  near(reachAt(field, 5, 2), 0.3, 0.04);
  assert.equal(reachAt(field, 5, 4), 0);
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
