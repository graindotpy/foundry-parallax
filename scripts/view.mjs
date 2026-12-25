/**
 * How things with a height look from above. There are no Foundry globals here, so it can be unit tested and used by the
 * preview tool.
 *
 * The map is seen by a camera hanging above the middle of the screen. Something that stands above the ground looks as
 * if it leans away from the middle of the screen, more so the higher it is and the further out it is; something below
 * the ground leans towards the middle. A spot p that leans by `lean` is seen at c + (p - c) * (1 + lean), where c is
 * the middle of the screen. Every picture uses the same rule, so things of the same height stay lined up.
 *
 * Positions inside a picture run from 0 to 1, across and down from its top left corner. Heights are in the scene's own
 * units (such as feet), and lengths along the ground are in grid squares.
 */

/** How far something one square high leans in the corner of the screen, in squares, at 100% strength. */
export const LEAN = 0.1;

/** Nothing leans further than this towards the middle of the screen, however deep it is. */
export const DEEPEST = -0.9;

/**
 * A sheer side takes its colour from the picture between one and seven times this far behind it, in squares. This is about
 * half the width of a drawn line.
 */
const BEHIND = 0.02;

/** Below this lean a sunken spot can be seen further away than nearbyHeights allows for. */
const SKIP_DOWN_TO = -1 / 3;

/* -------------------------------------------- */
/*  The view                                    */
/* -------------------------------------------- */

/**
 * How the map is seen.
 * @typedef {object} View
 * @property {number} x           The middle of the screen, in screen pixels
 * @property {number} y
 * @property {number} width       The screen's size in pixels
 * @property {number} height
 * @property {number} unit        How many screen pixels one unit of height is (a foot, say) along the ground
 * @property {number} strength    1 is normal, 0 is flat
 */

/**
 * How much something leans for each unit of its height. In the corner of the screen that comes to LEAN times its
 * height, at any zoom: zooming out is like the camera rising.
 * @param {View} view
 */
export function leanPerUnit({ width, height, unit, strength }) {
  const corner = Math.hypot(width, height) / 2;
  return corner > 0 ? (LEAN * strength * unit) / corner : 0;
}

/**
 * Where a point is inside a picture.
 * @param {ArrayLike<number>} corners   The picture's corners [x, y, ...]: top left, top right, bottom right, bottom left
 * @param {number} x
 * @param {number} y
 * @returns {[number, number]}
 */
export function toPicture(corners, x, y) {
  const [ox, oy] = corners;
  const ax = corners[2] - ox, ay = corners[3] - oy;
  const bx = corners[6] - ox, by = corners[7] - oy;
  const area = (ax * by) - (ay * bx);
  if ( !area ) return [0, 0];
  const dx = x - ox, dy = y - oy;
  return [((dx * by) - (dy * bx)) / area, ((ax * dy) - (ay * dx)) / area];
}

/** The reverse of toPicture. */
export function fromPicture(corners, u, v) {
  const [ox, oy] = corners;
  return [
    ox + (u * (corners[2] - ox)) + (v * (corners[6] - ox)),
    oy + (u * (corners[3] - oy)) + (v * (corners[7] - oy))
  ];
}

/**
 * The corners of a tile, as for toPicture.
 * @param {[number, number, number, number]} box    Its left, its top and its size, before it is turned
 * @param {number} [rotation]                       How far it is turned around its middle, in degrees
 * @returns {number[]}
 */
export function cornersOf([x, y, width, height], rotation = 0) {
  const turn = (rotation * Math.PI) / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([h, v]) => {
    const dx = (h * width) / 2, dy = (v * height) / 2;
    return [x + (width / 2) + (dx * cos) - (dy * sin), y + (height / 2) + (dx * sin) + (dy * cos)];
  });
}

/**
 * The part of the ground that a leaning picture can cover, in the picture's own coordinates.
 * @param {[number, number]} centre   The middle of the screen, inside the picture
 * @param {number} low                The lean of the picture's lowest part
 * @param {number} high               The lean of its highest part
 * @returns {[number, number, number, number]}    left, top, right, bottom
 */
export function coveredArea([cx, cy], low, high) {
  const grow = c => {
    const ends = [low, high].flatMap(lean => [c - (c * (1 + lean)), c + ((1 - c) * (1 + lean))]);
    return [Math.min(...ends), Math.max(...ends)];
  };
  const [left, right] = grow(cx);
  const [top, bottom] = grow(cy);
  return [left, top, right, bottom];
}

/**
 * A picture with heights: what stays the same wherever the view is.
 * @typedef {object} Piece
 * @property {boolean} follows      Does it follow the heights of the map, instead of having its own?
 * @property {number[]} sheet       Where the picture is in its sheet of heights: its top left corner, then its two sides
 * @property {number} base          The height where the sheet says 0
 * @property {number} height        The height where it says 1
 * @property {number} low           The lowest height in it
 * @property {number} high          The highest
 * @property {number} foot          Nothing lower than this shows outside the picture's outline
 * @property {[number, number]} sides   For a sheet with sheer sides: how many cells lie along the picture's top, and in BEHIND
 * @property {boolean} endless      Does the picture go on past its edges? Then it is only drawn within them.
 */

/**
 * Describe a picture that follows the heights of the map.
 * @param {{low: number, high: number, cols: number, rows: number, cells: number}} field    From mapHeights
 * @param {number[]} sheet                                                                  From placeOnSheet
 * @returns {Piece}
 */
export const followingPiece = ({ low, high, cols, rows, cells }, sheet) => ({
  follows: true, sheet, base: 0, height: 1, low, high, foot: low, endless: false,
  sides: [Math.hypot(sheet[2] * cols, sheet[3] * rows), BEHIND * cells]
});

/**
 * Describe a picture with heights of its own.
 * @param {object} settings
 * @param {string} settings.shape    level, rooted, leaning, or backdrop: level, and going on past its edges
 * @param {number} settings.height
 * @param {number} [settings.base]   The height of the ground that it stands on
 * @returns {Piece}
 */
export function standingPiece({ shape, height, base = 0 }) {
  const piece = { follows: false, sheet: [0, 0, 1, 0, 0, 1], base, height, sides: [0, 0], endless: shape === "backdrop" };
  if ( ["level", "backdrop"].includes(shape) ) return { ...piece, low: height, high: height, foot: height };
  return { ...piece, low: Math.min(base, height), high: Math.max(base, height), foot: base };
}

/**
 * The shader's values for a picture in the current view. shader.mjs says what each one is for.
 * @param {Piece} piece
 * @param {ArrayLike<number>} corners   The picture's corners on the screen, as for toPicture
 * @param {View} view
 * @param {[number, number, number, number]} [clip]   The part of the screen it may be drawn on: left, top, right, bottom
 */
export function shaderValues(piece, corners, view, clip = [-1e6, -1e6, 1e6, 1e6]) {
  const perUnit = leanPerUnit(view);
  const [low, high, foot] = [piece.low, piece.high, piece.foot].map(height => Math.max(DEEPEST, height * perUnit));
  const centre = toPicture(corners, view.x, view.y);
  const [left, top, right, bottom] = piece.endless ? [0, 0, 1, 1] : coveredArea(centre, foot, high);
  return {
    reliefSheet: piece.sheet,
    reliefQuad: [[left, top], [right, top], [right, bottom], [left, bottom]].flatMap(([u, v]) => [...fromPicture(corners, u, v), u, v]),
    reliefScale: [perUnit * piece.base, perUnit * (piece.height - piece.base)],
    reliefRange: [low, high],
    reliefCentre: [view.x, view.y, ...centre],
    reliefClip: clip,
    reliefSides: [piece.sides[0] / Math.max(1, Math.hypot(corners[2] - corners[0], corners[3] - corners[1])), piece.sides[1]],
    reliefSkip: piece.follows && (low >= SKIP_DOWN_TO),
    reliefEndless: piece.endless
  };
}

/**
 * Which sides of a picture run off the edge of the map? The piece carries on past them, so they are not its foot.
 * @param {ArrayLike<number>} corners   The picture's corners in the scene
 * @param {{left: number, top: number, right: number, bottom: number}} map    The scene's edges
 * @param {number} [slack=2]            How close to the edge counts as on it, in pixels
 * @returns {{top: boolean, right: boolean, bottom: boolean, left: boolean}}
 */
export function openSides(corners, map, slack = 2) {
  const off = [
    (x, y) => x <= map.left + slack, (x, y) => x >= map.right - slack,
    (x, y) => y <= map.top + slack, (x, y) => y >= map.bottom - slack
  ];
  const side = (i, j) => off.some(past => past(corners[2 * i], corners[(2 * i) + 1]) && past(corners[2 * j], corners[(2 * j) + 1]));
  return { top: side(0, 1), right: side(1, 2), bottom: side(2, 3), left: side(3, 0) };
}

/** Does a picture lie wholly on the map? Then it is cut off at the map's edge when it leans over it. */
export function liesOnMap(corners, map, slack = 2) {
  for ( let i = 0; i < 8; i += 2 ) {
    if ( (corners[i] < map.left - slack) || (corners[i] > map.right + slack) ) return false;
    if ( (corners[i + 1] < map.top - slack) || (corners[i + 1] > map.bottom + slack) ) return false;
  }
  return true;
}
