/** The module's API on a stand-in for the few parts of Foundry that it needs. tests/live tries it in the real one. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const MOD = "grainserver-parallax";
const strings = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url)));
const localize = key => key.split(".").reduce((at, part) => at?.[part], strings) ?? key;

/** Documents by id, which gives the documents themselves when it is gone through. */
class Collection extends Map {
  [Symbol.iterator]() { return this.values(); }
}

/** Put changes to flags in the place of what was saved, as Foundry does. */
const keep = (document, { flags }) => {
  document._source.flags[MOD] = { ...document._source.flags[MOD], ...flags[MOD] };
  document.flags = structuredClone(document._source.flags);
  return document;
};

/** A map of 20 by 10 squares with two tiles. */
class Scene {
  name = "Cave";
  grid = { size: 100, distance: 5, units: "ft" };
  background = { src: "cave.webp" };
  tokens = [];
  flags = { [MOD]: { areas: [{ name: "Pit", height: -40, box: [2, 2, 3, 3] }] } };
  _source = structuredClone({ flags: this.flags });
  tiles = new Collection(["chain", "rock"].map((name, i) => [name, {
    _id: name, id: name, texture: { src: `${name}.webp` }, x: 100, y: 100, width: 200, height: 200, elevation: 0,
    flags: {}, _source: { flags: i ? { [MOD]: { shape: "rooted", height: 10 } } : {} }
  }]));
  constructor() { for ( const tile of this.tiles ) tile.flags = structuredClone(tile._source.flags); }
  getDimensions() { return { sceneX: 0, sceneY: 0, sceneWidth: 2000, sceneHeight: 1000 }; }
  async update(changes) { return keep(this, changes); }
  async updateEmbeddedDocuments(kind, changes) { return changes.map(({ _id, ...change }) => keep(this.tiles.get(_id), change)); }
}

const hooks = {}, module = {}, listen = (name, run) => { (hooks[name] ??= []).push(run); };
globalThis.Hooks = { on: listen, once: listen };
globalThis.foundry = { documents: { Scene }, utils: { debounce: run => run } };
globalThis.game = {
  modules: new Map([[MOD, module]]), settings: { register() {}, get: () => 100 },
  i18n: { localize, format: (key, data) => localize(key).replace(/\{(\w+)\}/g, (_, name) => data[name]) }
};
await import("../scripts/main.mjs");
for ( const run of hooks.init ) run();
const { api } = module;

const plan = {
  areas: [{ name: "Slab", height: 30, box: [9, 2, 3, 3] }],
  tiles: [{ tile: "chain.webp", shape: "level", height: 25 }, { tile: "rock.webp", height: 15 }]
};

test("a plan is saved on the scene and its tiles", async () => {
  const scene = new Scene(), { saved, added, tiles, before } = await api.apply(scene, plan);
  assert.deepEqual([saved, added, tiles], [true, ["Slab"], ["chain.webp", "rock.webp"]]);
  assert.deepEqual(api.read(scene).tiles.map(({ shape, height }) => [shape, height]), [["level", 25], ["rooted", 15]]);
  await api.apply(scene, before, { replace: true });
  assert.deepEqual(api.read(scene), before);
});

test("a dry run saves nothing, and a misspelt one isn't taken for a real one", async () => {
  const scene = new Scene(), before = api.read(scene), { saved, added } = await api.apply(scene, plan, { dryRun: true });
  assert.deepEqual([saved, added, api.read(scene)], [false, ["Slab"], before]);
  await assert.rejects(api.apply(scene, plan, { dryrun: true }), /no setting called dryrun\. It can have replace, dryRun/);
  assert.deepEqual(api.read(scene), before);
});

test("a plan that can't be saved as a whole changes nothing", async () => {
  const gone = async () => { throw new Error("the connection is gone"); };
  const troubles = {
    "the scene fails": [scene => { scene.update = gone; }, /Cave could not be saved, and nothing has changed: the connection is gone/],
    "the tiles fail": [scene => { scene.updateEmbeddedDocuments = gone; }, /the connection is gone/],
    // Foundry says nothing when a hook of another module refuses a change. It leaves that document out of what it returns.
    "the scene is refused": [scene => { scene.update = async () => undefined; }, /another module/],
    "a tile is refused": [scene => {
      const { updateEmbeddedDocuments } = scene;
      scene.updateEmbeddedDocuments = (kind, changes) => updateEmbeddedDocuments.call(scene, kind, changes.filter(({ _id }) => _id !== "rock"));
    }, /another module/]
  };
  for ( const [name, [trouble, message]] of Object.entries(troubles) ) {
    const scene = new Scene(), before = api.read(scene);
    trouble(scene);
    await assert.rejects(api.apply(scene, plan), message, name);
    assert.deepEqual(api.read(scene), before, name);
  }
});

test("a wall that changes on screen has the heights worked out again, but not a door that only opens or closes", () => {
  let times = 0;
  globalThis.canvas = { get ready() { times++; return false; } };
  const change = (kind, changes, isView = true) => { times = 0; for ( const run of hooks[`${kind}Wall`] ) run({ parent: { isView } }, changes, {}, "user"); return times; };
  assert.deepEqual([{ ds: 1, _id: "door" }, { ds: 0, _id: "door" }, { ds: 2 }].map(changes => change("update", changes)), [0, 0, 0], "open, closed and locked");
  const others = [{ c: [0, 0, 1, 1] }, { sight: 0 }, { door: 1 }, { animation: { texture: "door.webp" } }, { ds: 1, c: [0, 0, 1, 1] }];
  assert.deepEqual(others.map(changes => change("update", { _id: "door", ...changes })), [1, 1, 1, 1, 1]);
  assert.deepEqual(["create", "delete"].map(kind => change(kind, {})), [1, 1]);
  assert.equal(change("update", { c: [0, 0, 1, 1] }, false), 0, "another scene");
});

test("the heights view is drawn again when a tile on screen is made, moved or deleted", () => {
  let drawn = 0;
  Object.assign(globalThis, {
    ui: {}, PIXI: { Container: class { destroy() {} } },
    canvas: { ready: true, dimensions: {}, scene: { flags: {} }, tiles: { placeables: [] }, interface: { addChild: layer => { drawn++; return layer; } } }
  });
  const change = (kind, isView) => { for ( const run of hooks[`${kind}Tile`] ) run({ parent: { isView } }, { x: 300 }); return drawn; };
  const kinds = ["create", "update", "delete"];
  assert.deepEqual(kinds.map(kind => change(kind, true)), [0, 0, 0], "not while it is off");
  api.showHeights();
  assert.deepEqual(kinds.map(kind => change(kind, true)), [2, 3, 4]);
  assert.deepEqual(kinds.map(kind => change(kind, false)), [4, 4, 4], "another scene");
  api.showHeights(false);
});
