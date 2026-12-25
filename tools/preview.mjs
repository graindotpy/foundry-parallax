/**
 * Shows a map with its parallax without Foundry, to try heights out before they go anywhere near a world:
 *
 *   node tools/preview.mjs plan.json [--scene scene.json] [--pictures folder] [--out page.html] [--shot view]...
 *
 * It checks the plan the way the module does and makes one web page that needs nothing else. The page draws with the
 * module's own maths and shader, so the map looks as it will in Foundry. README.md says more.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { MOD, PlanError, changePlan, fileName, readPlan } from "../scripts/plan.mjs";

const here = file => fileURLToPath(new URL(file, import.meta.url));
const WORDS = JSON.parse(readFileSync(here("../lang/en.json"), "utf8")).GSPX;

/** The files that go into the page, in the order they need each other. */
const SCRIPTS = ["../scripts/heights.mjs", "../scripts/plan.mjs", "../scripts/view.mjs", "../scripts/shader.mjs", "preview/page.mjs"];

const TYPES = { ".webp": "webp", ".png": "png", ".jpg": "jpeg", ".jpeg": "jpeg", ".gif": "gif", ".avif": "avif", ".svg": "svg+xml" };

/** Put a problem or warning from plan.mjs into words, as the module does. */
function inWords(group, { key, data }) {
  const text = key.split(".").reduce((words, part) => words[part], WORDS[group]);
  return text.replace(/{(\w+)}/g, (_, name) => data[name]);
}

/**
 * Check a plan and fill in what it leaves out.
 * @param {object} plan             As api.read gives it. It also needs a size, and each tile its place ("at"), unless it is
 *                                  for a scene.
 * @param {object} [scene=plan]     What api.read gave for the scene that the plan is for. The plan is used on that, so it only
 *                                  has to hold what it changes.
 * @returns {{plan: object, warnings: string[], report: object}}    With what the plan changes, from changePlan
 * @throws {Error} With everything that is wrong with the plan
 */
export function checkPlan(plan, scene = plan) {
  if ( !Array.isArray(scene?.size) ) throw new Error('The plan needs the size of the map in squares, such as "size": [30, 20].');
  const [across, down] = scene.size, warnings = [];
  const placed = (scene.tiles ?? []).filter(tile => {
    if ( !Array.isArray(tile.at) ) warnings.push(`${tile.picture ?? tile.tile}: left out, because it has no place: "at": [across, down, width, height] in squares.`);
    return Array.isArray(tile.at);
  });
  const data = {
    _id: scene.id ?? "preview", name: scene.scene ?? "Map", flags: { [MOD]: {} }, tokens: [], foregroundElevation: 0,
    background: { src: scene.map ?? "" }, grid: { size: 1, distance: scene.square ?? 5, units: scene.units ?? "ft" }
  };
  data.tiles = placed.map(({ tile = null, picture, at: [x, y, width, height], rotation = 0, elevation, overhead, hidden = false }) => ({
    _id: tile, texture: { src: picture ?? tile }, x, y, width, height, rotation, hidden, flags: {},
    elevation: elevation ?? (overhead ? data.grid.distance * 4 : 0)
  }));
  const map = { x: 0, y: 0, width: across, height: down };
  const use = wanted => {
    const { flags, tiles, report } = changePlan(data, map, wanted);
    Object.assign(data.flags[MOD], flags);
    // Tiles without an id of their own go by their picture, and those with the same one have the same settings.
    for ( const tile of data.tiles ) tile.flags = tiles.find(({ _id }) => _id === tile._id)?.flags ?? tile.flags;
    return report;
  };
  try {
    let report = use({ ...scene, tiles: placed });
    if ( plan !== scene ) report = use(plan);
    // Which tiles lie on the floor also depends on the scene's levels, which a plan doesn't list.
    const checked = readPlan(data, map);
    for ( const [i, { overhead }] of placed.entries() ) checked.tiles[i].overhead = overhead ?? checked.tiles[i].overhead;
    const { warnings: more, ...changes } = report;
    return { plan: checked, warnings: [...warnings, ...more.map(warning => inWords("Warning", warning))], report: changes };
  }
  catch ( error ) {
    if ( !(error instanceof PlanError) ) throw error;
    throw new Error(error.problems.map(problem => inWords("Problem", problem)).join("\n"));
  }
}

/** A script without its imports and exports, because they all go into one page. Git can give its lines Windows endings. */
export const inPage = script => script.replace(/^import [^;]*;\r?\n/gm, "").replace(/^export /gm, "");

/**
 * Make the page.
 * @param {object} plan                        From checkPlan
 * @param {Record<string, string>} pictures    The address of each picture, by file name
 */
export function makePage(plan, pictures) {
  const inText = value => value.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
  const parts = {
    TITLE: inText(plan.scene),
    PICTURES: Object.entries(pictures).map(([name, address]) => `<img data-name="${inText(name)}" src="${address}" alt="">`).join("\n"),
    PLAN: JSON.stringify(plan).replaceAll("<", "\\u003c"),
    SCRIPT: SCRIPTS.map(file => inPage(readFileSync(here(file), "utf8"))).join("\n")
  };
  return readFileSync(here("preview/page.html"), "utf8").replace(/\/\*(TITLE|PICTURES|PLAN|SCRIPT)\*\//g, (_, name) => parts[name]);
}

/**
 * Take a picture of the page with the Chrome on this computer.
 * @param {string} page
 * @param {string} look    The view: "heights", or "across,down,width" in squares, or both: "9,12,20,heights". Three more
 *                         numbers enlarge a part of it: "9,12,20,2,3,4"
 * @param {string} file
 */
function takePicture(page, look, file) {
  const names = ["google-chrome", "chromium", "chromium-browser", "chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe"];
  const flags = ["--headless=new", "--hide-scrollbars", "--window-size=1500,1000", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist", `--screenshot=${path.resolve(file)}`];
  for ( const chrome of process.env.CHROME ? [process.env.CHROME] : names ) {
    try { return execFileSync(chrome, [...flags, `${pathToFileURL(page)}?look=${look}`], { stdio: "pipe" }); }
    catch ( error ) { if ( error.code !== "ENOENT" ) throw error; }
  }
  throw new Error("Taking pictures needs Chrome. Put its path in the environment variable CHROME.");
}

const readJson = file => JSON.parse(readFileSync(file, "utf8"));

function main() {
  const { values, positionals: [file] } = parseArgs({
    allowPositionals: true,
    options: { scene: { type: "string" }, pictures: { type: "string" }, out: { type: "string" }, shot: { type: "string", multiple: true, default: [] } }
  });
  if ( !file ) throw new Error("Which plan? node tools/preview.mjs plan.json [--scene scene.json] [--pictures folder] [--out page.html] [--shot view]...");
  const { plan, warnings, report } = checkPlan(readJson(file), values.scene && readJson(values.scene));

  const folder = values.pictures ?? path.dirname(file), pictures = {}, shown = plan.tiles.filter(tile => !tile.hidden);
  for ( const name of new Set([plan.map, fileName(plan.picture), ...shown.map(tile => tile.picture)].filter(Boolean)) ) {
    const picture = path.join(folder, name), type = TYPES[path.extname(name).toLowerCase()];
    if ( type && existsSync(picture) ) pictures[name] = `data:image/${type};base64,${readFileSync(picture, "base64")}`;
    else warnings.push(`${name}: left out, because ${type ? `it isn't in ${folder}` : "it isn't a still picture"}.`);
  }

  const out = values.out ?? file.replace(/\.json$/, "") + ".html";
  const page = makePage(plan, pictures);
  writeFileSync(out, page);
  for ( const warning of warnings ) console.warn(warning);
  if ( values.scene ) {
    const changes = Object.entries(report).filter(([, names]) => names.length).map(([what, names]) => `${what}: ${names.join(", ")}`);
    console.log([`On ${plan.scene}`, ...(changes.length ? changes : ["nothing changes"])].join("\n  "));
  }
  console.log(`${out} (${(page.length / 1e6).toFixed(1)} MB)`);
  for ( const look of values.shot ) {
    const shot = `${out.replace(/\.html$/, "")}-${look.replaceAll(",", "-")}.png`;
    takePicture(out, look, shot);
    console.log(shot);
  }
}

if ( process.argv[1] && (path.resolve(process.argv[1]) === here(import.meta.url)) ) {
  try { main(); }
  catch ( error ) { console.error(error.message); process.exitCode = 1; }
}
