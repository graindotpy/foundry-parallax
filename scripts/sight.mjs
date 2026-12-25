/**
 * Lets players see raised walls whole.
 *
 * Foundry hides whatever lies past a wall that blocks sight, and light stops there too. The wall itself is usually drawn
 * along the middle of a painted one, so its far half is always hidden, and once it leans away nothing of its top is left.
 * This finds the pixels where a raised wall is on screen, and shows and lights those as the floor right beside the wall
 * is. Only the wall's own pixels change: never the floor behind it, and never what tokens can see.
 *
 * The guide is a picture of the screen that says for each pixel with a raised wall on it where on the ground that bit of
 * wall is, and how far around it to look for the floor beside it. Raised doors are on it too. Filters use it to correct what
 * is seen now (the vision mask), what was seen before (the fog) and the light.
 */
import { onGuide } from "./doors.mjs";
import { placeOnSheet } from "./heights.mjs";
import { LOOK } from "./shader.mjs";
import { followingPiece, shaderValues } from "./view.mjs";

const GUIDE_VERTEX = `#version 300 es
  precision highp float;
  in vec2 aVertexPosition;
  uniform mat3 projectionMatrix;
  uniform vec4 guideMap;               // the map on the screen: its top left corner, then its size
  out highp vec2 vPixel;
  out highp vec2 vPicture;
  void main() {
    vPicture = aVertexPosition;
    vPixel = guideMap.xy + (aVertexPosition * guideMap.zw);
    gl_Position = vec4((projectionMatrix * vec3(vPixel, 1.0)).xy, 0.0, 1.0);
  }`;

const GUIDE_FRAGMENT = `#version 300 es
  precision highp float;
  ${LOOK}
  uniform vec4 guideMap;
  uniform float guideSquare;           // how many pixels a square is
  out vec4 guide;                      // where the spot is on the ground, from this pixel, and how far around it to look
  void main() {
    guide = vec4(0.0);
    if ( any(lessThan(vPixel, reliefClip.xy)) || any(greaterThan(vPixel, reliefClip.zw)) ) return;
    bool edge;
    Seen seen = look(vPicture, edge);
    // A side is right at its outline, so go a little way in to be sure to be on the wall.
    highp vec2 at = (seen.side > 0.0) ? seen.outline + (inPicture() * seen.into) : seen.at;
    highp vec4 cell = textureLod(reliefHeights, onSheet(at), 0.0);
    if ( (cell.b < 0.0) || (cell.a <= 0.0) ) return;
    guide = vec4((at - vPicture) * guideMap.zw, cell.a * guideSquare, 1.0);
  }`;

const FILTER_VERTEX = `precision highp float;
  attribute vec2 aVertexPosition;
  uniform mat3 projectionMatrix;
  uniform vec4 inputSize;
  uniform vec4 outputFrame;
  uniform vec2 screenDimensions;
  varying vec2 vTextureCoord;
  varying vec2 vScreenCoord;
  void main() {
    vec2 position = (aVertexPosition * max(outputFrame.zw, vec2(0.0))) + outputFrame.xy;
    gl_Position = vec4((projectionMatrix * vec3(position, 1.0)).xy, 0.0, 1.0);
    vTextureCoord = aVertexPosition * (outputFrame.zw * inputSize.zw);
    vScreenCoord = position / screenDimensions;
  }`;

/**
 * Takes the brightest of what is around the wall.
 *
 * The colour of a lamp is different: Foundry makes it as strong as the picture under it is bright, so what is beside the
 * wall has the brightness of the floor in it. That is taken out again, and the brightness of the wall itself put in. An
 * average does that evenly, where the brightest would pick out every crack in the floor. This is how all but a few of the
 * techniques that a lamp can have work; with those the colour is a little stronger or weaker than on a flat wall.
 * @param {object} use
 * @param {boolean} use.seenOnly    Only count the places that can be seen, so that light in a room next door doesn't show?
 * @param {boolean} use.tint        Is it for the colour of light?
 */
const filterFragment = ({ seenOnly, tint }) => `precision highp float;
  varying vec2 vTextureCoord;
  varying vec2 vScreenCoord;
  uniform sampler2D uSampler;
  uniform sampler2D guideTexture;
  uniform vec4 inputSize;
  uniform vec4 inputClamp;
  uniform vec2 screenDimensions;
  ${seenOnly ? "uniform sampler2D visionTexture; uniform bool hasVision;" : ""}
  ${tint ? `uniform sampler2D primaryTexture;
  float brightness(vec2 at) {          // the same as Foundry's perceivedBrightness
    vec3 color = texture2D(primaryTexture, at).rgb;
    return sqrt(dot(vec3(0.2126, 0.7152, 0.0722), color * color));
  }` : ""}
  void main() {
    gl_FragColor = texture2D(uSampler, vTextureCoord);
    vec4 guide = texture2D(guideTexture, vScreenCoord);
    if ( guide.a < 0.5 ) return;
    ${seenOnly ? "bool found = false;    // What is here already is the light on the floor behind the wall." : ""}
    ${tint ? "vec3 light = vec3(0.0); float under = 0.0;" : ""}
    for ( int i = 0; i < 24; i++ ) {
      float turn = 0.3927 * float(i), away = guide.b * (i < 16 ? 1.0 : 0.6);
      if ( i >= 16 ) turn *= 2.0;
      vec2 off = guide.rg + (away * vec2(cos(turn), sin(turn)));
      ${seenOnly ? "if ( hasVision && (texture2D(visionTexture, vScreenCoord + (off / screenDimensions)).r < 0.05) ) continue;" : ""}
      vec4 there = texture2D(uSampler, clamp(vTextureCoord + (off * inputSize.zw), inputClamp.xy, inputClamp.zw));
      ${tint ? `found = true;
      if ( max(there.r, max(there.g, there.b)) < 0.002 ) continue; // The lamp doesn't reach there.
      light += there.rgb;
      under += brightness(vScreenCoord + (off / screenDimensions));`
    : seenOnly ? "gl_FragColor = found ? max(gl_FragColor, there) : there; found = true;" : "gl_FragColor = max(gl_FragColor, there);"}
    }
    ${tint ? "if ( found ) gl_FragColor = vec4(min(light * brightness(vScreenCoord) / max(under, 0.02), vec3(1.0)), 1.0);" : ""}
  }`;

/* -------------------------------------------- */

/** What is in use on the scene on screen, or null: the guide with the walls and doors on it, and what each filter was added to. */
let active = null;

let Guide = null;

/** The picture of the screen that the filters go by. Like Foundry's own masks it is drawn before everything else. */
function makeGuideClass() {
  return class ParallaxGuide extends foundry.canvas.containers.CachedContainer {
    static textureConfiguration = { scaleMode: PIXI.SCALE_MODES.NEAREST, format: PIXI.FORMATS.RGBA, multisample: PIXI.MSAA_QUALITY.NONE };

    /** @inheritDoc */
    createRenderTexture(options) {
      const texture = super.createRenderTexture(options);
      texture.baseTexture.type = PIXI.TYPES.HALF_FLOAT; // Foundry has no option for this, and whole bytes can't hold distances.
      return texture;
    }

    clearColor = [0, 0, 0, 0];

    /** Fills in the shader's values. Returns them as text, to tell whether anything has changed. */
    fill = null;

    #drawn = "";

    /** @inheritDoc */
    render(renderer) {
      const now = this.fill?.() ?? "";
      if ( now !== this.#drawn ) {
        this.#drawn = now;
        this.renderDirty = canvas.masks.vision.renderDirty = true;
      }
      super.render(renderer);
    }
  };
}

/**
 * The containers to correct: what is seen now, what was seen before, and the light. Not the lighting of the background: that
 * is a copy of the map's picture, so what is beside a wall there is the colour of the floor.
 */
function targets() {
  const { coloration, illumination } = canvas.effects;
  return [
    { container: canvas.masks.vision, last: true },
    { container: canvas.visibility },
    ...[illumination, coloration].map(container => ({ container, seenOnly: true, tint: container === coloration }))
  ].filter(({ container }) => container);
}

/**
 * Make the filter for a container.
 * @param {object} use
 * @param {boolean} [use.seenOnly]     Is it for light, of which only what can be seen counts?
 * @param {boolean} [use.tint]         Is it for the colour of light, which goes by the picture under it?
 * @param {boolean} [use.keepsSeen]    Is it for the vision mask, of which the light needs a copy?
 * @param {PIXI.RenderTexture} guideTexture
 * @param {PIXI.RenderTexture} seen    What can be seen, before the tops of walls are added to it. The filter for the
 *   vision mask fills it in and those for the light read it: with the tops in it, a lamp next door would show on them.
 * @param {PIXI.Filter} [beside]    A filter that the container has already. All of them share one texture, as fine as the coarsest wants.
 */
function makeFilter({ seenOnly = false, tint = false, keepsSeen = false }, guideTexture, seen, beside) {
  const filter = new PIXI.Filter(FILTER_VERTEX, filterFragment({ seenOnly, tint }), {
    guideTexture, screenDimensions: [1, 1], ...(seenOnly ? { visionTexture: seen, hasVision: false } : {}),
    ...(tint ? { primaryTexture: canvas.primary.renderTexture } : {})
  });
  if ( beside ) {
    for ( const key of ["resolution", "multisample", "autoFit"] ) filter[key] = beside[key];
  }
  const copy = keepsSeen ? new PIXI.Filter() : null;
  filter.apply = function(manager, input, output, clear) {
    this.uniforms.screenDimensions = canvas.screenDimensions;
    if ( seenOnly ) this.uniforms.hasVision = canvas.visibility.visible;
    if ( copy ) {
      const { width, height } = canvas.app.renderer.screen;
      if ( (seen.width !== width) || (seen.height !== height) ) seen.resize(width, height);
      manager.applyFilter(copy, input, seen, PIXI.CLEAR_MODES.CLEAR);
    }
    manager.applyFilter(this, input, output, clear);
  };
  return filter;
}

/**
 * Show raised walls and doors whole on the scene on screen, if it has any.
 * @param {object|null} field               The heights of the map, from makeField in pieces.mjs
 * @param {() => import("./view.mjs").View} currentView
 * @param {DoorMesh[]} doors                The doors that are raised
 * @param {(mesh: DoorMesh, values: object) => void} place    Fills in the values of the shader for one of them
 */
export function shapeSight(field, currentView, doors, place) {
  const walled = field?.walled ? field : null;
  if ( (active?.walled !== walled) || !(walled || doors.length) ) clearSight();
  if ( !walled && !doors.length ) return;
  active ??= start(walled && wallsOnGuide(walled, currentView), walled);
  for ( const { mesh } of active.doors ) mesh.destroy();
  active.doors = doors.map(door => onGuide(door, place));
  for ( const { mesh } of active.doors ) active.guide.addChild(mesh);
}

/** The part of the guide with the raised walls of the map on it. */
function wallsOnGuide(field, currentView) {
  const { sceneRect, size } = canvas.dimensions;
  const piece = followingPiece(field, placeOnSheet(field, [0, 0, sceneRect.width, 0, sceneRect.width, sceneRect.height, 0, sceneRect.height].map(value => value / size)));
  const geometry = new PIXI.Geometry().addAttribute("aVertexPosition", [0, 0, 1, 0, 1, 1, 0, 1], 2).addIndex([0, 1, 2, 0, 2, 3]);
  const shader = PIXI.Shader.from(GUIDE_VERTEX, GUIDE_FRAGMENT, { reliefHeights: field.heights, reliefNear: field.nearby, guideMap: [0, 0, 1, 1], guideSquare: 1 });
  const mesh = new PIXI.Mesh(geometry, shader);
  mesh.state.blend = false;
  const fill = () => {
    const view = currentView();
    const { a, tx, ty } = canvas.stage.worldTransform;
    const [left, top, width, height] = [(sceneRect.x * a) + tx, (sceneRect.y * a) + ty, sceneRect.width * a, sceneRect.height * a];
    const corners = [left, top, left + width, top, left + width, top + height, left, top + height];
    const values = shaderValues(piece, corners, view, [left, top, left + width, top + height]);
    Object.assign(shader.uniforms, values, { guideMap: [left, top, width, height], guideSquare: size * a });
    return JSON.stringify(values);
  };
  return { mesh, fill };
}

/** Add the guide and the filters that go by it. */
function start(walls, walled) {
  Guide ??= makeGuideClass();
  const guide = canvas.hidden.addChildAt(new Guide(), 0);
  if ( walls ) guide.addChild(walls.mesh);
  guide.fill = () => [walls, ...active.doors].map(part => part?.fill()).join();

  const { width, height } = canvas.app.renderer.screen;
  const seen = PIXI.RenderTexture.create({ width, height, resolution: guide.renderTexture.resolution, scaleMode: PIXI.SCALE_MODES.NEAREST });
  const added = targets().map(({ container, last, seenOnly, tint }) => {
    const others = container.filters ?? [], filter = makeFilter({ seenOnly, tint, keepsSeen: last }, guide.renderTexture, seen, others[0]);
    container.filters = last ? [...others, filter] : [filter, ...others];
    const area = container.filterArea;
    container.filterArea ??= canvas.app.renderer.screen;
    return { container, filter, area };
  });
  canvas.masks.vision.renderDirty = true;
  return { walled, guide, seen, added, doors: [] };
}

/** Go back to how Foundry does it. */
export function clearSight() {
  if ( !active ) return;
  const { guide, seen, added } = active;
  active = null;
  for ( const { container, filter, area } of added ) {
    if ( container.destroyed ) continue;
    container.filters = (container.filters ?? []).filter(other => other !== filter);
    container.filterArea = area;
  }
  if ( !guide.destroyed ) guide.destroy({ children: true });
  seen.destroy(true);
  if ( canvas.masks?.vision ) canvas.masks.vision.renderDirty = true;
}
