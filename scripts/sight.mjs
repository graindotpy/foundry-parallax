/**
 * Lets players see raised walls whole.
 *
 * Foundry hides whatever lies past a wall that blocks sight, and light stops there too. The wall itself is usually drawn
 * along the middle of a painted one, so its far half is always hidden, and once it leans away nothing of its top is left.
 * This finds the pixels where a raised wall is on screen, and shows and lights those as the floor right beside the wall
 * is. Only the wall's own pixels change: never the floor behind it, and never what tokens can see.
 *
 * The guide is a picture of the screen that says for each pixel with a raised wall on it where on the ground that bit of
 * wall is, and which of the walls that block sight it belongs to. Filters go by that wall to correct what is seen now (the
 * vision mask), what was seen before (the fog) and the light. Whatever else stands close to such a wall can lean over it, and
 * is seen and lit like the ground right under it.
 */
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
  out vec4 guide;                      // where the spot is on the ground, from this pixel; what it goes by; and how much of the pixel it is

  /** The spot of the map that is seen at this place, and what the sheet says about how to see and light it (0: as it is). */
  vec3 spotSeen(highp vec2 place, out bool edge) {
    Seen seen = look(place, edge);
    // A side is right at its outline, so go a little way in to be sure to be on the wall.
    highp vec2 at = (seen.side > 0.0) ? seen.outline + (inPicture() * seen.into) : seen.at, sheet = onSheet(at);
    if ( textureLod(reliefHeights, sheet, 0.0).b < 0.0 ) return vec3(at, 0.0);
    return vec3(at, texelFetch(reliefHeights, ivec2(sheet * vec2(textureSize(reliefHeights, 0))), 0).a);
  }

  void main() {
    guide = vec4(0.0);
    if ( any(lessThan(vPixel, reliefClip.xy)) || any(greaterThan(vPixel, reliefClip.zw)) ) return;
    bool edge;
    vec3 spot = spotSeen(vPicture, edge);
    float share = min(spot.z, 1.0);
    if ( edge ) {
      // Look at the four places that the edge is smoothed with in the picture.
      share = 0.0;
      highp vec2 off = vec2(0.125, 0.375);
      for ( int i = 0; i < 4; i++ ) {
        vec3 there = spotSeen(vPicture + (off / guideMap.zw), edge);
        if ( there.z > 0.0 ) { spot = there; share += 0.25 * min(there.z, 1.0); }
        off = vec2(-off.y, off.x);
      }
    }
    if ( share > 0.0 ) guide = vec4((spot.xy - vPicture) * guideMap.zw, (spot.z < 1.0) ? 0.0 : -spot.z, share);
  }`;

const FILTER_VERTEX = `#version 300 es
  precision highp float;
  in vec2 aVertexPosition;
  uniform mat3 projectionMatrix;
  uniform vec4 inputSize;
  uniform vec4 outputFrame;
  uniform vec2 screenDimensions;
  out vec2 vTextureCoord;
  out vec2 vScreenCoord;
  void main() {
    vec2 position = (aVertexPosition * max(outputFrame.zw, vec2(0.0))) + outputFrame.xy;
    gl_Position = vec4((projectionMatrix * vec3(position, 1.0)).xy, 0.0, 1.0);
    vTextureCoord = aVertexPosition * (outputFrame.zw * inputSize.zw);
    vScreenCoord = position / screenDimensions;
  }`;

/**
 * How far from a wall to look at the floor beside it, in squares, and how many pixels more: light fades over the last 0.08
 * squares before a wall, and Foundry may draw it at half the size. And how far along the wall.
 */
const BESIDE = "0.09", PIXELS = "2.5", ALONG = "0.15";

/**
 * Looks at eight spots around the wall: three on either side of it, and one past where it stops blocking sight either way. They
 * go by the line that blocks sight and not by the pixel, so they are the same all across the wall, and what can be seen of its
 * top ends in a straight cut.
 *
 * Whether it can be seen goes by the most of the eight. Light is another matter. It fades where walls meet and may end at a
 * shadow, so on either side the strongest of the spots count, and then the brighter of the two sides. Where both are about as
 * bright, the top goes over from the light on one side into that on the other.
 *
 * The colour of a lamp is different again: Foundry makes it as strong as the picture under it is bright, so what is beside
 * the wall has the brightness of the floor in it. That is taken out again, and the brightness of the wall itself put in. This
 * is how all but a few of the techniques that a lamp can have work; with those the colour is a little stronger or weaker than
 * on a flat wall.
 * @param {object} use
 * @param {boolean} use.light       Is it for light? Then only the places that can be seen count: a lamp next door doesn't show.
 * @param {boolean} use.tint        Is it for the colour of light?
 */
const filterFragment = ({ light, tint }) => `#version 300 es
  precision highp float;
  in vec2 vTextureCoord;
  in vec2 vScreenCoord;
  uniform sampler2D uSampler;
  uniform highp sampler2D guideTexture;
  uniform highp sampler2D wallTexture; // wallTable from mapHeights: both ends of each wall, and its other two values in the next row
  uniform vec4 inputSize;
  uniform vec4 inputPixel;
  uniform vec4 inputClamp;
  uniform vec2 screenDimensions;
  uniform vec3 mapPlace;               // the map's top left corner on the screen, and how many pixels a square is
  out vec4 color;
  ${light ? `uniform sampler2D visionTexture;
  uniform bool hasVision;
  ${tint ? "uniform sampler2D primaryTexture;" : ""}
  float highest(vec3 values) { return max(values.r, max(values.g, values.b)); }

  float brightness(vec2 at) {
    ${tint ? `vec3 color = texture(primaryTexture, at).rgb;
    return sqrt(dot(vec3(0.2126, 0.7152, 0.0722), color * color)); // the same as Foundry's perceivedBrightness` : "return 1.0;"}
  }` : ""}

  void main() {
    color = texture(uSampler, vTextureCoord);
    vec4 guide = texture(guideTexture, vScreenCoord);
    if ( guide.a == 0.0 ) return;

    // The middle of the wall, from this pixel, and how far to look from there: across the wall and along it.
    vec2 middle = guide.rg, across = vec2(max(guide.b, 0.0), 0.0), along = across.yx;
    float left = 0.5;                  // how much the light to the left of the wall counts, if both sides are as bright
    if ( guide.b < 0.0 ) {
      int number = int(-guide.b) - 1;
      vec4 line = texelFetch(wallTexture, ivec2(number, 0), 0) * mapPlace.z;
      vec2 other = texelFetch(wallTexture, ivec2(number, 1), 0).xy * mapPlace.z, spot = (vScreenCoord * screenDimensions) + guide.rg - mapPlace.xy;
      along = line.zw - line.xy;
      float far = max(length(along), 0.001), end = min(other.x, 0.5 * far), reach = other.x + (${ALONG} * mapPlace.z);
      along /= far;
      across = vec2(along.y, -along.x);
      vec2 at = line.xy + (clamp(dot(spot - line.xy, along), end, far - end) * along) + (other.y * across);
      left = clamp(0.5 + (0.5 * dot(spot - at, across) / reach), 0.02, 0.98);
      middle += at - spot;
      across *= other.x + (${BESIDE} * mapPlace.z) + ${PIXELS};
      along *= reach;
    }

    ${light ? "vec4 one = vec4(0.0), two = vec4(0.0); vec2 seen = vec2(0.0);" : "vec4 most = vec4(0.0);"}
    vec2 fine = inputPixel.xy * inputSize.zw;
    for ( int i = 0; i < 9; i++ ) {
      if ( i == 4 ) continue;
      vec2 off = middle + (float((i / 3) - 1) * across) + (float((i % 3) - 1) * along);
      off = floor((off * fine) + 0.5) / fine; // A whole number of pixels, so that the light and the picture under it are of the same one.
      vec4 there = texture(uSampler, clamp(vTextureCoord + (off * inputSize.zw), inputClamp.xy, inputClamp.zw));
      ${light ? `vec2 at = vScreenCoord + (off / screenDimensions);
      float sees = hasVision ? texture(visionTexture, at).r : 1.0, under = brightness(at);
      // In a dark crack the colour of a lamp is only a few steps strong, so that counts less.
      there = pow((sees * highest(there.rgb)) / (under + 0.1), 4.0) * vec4(there.rgb, under);
      if ( i > 2 ) { one += there; seen.x = max(seen.x, sees); }
      if ( i < 6 ) { two += there; seen.y = max(seen.y, sees); }` : "most = max(most, there);"}
    }
    ${light ? `one.rgb /= max(one.a, 1e-20);
    two.rgb /= max(two.a, 1e-20);
    vec2 counts = vec2(left, 1.0 - left) * pow(seen * vec2(highest(one.rgb), highest(two.rgb)), vec2(4.0));
    vec3 lit = brightness(vScreenCoord) * ((counts.x * one.rgb) + (counts.y * two.rgb)) / max(counts.x + counts.y, 1e-20);
    color.rgb = mix(color.rgb, min(lit, vec3(1.0)), guide.a * min(1.0, 4.0 * max(seen.x, seen.y)));` : "color = max(color, guide.a * most);"}
  }`;

/* -------------------------------------------- */

/** What is in use on the scene on screen, or null: the guide, and what each filter was added to. */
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

    autoRender = false; // Only when something has changed: see render.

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
    ...[illumination, coloration].map(container => ({ container, light: true, tint: container === coloration }))
  ].filter(({ container }) => container);
}

/**
 * Make the filter for a container.
 * @param {object} use
 * @param {boolean} [use.light]        Is it for light, of which only what can be seen counts?
 * @param {boolean} [use.tint]         Is it for the colour of light, which goes by the picture under it?
 * @param {boolean} [use.last]         Is it for the vision mask, of which the light needs a copy?
 * @param {object} from
 * @param {PIXI.RenderTexture} from.guideTexture
 * @param {PIXI.BaseTexture} from.wallTexture
 * @param {[number, number, number]} from.mapPlace    Where the map is on the screen: this changes with the view
 * @param {PIXI.RenderTexture} from.seen    What can be seen, before the tops of walls are added to it. The filter for the
 *   vision mask fills it in and those for the light read it: with the tops in it, a lamp next door would show on them.
 * @param {PIXI.Filter} [beside]    A filter that the container has already. All of them share one texture, as fine as the coarsest wants.
 */
function makeFilter({ light = false, tint = false, last = false }, { seen, ...from }, beside) {
  const filter = new PIXI.Filter(FILTER_VERTEX, filterFragment({ light, tint }), {
    ...from, screenDimensions: [1, 1], ...(light ? { visionTexture: seen, hasVision: false } : {}), ...(tint ? { primaryTexture: null } : {})
  });
  if ( beside ) {
    for ( const key of ["resolution", "multisample", "autoFit"] ) filter[key] = beside[key];
  }
  const copy = last ? new PIXI.Filter() : null;
  filter.apply = function(manager, input, output, clear) {
    this.uniforms.screenDimensions = canvas.screenDimensions;
    if ( light ) this.uniforms.hasVision = canvas.visibility.visible;
    if ( tint ) this.uniforms.primaryTexture = canvas.primary.renderTexture;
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
 * Show raised walls whole on the scene on screen, if it has any.
 * @param {object|null} field               The heights of the map, from makeField in pieces.mjs
 * @param {() => import("./view.mjs").View} currentView
 */
export function shapeSight(field, currentView) {
  if ( active?.field === field ) return;
  clearSight();
  if ( !field?.walled ) return;

  const { sceneRect, size } = canvas.dimensions;
  const piece = followingPiece(field, placeOnSheet(field, [0, 0, sceneRect.width, 0, sceneRect.width, sceneRect.height, 0, sceneRect.height].map(value => value / size)));
  const geometry = new PIXI.Geometry().addAttribute("aVertexPosition", [0, 0, 1, 0, 1, 1, 0, 1], 2).addIndex([0, 1, 2, 0, 2, 3]);
  const shader = PIXI.Shader.from(GUIDE_VERTEX, GUIDE_FRAGMENT, { reliefHeights: field.heights, reliefNear: field.nearby, guideMap: [0, 0, 1, 1] });
  const mesh = new PIXI.Mesh(geometry, shader);
  mesh.state.blend = false;
  const wallTexture = PIXI.BaseTexture.fromBuffer(field.wallTable, field.wallTable.length / 8, 2, {
    format: PIXI.FORMATS.RGBA, type: PIXI.TYPES.FLOAT, scaleMode: PIXI.SCALE_MODES.NEAREST, alphaMode: PIXI.ALPHA_MODES.NPM, mipmap: PIXI.MIPMAP_MODES.OFF
  });
  const mapPlace = [0, 0, 1];

  Guide ??= makeGuideClass();
  const guide = canvas.hidden.addChildAt(new Guide(), 0);
  guide.addChild(mesh);
  guide.fill = () => {
    const view = currentView();
    const { a, tx, ty } = canvas.stage.worldTransform;
    const [left, top, width, height] = [(sceneRect.x * a) + tx, (sceneRect.y * a) + ty, sceneRect.width * a, sceneRect.height * a];
    const corners = [left, top, left + width, top, left + width, top + height, left, top + height];
    const values = shaderValues(piece, corners, view, [left, top, left + width, top + height]);
    Object.assign(shader.uniforms, values, { guideMap: [left, top, width, height] });
    Object.assign(mapPlace, [left, top, size * a]);
    return JSON.stringify([values, canvas.app.renderer.CONTEXT_UID]); // A lost picture has to be drawn again too.
  };

  const { width, height } = canvas.app.renderer.screen;
  const seen = PIXI.RenderTexture.create({ width, height, resolution: guide.renderTexture.resolution, scaleMode: PIXI.SCALE_MODES.NEAREST });
  const added = targets().map(({ container, ...use }) => {
    const others = container.filters ?? [], filter = makeFilter(use, { guideTexture: guide.renderTexture, wallTexture, mapPlace, seen }, others[0]);
    container.filters = use.last ? [...others, filter] : [filter, ...others];
    const area = container.filterArea;
    container.filterArea ??= canvas.app.renderer.screen;
    return { container, filter, area };
  });
  active = { field, guide, wallTexture, seen, added };
  canvas.masks.vision.renderDirty = true;
}

/** Go back to how Foundry does it. */
export function clearSight() {
  if ( !active ) return;
  const { guide, wallTexture, seen, added } = active;
  active = null;
  for ( const { container, filter, area } of added ) {
    if ( container.destroyed ) continue;
    container.filters = (container.filters ?? []).filter(other => other !== filter);
    container.filterArea = area;
  }
  if ( !guide.destroyed ) guide.destroy({ children: true });
  wallTexture.destroy();
  seen.destroy(true);
  if ( canvas.masks?.vision ) canvas.masks.vision.renderDirty = true;
}
