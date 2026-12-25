/**
 * [Grainserver] Parallax
 * Gives maps depth: raised scenery leans as the view moves over it, and lowered parts sink into the floor.
 *
 * A map's heights are kept as one readable list, the plan (see plan.mjs and README.md), which scripts read and write
 * through the module's API and GMs through the Parallax tab in the settings of scenes and tiles.
 */
import { drawLabels, labelsShown, showLabels } from "./labels.mjs";
import { clearScene, setStrength, shapeScene, shapeTile } from "./pieces.mjs";
import { MOD, PlanError, changePlan, readPlan } from "./plan.mjs";
import { onCloseSceneConfig, onCloseTileConfig, onRenderSceneConfig, onRenderTileConfig } from "./sheets.mjs";

Hooks.once("init", () => {
  game.settings.register(MOD, "strength", {
    name: "GSPX.Settings.Strength.Name", hint: "GSPX.Settings.Strength.Hint",
    scope: "client", config: true, type: Number, range: { min: 0, max: 200, step: 10 }, default: 100,
    onChange: value => { setStrength(value / 100); shapeScene(); }
  });
  setStrength(game.settings.get(MOD, "strength") / 100);
  const mod = game.modules.get(MOD);
  if ( mod ) mod.api = { help, read, apply, look, showHeights };
});

/* -------------------------------------------- */
/*  API                                         */
/* -------------------------------------------- */

/** Put a problem or warning from plan.mjs into words. */
const inWords = group => ({ key, data }) => game.i18n.format(`GSPX.${group}.${key}`, data);

/** Find a scene by its id or name. */
function findScene(wanted) {
  if ( wanted instanceof foundry.documents.Scene ) return wanted;
  const found = game.scenes.filter(scene => [scene.id, scene.name].includes(wanted));
  if ( found.length === 1 ) return found[0];
  throw new Error(game.i18n.format(`GSPX.Problem.${found.length ? "SameScene" : "NoSuchScene"}`,
    { scene: String(wanted), ids: found.map(scene => scene.id).join(", ") }));
}

/** Where the map is on a scene, in pixels. */
function mapOf(scene) {
  const { sceneX: x, sceneY: y, sceneWidth: width, sceneHeight: height } = scene.getDimensions();
  return { x, y, width, height };
}

/** How to use all this: the README of the installed version, as text. */
async function help() {
  const response = await fetch(foundry.utils.getRoute(`modules/${MOD}/README.md`));
  return response.text();
}

/**
 * Read a scene's plan. The scene does not have to be on screen.
 * @param {Scene|string} scene    A scene, or its id or name
 * @returns {object}
 */
function read(scene) {
  scene = findScene(scene);
  return readPlan(scene, mapOf(scene));
}

/** Save the changes to a scene and its tiles: all of them, or none if Foundry or another module doesn't let one through. */
async function save(scene, flags, tiles) {
  const back = tiles.map(({ _id, flags }) => {
    const saved = scene.tiles.get(_id)._source.flags[MOD] ?? {};
    return { _id, flags: { [MOD]: Object.fromEntries(Object.keys(flags[MOD]).map(key => [key, saved[key] ?? null])) } };
  });
  let done = [];
  try {
    if ( tiles.length ) done = await scene.updateEmbeddedDocuments("Tile", tiles);
    const all = (done.length === tiles.length) && (!Object.keys(flags).length || await scene.update({ flags: { [MOD]: flags } }));
    if ( !all ) throw new Error(game.i18n.localize("GSPX.Problem.Stopped"));
  }
  catch ( error ) {
    const changed = back.filter(({ _id }) => done.some(tile => tile.id === _id) && scene.tiles.has(_id));
    if ( changed.length ) await scene.updateEmbeddedDocuments("Tile", changed);
    throw new Error(game.i18n.format("GSPX.Problem.NotSaved", { scene: scene.name, reason: error.message }), { cause: error });
  }
}

/**
 * Change a scene to follow a plan. Everything is checked first, and nothing is saved if anything is wrong.
 * @param {Scene|string} scene    A scene, or its id or name. It does not have to be on screen.
 * @param {object} plan
 * @param {object} [options]
 * @param {boolean} [options.replace=false]    Also remove the areas and settings that the plan leaves out
 * @param {boolean} [options.dryRun=false]     Only check and report, without saving
 * @returns {Promise<{scene: string, saved: boolean, settings: string[], added: string[], changed: string[],
 *   removed: string[], tiles: string[], warnings: string[], before: object}>}    What changed, and the plan from before to
 *   go back to
 * @throws {Error} With everything that is wrong with the plan, or why it couldn't be saved
 */
async function apply(scene, plan, { replace = false, dryRun = false, ...others } = {}) {
  scene = findScene(scene);
  const [key] = Object.keys(others); // Such as a misspelt dryRun, with which the plan would be saved.
  if ( key ) throw new Error(game.i18n.format("GSPX.Problem.Unknown", { item: "apply", key, known: "replace, dryRun" }));
  const before = read(scene);
  let change;
  try { change = changePlan(scene, mapOf(scene), plan, { replace }); }
  catch ( error ) {
    if ( !(error instanceof PlanError) ) throw error;
    const problems = error.problems.map(inWords("Problem"));
    throw new Error([game.i18n.format("GSPX.Problem.Refused", { scene: scene.name }), ...problems].join("\n"), { cause: error });
  }
  const { flags, tiles, report } = change;
  if ( !dryRun ) await save(scene, flags, tiles);
  return { scene: scene.name, saved: !dryRun, ...report, warnings: report.warnings.map(inWords("Warning")), before };
}

/**
 * Move the view so that a spot on the map is in the middle of the screen.
 * @param {number} x           Squares from the map's top left corner
 * @param {number} y
 * @param {number} [across]    How many squares to show from side to side; as many as now if left out
 */
function look(x, y, across) {
  const { sceneX, sceneY, size } = canvas.dimensions;
  const scale = across ? canvas.screenDimensions[0] / (across * size) : undefined;
  canvas.pan({ x: sceneX + (x * size), y: sceneY + (y * size), scale });
}

/** Draw everything flat, with the name and height of each raised or lowered area over it. */
function showHeights(on = true) {
  showLabels(on);
  ui.controls?.render({ reset: true });
}

/* -------------------------------------------- */
/*  Keeping up with the scene on screen         */
/* -------------------------------------------- */

Hooks.on("canvasInit", ({ scene, loadTexturesOptions }) => {
  const picture = scene.flags[MOD]?.picture;
  if ( picture ) loadTexturesOptions.additionalSources.push(picture);
});

Hooks.on("canvasReady", () => {
  shapeScene();
  drawLabels();
});
Hooks.on("canvasTearDown", clearScene);

Hooks.on("refreshTile", shapeTile);

Hooks.on("updateTile", (tile, changes) => {
  if ( (("flags" in changes) || ("levels" in changes)) && tile.object ) shapeTile(tile.object);
});

// The names and boxes in the heights view go along with their tiles, of which many can change at once.
const tilesChanged = foundry.utils.debounce(drawLabels, 100);
for ( const change of ["create", "update", "delete"] ) {
  Hooks.on(`${change}Tile`, tile => { if ( tile.parent?.isView ) tilesChanged(); });
}

Hooks.on("updateScene", (scene, changes) => {
  if ( !("flags" in changes) || !scene.isView ) return;
  shapeScene();
  drawLabels();
});

// Raised walls look at the scene's walls to tell where they are seen from, and doors stand between them. Pasting can make many
// at once. Opening or closing a door changes none of that, and what is done here would hold up its animation.
const wallsChanged = foundry.utils.debounce(shapeScene, 100);
const onlyMoves = changes => Object.keys(changes).every(key => ["_id", "ds"].includes(key));
Hooks.on("updateWall", (wall, changes) => { if ( wall.parent?.isView && !onlyMoves(changes) ) wallsChanged(); });
for ( const change of ["create", "delete"] ) {
  Hooks.on(`${change}Wall`, wall => { if ( wall.parent?.isView ) wallsChanged(); });
}

// The picture of a door is added once it has been loaded, which can be later than the wall that it belongs to.
Hooks.once("canvasInit", ({ primary }) => {
  primary.on("childAdded", mesh => { if ( mesh instanceof foundry.canvas.containers.DoorMesh ) wallsChanged(); });
});

Hooks.on("updateLevel", level => {
  if ( !level.parent?.isView ) return;
  shapeScene();
  drawLabels();
});

/* -------------------------------------------- */
/*  Settings and tools                          */
/* -------------------------------------------- */

Hooks.on("renderTileConfig", onRenderTileConfig);
Hooks.on("closeTileConfig", onCloseTileConfig);
Hooks.on("renderSceneConfig", onRenderSceneConfig);
Hooks.on("closeSceneConfig", onCloseSceneConfig);

Hooks.on("getSceneControlButtons", controls => {
  const { tools } = controls.tiles;
  tools.parallaxHeights = {
    name: "parallaxHeights",
    order: Object.keys(tools).length,
    title: "GSPX.ShowHeights",
    icon: "fa-solid fa-mountain",
    toggle: true,
    active: labelsShown(),
    visible: game.user.isGM,
    onChange: (event, active) => showLabels(active)
  };
});
