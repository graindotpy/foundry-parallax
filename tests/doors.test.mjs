import test from "node:test";
import assert from "node:assert/strict";
import { doorHeights, doorShape } from "../scripts/doors.mjs";

// The little of Foundry that this needs.
globalThis.CONST = { WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 } };
globalThis.foundry = { utils: { Color: { from: tint => ({ maximum: Math.max(...[16, 8, 0].map(shift => (tint >> shift) & 255)) / 255 }) } } };

const beside = (floor, wall) => ({ floor, wall });

test("a door is a little lower than the walls beside it, measured from its own floor, and without those it lies on the floor", () => {
  const door = { door: 1 };
  assert.deepEqual(doorHeights(door, beside(0, 20), null), { foot: 0, top: 16, shut: 16 });
  assert.deepEqual(doorHeights(door, beside(5, 20), null), { foot: 5, top: 17, shut: 17 });
  assert.equal(doorHeights(door, beside(0, 0), null), null, "Foundry draws it");
  assert.deepEqual(doorHeights(door, beside(5, 0), null), { foot: 5, top: 5, shut: 5 }, "on a platform");
  assert.deepEqual(doorHeights(door, beside(-10, 0), null), { foot: -10, top: -10, shut: -10 }, "in a pit");
});

test("a scene can give all doors one height, each from its own floor, or keep them flat", () => {
  const door = { door: 1 };
  assert.deepEqual(doorHeights(door, beside(0, 0), 12), { foot: 0, top: 12, shut: 12 });
  assert.deepEqual(doorHeights(door, beside(0, 20), 12), { foot: 0, top: 12, shut: 12 });
  assert.deepEqual(doorHeights(door, beside(15, 0), 12), { foot: 15, top: 27, shut: 27 }, "on a platform");
  assert.deepEqual(doorHeights(door, beside(-10, 0), 8), { foot: -10, top: -2, shut: -2 }, "in a pit");
  assert.equal(doorHeights(door, beside(5, 20), 0), null);
});

test("a secret door is as high as the walls until it opens, and then a door like the others", () => {
  const door = { door: 2 };
  assert.deepEqual(doorHeights(door, beside(0, 20), null), { foot: 0, top: 16, shut: 20 });
  assert.deepEqual(doorHeights(door, beside(0, 20), 12), { foot: 0, top: 12, shut: 20 });
  assert.deepEqual(doorHeights(door, beside(0, 0), 12), { foot: 0, top: 12, shut: 0 }, "between flat walls");
  assert.deepEqual(doorHeights(door, beside(5, 0), 12), { foot: 5, top: 17, shut: 5 }, "on a platform");
  assert.equal(doorHeights(door, beside(0, 0), null), null);
  assert.equal(doorHeights(door, beside(0, 20), 0), null);
});

test("a door that opens stays up, sinks into the floor or goes up over the doorway", () => {
  const closed = { x: 100, y: 200, rotation: 1, tint: 0xffffff };
  const shape = (type, now, heights = { foot: 0, top: 16, shut: 16 }) => {
    const { height } = doorShape({ object: { document: { animation: { type } } }, _closedPosition: closed, _animatedPosition: { ...closed, ...now } }, heights);
    return Math.round(height);
  };
  const secret = { foot: 0, top: 16, shut: 20 };
  for ( const type of ["swing", "slide", "swivel", "ascend", "descend"] ) assert.deepEqual([shape(type, {}), shape(type, {}, secret)], [16, 20], type);
  assert.deepEqual([shape("swing", { rotation: 1.5 }), shape("slide", { x: 150 }), shape("slide", { x: 150 }, secret)], [16, 16, 16]);
  // Foundry makes these darker on their way, and that is all that tells how far they are.
  assert.deepEqual([shape("descend", { tint: 0xb3b3b3 }), shape("descend", { tint: 0x666666 })], [8, 0]);
  assert.deepEqual([shape("ascend", { tint: 0x909090 }), shape("ascend", { tint: 0x222222 }), shape("ascend", { tint: 0x222222 }, secret)], [18, 20, 20]);
});
