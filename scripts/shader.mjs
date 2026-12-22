/**
 * Draws a picture as if its parts had different heights.
 *
 * Moving a picture's corners would slide the whole of it across the ground. Instead, for each pixel of the screen, this
 * looks along the line of sight from the highest part of the picture down to the ground and shows the first part it
 * meets. The foot of a mountain stays where it is, the peak leans, and the peak hides what is behind it.
 */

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
  uniform highp float reliefPixel;     // how wide a pixel is in cells of the sheet, or 0 if that has no sheer sides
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

  /**
   * How far above the line of sight that spot really is, how far above it the nearest sheer side reaches, and how many
   * cells away that side is (below 0 is outside it).
   */
  highp vec3 above(highp vec2 place, highp float lean) {
    highp vec2 at = onSheet(spotAt(place, lean));
    highp vec3 cell = within(at) ? textureLod(reliefHeights, at, 0.0).rgb : vec3(0.0);
    cell.rg = clamp(reliefScale.x + (cell.rg * reliefScale.y), reliefRange.x, reliefRange.y) - lean + 0.00001;
    return vec3(cell.b < 0.0 ? cell.g : cell.r, cell.rb);
  }

  /** The spot of the picture that is seen at this place, and whether the edge of something runs through the pixel there. */
  highp vec2 look(highp vec2 place, out bool edge) {
    highp float low = reliefRange.x, high = reliefRange.y;
    if ( reliefSkip ) {
      highp vec2 near = reliefScale.x + (textureLod(reliefNear, onSheet(place), 0.0).rg * reliefScale.y);
      low = max(low, near.x);
      high = min(high, near.y);
    }
    edge = false;
    if ( high <= low ) return spotAt(place, high);

    // Go down from the top in steps of about two pixels until the line of sight has gone into the picture...
    highp float away = length(vPixel - reliefCentre.xy), pixels = away * (high - low);
    int steps = int(clamp(ceil(pixels * 0.5), 1.0, 64.0));
    highp float beside = ((pixels / float(steps)) + 0.7) * reliefPixel;
    highp float lean = high, clear = high;
    highp vec3 met = above(place, lean);
    bool passing = false;
    for ( int i = 1; (i <= steps) && (met.x < 0.0); i++ ) {
      edge = edge || passing;
      passing = (met.y > 0.0) && (met.z > -beside);
      clear = lean;
      lean = mix(high, low, float(i) / float(steps));
      met = above(place, lean);
    }
    // ...then close in on where it went in.
    for ( int i = 0; (i < 5) && (clear > lean); i++ ) {
      highp float middle = 0.5 * (clear + lean);
      highp vec3 there = above(place, middle);
      if ( there.x < 0.0 ) clear = middle;
      else { lean = middle; met = there; }
    }

    // Did it only just pass something, or land on its very edge? On the side of something there is nothing to smooth.
    if ( met.x * away < 1.0 ) edge = edge || passing || (abs(met.z) < 0.7 * reliefPixel);
    return spotAt(place, lean);
  }

  /** The colour of a spot of the picture. */
  vec4 colourOf(highp vec2 at, highp vec2 artDx, highp vec2 artDy) {
    if ( reliefEndless ) at = 1.0 - abs(1.0 - mod(at, 2.0));
    else if ( !within(at) ) return vec4(0.0);
    return textureGrad(sampler, reliefArt[0] + (at.x * reliefArt[1]) + (at.y * reliefArt[2]), artDx, artDy);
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
  reliefPixel: 0,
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
