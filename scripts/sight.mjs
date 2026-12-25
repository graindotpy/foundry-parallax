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
 * vision mask), what was seen before (the fog) and the light. Raised doors are on the guide too, with how far around them to
 * look. Whatever else stands close to such a wall can lean over it, and is seen and lit like the ground right under it.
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
  out vec4 guide;                      // where the spot is on the ground, from this pixel; what it goes by; and how much of the pixel it is

  /** The spot of the map that is seen at this place, and what the sheet says about how to see and light it (0: as it is). */
  vec3 spotSeen(highp vec2 place, out bool edge) {
    Seen seen = look(place, edge);
    bool side = seen.side > 0.0;
    // A side is right at its outline, so go a little way in to be sure to be on the wall.
    highp vec2 deeper = inPicture() * seen.into, at = side ? seen.outline + deeper : seen.at;
    highp float what = sightAt(at);
    // The side of a wall is lit from where it faces: put it further out that way than anything on the top.
    if ( side && (what >= 1.0) ) at -= 12.0 * deeper;
    return vec3(at, what);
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
 * squares before a wall, and Foundry may draw it at half the size.
 */
const BESIDE = "0.09", PIXELS = "2.5";

/**
 * Looks at spots around the wall: three on either side of it, and past both ends of a thick one or a pillar too. They go by the
 * line that blocks sight and not by the pixel, so they are the same all across the wall, and what can be seen of its top ends in
 * a straight cut.
 *
 * Whether it can be seen goes by the most of them. Light is another matter. It fades where walls meet and may end at a shadow,
 * so the strongest of the spots count. Where it is about as strong all around, the ones on the pixel's own side of the wall
 * count more: the top goes over from the light on one side into that on the other, and a sheer side has the light of the room
 * that it faces.
 *
 * The colour of a lamp is different again: Foundry makes it as strong as the picture under it is bright, so what is beside
 * the wall has the brightness of the floor in it. That is taken out again, and the brightness of the wall itself put in. This
 * is how all but a few of the techniques that a lamp can have work; with those the colour is a little stronger or weaker than
 * on a flat wall.
 *
 * And some of it shows the picture itself anew: lamps do for darkvision, to put the colours back in, or when they change its
 * contrast and the like, and so does what a token sees in a colour of its own. A wall gets its own picture there, as much
 * brighter or darker as the floor beside it.
 * @param {"seen"|"light"|"tint"|"picture"} what   What to correct: what can be seen, how bright lamps make it, their colour, or
 *   the picture that is shown anew. For all but the first only places that can be seen count: a lamp next door doesn't show.
 */
const filterFragment = what => `#version 300 es
  precision highp float;
  in vec2 vTextureCoord;
  in vec2 vScreenCoord;
  uniform sampler2D uSampler;
  uniform highp sampler2D guideTexture;
  uniform highp sampler2D wallTexture; // wallTable from mapHeights: both ends of each wall, and its other two values in the next row
  uniform vec4 inputSize;
  uniform vec4 inputClamp;
  uniform vec2 screenDimensions;
  uniform vec3 mapPlace;               // the map's top left corner on the screen, and how many pixels a square is
  uniform sampler2D visionTexture;
  uniform bool hasVision;
  uniform sampler2D primaryTexture;
  uniform float saturation;            // for a picture: how it is changed, see sightChanges
  uniform vec3 colorTint;
  out vec4 color;

  float highest(vec3 values) { return max(values.r, max(values.g, values.b)); }
  float brightness(vec3 color) { return sqrt(dot(vec3(0.2126, 0.7152, 0.0722), color * color)); } // the same as Foundry's perceivedBrightness

  /** What the light is on, at a pixel: it is as strong as this is bright. */
  vec3 ground(ivec2 pixel) {
    vec3 picture = texelFetch(primaryTexture, clamp(pixel, ivec2(0), textureSize(primaryTexture, 0) - 1), 0).rgb, grey = vec3(brightness(picture));
    return ${{ tint: "grey", picture: "mix(grey, picture, 1.0 + saturation) * colorTint" }[what] ?? "vec3(1.0)"};
  }

  /** How bright that is at a place on the screen: between pixels, because light is read between them too. */
  float under(vec2 place) {
    vec2 at = (place * vec2(textureSize(primaryTexture, 0))) - 0.5, part = fract(at);
    ivec2 pixel = ivec2(floor(at));
    vec4 four = vec4(brightness(ground(pixel)), brightness(ground(pixel + ivec2(1, 0))), brightness(ground(pixel + ivec2(0, 1))), brightness(ground(pixel + 1)));
    return mix(mix(four.x, four.y, part.x), mix(four.z, four.w, part.x), part.y);
  }

  void main() {
    color = texture(uSampler, vTextureCoord);
    vec4 guide = texture(guideTexture, vScreenCoord);
    if ( guide.a == 0.0 ) return;

    // The middle of the wall, from this pixel, and how far to look from there: across the wall and along it.
    vec2 middle = guide.rg, across = vec2(max(guide.b, 0.0), 0.0), along = across.yx;
    vec2 on = vec2(0.0);               // where on the top this is, seen from that middle: 1 is as far as the spots
    bool thin = false;
    if ( guide.b < 0.0 ) {
      int number = int(-guide.b) - 1;
      vec4 line = texelFetch(wallTexture, ivec2(number, 0), 0) * mapPlace.z;
      vec2 other = texelFetch(wallTexture, ivec2(number, 1), 0).xy * mapPlace.z, spot = (vScreenCoord * screenDimensions) + guide.rg - mapPlace.xy;
      along = line.zw - line.xy;
      float far = max(length(along), 0.001), end = min(other.x, 0.5 * far), reach = other.x + (${BESIDE} * mapPlace.z) + ${PIXELS};
      along /= far;
      across = vec2(along.y, -along.x);
      vec2 at = line.xy + (clamp(dot(spot - line.xy, along), end, far - end) * along) + (other.y * across);
      on = vec2(dot(spot - at, across), dot(spot - at, along)) / reach;
      middle += at - spot;
      across *= reach;
      along *= reach;
      thin = other.x == 0.0;
    }

    ${what === "seen" ? "vec4 most = vec4(0.0);" : "vec4 lit = vec4(0.0); float seen = 0.0, sum = 1e-20;"}
    for ( int i = 0; i < 9; i++ ) {
      if ( (i == 4) || (thin && (i / 3 == 1)) ) continue;
      vec2 way = vec2(float(i / 3) - 1.0, float(i % 3) - 1.0), off = middle + (way.x * across) + (way.y * along);
      vec4 there = texture(uSampler, clamp(vTextureCoord + (off * inputSize.zw), inputClamp.xy, inputClamp.zw));
      ${what === "seen" ? "most = max(most, there);" : `vec2 at = vScreenCoord + (off / screenDimensions);
      float sees = hasVision ? texture(visionTexture, at).r : 1.0, below = ${what === "light" ? "1.0" : "under(at)"};
      there.rgb = ${what === "picture" ? "vec3(brightness(there.rgb))" : "there.rgb"} / max(below, 0.01);
      // Where the picture is very dark, its light is only a few steps strong, so that counts less.
      float counts = pow(sees * highest(there.rgb), 4.0) * min(10.0 * below, 1.0) * exp(1.4 * dot(way, on));
      lit += counts * there;
      sum += counts;
      seen = max(seen, sees);`}
    }
    ${what === "seen" ? "color = max(color, guide.a * most);" : `lit /= sum;
    lit.rgb *= ground(ivec2(vScreenCoord * vec2(textureSize(primaryTexture, 0))));
    color = mix(color, min(lit, vec4(1.0)), guide.a * min(1.0, 4.0 * seen));`}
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

    autoRender = false; // Only when something has changed: see render.

    /** Fills in the values of what is on it. Returns them as text, to tell whether anything has changed. */
    fill = null;

    #drawn = "";

    /** @inheritDoc */
    render(renderer) {
      const now = this.fill() + renderer.CONTEXT_UID; // A lost picture has to be drawn again too.
      if ( now !== this.#drawn ) {
        this.#drawn = now;
        this.renderDirty = canvas.masks.vision.renderDirty = true;
      }
      super.render(renderer);
    }
  };
}

/** The containers to correct, and what each is for: what is seen now, what was seen before, and the light. */
function targets() {
  const { background, coloration, illumination } = canvas.effects;
  return [
    { container: canvas.masks.vision, what: "seen", last: true },
    { container: canvas.visibility, what: "seen" },
    { container: illumination, what: "light" },
    { container: coloration, what: "tint" },
    { container: background?.lighting, what: "picture" }, // Foundry only draws this one when there is something in it.
    { container: background?.vision, what: "picture", sight: true },
    { container: background?.visionPreferred, what: "picture", sight: true }
  ].filter(({ container }) => container);
}

/**
 * How the sight of tokens changes the map's picture. They can see it in a colour of their own, and darkvision takes the
 * picture's colours out.
 * @param {PIXI.Container} container    Where Foundry draws the picture as tokens see it. The last one lies on top.
 * @returns {{saturation: number, colorTint: number[]}|null}    Null if nothing changes, or in another way: some of the special senses
 */
function sightChanges({ children }) {
  const shader = children.at(-1)?.shader;
  if ( shader?.constructor !== foundry.canvas.rendering.shaders.BackgroundVisionShader ) return null;
  const { saturation, colorTint, linkedToDarknessLevel } = shader.uniforms, share = linkedToDarknessLevel ? canvas.darknessLevel : 1;
  if ( !share || (!saturation && !colorTint.some(part => part !== 1)) ) return null;
  return { saturation: share * saturation, colorTint: Array.from(colorTint, part => 1 + (share * (part - 1))) };
}

/**
 * Make the filter for a container.
 * @param {object} use
 * @param {PIXI.Container} use.container
 * @param {"seen"|"light"|"tint"|"picture"} use.what    What to correct
 * @param {boolean} [use.last]         Is it for the vision mask, of which the light needs a copy?
 * @param {boolean} [use.sight]        Is it for the picture as tokens see it? Mostly nothing is changed there, and then it is off.
 * @param {object} from
 * @param {PIXI.RenderTexture} from.guideTexture
 * @param {PIXI.BaseTexture} from.wallTexture
 * @param {[number, number, number]} from.mapPlace    Where the map is on the screen: this changes with the view
 * @param {PIXI.RenderTexture} from.seen    What can be seen, before the tops of walls are added to it. The filter for the
 *   vision mask fills it in and those for the light read it: with the tops in it, a lamp next door would show on them.
 * @param {PIXI.Filter} [beside]    A filter that the container has already. All of them share one texture, as fine as the coarsest wants.
 */
function makeFilter({ container, what, last = false, sight = false }, { seen, ...from }, beside) {
  const filter = new PIXI.Filter(FILTER_VERTEX, filterFragment(what), {
    ...from, screenDimensions: [1, 1], visionTexture: seen, hasVision: false, primaryTexture: null, saturation: 0, colorTint: [1, 1, 1]
  });
  if ( sight ) Object.defineProperty(filter, "enabled", { get: () => !!sightChanges(container) });
  if ( beside ) {
    for ( const key of ["resolution", "multisample", "autoFit"] ) filter[key] = beside[key];
  }
  const copy = last ? new PIXI.Filter() : null;
  filter.apply = function(manager, input, output, clear) {
    Object.assign(this.uniforms, {
      screenDimensions: canvas.screenDimensions, hasVision: canvas.visibility.visible, primaryTexture: canvas.primary.renderTexture, ...(sight ? sightChanges(container) : {})
    });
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

/** The part of the guide with the raised walls of the map on it, and what else the filters go by: where the walls are. */
function wallsOnGuide(field, currentView) {
  const { sceneRect, size } = canvas.dimensions;
  const piece = followingPiece(field, placeOnSheet(field, [0, 0, sceneRect.width, 0, sceneRect.width, sceneRect.height, 0, sceneRect.height].map(value => value / size)));
  const geometry = new PIXI.Geometry().addAttribute("aVertexPosition", [0, 0, 1, 0, 1, 1, 0, 1], 2).addIndex([0, 1, 2, 0, 2, 3]);
  const shader = PIXI.Shader.from(GUIDE_VERTEX, GUIDE_FRAGMENT, {
    reliefHeights: field.heights, reliefNear: field.nearby, reliefFaces: field.faces, reliefLayers: field.layers, guideMap: [0, 0, 1, 1]
  });
  const mesh = new PIXI.Mesh(geometry, shader);
  mesh.state.blend = false;
  const wallTexture = PIXI.BaseTexture.fromBuffer(field.wallTable, field.wallTable.length / 8, 2, {
    format: PIXI.FORMATS.RGBA, type: PIXI.TYPES.FLOAT, scaleMode: PIXI.SCALE_MODES.NEAREST, alphaMode: PIXI.ALPHA_MODES.NPM, mipmap: PIXI.MIPMAP_MODES.OFF
  });
  const mapPlace = [0, 0, 1];
  const fill = () => {
    const view = currentView();
    const { a, tx, ty } = canvas.stage.worldTransform;
    const [left, top, width, height] = [(sceneRect.x * a) + tx, (sceneRect.y * a) + ty, sceneRect.width * a, sceneRect.height * a];
    const corners = [left, top, left + width, top, left + width, top + height, left, top + height];
    const values = shaderValues(piece, corners, view, [left, top, left + width, top + height]);
    Object.assign(shader.uniforms, values, { guideMap: [left, top, width, height] });
    Object.assign(mapPlace, [left, top, size * a]);
    return JSON.stringify(values);
  };
  return { mesh, fill, wallTexture, mapPlace };
}

/** Add the guide and the filters that go by it. Doors can be raised where no wall is. */
function start(walls, walled) {
  const { wallTexture = null, mapPlace = [0, 0, 1] } = walls ?? {};
  Guide ??= makeGuideClass();
  const guide = canvas.hidden.addChildAt(new Guide(), 0);
  if ( walls ) guide.addChild(walls.mesh);
  guide.fill = () => [walls, ...active.doors].map(part => part?.fill()).join();

  // If a later Foundry makes this picture in another way, there are no distances on it and the tops of walls would turn black.
  const works = guide.renderTexture.baseTexture.type === PIXI.TYPES.HALF_FLOAT;
  if ( !works && game.user.isGM ) ui.notifications.warn("GSPX.WallTopsHidden", { localize: true });

  const { width, height } = canvas.app.renderer.screen;
  const seen = PIXI.RenderTexture.create({ width, height, resolution: guide.renderTexture.resolution, scaleMode: PIXI.SCALE_MODES.LINEAR });
  const added = (works ? targets() : []).map(use => {
    const { container } = use, others = container.filters ?? [], filter = makeFilter(use, { guideTexture: guide.renderTexture, wallTexture, mapPlace, seen }, others[0]);
    container.filters = use.last ? [...others, filter] : [filter, ...others];
    const area = container.filterArea;
    container.filterArea ??= canvas.app.renderer.screen;
    return { container, filter, area };
  });
  canvas.masks.vision.renderDirty = true;
  return { walled, guide, wallTexture, seen, added, doors: [] };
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
  wallTexture?.destroy();
  seen.destroy(true);
  if ( canvas.masks?.vision ) canvas.masks.vision.renderDirty = true;
}
