/**
 * Draws a picture as if its parts had different heights.
 *
 * Moving a picture's corners would slide the whole of it across the ground. Instead, for each pixel of the screen, this
 * looks along the line of sight from the highest part of the picture down to the ground and shows the first part it
 * meets. The foot of a mountain stays where it is, the peak leans, and the peak hides what is behind it.
 */

/** How much darker a sheer side is than the picture. */
const SHADE = 0.3;

const SHARED = `
  uniform highp vec2 reliefArt[3];     // where the picture is in its texture: its top left corner, then its two sides
`;

export const VERTEX = `
  ${SHARED}
  uniform highp vec4 reliefQuad[4];    // the corners of the area to draw: on the screen, then inside the picture
  out highp vec2 vPixel;
  out highp vec2 vPicture;

  void _main(out vec2 vertexPosition, out vec2 textureCoord) {
    highp vec4 corner = reliefQuad[gl_VertexID];
    vertexPosition = vPixel = corner.xy;
    vPicture = corner.zw;
    textureCoord = reliefArt[0] + (corner.z * reliefArt[1]) + (corner.w * reliefArt[2]);
  }
`;

export const FRAGMENT = `
  ${SHARED}
  uniform highp sampler2D reliefHeights;   // the height of every spot, or what mapHeights in heights.mjs describes
  uniform highp sampler2D reliefNear;      // the lowest and highest height around it
  uniform highp vec2 reliefSheet[3];   // where the picture is in those two, as for reliefArt
  uniform highp vec2 reliefScale;      // how much a height of 0 leans, and how much more a height of 1 does
  uniform highp vec2 reliefRange;      // the least and the most that anything in the picture leans
  uniform highp vec4 reliefCentre;     // the middle of the screen: on the screen, then inside the picture
  uniform highp vec4 reliefClip;       // the part of the screen it may be drawn on
  uniform highp vec2 reliefSides;      // for sheer sides, in cells of the sheet: how wide a pixel is, and BEHIND in view.mjs
  uniform bool reliefSkip;             // can reliefNear be used to skip the flat parts?
  uniform bool reliefEndless;          // does the picture go on past its edges?
  in highp vec2 vPixel;
  in highp vec2 vPicture;

  bool within(highp vec2 at) {
    return all(greaterThanEqual(at, vec2(0.0))) && all(lessThanEqual(at, vec2(1.0)));
  }

  /** The same spot in the sheet of heights. */
  highp vec2 onSheet(highp vec2 at) {
    return reliefSheet[0] + (at.x * reliefSheet[1]) + (at.y * reliefSheet[2]);
  }

  /** The spot of the picture that would be seen at this place if it had this lean. */
  highp vec2 spotAt(highp vec2 place, highp float lean) {
    return reliefCentre.zw + ((place - reliefCentre.zw) / (1.0 + lean));
  }

  /** What the sheet says about a spot. Past its edges there is flat ground, far from any side. */
  highp vec3 cellAt(highp vec2 at) {
    at = onSheet(at);
    return within(at) ? textureLod(reliefHeights, at, 0.0).rgb : vec3(0.0, 0.0, -3.0);
  }

  /**
   * How far above the line of sight that spot really is, how far above it the inside and the outside of the nearest sheer
   * side are, and how many cells deep inside that side it is (below 0 is outside).
   */
  highp vec4 above(highp vec2 place, highp float lean) {
    highp vec3 cell = cellAt(spotAt(place, lean));
    cell.rg = clamp(reliefScale.x + (cell.rg * reliefScale.y), reliefRange.x, reliefRange.y) - lean + 0.00001;
    return vec4(cell.b < 0.0 ? cell.g : cell.r, cell);
  }

  /** A spot this many cells further in from the nearest sheer side. */
  highp vec2 deeper(highp vec2 at, highp float cells) {
    highp vec2 size = vec2(textureSize(reliefHeights, 0));
    highp vec2 cell = 1.0 / vec2(length(reliefSheet[1] * size), length(reliefSheet[2] * size));
    highp vec2 x = vec2(0.5 * cell.x, 0.0), y = vec2(0.0, 0.5 * cell.y);
    highp vec2 way = vec2(cellAt(at + x).b - cellAt(at - x).b, cellAt(at + y).b - cellAt(at - y).b);
    return at + (cells * cell * (way / max(0.1, length(way))));
  }

  /**
   * The spot of the picture that is seen at this place, and how much of a sheer side that is (0 to 1). Edge says whether
   * the edge of something runs through the pixel there.
   */
  highp vec3 look(highp vec2 place, out bool edge) {
    highp float low = reliefRange.x, high = reliefRange.y;
    if ( reliefSkip ) {
      highp vec2 near = reliefScale.x + (textureLod(reliefNear, onSheet(place), 0.0).rg * reliefScale.y);
      low = max(low, near.x);
      high = min(high, near.y);
    }
    edge = false;
    if ( high <= low ) return vec3(spotAt(place, high), 0.0);

    // Follow the line of sight down from the top until it has gone into the picture. A lean of 1 is this many pixels here.
    highp float away = max(1.0, length(vPixel - reliefCentre.xy)), longest = max(2.0 / away, (high - low) / 64.0);
    highp float lean = high, clear = high, narrow = 0.7 * reliefSides.x, gap = narrow;
    highp vec4 met = above(place, lean);
    for ( int i = 0; (i < 200) && (met.x * away < -0.05); i++ ) {
      edge = edge || ((gap < narrow) && (abs(met.w) > gap));
      // Go no further at a time than to the height of what is underneath, or of what is beyond the nearest sheer side. If
      // that is higher already, go no further than up to it.
      highp float beyond = (narrow == 0.0) ? met.x : (met.w < 0.0) ? met.y : met.z, next = min(longest, -met.x);
      gap = (beyond < 0.0) ? narrow : abs(met.w);
      next = min(next, (beyond < 0.0) ? -beyond : max(longest / 8.0, (gap * (1.0 + lean) * (1.0 + lean)) / (reliefSides.x * away)));
      clear = lean;
      lean = max(low, lean - next - 0.00001);
      met = above(place, lean);
    }
    // If it went into a side or a slope, close in on where.
    for ( int i = 0; (i < 5) && (met.x * away > 0.05); i++ ) {
      highp float middle = 0.5 * (clear + lean);
      highp vec4 there = above(place, middle);
      if ( there.x < 0.0 ) clear = middle;
      else { lean = middle; met = there; }
    }

    // On a sheer side the top is well above the line of sight. An edge runs through the pixel if this is right at the top or
    // the foot of a side, or if the line of sight came past one through a narrow gap.
    highp float side = clamp((met.x * away) - 0.25, 0.0, 1.0);
    edge = edge || ((gap < narrow) && (abs(met.w) > gap));
    edge = edge || ((side < 1.0) ? (abs(met.w) < narrow) : (-min(met.y, met.z) * away < 0.7));

    // Right at the outline the picture is half of what lies in front of the side, so take the colour from just behind it.
    highp vec2 at = spotAt(place, lean);
    highp float solid = met.y < met.z ? -1.0 : 1.0, depth = solid * met.w;
    highp float behind = reliefSides.y * min(1.0, abs(met.y - met.z) * away);
    if ( (depth >= 0.0) && (depth < behind) ) at = deeper(at, solid * (behind - depth));
    return vec3(at, side);
  }

  /** The colour of what look() found. Light comes from above, so a side is darker. */
  vec4 colourOf(highp vec3 seen, highp vec2 artDx, highp vec2 artDy) {
    highp vec2 at = seen.xy;
    if ( reliefEndless ) at = 1.0 - abs(1.0 - mod(at, 2.0));
    else if ( !within(at) ) return vec4(0.0);
    vec4 colour = textureGrad(sampler, reliefArt[0] + (at.x * reliefArt[1]) + (at.y * reliefArt[2]), artDx, artDy);
    return vec4(colour.rgb * (1.0 - (${SHADE} * seen.z)), colour.a);
  }

  /** The colour of the picture seen at this pixel. */
  vec4 relief() {
    highp vec2 artDx = dFdx(vUvs), artDy = dFdy(vUvs), dx = dFdx(vPicture), dy = dFdy(vPicture);
    if ( any(lessThan(vPixel, reliefClip.xy)) || any(greaterThan(vPixel, reliefClip.zw)) ) return vec4(0.0);
    bool edge;
    vec4 colour = colourOf(look(vPicture, edge), artDx, artDy);
    if ( edge ) {
      // Smooth the edge: mix what is seen from four places in the pixel.
      colour = vec4(0.0);
      highp vec2 off = vec2(0.125, 0.375);
      for ( int i = 0; i < 4; i++ ) {
        colour += 0.25 * colourOf(look(vPicture + (off.x * dx) + (off.y * dy), edge), artDx, artDy);
        off = vec2(-off.y, off.x);
      }
    }
    return colour;
  }
`;

/** The values above, filled in just before a picture is drawn. */
const UNIFORMS = {
  reliefHeights: null,
  reliefNear: null,
  reliefArt: [0, 0, 1, 0, 0, 1],
  reliefSheet: [0, 0, 1, 0, 0, 1],
  reliefQuad: Array(16).fill(0),
  reliefScale: [0, 0],
  reliefRange: [0, 0],
  reliefCentre: [0, 0, 0, 0],
  reliefClip: [0, 0, 0, 0],
  reliefSides: [0, 0],
  reliefSkip: false,
  reliefEndless: false
};

/**
 * Make the shader for tiles and scene backgrounds, along with the one for their depth (which hides light and weather).
 * Both are subclasses of the ones Foundry draws tiles with and only replace how the picture is looked up, so tint,
 * transparency, roof fading, and hiding light and weather keep working.
 * @param {(mesh: PrimarySpriteMesh, uniforms: object) => void} place    Fills in the values above for a picture
 * @returns {typeof foundry.canvas.rendering.shaders.PrimaryBaseSamplerShader}
 */
export function makeReliefShader(place) {
  const { DepthSamplerShader, PrimaryBaseSamplerShader } = foundry.canvas.rendering.shaders;

  class ReliefDepthShader extends DepthSamplerShader {
    static classPluginName = null; // Drawn one at a time, not in Foundry's batches.
    static defaultUniforms = { ...super.defaultUniforms, ...UNIFORMS };
    static _vertexShader = VERTEX;
    static _fragmentShader = `${FRAGMENT} float _main() { return relief().a; }`;

    /** @inheritDoc */
    _preRender(mesh, renderer) {
      super._preRender(mesh, renderer);
      place(mesh, this.uniforms);
    }
  }

  return class ReliefShader extends PrimaryBaseSamplerShader {
    static classPluginName = null;
    static depthShaderClass = ReliefDepthShader;
    static defaultUniforms = { ...super.defaultUniforms, ...UNIFORMS };
    static _vertexShader = VERTEX;
    static _fragmentShader = `${FRAGMENT} vec4 _main() { return relief() * tintAlpha; }`;

    /** @inheritDoc */
    _preRender(mesh, renderer) {
      super._preRender(mesh, renderer);
      place(mesh, this.uniforms);
    }
  };
}
