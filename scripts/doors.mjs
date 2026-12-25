/**
 * Doors that stand up between raised walls.
 *
 * Foundry draws a door that has a picture itself, and swings, slides or lifts it when the door is opened. Here that picture
 * gets a height to go with the walls beside it. The icon to click stays where it is, at the foot of the door.
 */
import { LOOK, VERTEX } from "./shader.mjs";

/** How high a door is between the walls that it hangs in: a little lower, so that it can slide into them. */
const SHARE = 0.8;

/** How bright a door still is when it has gone up or down. Foundry makes it darker along the way, which tells how far it is. */
const DARKEST = Object.freeze({ ascend: 2 / 15, descend: 0.4 });

/** How far past a door to look for the floor beside it, in squares. Light stops a little before the line that blocks it. */
const PAST_DOOR = 0.2;

/**
 * From where to where a door stands. Without raised walls beside it that is no height at all, and it lies on the floor.
 * @param {WallDocument} document
 * @param {{floor: number, wall: number}} beside    From besideDoor in heights.mjs
 * @param {number|null} set                         The height that the scene gives to all doors, if it does
 * @returns {{foot: number, top: number, shut: number}|null}    With its top while it is shut. Null when Foundry can draw it.
 */
export function doorHeights({ door }, { floor, wall }, set) {
  if ( set === 0 ) return null;
  const byWalls = wall ? floor + (SHARE * (wall - floor)) : floor;
  // Until it opens, a secret door is as high as the walls whatever is set: a gap in them would give it away.
  const secret = door === CONST.WALL_DOOR_TYPES.SECRET;
  const top = secret ? byWalls : Math.max(floor, set ?? byWalls);
  return (floor || top) ? { foot: floor, top, shut: (secret && wall) || top } : null;
}

/** How far a door that goes up or down is on its way, from 0 (closed) to 1 (open). */
function howFar({ _animatedPosition: now, _closedPosition: closed }, darkest) {
  const brightness = ({ tint }) => foundry.utils.Color.from(tint).maximum;
  const far = (1 - (brightness(now) / brightness(closed))) / (1 - darkest);
  return Math.min(1, Math.max(0, far || 0));
}

/**
 * How a door stands right now: closed, open or on its way. One that swings or slides only changes its place.
 * @param {DoorMesh} mesh
 * @param {{foot: number, top: number, shut: number}} heights    From doorHeights
 * @returns {{shape: string, height: number, base: number}}      Settings for shape() in pieces.mjs, as those of a tile
 */
export function doorShape(mesh, { foot, top, shut }) {
  const { _animatedPosition: now, _closedPosition: closed } = mesh, { type } = mesh.object.document.animation;
  const far = (type in DARKEST) ? howFar(mesh, DARKEST[type]) : 0, way = far * (top - foot);
  const isShut = !far && ["x", "y", "rotation"].every(key => now[key] === closed[key]);
  let [base, height] = [foot, isShut ? shut : top];
  // Down it lies in the floor. Up it hangs right above the doorway: one that goes by the walls then ends at their height.
  if ( type === "descend" ) height -= way;
  else if ( type === "ascend" ) { base += way; height += way * ((1 / SHARE) - 1); }
  return { shape: "block", height, base };
}

/* -------------------------------------------- */
/*  Seeing them                                 */
/* -------------------------------------------- */

const GUIDE_VERTEX = `#version 300 es
  precision highp float;
  ${VERTEX}
  uniform mat3 projectionMatrix;
  out highp vec2 vArt;
  void main() {
    vec2 position;
    _main(position, vArt);
    gl_Position = vec4((projectionMatrix * vec3(position, 1.0)).xy, 0.0, 1.0);
  }`;

const GUIDE_FRAGMENT = `#version 300 es
  precision highp float;
  ${LOOK}
  uniform highp vec2 reliefArt[3];
  uniform sampler2D doorPicture;
  uniform highp vec2 doorSides[2];     // the top and the left side of the picture, on the screen
  uniform float doorReach;             // how far around a spot to look, in pixels
  in highp vec2 vArt;
  out vec4 guide;
  void main() {
    highp vec2 artDx = dFdx(vArt), artDy = dFdy(vArt);
    if ( any(lessThan(vPixel, reliefClip.xy)) || any(greaterThan(vPixel, reliefClip.zw)) ) discard;
    bool edge;
    Seen seen = look(vPicture, edge);
    if ( behindGround(vPicture, seen.lean, edge) ) discard; // Something higher on the map is in front of it.
    highp vec2 at = (seen.side > 0.0) ? seen.outline + (inPicture() * seen.into) : seen.at;
    // Not what lies around it on the floor, nor where the picture is see-through. Its corners are half see-through.
    if ( !within(at) || (cellAt(at).b < 0.0) ) discard;
    if ( textureGrad(doorPicture, reliefArt[0] + (at.x * reliefArt[1]) + (at.y * reliefArt[2]), artDx, artDy).a < 0.25 ) discard;
    highp vec2 off = at - vPicture;
    guide = vec4((off.x * doorSides[0]) + (off.y * doorSides[1]), doorReach, 1.0);
  }`;

/** The two triangles of a picture. The shader puts its corners in their place. */
let geometry = null;

/** How far a door comes from the line that blocks sight, in squares. It hangs along the middle of its picture. */
function halfThickness(mesh) {
  const { width, height, minX, minY, maxX, data } = foundry.canvas.TextureLoader.getTextureAlphaData(mesh.texture, 0.25);
  let half = 0;
  for ( let i = 0; i < data.length; i++ ) {
    if ( data[i] > 127 ) half = Math.max(half, Math.abs(minY + Math.floor(i / (maxX - minX)) + 0.5 - (height / 2)));
  }
  return (half / height) * (mesh.height / canvas.dimensions.size);
}

/**
 * Make a raised door's part of the guide in sight.mjs. Where a wall is seen as the floor beside it is, so is a door in it:
 * closed, open and on its way.
 * @param {DoorMesh} door
 * @param {(mesh: DoorMesh, values: object) => void} place    Fills in the values of its shader in the current view
 * @returns {{mesh: PIXI.Mesh, fill: () => string}}           Fill gets it ready to be drawn. It returns its values as text.
 */
export function onGuide(door, place) {
  geometry ??= new PIXI.Geometry().addAttribute("aVertexPosition", [0, 0, 1, 0, 1, 1, 0, 1], 2).addIndex([0, 1, 2, 0, 2, 3]);
  const mesh = new PIXI.Mesh(geometry, PIXI.Shader.from(GUIDE_VERTEX, GUIDE_FRAGMENT));
  mesh.state.blend = false;
  const reach = halfThickness(door) + PAST_DOOR;
  const fill = () => {
    mesh.visible = !door.destroyed && isNearScreen(door);
    if ( !mesh.visible ) return "";
    door.calculateVertices(); // The guide is drawn before the door itself.
    const [x0, y0, x1, y1, , , x3, y3] = door.vertexData;
    const values = { doorPicture: door.texture, doorSides: [x1 - x0, y1 - y0, x3 - x0, y3 - y0], doorReach: reach * canvas.dimensions.size * canvas.stage.scale.x };
    place(door, values);
    Object.assign(mesh.shader.uniforms, values);
    return JSON.stringify(values, (key, value) => (value instanceof PIXI.Texture) ? value.baseTexture.uid : value);
  };
  return { mesh, fill };
}

/** Is a door on screen, or less than a square from it? What is raised leans outwards, so further away it never shows. */
function isNearScreen(door) {
  const { tx, ty } = door.worldTransform, [width, height] = canvas.screenDimensions;
  const far = (Math.hypot(door.width, door.height) + canvas.dimensions.size) * canvas.stage.scale.x;
  return (tx > -far) && (ty > -far) && (tx < width + far) && (ty < height + far);
}
