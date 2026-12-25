/**
 * Gives the map and its tiles their heights on screen.
 *
 * Only how a picture is drawn changes. Tiles keep their place, size and settings, so walls, tokens, the grid, light and
 * selecting a tile all work as if everything were flat.
 */
import { doorHeights, doorShape } from "./doors.mjs";
import {
  besideDoor, blockHeights, greyHeights, liesNearHeights, mapHeights, nearbyHeights, placeOnSheet, sheetForCard, tileRise, toHalfFloats,
  wallsBeside
} from "./heights.mjs";
import { MOD, isOnMapLevel, liesOnFloor, mapLevel, mapPicture, readScene, readTile } from "./plan.mjs";
import { PAINT_FRAGMENTS, PAINT_VERTEX, makeReliefShader } from "./shader.mjs";
import { clearSight, shapeSight } from "./sight.mjs";
import { LEAN, followingPiece, groundPiece, liesOnMap, openSides, shaderValues, standingPiece } from "./view.mjs";

/** Heights worked out from a tile's outline have at most this many cells along its longer side. */
const MOST_CELLS = 512;

/** The colours of a picture's sheer sides are worked out for at most this many cells across and down. Every graphics card can take that. */
const MOST_PAINT = 4096;

/**
 * A picture that is drawn with heights.
 * @typedef {object} Relief
 * @property {import("./view.mjs").Piece} piece
 * @property {PIXI.Texture} heights           Its sheet of heights
 * @property {string} source                  What its own heights were made from; empty when they are shared
 * @property {object|null} block              For a block: what blockHeights says about that sheet, and what onCard makes of it
 * @property {PIXI.RenderTexture} [paint]     The colours of its sheer sides
 * @property {{field: object, source: string}} [painted]    What those were made from
 * @property {boolean} cutOff                 Is it cut off at the edge of the map?
 * @property {boolean} behindMap              Can it go behind higher parts of the map?
 * @property {typeof PrimaryBaseSamplerShader} shaderClass    The shader it had before
 * @property {() => void} onDestroyed         Clears up when Foundry removes the picture
 * @property {{foot: number, top: number, shut: number}} [door]    For a door: where it stands, from doorHeights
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

/** The picture of the map on screen. From Foundry v14 on there is one for each level in view, and only its name tells whose it is. */
function mapMesh() {
  const level = mapLevel(canvas.scene);
  if ( !level ) return canvas.primary.background;
  return canvas.primary.levelTextures.find(mesh => mesh.name === `Level.${level.index}.background`);
}

/** Give everything on screen the heights in its settings. */
export function shapeScene() {
  if ( !canvas.ready ) return;
  const settings = sceneSettings(), { backdrop, doors } = settings, map = mapMesh();
  makeField(settings);
  if ( map ) shape(map, mapPicture(canvas.scene) ? (backdrop ? { shape: "backdrop", height: backdrop } : { shape: "auto" }) : null);
  // These include the copies that are drawn while a tile is dragged or its settings are open.
  for ( const { object: tile } of canvas.primary.tiles.values() ) shapeTile(tile);
  shapeSight(field, currentView, shapeDoors(doors), place);
}

/** Give a tile the heights in its settings. */
export function shapeTile(tile) {
  const { mesh, document } = tile;
  if ( mesh ) shape(mesh, readTile(document.flags[MOD], !liesOnFloor(document, canvas.scene)), isOnMapLevel(document, canvas.scene));
}

/**
 * Give the doors that have a picture a height to go with the walls beside them. Only on the level of the map: the doors of
 * other levels stand on floors without heights.
 * @param {number|null} set    The height that the scene gives to all doors, if it does
 * @returns {DoorMesh[]}       Those that are raised
 */
function shapeDoors(set) {
  const level = mapLevel(canvas.scene), raised = [];
  const onMap = !level || (canvas.level?.id === level.id);
  for ( const wall of canvas.walls.placeables ) {
    if ( !wall.doorMeshes.size ) continue;
    const heights = onMap ? doorHeights(wall.document, field?.doors[wall.id] ?? { floor: 0, wall: 0 }, set) : null;
    for ( const mesh of wall.doorMeshes ) {
      shape(mesh, heights && doorShape(mesh, heights));
      const relief = reliefs.get(mesh);
      if ( !relief ) continue;
      relief.door = heights;
      raised.push(mesh);
    }
  }
  return raised;
}

/** Forget the scene that is leaving the screen. */
export function clearScene() {
  trial = null;
  for ( const mesh of [...reliefs.keys()] ) flatten(mesh);
  clearSight();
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
 * @param {{shape: string, height?: number, base?: number, slope?: number, direction?: number}|null} settings
 * @param {boolean} [onMap=true]    Is it on the level of the map? Then what is higher there hides it.
 */
export function shape(mesh, settings, onMap = true) {
  if ( mesh.destroyed ) return;
  const corners = sceneCorners(mesh);
  const follows = settings?.shape === "auto";
  const sheet = (follows && field) ? placeOnSheet(field, inSquares(corners)) : null;
  if ( !settings || !strength || !mesh.texture?.valid || (follows && !(sheet && liesNearHeights(field.near, sheet))) ) {
    return flatten(mesh);
  }
  let relief = reliefs.get(mesh);
  if ( !relief ) {
    ReliefShader ??= makeReliefShader(place);
    relief = { source: "", block: null, shaderClass: mesh.shader.constructor, onDestroyed: () => flatten(mesh) };
    reliefs.set(mesh, relief);
    mesh.setShaderClass(ReliefShader);
    mesh.once("destroyed", relief.onDestroyed);
    mesh._calculateBounds = calculateBounds;
  }

  relief.cutOff = liesOnMap(corners, canvas.dimensions.sceneRect);
  // From Foundry v14 on, the level on screen can be one from which the map isn't seen.
  relief.behindMap = onMap && !follows && (settings.shape !== "backdrop") && (mapLevel(canvas.scene)?.isVisible ?? true);
  if ( ["block", "rooted", "leaning"].includes(settings.shape) ) {
    if ( !relief.source || !isHeld(mesh) ) makeHeights(mesh, relief, settings, corners);
  }
  else {
    clearHeights(relief);
    relief.heights = follows ? field.heights : PIXI.Texture.WHITE;
  }
  relief.piece = follows ? followingPiece(field, sheet) : standingPiece(settings, relief.block);
  if ( follows || relief.block ) paintSides(mesh, relief, follows ? field : relief.block);
}

/** Go back to drawing a picture the way Foundry does. */
function flatten(mesh) {
  const relief = reliefs.get(mesh);
  if ( !relief ) return;
  reliefs.delete(mesh);
  clearHeights(relief);
  relief.paint?.destroy(true);
  if ( mesh.destroyed ) return;
  mesh.off("destroyed", relief.onDestroyed);
  delete mesh._calculateBounds;
  if ( mesh.shader.constructor === ReliefShader ) mesh.setShaderClass(relief.shaderClass);
}

/** Throw away the heights that were made for one tile. */
function clearHeights(relief) {
  if ( relief.source ) relief.heights.destroy(true);
  relief.block?.faces.destroy(true);
  relief.block?.layers.destroy(true);
  relief.heights = null;
  relief.block = null;
  relief.source = "";
}

/**
 * Is this tile being placed by hand? It is drawn flat then, so that it lines up with its frame, unless its settings
 * are open and the GM wants to see what they do. From Foundry v14 on, that is shown on a copy of the tile.
 */
function isHeld(mesh) {
  const tile = mesh.object;
  return !!tile?.document && (tile.previewType !== "config") && (tile.controlled || tile.isPreview) && foundry.utils.isEmpty(tile.document.apps);
}

/* -------------------------------------------- */
/*  The heights of the map                      */
/* -------------------------------------------- */

/** Keep numbers on the graphics card: one or more for each cell, as bytes or half floats. */
function numbersTexture(numbers, cols, rows, format, scaleMode) {
  const type = (numbers instanceof Uint8Array) ? PIXI.TYPES.UNSIGNED_BYTE : PIXI.TYPES.HALF_FLOAT;
  return new PIXI.Texture(PIXI.BaseTexture.fromBuffer((numbers instanceof Float32Array) ? toHalfFloats(numbers) : numbers, cols, rows, {
    format, scaleMode, type, alphaMode: PIXI.ALPHA_MODES.NPM, mipmap: PIXI.MIPMAP_MODES.OFF, resourceOptions: { unpackAlignment: 2 }
  }));
}

/** Put what mapHeights says on the graphics card. The numbers themselves aren't kept: they take up to 40 MB. */
function onCard(map) {
  const { FORMATS: { RGBA, RG }, SCALE_MODES: { LINEAR } } = PIXI, { cols, rows, faces, layers } = map;
  return {
    ...map, sheet: null,
    heights: numbersTexture(sheetForCard(map), cols, rows, RGBA, LINEAR),
    faces: numbersTexture(faces, cols, rows, RGBA, LINEAR),
    layers: numbersTexture(layers.numbers, layers.cols, layers.rows, RG, LINEAR)
  };
}

/** Work out the heights of the map on screen, unless they are the same as before. */
function makeField(settings) {
  const { sceneWidth, sceneHeight, size, distance } = canvas.dimensions;
  const across = sceneWidth / size, down = sceneHeight / size;
  const picture = settings.picture && (foundry.canvas.getTexture(settings.picture) ?? loadPicture(settings.picture));
  const walls = wallsBeside(sightWalls(), settings.areas, settings.origin);
  const doors = canvas.scene.walls.filter(wall => wall.door && wall.animation?.texture).map(({ id, c }) => [id, inSquares(c)]);
  const source = JSON.stringify([settings.areas, settings.origin, across, down, distance, strength, walls, doors,
    picture ? [settings.picture, settings.white, settings.black] : null]);
  if ( field?.source === source ) return;
  clearField();
  if ( !strength || (!settings.areas.length && !picture) ) return;

  const { areas, origin, white, black } = settings;
  const ground = picture ? (cols, rows) => pictureHeights(picture, cols, rows, black, white) : undefined;
  const map = mapHeights({ across, down, areas, origin, ground, walls });
  if ( !map.low && !map.high ) return;
  const near = nearbyHeights(map, (LEAN * strength) / distance);
  field = {
    ...onCard(map), source, near,
    nearby: numbersTexture(near.range, near.cols, near.rows, PIXI.FORMATS.RG, PIXI.SCALE_MODES.NEAREST),
    doors: Object.fromEntries(doors.map(([id, line]) => [id, besideDoor(map, line)]))
  };
}

/** The walls on the map's level that block sight, in squares from the map's top left corner. Doors count too, open or not. */
function sightWalls() {
  const { sceneX, sceneY, size } = canvas.dimensions;
  const { NONE } = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES; // The name since v14, and before
  return canvas.scene.walls.filter(wall => (wall.sight !== NONE) && isOnMapLevel(wall, canvas.scene))
    .map(({ c }) => c.map((value, i) => (value - (i % 2 ? sceneY : sceneX)) / size));
}

function clearField() {
  if ( field ) for ( const name of ["heights", "nearby", "faces", "layers"] ) field[name].destroy(true);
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

/** The heights in a picture stretched over the map. */
function pictureHeights(texture, cols, rows, black, white) {
  const drawing = new OffscreenCanvas(cols, rows).getContext("2d", { willReadFrequently: true });
  drawing.drawImage(texture.baseTexture.resource.source, 0, 0, cols, rows);
  return greyHeights(drawing.getImageData(0, 0, cols, rows).data, black, white);
}

/* -------------------------------------------- */
/*  The colours of sheer sides                  */
/* -------------------------------------------- */

/** What works them out, one step after the other. */
let painters = null;

function makePainters() {
  const head = "#version 300 es\nprecision highp float;\n";
  return PAINT_FRAGMENTS.map(fragment => {
    const shader = PIXI.Shader.from(head + PAINT_VERTEX, head + fragment, {});
    const painter = new PIXI.Mesh(new PIXI.Geometry().addAttribute("aVertexPosition", Array(8).fill(0), 2), shader, undefined, PIXI.DRAW_MODES.TRIANGLE_STRIP);
    painter.state.blend = false;
    return painter;
  });
}

/** Work out the colours of the sheer sides in a picture, unless they are the same as before. The field is the map's, or that of a block. */
function paintSides(mesh, relief, field) {
  const { texture } = mesh, { sheet, sides } = relief.piece;
  const source = JSON.stringify([texture.baseTexture.uid, texture.frame, sheet]), { painted } = relief;
  if ( (painted?.field === field) && ((painted.source === source) || isHeld(mesh)) ) return;
  const [width, height] = [2, 4].map(i => Math.min(MOST_PAINT, Math.max(1, Math.ceil(Math.hypot(sheet[i] * field.cols, sheet[i + 1] * field.rows)))));
  painters ??= makePainters();
  const steps = painters.map(() => PIXI.RenderTexture.create({ width, height, resolution: 1, scaleMode: PIXI.SCALE_MODES.LINEAR }));
  for ( const [i, painter] of painters.entries() ) {
    Object.assign(painter.shader.uniforms, {
      sampler: i ? steps[i - 1] : texture, reliefArt: artIn(mesh), reliefSheet: sheet, reliefSides: sides,
      reliefHeights: field.heights, reliefFaces: field.faces, reliefLayers: field.layers
    });
    canvas.app.renderer.render(painter, { renderTexture: steps[i], clear: true });
  }
  relief.paint?.destroy(true);
  relief.paint = steps.pop();
  relief.painted = { field, source };
  for ( const step of steps ) step.destroy(true);
}

/** Where a picture is in its texture, for reliefArt in the shader. */
function artIn({ uvs: [u0, v0, u1, v1, , , u3, v3] }) {
  return [u0, v0, u1 - u0, v1 - v0, u3 - u0, v3 - v0];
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

/** Change scene pixels into squares from the map's top left corner. */
function inSquares(corners) {
  const { sceneX, sceneY, size } = canvas.dimensions;
  return corners.map((value, i) => (value - (i % 2 ? sceneY : sceneX)) / size);
}

/** Work out how a standing tile rises from its outline, unless that is the same as before. */
function makeHeights(mesh, relief, { shape, slope, direction }, corners) {
  const { texture } = mesh;
  const { size, sceneRect } = canvas.dimensions;
  // Rounded, because a door that swings doesn't keep its size to the last digit.
  const [across, down] = [2, 6].map(i => Number((Math.hypot(corners[i] - corners[0], corners[i + 1] - corners[1]) / size).toFixed(3)));
  const tile = (shape === "block") ? { shape, across, down } : { shape, slope, direction, across, down, open: openSides(corners, sceneRect) };
  const source = JSON.stringify([tile, texture.baseTexture.uid, texture.frame]);
  if ( relief.source === source ) return;
  clearHeights(relief);

  // The see-through parts of the picture tell where its outline is.
  const scale = Math.min(1, MOST_CELLS / (Math.max(texture.width, texture.height) * texture.resolution));
  const { width: cols, height: rows, minX, minY, maxX, maxY, data } = foundry.canvas.TextureLoader.getTextureAlphaData(texture, scale);
  const alpha = new Uint8Array(cols * rows);
  for ( let y = minY, i = 0; y < maxY; y++ ) {
    for ( let x = minX; x < maxX; x++, i++ ) alpha[(y * cols) + x] = data[i];
  }
  if ( shape === "block" ) {
    relief.block = onCard(blockHeights(alpha, cols, rows, tile));
    relief.heights = relief.block.heights;
  }
  else relief.heights = numbersTexture(tileRise(alpha.map(value => value >> 7), cols, rows, tile), cols, rows, PIXI.FORMATS.RED, PIXI.SCALE_MODES.LINEAR);
  relief.source = source;
}

/* -------------------------------------------- */
/*  Drawing                                     */
/* -------------------------------------------- */

/** The view on the canvas, for a picture or for the map as a whole. */
function currentView(mesh) {
  const { position, scale } = canvas.stage;
  const [width, height] = canvas.screenDimensions;
  const { size, distance } = canvas.dimensions;
  const still = flat || (mesh && isHeld(mesh));
  return { x: position.x, y: position.y, width, height, unit: (size / distance) * scale.x, strength: still ? 0 : strength };
}

/** Fill in the shader's values for a picture that is about to be drawn. */
function place(mesh, uniforms) {
  const relief = reliefs.get(mesh);
  if ( !relief ) return;
  if ( relief.door ) {
    // It can be on its way up or down.
    const { base, height, low, high, foot } = standingPiece(doorShape(mesh, relief.door));
    Object.assign(relief.piece, { base, height, low, high, foot });
  }
  const { a, d, tx, ty } = canvas.stage.worldTransform;
  const { left, top, right, bottom } = canvas.dimensions.sceneRect;
  const clip = relief.cutOff ? [(left * a) + tx, (top * d) + ty, (right * a) + tx, (bottom * d) + ty] : undefined;
  const ground = (relief.behindMap && field) ? groundPiece(field, placeOnSheet(field, inSquares(sceneCorners(mesh))), canvas.dimensions.distance) : null;
  Object.assign(uniforms, shaderValues(relief.piece, mesh.vertexData, currentView(mesh), clip, ground));
  const { WHITE } = PIXI.Texture, none = { heights: WHITE, nearby: WHITE, faces: WHITE, layers: WHITE };
  const own = relief.piece.follows ? field : { ...none, ...relief.block, heights: relief.heights };
  uniforms.reliefArt = artIn(mesh);
  uniforms.reliefPaint = relief.paint ?? WHITE;
  for ( const [name, { heights, nearby, faces, layers }] of Object.entries({ relief: own, ground: ground ? field : none }) ) {
    uniforms[`${name}Heights`] = heights;
    uniforms[`${name}Near`] = nearby;
    uniforms[`${name}Faces`] = faces;
    uniforms[`${name}Layers`] = layers;
  }
}

/** A leaning picture covers more of the screen, so Foundry must not skip drawing it as soon as its true place is off screen. */
function calculateBounds() {
  Object.getPrototypeOf(this)._calculateBounds.call(this);
  const relief = reliefs.get(this);
  if ( !relief ) return;
  const { reliefQuad: quad } = shaderValues(relief.piece, this.vertexData, currentView(this));
  this._bounds.addQuad([0, 4, 8, 12].flatMap(i => [quad[i], quad[i + 1]]));
}
