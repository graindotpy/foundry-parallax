import test from "node:test";
import assert from "node:assert/strict";
import {
  LEAN, cornersOf, coveredArea, followingPiece, fromPicture, groundPiece, leanPerUnit, liesOnMap, openSides, shaderValues,
  standingPiece, toPicture
} from "../scripts/view.mjs";

const near = (actual, expected, slack, what) => assert.ok(Math.abs(actual - expected) <= slack, `${what ?? "value"}: ${actual}, expected ${expected}`);
const view = { x: 800, y: 600, width: 1600, height: 1200, unit: 20, strength: 1 }; // 100 pixels a square of 5 feet

/** Where a picture is drawn, as left, top, right, bottom. */
const drawn = (corners, piece) => { const { reliefQuad: quad } = shaderValues(piece, corners, view); return [quad[0], quad[1], quad[8], quad[9]]; };
const standing = (shape, height, base) => standingPiece({ shape, height, base });

test("something one square high leans a tenth of a square in the corner of the screen, at any zoom", () => {
  for ( const zoom of [0.25, 1, 3] ) {
    const lean = 5 * leanPerUnit({ ...view, unit: 20 * zoom });
    near((lean * 1000) / (100 * zoom), LEAN, 1e-9, `zoom ${zoom}`);
  }
  assert.equal(leanPerUnit({ ...view, strength: 0 }), 0);
  assert.equal(leanPerUnit({ ...view, width: 0, height: 0 }), 0);
});

test("a raised picture leans away from the middle of the screen and a sunken one towards it", () => {
  const corners = [1000, 500, 1200, 500, 1200, 700, 1000, 700];
  const [up] = drawn(corners, standing("level", 20)), [down] = drawn(corners, standing("level", -20));
  assert.ok(up > 1000 && down < 1000);
  near(up, 800 + (200 * (1 + (20 * leanPerUnit(view)))), 1e-9);
});

test("the foot of a standing picture stays put, and a sunken one never shows outside its edges", () => {
  const corners = [1000, 500, 1200, 500, 1200, 700, 1000, 700];
  const [left, , right] = drawn(corners, standing("rooted", 30));
  assert.ok(left <= 1000 && right > 1200);
  const [pitLeft, , pitRight] = drawn(corners, standing("rooted", -30));
  assert.deepEqual([pitLeft, pitRight], [1000, 1200]);
  const [sunkLeft, , sunkRight] = drawn(corners, standing("rooted", -10, -30));
  assert.ok(sunkLeft < 1000 && sunkRight < 1200, "it moves along with the pit it stands in");
});

test("heights from the sheet are measured from the piece's foot", () => {
  const corners = [1000, 500, 1200, 500, 1200, 700, 1000, 700], lean = leanPerUnit(view);
  const { reliefScale, reliefRange } = shaderValues(standing("leaning", 30, 10), corners, view);
  assert.deepEqual([reliefScale, reliefRange], [[10 * lean, 20 * lean], [10 * lean, 30 * lean]]);
  const map = shaderValues(followingPiece({ low: -40, high: 60, cols: 640, rows: 480, cells: 32 }, [0, 0, 0.5, 0, 0, 0.5]), corners, view);
  assert.deepEqual([map.reliefScale, map.reliefRange], [[0, lean], [-40 * lean, 60 * lean]]);
  assert.deepEqual(map.reliefSides, [1.6, 0.64], "320 cells lie along the 200 pixels of its top side, and 0.64 in a 50th of a square");
});

test("a block stands on its base, and one that is no higher than that is a level picture", () => {
  const block = { cols: 256, rows: 128, cells: 128, place: [0.1, 0.2, 0.5, 0, 0, 0.6] };
  const { sheet, sides, low, high, foot } = standingPiece({ shape: "block", height: 12, base: 3 }, block);
  assert.deepEqual([sheet, sides[0], low, high, foot], [block.place, 128, 3, 12, 3]);
  for ( const [height, base] of [[-10, 0], [3, 3], [2, 5]] ) {
    const { low, high, foot } = standingPiece({ shape: "block", height, base }, block);
    assert.deepEqual([low, high, foot], [height, height, height]);
  }
});

test("the map around a standing picture is measured as the map itself is, and has to be a foot higher to hide it", () => {
  const corners = [1000, 500, 1200, 500, 1200, 700, 1000, 700], field = { low: -40, high: 60, cols: 640, rows: 480, cells: 32 }, sheet = [0.2, 0.1, 0.5, 0, 0, 0.5];
  const map = shaderValues(followingPiece(field, sheet), corners, view);
  const values = shaderValues(standing("level", 12), corners, view, undefined, groundPiece(field, sheet, 5));
  for ( const key of ["Sheet", "Scale", "Range", "Sides", "Skip"] ) assert.deepEqual(values[`ground${key}`], map[`relief${key}`], key);
  near(values.groundMargin, leanPerUnit(view), 1e-9);
  assert.deepEqual(values.reliefRange, [12 * leanPerUnit(view), 12 * leanPerUnit(view)]);
  for ( const height of [-1e6, 0] ) {
    const { groundRange, reliefRange } = shaderValues(standing("level", height), corners, view);
    assert.ok(groundRange[1] < reliefRange[0], "without a map around it nothing is high enough");
  }
});

test("light comes from the top left of the screen, however a tile is turned or mirrored", () => {
  const sun = corners => shaderValues(standing("level", 5), corners, view).reliefSun;
  const same = (actual, expected) => actual.forEach((value, i) => near(value, expected[i], 1e-9));
  const s = Math.SQRT1_2;
  same(sun([0, 0, 400, 0, 400, 100, 0, 100]), [s, s]);
  same(sun([400, 0, 0, 0, 0, 100, 400, 100]), [-s, s]);
  same(sun([100, 0, 100, 400, 0, 400, 0, 0]), [s, -s]);
  same(sun([50, 0, 100, 50, 50, 100, 0, 50]), [1, 0]);
});

test("a backdrop is only drawn within the map, however far away it is", () => {
  assert.deepEqual(drawn([0, 0, 1600, 0, 1600, 1200, 0, 1200], standing("backdrop", -200)), [0, 0, 1600, 1200]);
});

test("nothing sinks past the middle of the screen, and very deep maps don't skip their flat parts", () => {
  const corners = [0, 0, 10, 0, 10, 10, 0, 10], sheet = [0, 0, 1, 0, 0, 1];
  const [shallow, deep] = [-100, -1e6].map(low => shaderValues(followingPiece({ low, high: 0, cols: 32, rows: 32 }, sheet), corners, view));
  assert.equal(deep.reliefRange[0], -0.9);
  assert.deepEqual([shallow.reliefSkip, deep.reliefSkip], [true, false]);
});

test("places in a turned picture go there and back", () => {
  const corners = [100, 100, 200, 200, 100, 300, 0, 200];
  assert.deepEqual(toPicture(corners, 200, 200), [1, 0]);
  const [x, y] = fromPicture(corners, ...toPicture(corners, 90, 210));
  near(x, 90, 1e-9); near(y, 210, 1e-9);
  assert.deepEqual(toPicture([5, 5, 5, 5, 5, 5, 5, 5], 7, 7), [0, 0]);
});

test("a turned tile has its corners around its middle, in the order of its picture", () => {
  assert.deepEqual(cornersOf([2, 4, 6, 2]), [2, 4, 8, 4, 8, 6, 2, 6]);
  // A quarter turn clockwise puts its top left corner at the top right.
  cornersOf([2, 4, 6, 2], 90).forEach((value, i) => near(value, [6, 2, 6, 8, 4, 8, 4, 2][i], 1e-9));
});

test("the covered area grows on both sides of the middle of the screen", () => {
  coveredArea([0.5, 2], 0, 0.1).forEach((value, i) => near(value, [-0.05, -0.2, 1.05, 1][i], 1e-9));
});

test("sides along the map's edge are open, and only a picture wholly on the map is cut off there", () => {
  const map = { left: 0, top: 0, right: 100, bottom: 100 };
  assert.deepEqual(openSides([0, 20, 50, 20, 50, 60, 0, 60], map), { top: false, right: false, bottom: false, left: true });
  assert.deepEqual(openSides([-10, -10, 110, -10, 110, 110, -10, 110], map), { top: true, right: true, bottom: true, left: true });
  assert.equal(liesOnMap([0, 0, 100, 0, 100, 100, 0, 100], map), true);
  assert.equal(liesOnMap([-10, 0, 100, 0, 100, 100, -10, 100], map), false);
});
