/**
 * The Parallax tab in the settings windows of tiles and scenes.
 *
 * The tab is added once Foundry has drawn the window. Its fields are named after the module's flags, so Foundry saves
 * them along with everything else. Changes show on the canvas at once, and go away again if the window is closed
 * without saving.
 */
import { drawLabels } from "./labels.mjs";
import { AREA_SHAPES, MOD, TILE_SHAPES, heightAboveFloor, isOverhead, writePlan } from "./plan.mjs";
import { shapeTile, tryScene } from "./pieces.mjs";

const TAB = "parallax";

/** The number fields that each shape uses. */
const USES = {
  auto: [], flat: [], level: ["height"], block: ["height", "base"], rooted: ["height", "base", "slope"], leaning: ["height", "base", "direction"]
};

const say = (key, data) => game.i18n.format(`GSPX.${key}`, data);

/** Make an element, with its properties and children. */
function make(tag, properties = {}, ...children) {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children);
  return element;
}

/** Add the tab to a window, or put it back after the window has been drawn again. */
function addTab(app, root, ...contents) {
  for ( const old of root.querySelectorAll(`[data-tab="${TAB}"]`) ) old.remove();
  const nav = root.querySelector('.tabs [data-group="sheet"]')?.parentElement;
  const footer = root.querySelector(".form-footer");
  if ( !nav || !footer ) return null;
  const active = app.tabGroups.sheet === TAB ? " active" : "";
  const icon = make("i", { className: "fa-solid fa-mountain", inert: true });
  const link = make("a", { className: active.trim() }, icon, " ", make("span", { textContent: say("Tab") }));
  const section = make("section", { className: `tab scrollable${active}` }, ...contents);
  Object.assign(link.dataset, { action: "tab", group: "sheet", tab: TAB });
  Object.assign(section.dataset, { group: "sheet", tab: TAB });
  nav.append(link);
  footer.before(section);
  return section;
}

/* -------------------------------------------- */
/*  Tiles                                       */
/* -------------------------------------------- */

let tileFields = null;

function makeTileFields() {
  const { NumberField, SchemaField, StringField } = foundry.data.fields;
  const words = key => ({ label: `GSPX.Tile.${key}.Label`, hint: `GSPX.Tile.${key}.Hint` });
  const shapes = Object.fromEntries(TILE_SHAPES.map(shape => [shape, `GSPX.Shape.${shape}`]));
  return new SchemaField({
    shape: new StringField({ required: true, blank: false, initial: "auto", choices: shapes, ...words("Shape") }),
    height: new NumberField(words("Height")),
    base: new NumberField(words("Base")),
    slope: new NumberField({ min: 0, ...words("Slope") }),
    direction: new NumberField({ min: 0, max: 360, step: 5, nullable: false, initial: 0, ...words("Direction") })
  }, {}, { name: `flags.${MOD}` }).fields;
}

/** Add the tab to a tile's settings. */
export function onRenderTileConfig(app, root) {
  const tile = app._preview ?? app.document; // From Foundry v14 on, unsaved changes are made to a copy.
  const saved = tile.flags[MOD] ?? {};
  const { distance, units } = tile.parent.grid;
  tileFields ??= makeTileFields();

  // Something that is already above the ground starts out at that height, anything else at two squares.
  const start = { shape: "auto", height: isOverhead(tile, tile.parent) ? heightAboveFloor(tile, tile.parent) : 2 * distance, base: 0, slope: null, direction: 0 };
  const measure = { height: units, base: units, slope: say("Squares") };
  const groups = Object.fromEntries(Object.entries(tileFields).map(([key, field]) => [key, field.toFormGroup(
    { localize: true, units: measure[key], rootId: app.id }, { value: saved[key] ?? start[key], localize: true }
  )]));
  const section = addTab(app, root, ...Object.values(groups));
  if ( !section ) return;

  const select = groups.shape.querySelector("select");
  const showUsed = () => {
    for ( const [key, group] of Object.entries(groups) ) {
      if ( key === "shape" ) continue;
      const used = USES[select.value].includes(key);
      group.hidden = !used;
      for ( const input of group.querySelectorAll("[name]") ) input.disabled = !used;
    }
  };
  select.addEventListener("change", showUsed);
  showUsed();
  if ( app.document.object ) shapeTile(app.document.object);
}

/** Take back what was tried out and not saved. */
export function onCloseTileConfig(app) {
  const tile = app.document;
  if ( tile.flags[MOD] ) tile.flags[MOD] = foundry.utils.deepClone(tile._source.flags[MOD] ?? {});
  if ( tile.object ) shapeTile(tile.object);
}

/* -------------------------------------------- */
/*  Scenes                                      */
/* -------------------------------------------- */

let sceneFields = null;

/** Show other settings for the scene on screen without saving them, on the map and in its heights view. */
function showScene(flags) {
  tryScene(flags);
  drawLabels();
}

function makeSceneFields() {
  const { FilePathField, NumberField, SchemaField } = foundry.data.fields;
  const words = key => ({ label: `GSPX.${key}.Label`, hint: `GSPX.${key}.Hint` });
  return new SchemaField({
    backdrop: new NumberField({ nullable: false, initial: 0, ...words("Backdrop") }),
    doors: new NumberField({ min: 0, ...words("Doors") }),
    picture: new FilePathField({ categories: ["IMAGE"], ...words("Picture") }),
    white: new NumberField({ nullable: false, initial: 0, ...words("White") }),
    black: new NumberField({ nullable: false, initial: 0, ...words("Black") })
  }, {}, { name: `flags.${MOD}` }).fields;
}

/** Add the tab to a scene's settings. */
export function onRenderSceneConfig(app, root) {
  const scene = app.document;
  if ( scene.isView ) showScene(null); // The fields go back to what is saved, so the map has to as well.
  const saved = scene.flags[MOD] ?? {};
  const { units } = scene.grid;
  const areas = foundry.utils.deepClone(saved.areas ?? []);
  sceneFields ??= makeSceneFields();

  // The areas are saved together, as a list.
  const list = make("input", { type: "hidden", name: `flags.${MOD}.areas` });
  list.dataset.dtype = "JSON";
  const rows = make("div");
  const fill = () => {
    list.value = JSON.stringify(areas);
    if ( !areas.length ) return rows.replaceChildren(make("p", { className: "hint", textContent: say("Areas.None") }));
    rows.replaceChildren(...areas.map((area, i) => {
      const input = make("input", { type: "number", step: "any", value: area.height, id: `${app.id}-gspx-${i}` });
      input.addEventListener("change", () => { area.height = input.valueAsNumber || 0; list.value = JSON.stringify(areas); });
      const remove = make("button", { type: "button", className: "icon fa-solid fa-trash", ariaLabel: say("Areas.Remove", { area: area.name }) });
      remove.dataset.tooltip = "";
      remove.addEventListener("click", () => { areas.splice(i, 1); fill(); tryOut(); });
      const shape = AREA_SHAPES.includes(area.shape) ? area.shape : "level";
      return make("div", { className: "form-group" },
        make("label", { htmlFor: input.id }, area.name, " ", make("span", { className: "units", textContent: `(${say(`Shape.${shape}`)}, ${units})` })),
        make("div", { className: "form-fields" }, input, remove));
    }));
  };
  const button = (key, icon, run) => {
    const made = make("button", { type: "button" }, make("i", { className: icon, inert: true }), " ", say(key));
    made.addEventListener("click", run);
    return made;
  };
  const planButtons = make("div", { className: "form-group" }, make("div", { className: "form-fields" },
    button("Areas.Copy", "fa-solid fa-copy", () => copyPlan(scene)), button("Areas.Paste", "fa-solid fa-paste", () => pastePlan(app))));
  const areaSet = make("fieldset", {}, make("legend", { textContent: say("Areas.Title") }),
    make("p", { className: "hint", textContent: say("Areas.Hint") }), rows, list, planButtons);

  const group = (key, value) => sceneFields[key].toFormGroup({ localize: true, units: (key === "picture") ? undefined : units, rootId: app.id }, { value });
  const pictureSet = make("fieldset", {}, make("legend", { textContent: say("Picture.Title") }),
    group("picture", saved.picture ?? ""), group("white", saved.white ?? 0), group("black", saved.black ?? 0));
  const section = addTab(app, root, areaSet, group("backdrop", saved.backdrop ?? 0), group("doors", saved.doors ?? null), pictureSet);
  if ( !section ) return;

  const tryOut = () => {
    if ( !scene.isView ) return;
    const form = new foundry.applications.ux.FormDataExtended(app.form);
    showScene({ ...saved, ...foundry.utils.expandObject(form.object).flags?.[MOD] });
  };
  fill();
  section.addEventListener("change", tryOut);
}

/** Take back what was tried out and not saved. */
export function onCloseSceneConfig(app) {
  if ( app.document.isView ) showScene(null);
}

/** Copy the plan of a scene as text, to keep it or to give it to Claude. */
async function copyPlan(scene) {
  const { api } = game.modules.get(MOD);
  await game.clipboard.copyPlainText(writePlan(api.read(scene)));
  ui.notifications.info(say("Areas.Copied", { scene: scene.name }));
}

/** Ask for a plan as text and use it on the scene of these settings. */
async function pastePlan(app) {
  const { api } = game.modules.get(MOD), scene = app.document;
  const area = make("textarea", { name: "plan", rows: 12, placeholder: '{ "areas": [ … ], "tiles": [ … ] }', autofocus: true });
  const text = await foundry.applications.api.DialogV2.prompt({
    window: { title: say("Areas.PasteTitle", { scene: scene.name }), icon: "fa-solid fa-paste" },
    position: { width: 520 },
    content: make("div", {}, make("p", { textContent: say("Areas.PasteHint") }), area),
    ok: { label: say("Areas.Use"), callback: (event, button) => button.form.elements.plan.value }
  });
  if ( !text?.trim() ) return;
  try {
    const { warnings } = await api.apply(scene, JSON.parse(text));
    if ( app.rendered ) onRenderSceneConfig(app, app.element); // Foundry doesn't when the plan was in use already.
    ui.notifications.info(say("Areas.Used", { scene: scene.name }));
    for ( const warning of warnings ) ui.notifications.warn(warning);
  }
  catch ( error ) {
    ui.notifications.error((error instanceof SyntaxError) ? say("Areas.NotText") : error.message, { permanent: true });
  }
}
