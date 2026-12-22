/**
 * A view for checking a map's heights against its picture: everything is drawn flat, and each raised or lowered area
 * and each standing tile gets an outline with its name and height.
 */
import { MOD, fileName, isOverhead, readTile } from "./plan.mjs";
import { sceneSettings, setFlat } from "./pieces.mjs";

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
  for ( const { name, height, parts } of areas ) {
    for ( const [outline, ...holes] of parts ) label(name, height, outline.map(inScene), holes.map(hole => hole.map(inScene)));
  }
  for ( const { document: tile } of canvas.tiles.placeables ) {
    const settings = readTile(tile.flags[MOD], isOverhead(tile, canvas.scene));
    if ( !settings || (settings.shape === "auto") ) continue;
    const { x, y, width, height } = tile;
    const corners = [[0, 0], [width, 0], [width, height], [0, height]].map(([dx, dy]) => new PIXI.Point(x + dx, y + dy));
    label(fileName(tile.texture.src), settings.height, corners, [], 0);
  }
  if ( backdrop ) text(game.i18n.localize("GSPX.Backdrop.Label"), backdrop, sceneX + (size * 2), sceneY + size);
}

/** Outline one part and write its name and height in the middle. */
function label(name, height, outline, holes = [], fill = 0.2) {
  const color = height < 0 ? LOWERED : RAISED;
  const graphics = layer.addChild(new PIXI.Graphics());
  graphics.lineStyle({ width: Math.max(2, canvas.dimensions.size / 24), color }).beginFill(color, fill).drawPolygon(outline);
  for ( const hole of holes ) graphics.beginHole().drawPolygon(hole).endHole();
  graphics.endFill();
  const { x, y, width, height: tall } = new PIXI.Polygon(outline).getBounds();
  text(name, height, x + (width / 2), y + (tall / 2));
}

function text(name, height, x, y) {
  const { units } = canvas.scene.grid;
  const style = foundry.canvas.containers.PreciseText.getTextStyle({ fontSize: canvas.dimensions.size * 0.35, align: "center" });
  const words = layer.addChild(new foundry.canvas.containers.PreciseText(`${name}\n${height} ${units}`, style));
  words.anchor.set(0.5);
  words.position.set(x, y);
}
