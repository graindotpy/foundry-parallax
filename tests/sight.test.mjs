/** Setting up what shows raised walls to players, on a stand-in for the few parts of Foundry and PIXI that it needs. tests/live tries it in the real ones. */
import test from "node:test";
import assert from "node:assert/strict";
import { mapHeights } from "../scripts/heights.mjs";
import { readArea } from "../scripts/plan.mjs";
import { clearSight, shapeSight } from "../scripts/sight.mjs";

class Container {
  children = [];
  filters = null;
  addChildAt(child, at) { this.children.splice(at, 0, child); child.parent = this; return child; }
  addChild(child) { return this.addChildAt(child, this.children.length); }
  destroy() { this.destroyed = true; if ( this.parent ) this.parent.children = this.parent.children.filter(child => child !== this); }
}

class RenderTexture {
  static create = options => new this(options);
  constructor({ resolution = 1 } = {}) { this.baseTexture = { resolution }; }
  get resolution() { return this.baseTexture.resolution; }
  destroy() { this.baseTexture = null; }
}

/** PIXI's filters want to be drawn at one pixel to the point, unless they are told otherwise. */
class Filter {
  static left = Infinity;
  resolution = 1;
  constructor(vertex, fragment, uniforms = {}) {
    if ( !Filter.left-- ) throw new Error("the graphics card is full");
    this.uniforms = uniforms;
  }
}

/** What PIXI is drawing on, or did last: it only finds out that this is gone when it draws the next thing. */
const target = { current: null };

/** Foundry's own ones are told to be as sharp as what is being drawn on. */
const coreFilter = () => Object.assign(new Filter(), { resolution: null });

/** Foundry 14 draws light half as sharp as the rest unless its performance mode is Maximum, and finds out how sharp that is as it goes. */
const lightFilter = () => Object.defineProperty(new Filter(), "resolution", { get: () => (target.current ?? canvas.app.renderer).resolution / 2 });

/** How sharp PIXI draws a container with filters: all of them share one picture, and the coarsest one decides. */
const sharpness = ({ filters }) => Math.min(...filters.map(({ resolution }) => resolution || target.current.resolution));

Object.assign(globalThis, {
  PIXI: {
    Filter, RenderTexture, BaseTexture: { fromBuffer: () => new RenderTexture() }, Shader: { from: () => ({ uniforms: {} }) }, Mesh: class extends Container { state = {}; },
    Geometry: class { addAttribute() { return this; } addIndex() { return this; } }, TYPES: { HALF_FLOAT: 1 }, FORMATS: {}, SCALE_MODES: {}, MSAA_QUALITY: {}, ALPHA_MODES: {}, MIPMAP_MODES: {}
  },
  foundry: { canvas: { containers: { CachedContainer: class extends Container { renderTexture = this.createRenderTexture(); createRenderTexture() { return new RenderTexture(); } } } } },
  game: { user: { isGM: true } }
});

/** Go from the scene on screen to one with a raised wall. These are the parts of it that Foundry puts filters on. */
function goToScene() {
  clearSight();
  const container = (...filters) => Object.assign(new Container(), { filters });
  globalThis.canvas = {
    app: { renderer: { screen: { width: 1600, height: 1000 }, resolution: 2 } }, dimensions: { size: 100, sceneRect: { width: 1000, height: 1000 } },
    hidden: new Container(), masks: { vision: container(coreFilter()) }, visibility: container(coreFilter()),
    effects: { illumination: container(lightFilter()), coloration: container(coreFilter()), background: { lighting: container(coreFilter()) } }
  };
  const { masks, visibility, effects } = canvas;
  return [masks.vision, visibility, effects.illumination, effects.coloration, effects.background.lighting];
}

const field = mapHeights({ across: 10, down: 10, areas: [readArea({ name: "Wall", height: 20, box: [4.9, 1, 0.2, 6] })], walls: [[5, 1, 5, 7]] });
const setUp = () => shapeSight(field, () => ({}), [], () => {});
/** How many filters of the module are on each of these, and how many guides there are. */
const added = containers => [...containers.map(({ filters }) => filters.filter(({ uniforms }) => uniforms.guideTexture).length), canvas.hidden.children.length].join();

/** What can have been drawn last when a scene is set up. Foundry looks at the outline of a tile on a picture that it throws away right after. */
const gone = new RenderTexture();
gone.destroy();
const LAST = { "a picture that is gone": gone, "a small picture": new RenderTexture({ resolution: 1 }), "the screen": null };

test("a scene is set up whatever was drawn last, and left as it was", () => {
  for ( const [what, last] of Object.entries(LAST) ) {
    const containers = goToScene();
    target.current = last;
    assert.doesNotThrow(setUp, what);
    assert.equal(added(containers), "1,1,1,1,1,1", what);
    clearSight();
    assert.equal(added(containers), "0,0,0,0,0,0", what);
  }
});

test("the light on it is as sharp as Foundry wants, whatever was drawn last", () => {
  for ( const what of ["a small picture", "the screen"] ) {
    const containers = goToScene();
    target.current = LAST[what];
    setUp();
    target.current = new RenderTexture({ resolution: 2 }); // Foundry draws the screen by way of pictures as sharp as that.
    assert.deepEqual(containers.map(sharpness), [2, 2, 1, 2, 2], what);
  }
});

test("a set-up that breaks off leaves nothing on screen, and the next one works", () => {
  const containers = goToScene();
  target.current = null;
  for ( const left of [0, 1, 4] ) {
    Filter.left = left;
    assert.throws(setUp, /the graphics card is full/);
    Filter.left = Infinity;
    assert.equal(added(containers), "0,0,0,0,0,0", `after ${left} filters`);
  }
  setUp();
  assert.equal(added(containers), "1,1,1,1,1,1");
});
