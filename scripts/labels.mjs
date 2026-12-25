/**
 * A view for checking a map's heights against its picture: everything is drawn flat, and each raised or lowered area
 * and each standing tile gets an outline with its name and height.
 */
import { areaLabels } from "./heights.mjs";
import { MOD, fileName, liesOnFloor, readTile, tileBox } from "./plan.mjs";
import { sceneSettings, setFlat } from "./pieces.mjs";
import { cornersOf } from "./view.mjs";

const RAISED = 0xff9d2e, LOWERED = 0x3aa0ff;

let shown = false;
let layer = null;

export const labelsShown = () => shown;

/** Turn the view on or off. */
export function showLabels(on = true) {
  shown = on;
  setFlat(on);
  drawLabels();
}

/** Draw the labels again, after something has changed. */
export function drawLabels() {
  if ( layer && !layer.destroyed ) layer.destroy({ children: true });
  layer = null;
  if ( !shown || !canvas.ready ) return;
  layer = canvas.interface.addChild(new PIXI.Container());
  layer.eventMode = "none";

  const { sceneX, sceneY, size } = canvas.dimensions;
  const { areas, origin, backdrop } = sceneSettings();
  const inScene = ([x, y]) => new PIXI.Point(sceneX + ((x + origin[0]) * size), sceneY + ((y + origin[1]) * size));
  for ( const { shape, height, parts } of areas ) {
    // Steps can go on under each other, and their colours would add up until they hide the picture.
    for ( const part of parts ) outline(part.map(ring => ring.map(inScene)), height, (shape === "stairs") ? 0 : 0.2);
  }
  for ( const { name, height, spot } of areaLabels(areas) ) text(name, height, inScene(spot));
  for ( const { document: tile } of canvas.tiles.placeables ) {
    const settings = readTile(tile.flags[MOD], !liesOnFloor(tile, canvas.scene));
    if ( !settings || (settings.shape === "auto") ) continue;
    const { x, y, width, height } = tileBox(tile), corners = cornersOf([x, y, width, height], tile.rotation);
    outline([[0, 2, 4, 6].map(i => new PIXI.Point(corners[i], corners[i + 1]))], settings.height, 0);
    text(fileName(tile.texture.src), settings.height, new PIXI.Point((corners[0] + corners[2]) / 2, (corners[1] + corners[3]) / 2));
  }
  if ( backdrop ) text(game.i18n.localize("GSPX.Backdrop.Label"), backdrop, new PIXI.Point(sceneX + (size * 2), sceneY + size));
}

/** Draw a part's outline and the holes in it. */
function outline([ring, ...holes], height, fill) {
  const color = height < 0 ? LOWERED : RAISED;
  const graphics = layer.addChild(new PIXI.Graphics());
  graphics.lineStyle({ width: Math.max(2, canvas.dimensions.size / 24), color }).beginFill(color, fill).drawPolygon(ring);
  for ( const hole of holes ) graphics.beginHole().drawPolygon(hole).endHole();
  graphics.endFill();
}

/** Write a name and a height around a spot. */
function text(name, height, { x, y }) {
  const { units } = canvas.scene.grid, fontSize = canvas.dimensions.size * 0.35;
  const style = foundry.canvas.containers.PreciseText.getTextStyle({ fontSize, align: "center", strokeThickness: fontSize / 4 });
  const words = layer.addChild(new foundry.canvas.containers.PreciseText(`${name}\n${height} ${units}`, style));
  words.anchor.set(0.5);
  words.position.set(x, y);
}
