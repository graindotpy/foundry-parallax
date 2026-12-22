/**
 * Gives the map and its tiles their heights on screen.
 *
 * Only how a picture is drawn changes. Tiles keep their place, size and settings, so walls, tokens, the grid, light and
 * selecting a tile all work as if everything were flat.
 */
import { MOD, isOverhead, readScene, readTile } from "./plan.mjs";
import {
  LEAN, SKIP_DOWN_TO, edgeDistance, leaningRise, liesOnMap, mapHeights, nearbyHeights, openSides, placePicture,
  rootedRise, toHalfFloats
} from "./relief.mjs";
import { makeReliefShader } from "./shader.mjs";

/** Heights worked out from a tile's outline have at most this many cells along its longer side. */
const MOST_CELLS = 512;

/** How much of a tile's outline stays on the ground, in cells, so that its soft edge does too. */
const FOOT = 1.5;

/**
 * A picture with heights.
 * @typedef {object} Relief
 * @property {PIXI.Texture} heights           The height of every spot in it
 * @property {object|null} field              The heights of the map, when that is what it follows
 * @property {number[]} sheet                 Where the picture is in the heights: its top left corner, then its two sides
 * @property {number} base                    The height, in the scene's units, where the heights are 0
 * @property {number} height                  The height where they are 1
 * @property {number} low                     The lowest and highest height in it
 * @property {number} high
 * @property {number} [foot]                  The height of the ground that its outline stands on, if it does
 * @property {boolean} grounded               Is there ground all around the heights?
 * @property {boolean} endless                Does it go on past its edges?
 * @property {boolean} cutOff                 Is it cut off at the edge of the map?
 * @property {string} source                  What its own heights were made from
 * @property {typeof PrimaryBaseSamplerShader} shaderClass    The shader it had before
 * @property {() => void} onDestroyed         Clears up when Foundry removes the picture
 */

/** @type {Map<PrimarySpriteMesh, Relief>} */
const reliefs = new Map();

/** The heights of the map on screen, or null when it is flat. */
let field = null;

let ReliefShader = null;
let strength = 1;
let flat = false;

/** Unsaved settings of the scene on screen, while the GM tries them out. */
let trial = null;

/* -------------------------------------------- */
/*  Giving and taking away heights              */
/* -------------------------------------------- */

/** The settings of the scene on screen. */
export const sceneSettings = () => readScene(trial ?? canvas.scene?.flags[MOD]);

/**
 * Show other settings for the scene on screen without saving them.
 * @param {object|null} flags    The module's flags on the scene; null goes back to the saved ones
 */
export function tryScene(flags) {
  trial = flags;
  shapeScene();
}

/** Give everything on screen the heights in its settings. */
export function shapeScene() {
  if ( !canvas.ready ) return;
  makeField();
  const map = canvas.primary.background;
  if ( map ) {
    const { backdrop } = sceneSettings();
    shape(map, canvas.scene.background.src ? (backdrop ? { shape: "backdrop", height: backdrop } : { shape: "auto" }) : null);
  }
  for ( const tile of canvas.tiles.placeables ) shapeTile(tile);
}

/** Give a tile the heights in its settings. */
export function shapeTile(tile) {
  if ( tile.mesh ) shape(tile.mesh, readTile(tile.document.flags[MOD], isOverhead(tile.document, canvas.scene)));
}

/** Forget the scene that is leaving the screen. */
export function clearScene() {
  trial = null;
  for ( const mesh of [...reliefs.keys()] ) flatten(mesh);
  clearField();
}

/**
 * Set how strong the effect is on this screen. Follow it with shapeScene.
 * @param {number} value    1 is normal; 0 leaves everything to Foundry
 */
export function setStrength(value) {
  strength = Math.max(0, value);
}

/** Draw everything flat for now, to compare the heights with the picture. */
export function setFlat(value) {
  flat = value;
}

/**
 * Give a picture heights, or take them away.
 * @param {PrimarySpriteMesh} mesh
 * @param {{shape: string, height?: number, base?: number, slope?: number, direction?: number}|null} piece
 */
function shape(mesh, piece) {
  if ( mesh.destroyed ) return;
  const corners = sceneCorners(mesh);
  const follows = piece?.shape === "auto";
  if ( !piece || !strength || !mesh.texture?.valid || (follows && !nearHeights(corners)) ) return flatten(mesh);
  let relief = reliefs.get(mesh);
  if ( !relief ) {
    ReliefShader ??= makeReliefShader(place);
    relief = { source: "", shaderClass: mesh.shader.constructor, onDestroyed: () => flatten(mesh) };
    reliefs.set(mesh, relief);
    mesh.setShaderClass(ReliefShader);
    mesh.once("destroyed", relief.onDestroyed);
    mesh._calculateBounds = calculateBounds;
  }

  const { sceneRect } = canvas.dimensions;
  relief.cutOff = liesOnMap(corners, sceneRect);
  if ( follows ) {
    clearHeights(relief);
    const [x0, y0] = onSheet(corners[0], corners[1]);
    const [x1, y1] = onSheet(corners[2], corners[3]);
    const [x2, y2] = onSheet(corners[6], corners[7]);
    const { heights, low, high } = field;
    return Object.assign(relief, {
      field, heights, low, high, base: 0, height: 1, foot: undefined, grounded: true, endless: false,
      sheet: [x0, y0, x1 - x0, y1 - y0, x2 - x0, y2 - y0]
    });
  }
  const { base = 0, height } = piece;
  const even = ["level", "backdrop"].includes(piece.shape);
  Object.assign(relief, {
    field: null, base, height, low: even ? height : Math.min(base, height), high: even ? height : Math.max(base, height),
    foot: even ? undefined : base, grounded: !even, endless: piece.shape === "backdrop", sheet: [0, 0, 1, 0, 0, 1]
  });
  if ( even ) {
    clearHeights(relief);
    relief.heights = PIXI.Texture.WHITE;
  }
  else if ( !isHeld(mesh) || !relief.heights ) makeHeights(mesh, relief, piece, corners, openSides(corners, sceneRect));
}

/** Go back to drawing a picture the way Foundry does. */
function flatten(mesh) {
  const relief = reliefs.get(mesh);
  if ( !relief ) return;
  reliefs.delete(mesh);
  clearHeights(relief);
  if ( mesh.destroyed ) return;
  mesh.off("destroyed", relief.onDestroyed);
  delete mesh._calculateBounds;
  if ( mesh.shader.constructor === ReliefShader ) mesh.setShaderClass(relief.shaderClass);
}

/** Throw away the heights that were made for one tile. */
function clearHeights(relief) {
  if ( relief.source ) relief.heights.destroy(true);
  relief.heights = null;
  relief.source = "";
}

/**
 * Is this tile being placed by hand? It is drawn flat then, so that it lines up with its frame, unless its settings
 * are open and the GM wants to see what they do.
 */
function isHeld(mesh) {
  const tile = mesh.object;
  return !!tile?.document && (tile.controlled || tile.isPreview) && foundry.utils.isEmpty(tile.document.apps);
}

/* -------------------------------------------- */
/*  The heights of the map                      */
/* -------------------------------------------- */

/** Keep numbers on the graphics card: one for each cell, or a pair. */
function numbersTexture(numbers, cols, rows, format, scaleMode) {
  return new PIXI.Texture(PIXI.BaseTexture.fromBuffer(toHalfFloats(numbers), cols, rows, {
    format, scaleMode, type: PIXI.TYPES.HALF_FLOAT, alphaMode: PIXI.ALPHA_MODES.NPM, mipmap: PIXI.MIPMAP_MODES.OFF,
    resourceOptions: { unpackAlignment: 2 }
  }));
}

/** Work out the heights of the map on screen, unless they are the same as before. */
function makeField() {
  const settings = sceneSettings();
  const { sceneWidth, sceneHeight, size, distance } = canvas.dimensions;
  const across = sceneWidth / size, down = sceneHeight / size;
  const picture = settings.picture && (foundry.canvas.getTexture(settings.picture) ?? loadPicture(settings.picture));
  const source = JSON.stringify([settings.areas, settings.origin, across, down, distance, strength,
    picture ? [settings.picture, settings.white, settings.black] : null]);
  if ( field?.source === source ) return;
  clearField();
  if ( !strength || (!settings.areas.length && !picture) ) return;

  const { areas, origin, white, black } = settings;
  const ground = picture ? (cols, rows) => pictureHeights(picture, cols, rows, black, white) : undefined;
  const map = mapHeights({ across, down, areas, origin, ground });
  if ( !map.low && !map.high ) return;
  const near = nearbyHeights(map, (LEAN * strength) / distance);
  field = {
    source, low: map.low, high: map.high, cells: map.cells, cols: map.cols, rows: map.rows, near,
    heights: numbersTexture(map.heights, map.cols, map.rows, PIXI.FORMATS.RED, PIXI.SCALE_MODES.LINEAR),
    nearby: numbersTexture(near.range, near.cols, near.rows, PIXI.FORMATS.RG, PIXI.SCALE_MODES.NEAREST)
  };
}

function clearField() {
  field?.heights.destroy(true);
  field?.nearby.destroy(true);
  field = null;
}

/** Load a scene's height picture, and use it once it is there. */
function loadPicture(picture) {
  foundry.canvas.loadTexture(picture).then(texture => {
    if ( texture ) shapeScene();
    else if ( game.user.isGM ) ui.notifications.warn("GSPX.PictureMissing", { format: { picture } });
  });
  return null;
}

/** The heights in a picture stretched over the map, from black to white. */
function pictureHeights(texture, cols, rows, black, white) {
  const drawing = new OffscreenCanvas(cols, rows).getContext("2d", { willReadFrequently: true });
  drawing.drawImage(texture.baseTexture.resource.source, 0, 0, cols, rows);
  const { data } = drawing.getImageData(0, 0, cols, rows);
  return Float32Array.from({ length: cols * rows }, (_, i) => {
    const bright = ((0.2126 * data[4 * i]) + (0.7152 * data[(4 * i) + 1]) + (0.0722 * data[(4 * i) + 2])) / 255;
    return black + ((white - black) * bright);
  });
}

/** Where a point of the scene is in the sheet of heights, from 0 to 1. */
function onSheet(x, y) {
  const { sceneX, sceneY, size } = canvas.dimensions;
  return [((x - sceneX) / size) * (field.cells / field.cols), ((y - sceneY) / size) * (field.cells / field.rows)];
}

/** Is any part of the map that is raised or lowered close enough to change how this picture looks? */
function nearHeights(corners) {
  if ( !field ) return false;
  const { cols, rows, range } = field.near;
  const spots = [0, 2, 4, 6].map(i => onSheet(corners[i], corners[i + 1]));
  const [left, right] = [Math.min, Math.max].map(most => Math.floor(most(...spots.map(spot => spot[0])) * cols));
  const [top, bottom] = [Math.min, Math.max].map(most => Math.floor(most(...spots.map(spot => spot[1])) * rows));
  for ( let y = Math.max(0, top); y <= Math.min(rows - 1, bottom); y++ ) {
    for ( let x = Math.max(0, left); x <= Math.min(cols - 1, right); x++ ) {
      const at = 2 * ((y * cols) + x);
      if ( range[at] || range[at + 1] ) return true;
    }
  }
  return false;
}

/* -------------------------------------------- */
/*  A tile's own heights                        */
/* -------------------------------------------- */

/** The corners of a picture in the scene: top left, top right, bottom right, bottom left. */
function sceneCorners(mesh) {
  const { width, height } = mesh.texture;
  const left = -mesh.anchor.x * width, top = -mesh.anchor.y * height;
  mesh.transform.updateLocalTransform();
  const { a, b, c, d, tx, ty } = mesh.transform.localTransform;
  return [[left, top], [left + width, top], [left + width, top + height], [left, top + height]]
    .flatMap(([x, y]) => [(a * x) + (c * y) + tx, (b * x) + (d * y) + ty]);
}

/** Work out how a standing tile rises from its outline, unless that is the same as before. */
function makeHeights(mesh, relief, piece, corners, open) {
  const { texture } = mesh;
  const { size } = canvas.dimensions;
  const across = Math.hypot(corners[2] - corners[0], corners[3] - corners[1]) / size;
  const down = Math.hypot(corners[6] - corners[0], corners[7] - corners[1]) / size;
  const source = JSON.stringify([piece.shape, piece.slope, piece.direction, texture.baseTexture.uid, texture.frame, across, down, open]);
  if ( relief.source === source ) return;
  clearHeights(relief);

  // The see-through parts of the picture tell where its outline is.
  const scale = Math.min(1, MOST_CELLS / (Math.max(texture.width, texture.height) * texture.resolution));
  const alpha = foundry.canvas.TextureLoader.getTextureAlphaData(texture, scale);
  const { width: cols, height: rows, minX, minY, maxX, maxY, data } = alpha;
  const solid = new Uint8Array(cols * rows);
  for ( let y = minY, i = 0; y < maxY; y++ ) {
    for ( let x = minX; x < maxX; x++, i++ ) solid[(y * cols) + x] = data[i] >> 7;
  }
  const cell = { cellWidth: across / cols, cellHeight: down / rows };
  const rise = (piece.shape === "leaning") ? leaningRise(solid, cols, rows, { ...cell, direction: piece.direction })
    : rootedRise(edgeDistance(solid, cols, rows, { ...cell, open }),
      { slope: piece.slope, foot: FOOT * Math.min(cell.cellWidth, cell.cellHeight) });
  relief.heights = numbersTexture(rise, cols, rows, PIXI.FORMATS.RED, PIXI.SCALE_MODES.LINEAR);
  relief.source = source;
}

/* -------------------------------------------- */
/*  Drawing                                     */
/* -------------------------------------------- */

/** The view on the canvas, for placePicture. */
function currentView(mesh) {
  const { position, scale } = canvas.stage;
  const [width, height] = canvas.screenDimensions;
  const { size, distance } = canvas.dimensions;
  const still = flat || isHeld(mesh);
  return { x: position.x, y: position.y, width, height, unit: (size / distance) * scale.x, strength: still ? 0 : strength };
}

/** Fill in the shader's values for a picture that is about to be drawn. */
function place(mesh, uniforms) {
  const relief = reliefs.get(mesh);
  if ( !relief ) return;
  const { perUnit, range, centre, quad } = placePicture(mesh.vertexData, currentView(mesh), relief);
  const { worldTransform: { a, d, tx, ty } } = canvas.stage;
  const [u0, v0, u1, v1, , , u3, v3] = mesh.uvs;
  const { left, top, right, bottom } = canvas.dimensions.sceneRect;
  uniforms.reliefHeights = relief.heights;
  uniforms.reliefNear = relief.field?.nearby ?? PIXI.Texture.WHITE;
  uniforms.reliefArt = [u0, v0, u1 - u0, v1 - v0, u3 - u0, v3 - v0];
  uniforms.reliefSheet = relief.sheet;
  uniforms.reliefQuad = quad;
  uniforms.reliefScale = [perUnit * relief.base, perUnit * (relief.height - relief.base)];
  uniforms.reliefRange = range;
  uniforms.reliefCentre = centre;
  uniforms.reliefClip = relief.cutOff ? [(left * a) + tx, (top * d) + ty, (right * a) + tx, (bottom * d) + ty]
    : [-1e6, -1e6, 1e6, 1e6];
  uniforms.reliefSkip = !!relief.field && (range[0] >= SKIP_DOWN_TO);
  uniforms.reliefGrounded = relief.grounded;
  uniforms.reliefEndless = relief.endless;
}

/** A leaning picture covers more of the screen, so Foundry must not skip drawing it as soon as its true place is off screen. */
function calculateBounds() {
  Object.getPrototypeOf(this)._calculateBounds.call(this);
  const relief = reliefs.get(this);
  if ( !relief ) return;
  const { quad } = placePicture(this.vertexData, currentView(this), relief);
  this._bounds.addQuad([0, 4, 8, 12].flatMap(i => [quad[i], quad[i + 1]]));
}
