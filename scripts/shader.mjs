/**
 * Draws a picture as if its parts had different heights.
 *
 * Moving a picture's corners would slide the whole of it across the ground. Instead, for each pixel of the screen, this
 * looks along the line of sight from the highest part of the picture down to the ground and shows the first part it
 * meets. The foot of a mountain stays where it is, the peak leans, and the peak hides what is behind it.
 */

/** How much darker than the picture a sheer side is at its top and at its foot. */
const SHADE = Object.freeze({ top: 0.2, foot: 0.5 });

/** How much of that depends on which way the side faces: light comes from the top left. */
const TURN = 0.4;

/** A number as GLSL wants it, with a point. */
const glsl = value => value.toFixed(3);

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

/**
 * Reads a sheet of heights, and follows a line of sight down to what it says. There are two sheets: the picture's own, and
 * for a picture that has heights of its own the map's as well, because what is higher there can hide it.
 * @param {string} name    What the values of the sheet are called
 * @param {string} [of]    What the names of its functions end in
 */
const sheet = (name, of = "") => `
  uniform highp sampler2D ${name}Heights;   // the height of every spot, or what mapHeights in heights.mjs describes
  uniform highp sampler2D ${name}Near;      // the lowest and highest height around it
  uniform highp sampler2D ${name}Layers;    // the areas at places where several sides meet, from mapHeights
  uniform highp sampler2D ${name}Faces;     // for each cell which way its side faces, and the number of its place in there
  uniform highp vec2 ${name}Sheet[3];   // where the picture is in those two, as for reliefArt
  uniform highp vec2 ${name}Scale;      // how much a height of 0 leans, and how much more a height of 1 does
  uniform highp vec2 ${name}Range;      // the least and the most that anything on the sheet leans
  uniform highp vec2 ${name}Sides;      // for sheer sides, in cells of the sheet: how wide a pixel is, and BEHIND in view.mjs
  uniform bool ${name}Skip;             // can ${name}Near be used to skip the flat parts?

  /** The same spot in the sheet of heights. */
  highp vec2 onSheet${of}(highp vec2 at) {
    return ${name}Sheet[0] + (at.x * ${name}Sheet[1]) + (at.y * ${name}Sheet[2]);
  }

  /** The number of the place between the four cells around a spot of the sheet, if the areas are told apart there, or -1. */
  int placeAt${of}(highp vec2 at, out highp vec2 between) {
    ivec2 last = textureSize(${name}Heights, 0) - 2;
    highp vec2 spot = (at * vec2(last + 2)) - 0.5, first = clamp(floor(spot), vec2(0.0), vec2(last));
    between = clamp(spot - first, 0.0, 1.0);
    ivec2 number = ivec2((255.0 * texelFetch(${name}Faces, ivec2(first), 0).ba) + 0.5);
    return number.x + (256 * number.y) - 1;
  }

  /** The height of one of the areas at such a place, from the top one down, and how many cells deep inside its outline it is. */
  highp vec2 layerAt${of}(int place, int layer, highp vec2 between) {
    highp vec2 at = vec2(2 * (place % 256), (8 * (place / 256)) + (2 * layer)) + 0.5 + between;
    return textureLod(${name}Layers, at / vec2(textureSize(${name}Layers, 0)), 0.0).rg;
  }

  /**
   * The same as cellAt, for a place between four cells where the sides of several areas meet. The first area that has the spot
   * inside its outline is what is there, and the nearest side is its own or that of an area above it.
   */
  highp vec3 layersAt${of}(highp vec2 at, highp vec3 cell) {
    highp vec2 between;
    int place = placeAt${of}(at, between);
    if ( place < 0 ) return cell;
    highp vec3 above = vec3(0.0, 0.0, -3.0), own = vec3(0.0, 0.0, -1.0);
    for ( int i = 0; i < 4; i++ ) {
      highp vec2 layer = layerAt${of}(place, i, between);
      if ( layer.g < 0.0 ) {
        if ( (own.b < 0.0) && (layer.g > above.b) ) above.rb = layer;
      }
      else if ( own.b < 0.0 ) own = layer.rrg;
      else {
        own.g = layer.r;
        break;
      }
    }
    return (own.b <= -above.b) ? own : vec3(above.r, own.r, above.b);
  }

  /**
   * What the sheet says about a spot: the height inside the nearest sheer side, the height outside it, and how many cells deep
   * inside it the spot is. Past the sheet's edges there is flat ground, far from any side.
   */
  highp vec3 cellAt${of}(highp vec2 at) {
    at = onSheet${of}(at);
    if ( !within(at) ) return vec3(0.0, 0.0, -3.0);
    highp vec4 cell = textureLod(${name}Heights, at, 0.0);
    return (cell.a < 0.0) ? layersAt${of}(at, cell.rgb) : cell.rgb;
  }

  /**
   * How far above the line of sight that spot really is, how far above it the inside and the outside of the nearest sheer
   * side are, and how many cells deep inside that side it is (below 0 is outside).
   */
  highp vec4 above${of}(highp vec2 place, highp float lean) {
    highp vec3 cell = cellAt${of}(spotAt(place, lean));
    cell.rg = clamp(${name}Scale.x + (cell.rg * ${name}Scale.y), ${name}Range.x, ${name}Range.y) - lean + 0.00001;
    return vec4(cell.b < 0.0 ? cell.g : cell.r, cell);
  }

  /** The least and the most that anything seen at this place leans. */
  highp vec2 leansAt${of}(highp vec2 place) {
    if ( !${name}Skip ) return ${name}Range;
    highp vec2 near = ${name}Scale.x + (textureLod(${name}Near, onSheet${of}(place), 0.0).rg * ${name}Scale.y);
    return vec2(max(${name}Range.x, near.x), min(${name}Range.y, near.y));
  }

  /**
   * Follow the line of sight down from the second of these leans until it has gone into something, or to the first one. This
   * gives the lean there, what above() says there and just before it, and how close by the last sheer side it came.
   */
  void follow${of}(
    highp vec2 place, highp vec2 leans, out highp float lean, out highp vec4 met, out highp vec4 before, out highp float gap, inout bool edge
  ) {
    highp float away = pixelsPerLean(), longest = max(2.0 / away, (leans.y - leans.x) / 64.0), narrow = 0.7 * ${name}Sides.x;
    highp float clear = leans.y;
    lean = leans.y;
    gap = narrow;
    met = before = above${of}(place, lean);
    for ( int i = 0; (i < 200) && (met.x * away < -0.05) && (lean > leans.x); i++ ) {
      edge = edge || ((gap < narrow) && (abs(met.w) > gap));
      // Go no further at a time than to the height of what is underneath, or of what is beyond the nearest sheer side. If
      // that is higher already, go no further than up to it.
      highp float beyond = (narrow == 0.0) ? met.x : (met.w < 0.0) ? met.y : met.z, next = min(longest, -met.x);
      gap = (beyond < 0.0) ? narrow : abs(met.w);
      highp float least = max(longest / 8.0, (lean - leans.x) / float(200 - i)); // Far enough to get to the ground, right along a side too.
      next = min(next, (beyond < 0.0) ? -beyond : max(least, (gap * (1.0 + lean) * (1.0 + lean)) / (${name}Sides.x * away)));
      clear = lean;
      before = met;
      lean = max(leans.x, lean - next - 0.00001);
      met = above${of}(place, lean);
    }
    // If it went into a side or a slope, close in on where.
    for ( int i = 0; (i < 5) && (met.x * away > 0.05); i++ ) {
      highp float middle = 0.5 * (clear + lean);
      highp vec4 there = above${of}(place, middle);
      if ( there.x < 0.0 ) { clear = middle; before = there; }
      else { lean = middle; met = there; }
    }
  }
`;

/** Finds what is seen at a pixel: look(), and whether the map hides it: behindGround(). */
export const LOOK = `
  uniform highp vec4 reliefCentre;     // the middle of the screen: on the screen, then inside the picture
  uniform highp vec4 reliefClip;       // the part of the screen it may be drawn on
  uniform highp float groundMargin;    // how much more than the picture something on the map has to lean to hide it
  uniform highp vec2 reliefSun;        // the way that light goes, across and down the sheet: to the bottom right of the screen
  uniform bool reliefEndless;          // does the picture go on past its edges?
  in highp vec2 vPixel;
  in highp vec2 vPicture;

  bool within(highp vec2 at) {
    return all(greaterThanEqual(at, vec2(0.0))) && all(lessThanEqual(at, vec2(1.0)));
  }

  /** The spot of the picture that would be seen at this place if it had this lean. */
  highp vec2 spotAt(highp vec2 place, highp float lean) {
    return reliefCentre.zw + ((place - reliefCentre.zw) / (1.0 + lean));
  }

  /** How many pixels something with a lean of 1 is from its true place here. */
  highp float pixelsPerLean() {
    return max(1.0, length(vPixel - reliefCentre.xy));
  }

  ${sheet("relief")}
  ${sheet("ground", "Ground")}

  /** Changes cells of the sheet, across and down the map, into a distance in the picture. */
  highp mat2 inPicture() {
    highp vec2 cell = 1.0 / vec2(textureSize(reliefHeights, 0));
    return inverse(mat2(reliefSheet[1], reliefSheet[2])) * mat2(cell.x, 0.0, 0.0, cell.y);
  }

  /**
   * The sheer side near a spot: the way into the thing that it belongs to, across and down the map, and how many cells deep in
   * that the spot is. The way has a length of 1 and turns evenly along a curve. Without a side it is 0 and the depth -3.
   */
  highp vec3 sideAt(highp vec2 at) {
    highp vec2 way = (textureLod(reliefFaces, onSheet(at), 0.0).rg * (255.0 / 127.0)) - (128.0 / 127.0);
    highp float size = length(way);
    return (size < 0.2) ? vec3(0.0, 0.0, -3.0) : vec3(way / size, (size - 0.5) * 6.0);
  }

  /**
   * What the cell at a spot says about sight and light, its fourth value, and how high the thing is that it says this about.
   * That is the higher one of the two at a side, up to BESIDE from it: see mapHeights.
   */
  highp vec2 sightOf(highp vec2 at) {
    highp vec4 cell = texelFetch(reliefHeights, ivec2(clamp(onSheet(at), 0.0, 0.99999) * vec2(textureSize(reliefHeights, 0))), 0);
    highp float value = abs(cell.a); // At places with layers it is below 0, and never 0: see sheetForCard in heights.mjs.
    return vec2((value < 0.0015) ? 0.0 : value, (abs(cell.b) < 1.55) ? max(cell.r, cell.g) : (cell.b < 0.0) ? cell.g : cell.r);
  }

  /** What the sheet says about sight and light at a spot of the map. It is 0 for all that isn't raised. */
  highp float sightAt(highp vec2 at) {
    highp vec3 cell = cellAt(at);
    highp float height = (cell.b < 0.0) ? cell.g : cell.r;
    if ( height <= 0.0 ) return 0.0;
    highp vec2 here = sightOf(at);
    if ( here.y < 1.01 * height ) return here.x;
    // Beside something higher the cells are about that. A little further away from it they are about what is seen here. If that
    // is too narrow for this, it goes by the ground right under it, like all that isn't a wall.
    highp vec3 side = sideAt(at);
    highp vec2 next = sightOf(at + (inPicture() * (sign(side.z) * (2.3 - abs(side.z)) * side.xy)));
    return (abs(next.y - height) < 0.01 * height) ? next.x : min(here.x, 0.999);
  }

  /**
   * The same for the spot of an outline where a line of sight went into a side. Right beside something higher, such as the wall
   * that a step ends at, the sheet knows only the side of that. Then this goes a little along the step, to where that is known.
   */
  highp vec3 sideMet(inout highp vec2 outline) {
    highp vec3 side = sideAt(outline);
    highp vec2 between, into = vec2(0.0);
    int place = placeAt(onSheet(outline), between);
    if ( (abs(side.z) < 0.03) || (place < 0) ) return side;
    highp float nearest = 1.0;
    for ( int i = 0; i < 4; i++ ) {
      highp float away = abs(layerAt(place, i, between).g);
      if ( away >= nearest ) continue;
      nearest = away;
      into.x = layerAt(place, i, vec2(1.0, between.y)).g - layerAt(place, i, vec2(0.0, between.y)).g;
      into.y = layerAt(place, i, vec2(between.x, 1.0)).g - layerAt(place, i, vec2(between.x, 0.0)).g;
    }
    highp vec2 along = vec2(-into.y, into.x) / max(0.01, length(into));
    highp float towards = dot(along, side.xy);
    if ( abs(towards) < 0.1 ) return side; // It is the one that is known.
    highp mat2 cells = inPicture();
    highp vec2 there = outline - (cells * (4.0 * sign(towards) * along));
    highp vec3 own = sideAt(there);
    if ( own.z < -1.0 ) return side;
    outline = there - (cells * (own.z * own.xy));
    return own;
  }

  /** What is seen at a pixel. */
  struct Seen {
    highp vec2 at;        // the spot of the picture
    highp float side;     // how much of a sheer side it is, 0 to 1
    highp vec2 outline;   // for a side: the spot of the outline where it is met,
    highp vec2 into;      // the way into the thing that it belongs to from there, as from sideAt(),
    highp float light;    // and how much light it gets
    highp float lean;     // how much it leans there
  };

  /** Look at this place. Edge says whether the edge of something runs through the pixel there. */
  Seen look(highp vec2 place, out bool edge) {
    highp vec2 leans = leansAt(place);
    edge = false;
    if ( leans.y <= leans.x ) return Seen(spotAt(place, leans.y), 0.0, vec2(0.0), vec2(0.0), 1.0, leans.y);
    highp float away = pixelsPerLean(), narrow = 0.7 * reliefSides.x, lean, gap;
    highp vec4 met, before;
    follow(place, leans, lean, met, before, gap, edge);

    // It went into a sheer side, and not into a steep slope, if an outline was crossed there with its foot below the line of
    // sight. The top is above that then.
    bool sheer = (narrow > 0.0) && (abs(met.w) < 0.5) && (before.x < 0.0);
    Seen seen = Seen(spotAt(place, lean), 0.0, vec2(0.0), vec2(0.0), 1.0, lean + min(met.x, 0.0));
    seen.outline = seen.at;
    highp float across = 0.0, drop = max(met.y, met.z) - met.x, off = (1.5 * reliefSides.y) - abs(met.w);
    if ( sheer || ((drop > 0.0) && (off > 0.0)) ) {
      // How many pixels a lean of 1 is straight across the side, from how much deeper the next cell along the line of sight is.
      // A side that is almost in line with the middle of the screen is thinner than a pixel there, however high it is. Past
      // a corner the next cell can be as near to the other side of that, so the way in counts too.
      highp vec2 outward = (onSheet(place) - onSheet(reliefCentre.zw)) * vec2(textureSize(reliefHeights, 0));
      highp float cells = max(1.0, length(outward));
      seen.into = sheer ? sideMet(seen.outline).xy : sideAt(seen.at).xy;
      highp float deeper = abs(cellAt(seen.at + ((place - reliefCentre.zw) / cells)).b - met.w) * cells;
      across = max(deeper, abs(dot(seen.into, outward))) / reliefSides.x;
      if ( sheer ) seen.side = clamp((met.x * across) - 0.25, 0.0, 1.0);
      // The picture may still show the line drawn around the thing right at its foot, because outlines can be a little off. So
      // less than 0.03 squares from the foot of a side that is seen, the floor is that of up to 0.045 squares away.
      if ( drop > 0.0 ) seen.at -= inPicture() * (1.5 * max(0.0, off) * clamp((drop * across) - 0.25, 0.0, 1.0) * seen.into);
    }

    // An edge runs through the pixel if this is right at the top or the foot of a side, or if the line of sight came past one
    // through a narrow gap.
    edge = edge || ((gap < narrow) && (abs(met.w) > gap));
    edge = edge || ((seen.side < 1.0) ? (abs(met.w) < narrow) : (-before.x * across < 0.7));

    if ( seen.side > 0.0 ) {
      // How high up the side this is. The height of its foot is that of the floor along a square of it, because beside stairs
      // the light would jump at every step.
      highp mat2 cells = inPicture();
      highp float foot = 0.0, count = 0.001;
      for ( int i = -2; i <= 2; i++ ) {
        highp vec2 beside = (10.0 * reliefSides.y * float(i) * vec2(-seen.into.y, seen.into.x)) - seen.into;
        highp float there = above(place + ((1.0 + lean) * (cells * beside)), lean).x;
        if ( there > 0.5 * (met.x + before.x) ) continue; // That is no floor, but more of the wall.
        foot += there;
        count += 1.0;
      }
      foot = (count > 0.5) ? foot / count : before.x;
      highp float facing = dot(seen.into, reliefSun), up = clamp(-foot / max(0.00001, met.x - foot), 0.0, 1.0);
      seen.light = 1.0 - (mix(${glsl(SHADE.foot)}, ${glsl(SHADE.top)}, up) * (1.0 - (${glsl(TURN)} * facing)));
    }
    return seen;
  }

  /**
   * Does something on the map hide what is seen at this place, because the line of sight meets it first? Edge is set if the
   * edge of that runs through the pixel.
   */
  bool behindGround(highp vec2 place, highp float lean, inout bool edge) {
    lean += groundMargin;
    if ( groundRange.y <= lean ) return false;
    highp float narrow = 0.7 * groundSides.x;
    highp vec4 here = aboveGround(place, lean);
    edge = edge || ((abs(here.w) < narrow) && (max(here.y, here.z) > 0.0));
    // If the map is higher right where the picture is, that went into something with sheer sides. On a slope, or if it is a
    // hole itself, it lies on top of the map there, and only what stands up from that can hide it.
    bool lies = (here.x > 0.0) && ((here.w < 0.0) || (reliefScale.y < 0.0));
    if ( lies ) lean += here.x + groundMargin;
    else if ( here.x > 0.0 ) return true;
    highp float most = leansAtGround(place).y;
    if ( most <= lean ) return false;
    highp float found, gap;
    highp vec4 met, before;
    followGround(place, vec2(lean, most), found, met, before, gap, edge);
    if ( lies && (met.w < 0.0) ) return false;
    edge = edge || ((gap < narrow) && (abs(met.w) > gap)) || ((abs(met.w) < narrow) && (met.x * pixelsPerLean() < 1.25));
    return (found + met.x - lean) * pixelsPerLean() > 0.25; // Where it only touches a slope, there is nothing in front of it.
  }
`;

export const FRAGMENT = `
  ${SHARED}
  ${LOOK}
  uniform sampler2D reliefPaint;       // the colour of the sheer sides, for each spot of the picture, from PAINT

  /** The colour of the picture at a spot. */
  vec4 artAt(highp vec2 at, highp vec2 artDx, highp vec2 artDy) {
    if ( reliefEndless ) at = 1.0 - abs(1.0 - mod(at, 2.0));
    else if ( !within(at) ) return vec4(0.0);
    return textureGrad(sampler, reliefArt[0] + (at.x * reliefArt[1]) + (at.y * reliefArt[2]), artDx, artDy);
  }

  /** The colour of what look() found. */
  vec4 colourOf(Seen seen, highp vec2 artDx, highp vec2 artDy) {
    vec4 colour = artAt(seen.at, artDx, artDy);
    if ( (colour.a > 0.0) && (colour.a < 1.0) && (seen.side < 1.0) && (reliefScale.y > 0.0) ) {
      // The picture of a block is half see-through right at its outline, but its top is as solid there as just behind that.
      highp vec3 rim = sideAt(seen.at);
      highp vec2 behind = seen.at + (inPicture() * (reliefSides.y * rim.xy));
      if ( (rim.z > 0.0) && (rim.z < reliefSides.y) ) colour *= max(1.0, artAt(behind, artDx, artDy).a / colour.a);
    }
    if ( seen.side <= 0.0 ) return colour;
    vec4 paint = textureLod(reliefPaint, seen.outline + (inPicture() * (0.5 * seen.into)), 0.0);
    return mix(colour, vec4(seen.light * paint.rgb, paint.a) / max(paint.a, 0.9), seen.side);
  }

  /** The colour of what is seen at this place, which is nothing if the map hides it. */
  vec4 shownAt(highp vec2 place, highp vec2 artDx, highp vec2 artDy, out bool edge) {
    Seen seen = look(place, edge);
    vec4 colour = colourOf(seen, artDx, artDy);
    return ((colour.a > 0.0) && behindGround(place, seen.lean, edge)) ? vec4(0.0) : colour;
  }

  /** The colour of the picture seen at this pixel. */
  vec4 relief() {
    highp vec2 artDx = dFdx(vUvs), artDy = dFdy(vUvs), dx = dFdx(vPicture), dy = dFdy(vPicture);
    if ( any(lessThan(vPixel, reliefClip.xy)) || any(greaterThan(vPixel, reliefClip.zw)) ) return vec4(0.0);
    bool edge;
    vec4 colour = shownAt(vPicture, artDx, artDy, edge);
    if ( edge ) {
      // Smooth the edge: mix what is seen from four places in the pixel.
      colour = vec4(0.0);
      highp vec2 off = vec2(0.125, 0.375);
      for ( int i = 0; i < 4; i++ ) {
        colour += 0.25 * shownAt(vPicture + (off.x * dx) + (off.y * dy), artDx, artDy, edge);
        off = vec2(-off.y, off.x);
      }
    }
    return colour;
  }
`;

/**
 * Works out the colour of the sheer sides, once for each picture, in two steps. The result has the size of the picture in
 * cells of the sheet, and for each cell near an outline the colour of the side there: that of the thing that it belongs to.
 *
 * 1. Of 45 spots just behind the outline, take the colour that most of them have, starting from the bright ones. So a crack, a
 *    grid line or the dark line drawn around the thing make no difference.
 * 2. Even that out along the outline with colours like it, so that it changes slowly, but not from a wall to its window.
 */
export const PAINT_VERTEX = `
  out highp vec2 vPixel;
  out highp vec2 vPicture;
  void main() {
    vPixel = vPicture = vec2(gl_VertexID % 2, gl_VertexID / 2);
    gl_Position = vec4((2.0 * vPicture) - 1.0, 0.0, 1.0);
  }`;

const paint = main => `
  ${SHARED}
  ${LOOK}
  uniform sampler2D sampler;           // the picture, and in the second step the result of the first
  out vec4 paint;

  /** How much two colours are alike, 0 to 1. */
  float alike(vec3 one, vec3 other, float strict) {
    vec3 off = (one - other) / (0.05 + dot(one, vec3(0.3333)));
    return exp(-strict * dot(off, off));
  }

  /** The height of a spot. */
  highp float heightAt(highp vec2 at) {
    highp vec3 cell = cellAt(at);
    return (cell.b < 0.0) ? cell.g : cell.r;
  }

  /** The colour of the picture around a spot, and how solid it is there. A single pixel would show the grain of the picture. */
  vec4 patchAt(highp vec2 at) {
    highp mat2 wide = 1.5 * reliefSides.y * mat2(reliefArt[1], reliefArt[2]) * inPicture();
    vec4 colour = textureGrad(sampler, reliefArt[0] + (at.x * reliefArt[1]) + (at.y * reliefArt[2]), wide[0], wide[1]);
    return vec4(colour.rgb / max(colour.a, 0.001), colour.a);
  }

  void main() {
    paint = vec4(0.0);
    highp vec3 side = sideAt(vPicture);
    if ( side.z <= -3.0 ) return;
    highp mat2 cells = inPicture();
    highp vec2 outline = vPicture - (cells * (side.z * side.xy));
    ${main}
  }`;

export const PAINT_FRAGMENTS = [paint(`
    // What is much higher or lower than the thing, right behind its outline, is not a part of it.
    highp vec2 inside = outline + (0.25 * cells * side.xy);
    highp float top = heightAt(inside), foot = heightAt(outline - (0.25 * cells * side.xy));
    vec4 spots[45];
    vec4 sum = vec4(0.0);
    float solidity = 0.0, count = 0.0;
    for ( int i = 0; i < 45; i++ ) {
      highp vec2 at = outline + (reliefSides.y * cells * (((1.5 + (1.25 * float(i / 9))) * side.xy) + (float((i % 9) - 4) * vec2(-side.y, side.x))));
      bool counts = abs(heightAt(at) - top) <= 0.5 * abs(top - foot);
      if ( (i == 44) && (count < 0.5) ) { at = inside; counts = true; } // It is too thin for any of them.
      spots[i] = counts ? patchAt(at) : vec4(0.0);
      if ( !counts ) continue;
      float bright = dot(spots[i].rgb, vec3(0.2126, 0.7152, 0.0722));
      sum += spots[i].a * bright * bright * bright * bright * vec4(spots[i].rgb, 1.0);
      solidity += spots[i].a;
      count += 1.0;
    }
    vec3 most = sum.rgb / max(sum.a, 0.0000001);
    for ( int step = 0; step < 4; step++ ) {
      sum = vec4(0.0);
      for ( int i = 0; i < 45; i++ ) sum += spots[i].a * alike(most, spots[i].rgb, 6.0) * vec4(spots[i].rgb, 1.0);
      if ( sum.a > 0.000001 ) most = sum.rgb / sum.a;
    }
    paint = vec4(most, 1.0) * (solidity / count);`),
paint(`
    vec4 own = textureLod(sampler, vPicture, 0.0), sum = own;
    float total = 1.0;
    for ( float way = -1.0; way < 2.0; way += 2.0 ) {
      highp vec2 at = outline;
      highp vec3 next = side;
      for ( float i = 1.0; i < 15.0; i++ ) {
        highp vec2 into = next.xy;
        at += cells * (2.0 * reliefSides.y * way * vec2(-into.y, into.x));
        next = sideAt(at);
        if ( (next.z <= -3.0) || (dot(next.xy, into) < 0.2) ) break;
        at -= cells * (next.z * next.xy);
        vec4 there = textureLod(sampler, at + (cells * (0.5 * next.xy)), 0.0);
        float share = alike(own.rgb / max(own.a, 0.001), there.rgb / max(there.a, 0.001), 5.0) * exp(-i * i / 90.0);
        sum += share * there;
        total += share;
      }
    }
    paint = sum / total;`)];

/** The values above, filled in just before a picture is drawn. */
const UNIFORMS = {
  reliefHeights: null,
  reliefNear: null,
  reliefLayers: null,
  reliefFaces: null,
  reliefPaint: null,
  reliefArt: [0, 0, 1, 0, 0, 1],
  reliefSheet: [0, 0, 1, 0, 0, 1],
  reliefQuad: Array(16).fill(0),
  reliefScale: [0, 0],
  reliefRange: [0, 0],
  reliefCentre: [0, 0, 0, 0],
  reliefClip: [0, 0, 0, 0],
  reliefSides: [0, 0],
  reliefSkip: false,
  reliefEndless: false,
  reliefSun: [0, 0],
  groundHeights: null,
  groundNear: null,
  groundLayers: null,
  groundFaces: null,
  groundSheet: [0, 0, 1, 0, 0, 1],
  groundScale: [0, 0],
  groundRange: [0, 0],
  groundSides: [0, 0],
  groundSkip: false,
  groundMargin: 0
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
