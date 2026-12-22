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
  uniform sampler2D reliefHeights;     // the height of every spot
  uniform sampler2D reliefNear;        // the lowest and highest height around it
  uniform highp vec2 reliefSheet[3];   // where the picture is in those two, as for reliefArt
  uniform highp vec2 reliefScale;      // how much a height of 0 leans, and how much more a height of 1 does
  uniform highp vec2 reliefRange;      // the least and the most that anything in the picture leans
  uniform highp vec4 reliefCentre;     // the middle of the screen: on the screen, then inside the picture
  uniform highp vec4 reliefClip;       // the part of the screen it may be drawn on
  uniform bool reliefSkip;             // can reliefNear be used to skip the flat parts?
  uniform bool reliefGrounded;         // is there ground all around the sheet of heights?
  uniform bool reliefEndless;          // does it go on past its edges?
  in highp vec2 vPixel;
  in highp vec2 vPicture;

  bool within(highp vec2 at) {
    return all(greaterThanEqual(at, vec2(0.0))) && all(lessThanEqual(at, vec2(1.0)));
  }

  /** The same spot in the sheet of heights. */
  highp vec2 onSheet(highp vec2 at) {
    return reliefSheet[0] + (at.x * reliefSheet[1]) + (at.y * reliefSheet[2]);
  }

  /** The part of the picture that would be seen at this pixel if it had this lean. */
  highp vec2 partAt(highp float lean) {
    return reliefCentre.zw + ((vPicture - reliefCentre.zw) / (1.0 + lean));
  }

  /** How far above (or below) the line of sight that part really is. */
  highp float above(highp float lean) {
    highp vec2 at = onSheet(partAt(lean));
    highp float height = 0.0;
    if ( within(at) || reliefEndless ) height = textureLod(reliefHeights, at, 0.0).r;
    else if ( !reliefGrounded ) return -1.0;
    return clamp(reliefScale.x + (height * reliefScale.y), reliefRange.x, reliefRange.y) - lean + 0.00001;
  }

  /** The colour of the picture seen at this pixel. */
  vec4 relief() {
    highp vec2 artDx = dFdx(vUvs), artDy = dFdy(vUvs);
    if ( any(lessThan(vPixel, reliefClip.xy)) || any(greaterThan(vPixel, reliefClip.zw)) ) return vec4(0.0);
    highp float low = reliefRange.x, high = reliefRange.y;
    if ( reliefSkip ) {
      highp vec2 near = reliefScale.x + (textureLod(reliefNear, onSheet(vPicture), 0.0).rg * reliefScale.y);
      low = max(low, near.x);
      high = min(high, near.y);
    }

    // Go down from the top in steps of about two pixels until the line of sight has gone into the picture...
    highp float lean = high;
    if ( (high > low) && (above(high) < 0.0) ) {
      highp float clear = high;
      int steps = int(clamp(ceil(length(vPixel - reliefCentre.xy) * (high - low) * 0.5), 1.0, 64.0));
      for ( int i = 1; i <= steps; i++ ) {
        lean = mix(high, low, float(i) / float(steps));
        if ( above(lean) >= 0.0 ) {
          // ...then close in on where it went in.
          for ( int j = 0; j < 5; j++ ) {
            highp float middle = 0.5 * (clear + lean);
            if ( above(middle) >= 0.0 ) lean = middle;
            else clear = middle;
          }
          break;
        }
        clear = lean;
      }
    }

    highp vec2 at = partAt(lean);
    if ( reliefEndless ) at = 1.0 - abs(1.0 - mod(at, 2.0));
    else if ( !within(at) ) return vec4(0.0);
    return textureGrad(sampler, reliefArt[0] + (at.x * reliefArt[1]) + (at.y * reliefArt[2]), artDx, artDy);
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
  reliefSkip: false,
  reliefGrounded: false,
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
