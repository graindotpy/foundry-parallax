/**
 * Live test of [Grainserver] Parallax on a private Foundry instance managed by FoundryKeeper's fk-live tool
 * (Adam-PC: ~/Documents/FoundryKeeper/live-test). Needs no LegendKeeper access.
 *
 *   node tests/live/run-live.mjs [instance=px2]
 *
 * Creates the instance on first use (a copy of the test world, with the FoundryKeeper module removed so nothing talks
 * to LegendKeeper), links this checkout in as the grainserver-parallax module, holds the instance's test lock, runs the
 * checks in a headless Chrome on the graphics card as GM user claude2, then stops the server again.
 *
 * It runs on Foundry v13 and v14: FK_LIVE_HOME says which of the test homes to use.
 *
 * How far things lean is measured on screenshots: the test pictures have coloured markers, which are looked for on the
 * screen (measure.mjs). If live-test/parallax-art/<map> holds a plan.json and its pictures, that map is tried as well. With
 * a scene.json beside them it gets its walls, lights and more tiles too, as makeScene takes them, and its doors are opened.
 *
 * Env: FK_LIVE_HOME, FOUNDRY_USER (default claude2), HEADED=1, KEEP_UP=1 (leave the server running and the scenes there),
 *      SHOTS (screenshot folder, default <FK_LIVE_HOME>/parallax-shots), ART (default <FK_LIVE_HOME>/parallax-art),
 *      ONLY (a regular expression for the names of the groups to run, to try those again: "many outlines|the map").
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { measuring } from "./measure.mjs";
import { mark, paint } from "./pictures.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const MODULE_DIR = resolve(HERE, "../..");
const HOME = resolve(process.env.FK_LIVE_HOME ?? join(homedir(), "Documents/FoundryKeeper/live-test"));
const FK = join(HOME, "repo/tools/live/fk-live.mjs");
const NAME = process.argv[2] ?? "px2";
const INST = join(HOME, "instances", NAME);
const SHOTS = resolve(process.env.SHOTS ?? join(HOME, "parallax-shots"));
const ART = resolve(process.env.ART ?? join(HOME, "parallax-art"));
const USER = process.env.FOUNDRY_USER ?? "claude2";
const PLAYER = "GSPX Player";
const MOD = "grainserver-parallax";
const FILES = "gspx-test";
const win = process.platform === "win32";

const fk = (...args) => {
  const r = spawnSync(process.execPath, [FK, ...args], { stdio: "inherit", env: process.env });
  if ( r.status !== 0 ) throw new Error(`fk-live ${args.join(" ")} failed (${r.status})`);
};
function link(target, at) {
  try { if ( lstatSync(at) ) rmSync(at, { recursive: false, force: true }); } catch {}
  symlinkSync(resolve(target), at, win ? "junction" : "dir");
}

// 1. Instance: create once, swap FoundryKeeper out for this module.
if ( !existsSync(join(INST, "instance.json")) ) fk("init", NAME);
const fkLink = join(INST, "Data/modules/foundrykeeper");
try { if ( lstatSync(fkLink) ) rmSync(fkLink, { recursive: false, force: true }); } catch {}
link(MODULE_DIR, join(INST, "Data/modules", MOD));
const meta = JSON.parse(readFileSync(join(INST, "instance.json"), "utf8"));
const URL_ = `http://127.0.0.1:${meta.port}`;

// 2. Lock (same format as fk-live, so fk-live and the idle timer respect it).
const lockFile = join(INST, "test.lock");
const lockText = () => `parallax live test pid ${process.pid} ${new Date().toISOString()}\n`;
try { writeFileSync(lockFile, lockText(), { flag: "wx" }); }
catch ( e ) {
  if ( e.code !== "EEXIST" ) throw e;
  const pid = Number(/pid (\d+)/.exec(readFileSync(lockFile, "utf8"))?.[1]);
  let alive = false; try { process.kill(pid, 0); alive = true; } catch {}
  if ( alive ) { console.error(`instance ${NAME} is in use: ${readFileSync(lockFile, "utf8")}`); process.exit(1); }
  writeFileSync(lockFile, lockText());
}
const DATA = join(INST, "Data", FILES);
let cleaned = false;
const cleanUp = () => {
  if ( cleaned ) return; cleaned = true;
  rmSync(lockFile, { force: true });
  if ( process.env.KEEP_UP ) { console.log(`KEEP_UP set: server left running (stop with fk-live stop ${NAME})`); return; }
  rmSync(DATA, { recursive: true, force: true });
  try { fk("stop", NAME); } catch ( e ) { console.error(e.message); }
};
process.on("exit", cleanUp);
process.on("SIGINT", () => process.exit(130));

/* -------------------------------------------- */
/*  The test maps                               */
/* -------------------------------------------- */

// Every map is 20 x 15 squares of 5 ft and 100 px. Positions in the plans and below are in squares.
rmSync(DATA, { recursive: true, force: true });
mkdirSync(DATA, { recursive: true });
const picture = (name, ...painting) => { writeFileSync(join(DATA, `${name}.png`), paint(...painting)); return `${FILES}/${name}.png`; };

const AREAS = {
  areas: [
    { name: "Slab", height: 30, box: [3, 2, 3, 3] },
    { name: "Pit", height: -30, box: [14, 2, 3, 3] },
    { name: "Hill", shape: "rooted", height: 60, slope: 1.5, circle: [4.5, 11, 2.5] },
    { name: "Ramp", shape: "leaning", height: 20, direction: 90, box: [12, 9.5, 5, 3] },
    { name: "Edge", height: 60, box: [18, 6, 2, 3] }
  ]
};
/** Where the markers on that map are, and how high: across, down, height. */
const AREA_MARKS = {
  magenta: [4.5, 3.5, 30], cyan: [15.5, 3.5, -30], yellow: [4.5, 11, 60], green: [1.8, 11, 0], red: [16.6, 11, 18.4], blue: [12.4, 11, 1.6]
};
const TILE_MARKS = {
  magenta: [4, 4, 30], cyan: [14.5, 3.5, 30], yellow: [3.5, 11, 30], green: [10, 1.5, 0],
  red: [16.5, 11, (40 * 3.25) / 3.5], blue: [13.5, 11, (40 * 0.25) / 3.5]
};
const marks = (spots, size) => Object.entries(spots).map(([colour, [x, y]]) => mark(colour, x, y, size));

/** A wall across the map with a door in each of its gaps, and further down one with a door that gets no height: left, top, width, height. */
const POSTS = [[0, 4.75, 2, 0.5], [4, 4.75, 1.5, 0.5], [7.5, 4.75, 1.5, 0.5], [11, 4.75, 2, 0.5], [15, 4.75, 1.5, 0.5], [18.5, 4.75, 1.5, 0.5]];
const FLAT_POSTS = [[4, 10.75, 2, 0.5], [8, 10.75, 2, 0.5]];
/** The doors, by the colour of their mark. That is at three quarters of a leaf's length from its hinge. */
const DOORS = {
  magenta: { c: [4, 5, 2, 5], type: "swing" }, yellow: { c: [5.5, 5, 7.5, 5], type: "swing", double: true }, green: { c: [9, 5, 11, 5], type: "slide", direction: -1 },
  red: { c: [13, 5, 15, 5], type: "descend" }, orange: { c: [16.5, 5, 18.5, 5], type: "ascend" }, blue: { c: [6, 11, 8, 11], type: "swing" }
};
/** Where the marks are while the doors are closed, and how high between walls of 30 ft. For two leaves it is the middle between their marks. */
const DOOR_MARKS = { magenta: [2.5, 5, 24], yellow: [6.5, 5, 24], green: [10.5, 5, 24], red: [14.5, 5, 24], orange: [18, 5, 24], blue: [7.5, 11, 0] };

/** Foundry's performance modes, in the order of its numbers for them. */
const MODES = ["Low", "Medium", "High", "Maximum"];

const PICTURES = {
  areas: picture("areas", 20, 15, "grey", [["black", "box", 18, 6, 2, 3], ["white", "box", 18.06, 6.06, 1.94, 2.88], ...marks(AREA_MARKS)]),
  floor: picture("floor", 20, 15, "grey"),
  grey: picture("grey", 20, 15, "clear", [["white", "box", 3, 2, 3, 3]], 40),
  upstairs: picture("upstairs", 20, 15, "clear", [["white", "box", 9, 12, 3, 3], mark("purple", 10.5, 13.5)]),
  storm: picture("storm", 20, 15, "grey", [mark("magenta", 15, 4, 0.6)]),
  // White where the slopes of the cliffs below are, and all round the thin wall.
  cliffs: picture("cliffs", 20, 15, "grey", [["white", "box", 14.9, 5.4, 4.2, 4.2], ["purple", "box", 15.15, 5.65, 3.7, 3.7], ["white", "box", 12.9, 0.9, 0.3, 3.2]]),
  // A wall with a black line across it every half square, two blocks a hair apart with a purple floor between them, a purple block
  // that ends at one of those, and a pillar.
  sides: picture("sides", 20, 15, "grey", [
    ["white", "box", 3, 6, 14, 1], ...Array.from({ length: 27 }, (_, i) => ["black", "box", 3.5 + (i / 2), 6, 0.05, 1]),
    ["white", "box", 3, 10, 4.05, 2], ["purple", "box", 5, 9.9, 0.05, 2.2], ["purple", "box", 1, 10.5, 2, 1.5], ["white", "disc", 14, 3, 2]
  ]),
  cliff: picture("cliff", 4, 4, "white", [["purple", "box", 0.15, 0.15, 3.7, 3.7]]),
  island: picture("island", 12, 9, "white", [["clear", "box", 8, 0, 4, 4], mark("cyan", 2, 6)]),
  rug: picture("rug", 2, 2, "clear", [["white", "box", 0.2, 0.2, 1.6, 1.6], mark("magenta", 1, 1)]),
  chain: picture("chain", 3, 1, "clear", [["white", "box", 0, 0.3, 3, 0.4], mark("cyan", 1.5, 0.5)]),
  rock: picture("rock", 3, 3, "clear", [["white", "disc", 1.5, 1.5, 1.3], mark("yellow", 1.5, 1.5)]),
  flag: picture("flag", 1, 1, "clear", [mark("green", 0.5, 0.5)]),
  spire: picture("spire", 4, 1, "clear", [["white", "box", 0.25, 0.1, 3.5, 0.8], mark("red", 3.5, 0.5), mark("blue", 0.5, 0.5)]),
  roof: picture("roof", 3, 3, "purple"),
  // A block that is painted on the map, a crate that looks the same but for its mark, and two lamps.
  standing: picture("standing", 20, 15, "grey", [["black", "box", 16, 3, 2, 3], ["purple", "box", 16.06, 3.06, 1.88, 2.88]]),
  crate: picture("crate", 4, 5, "clear", [["black", "box", 1, 1, 2, 3], ["purple", "box", 1.06, 1.06, 1.88, 2.88], mark("yellow", 2, 2.5)]),
  ...Object.fromEntries(["magenta", "cyan"].map(colour => [`${colour}Lamp`, picture(`lamp-${colour}`, 1, 1, "clear", [["white", "box", 0, 0.2, 1, 0.6], mark(colour, 0.5, 0.5)])])),
  // Two rooms with a wall round them, two steps in the corner, and nothing else.
  rooms: picture("rooms", 20, 15, "white", [["cyan", "box", 2.85, 2.85, 14.3, 9.3], ["white", "box", 3.15, 3.15, 8.7, 8.7], ["white", "box", 12.15, 3.15, 4.7, 8.7]]),
  dusk: picture("dusk", 20, 15, "grey", [["cyan", "box", 2.85, 2.85, 14.3, 9.3], ["grey", "box", 3.15, 3.15, 8.7, 8.7], ["grey", "box", 12.15, 3.15, 4.7, 8.7]]),
  steps: picture("steps", 20, 15, "grey", [mark("red", 2.5, 2.5), mark("blue", 5.5, 2.5)]),
  gates: picture("gates", 20, 15, "white", [...POSTS, ...FLAT_POSTS].map(box => ["purple", "box", ...box])),
  // Doors have 200 pixels to a square, unless their wall says otherwise.
  doors: Object.fromEntries(Object.entries(DOORS).map(([colour, { double }]) => [colour, picture(`door-${colour}`, double ? 1 : 2, 0.6, "clear",
    [["cyan", "box", 0, 0.15, 2, 0.3], mark(colour, double ? 0.75 : 1.5, 0.3, 0.16)], 200)])),
  slate: picture("slate", 4, 4, "white"),
  token: picture("token", 1, 1, "orange"),
  trees: MODES.map(name => picture(`tree-${name}`, 3, 3, "clear", [["green", "disc", 1.5, 1.5, 1.3]]))
};

/** The walls and doors on the map "gates", as makeScene takes them. */
const GATES = [
  ...[...POSTS, ...FLAT_POSTS].map(([x, y, width, height]) => [x, y + (height / 2), x + width, y + (height / 2)]),
  ...Object.entries(DOORS).map(([colour, { c, ...animation }]) => ({ c, door: 1, animation: { texture: PICTURES.doors[colour], duration: 1000, ...animation } }))
];

/* -------------------------------------------- */
/*  The checks                                  */
/* -------------------------------------------- */

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

let browser;
try {
  fk("start", NAME);
  mkdirSync(SHOTS, { recursive: true });
  const { chromium } = await import(pathToFileURL(join(HOME, "node_modules/playwright-core/index.mjs")).href);
  browser = await chromium.launch({ channel: "chrome", headless: !process.env.HEADED, args: ["--enable-gpu", "--ignore-gpu-blocklist"] });
  const errors = [];
  let phase = "login";

  /** Open Foundry in a window of its own as this user. */
  const enter = async user => {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: URL_ });
    const page = await context.newPage();
    page.on("pageerror", e => errors.push(`[${phase}] ${e.stack ?? e}`));
    page.on("console", m => { if ( (m.type() === "error") && /grainserver|parallax|gspx|shader|webgl/i.test(m.text()) ) errors.push(`[${phase}] ${m.text()}`); });
    // Foundry warns when something uses a part of it that is on its way out, with where that was.
    page.on("console", m => { if ( (m.type() === "warning") && m.text().includes(`modules/${MOD}/`) ) errors.push(`[${phase}] ${m.text()}`); });
    page.enter = async () => {
      await page.goto(`${URL_}/join`);
      await page.selectOption('select[name="userid"], select[name="userId"]', { label: user }); // v13, v14
      await page.click('button[name="join"]');
      await page.waitForFunction(() => window.game?.ready === true, null, { timeout: 120000 });
      // Chrome plays no videos until the first click. The mouse stays where nothing in the test scenes reacts to it.
      await page.mouse.click(580, 570);
      await page.evaluate(measuring);
      // For screenshots of the canvas alone.
      await page.addStyleTag({ content: ".gspx-bare * { visibility: hidden !important } .gspx-bare #board { visibility: visible !important }" });
    };
    await page.enter();
    return page;
  };
  const page = await enter(USER);
  const needsReload = await page.evaluate(async MOD => {
    const conf = foundry.utils.deepClone(game.settings.get("core", "moduleConfiguration"));
    if ( conf[MOD] && !conf.foundrykeeper ) return false;
    await game.settings.set("core", "moduleConfiguration", { ...conf, [MOD]: true, foundrykeeper: false });
    return true;
  }, MOD);
  if ( needsReload ) { await page.waitForTimeout(1000); await page.enter(); }

  const about = await page.evaluate(MOD => {
    const { gl } = canvas.app.renderer, info = gl.getExtension("WEBGL_debug_renderer_info"), mod = game.modules.get(MOD);
    return { graphics: gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER), foundry: game.version, mode: canvas.performance.mode, active: mod?.active,
      api: Object.keys(mod?.api ?? {}), title: mod?.title, modules: game.modules.filter(m => m.active).map(m => m.id) };
  }, MOD);
  console.log(`graphics: ${about.graphics}\nFoundry ${about.foundry}, ${MODES[about.mode]} performance, modules: ${about.modules.join(", ")}`);
  check("Chrome draws on the graphics card", !/SwiftShader|llvmpipe|Basic Render/i.test(about.graphics), about.graphics);
  check("module active with API", about.active && (about.api.join() === "help,read,apply,look,showHeights"), about.api.join());
  check("title has the [Grainserver] prefix", about.title === "[Grainserver] Parallax", about.title);

  /** Do a group of checks. If one breaks, the others still run. */
  const group = async (name, run) => {
    if ( process.env.ONLY && !new RegExp(process.env.ONLY).test(name) ) return;
    phase = name;
    try { await run(); }
    catch ( e ) {
      check(`${name}: ran to the end`, false, e.message);
      await saveShot(`broken - ${name}`).catch(() => {});
      await page.enter().catch(() => {}); // What broke it can keep Foundry from drawing any other scene.
    }
  };
  const saveShot = (name, on = page) => on.screenshot({ path: join(SHOTS, `${name}.png`) });

  /** Look at the canvas alone, and find the markers on it. */
  const look = async (view, { on = page, save, share } = {}) => {
    await on.evaluate(async ([MOD, view]) => {
      document.body.classList.add("gspx-bare");
      if ( view ) game.modules.get(MOD).api.look(...view);
      await gspxTest.frames();
    }, [MOD, view]);
    await on.waitForTimeout(150); // Without this, one screenshot in twenty still shows the view from before.
    const png = await on.screenshot();
    if ( save ) writeFileSync(join(SHOTS, `${save}.png`), png);
    return on.evaluate(async ([png, share]) => { document.body.classList.remove("gspx-bare"); return gspxTest.find(png, share); }, [png.toString("base64"), share]);
  };
  /** Check that markers are where they should be. A view is a spot and how many squares there are from side to side. */
  const measure = async (name, view, spots, { strength = 1, slack = 2, ...more } = {}) => {
    const found = await look(view, more);
    const wanted = await (more.on ?? page).evaluate(([spots, strength]) => Object.fromEntries(Object.entries(spots)
      .map(([colour, spot]) => [colour, { at: gspxTest.place(...spot, strength), flat: gspxTest.place(...spot.slice(0, 2)) }])), [spots, strength]);
    const off = Object.entries(wanted).map(([colour, { at, flat }]) => {
      const seen = found[colour];
      const away = seen ? Math.hypot(seen.x - at[0], seen.y - at[1]) : Infinity;
      return { away, text: `${colour} ${seen ? away.toFixed(1) : "not seen"} of ${Math.hypot(at[0] - flat[0], at[1] - flat[1]).toFixed(0)}` };
    });
    check(name, off.every(({ away }) => away <= slack), `pixels off, of the lean: ${off.map(({ text }) => text).join(", ")}`);
  };

  const makeScene = (name, background, { scene = {}, tiles = [], tokens = [], lights = [], walls = [], plan } = {}) => page.evaluate(
    async ([MOD, name, src, scene, tiles, tokens, lights, walls, plan]) => {
      const levels = !!foundry.documents.Level; // Foundry v14 or later
      const made = await Scene.create(foundry.utils.mergeObject({
        name: `GSPX ${name}`, width: 2000, height: 1500, padding: 0.25, tokenVision: false, thumb: null,
        ...(levels ? { levels: [{ _id: "defaultLevel0000", name: "Map", background: { src } }] } : { background: { src } }),
        grid: { size: 100, distance: 5, units: "ft", alpha: 0 }, environment: { globalLight: { enabled: true } }
      }, scene));
      const { sceneX, sceneY, size } = made.getDimensions();
      const place = ({ at: [x, y, w, h], ...data }) => ({ x: sceneX + (x * size), y: sceneY + (y * size), width: w * size, height: h * size, ...data });
      // In v14 a tile sits on its anchor. When a world is brought over from v13, that becomes the corner of most tiles and
      // the middle of the others, so there are some of both here.
      const anchored = ({ src, occlusion, ...tile }, i) => {
        const { x, y, width, height, rotation = 0, ...data } = place(tile);
        const both = { width, height, rotation, ...data };
        if ( !levels ) return { texture: { src }, x, y, ...both, ...(occlusion ? { occlusion } : {}) };
        const anchor = i % 2 ? 0.5 : 0, angle = Math.toRadians(rotation), dx = (anchor - 0.5) * width, dy = (anchor - 0.5) * height;
        return {
          texture: { src, anchorX: anchor, anchorY: anchor }, ...both,
          x: Math.round(x + (width / 2) + (dx * Math.cos(angle)) - (dy * Math.sin(angle))),
          y: Math.round(y + (height / 2) + (dx * Math.sin(angle)) + (dy * Math.cos(angle))),
          ...(occlusion ? { occlusion: { modes: [occlusion.mode], alpha: occlusion.alpha } } : {})
        };
      };
      await made.createEmbeddedDocuments("Tile", tiles.map(anchored));
      await made.createEmbeddedDocuments("Token", tokens.map(({ at: [x, y], src, ...token }) => ({ x: sceneX + (x * size), y: sceneY + (y * size), texture: { src }, ...token })));
      await made.createEmbeddedDocuments("AmbientLight", lights.map(({ at: [x, y], ...light }) => ({ x: sceneX + (x * size), y: sceneY + (y * size), ...light })));
      await made.createEmbeddedDocuments("Wall", walls.map(wall => (Array.isArray(wall) ? { c: wall } : wall))
        .map(({ c, ...data }) => ({ c: c.map((value, i) => (i % 2 ? sceneY : sceneX) + (value * size)), ...data })));
      if ( plan ) await game.modules.get(MOD).api.apply(made, plan);
      return made.id;
    }, [MOD, name, background, scene, tiles, tokens, lights, walls, plan]);
  const show = async (id, on = page) => {
    await on.evaluate(async id => { if ( canvas.scene?.id !== id ) await game.scenes.get(id).view(); }, id);
    await on.waitForFunction(id => canvas.ready && (canvas.scene?.id === id), id, { timeout: 60000 });
    await on.waitForTimeout(500);
  };
  const setStrength = value => page.evaluate(([MOD, value]) => game.settings.set(MOD, "strength", value), [MOD, value]);
  /** Look through the eyes of the first token on screen, or of the one that stands closest to this place. */
  const see = async near => {
    await page.evaluate(near => {
      const { sceneX, sceneY, size } = canvas.dimensions, away = ({ center: { x, y } }) => Math.hypot(((x - sceneX) / size) - near[0], ((y - sceneY) / size) - near[1]);
      canvas.tokens.activate();
      canvas.tokens.placeables.reduce((best, token) => (near && (away(token) < away(best)) ? token : best)).control();
    }, near);
    await page.waitForTimeout(1000);
  };
  /** How many filters of the module there are on what is seen now, on what was seen before and on the light. */
  const added = () => page.evaluate(() => {
    const { background, coloration, illumination } = canvas.effects;
    return [canvas.masks.vision, canvas.visibility, illumination, coloration, background.lighting].map(c => (c.filters ?? []).filter(f => f.uniforms.guideTexture).length).join();
  });
  /** Put a wall on the scene on screen. Were the heights of the map worked out again for it? */
  const reshapedBy = (c, more = {}) => page.evaluate(async ([c, more]) => {
    const { sceneX, sceneY, size } = canvas.dimensions, { levelTextures, background } = canvas.primary;
    const { uniforms } = (levelTextures?.find(m => m.name === `Level.${canvas.scene.firstLevel.index}.background`) ?? background).shader, before = uniforms.reliefHeights;
    await canvas.scene.createEmbeddedDocuments("Wall", [{ c: c.map((value, i) => (i % 2 ? sceneY : sceneX) + (value * size)), ...more }]);
    await new Promise(done => setTimeout(done, 700));
    return uniforms.reliefHeights !== before;
  }, [c, more]);

  phase = "getting ready";
  const activeBefore = await page.evaluate(async ([MOD, PLAYER]) => {
    if ( game.paused ) await game.togglePause(false, { broadcast: true });
    for ( const scene of game.scenes.filter(s => s.name.startsWith("GSPX ")) ) await scene.delete();
    for ( const user of game.users.filter(u => u.name === PLAYER) ) await user.delete();
    await game.settings.set(MOD, "strength", 100);
    return game.scenes.active?.id ?? null;
  }, [MOD, PLAYER]);
  const WHOLE = [10, 7.5, 22];

  // Several groups go back to this one.
  const areas = await makeScene("Areas", PICTURES.areas, { plan: AREAS, tokens: [{ name: "GSPX Token", at: [8, 1], src: PICTURES.token }] });
  await group("areas of the map", async () => {
    await show(areas);
    const spots = { ...AREA_MARKS, orange: [8.5, 1.5, 0] };
    await measure("each part of the map leans by its height, and the hill's foot and the token stay put", WHOLE, spots, { save: "1 areas" });
    await measure("the same closer in and from another side", [8, 9, 15], { yellow: AREA_MARKS.yellow, green: AREA_MARKS.green, blue: AREA_MARKS.blue }, { save: "1 areas, closer" });
    await look(WHOLE);
    const cut = await page.evaluate(() => ({ inside: gspxTest.pixel(19.9, 7.5), beyond: gspxTest.pixel(20.1, 7.5), away: gspxTest.pixel(21, 7.5) }));
    check("a raised part at the edge of the map is cut off there", (Math.min(...cut.inside) > 200) && (String(cut.beyond) === String(cut.away)), JSON.stringify(cut));
    // From the block's top, across its side, to the ground in front of it, a few pixels before and after each edge.
    const side = await page.evaluate(() => [[18.1, 60], [17.96, 60], [18.04, 0], [17.96, 0]].map(([x, height]) => gspxTest.pixel(x, 7.5, height)[0]));
    const [top, high, low, ground] = side;
    check("a sheer side is sharp at its top and at its foot, and has the colour of the block and not of the line around it, darker towards the foot",
      (top > 250) && (Math.abs(high - 206) < 15) && (Math.abs(low - 159) < 15) && (ground < 125), side.join(", "));
    await setStrength(200);
    await measure("at 200% everything leans twice as far", WHOLE, spots, { strength: 2, slack: 3 });
    await setStrength(0);
    await measure("at 0 the map is flat", WHOLE, spots, { strength: 0, slack: 1 });
    const core = await page.evaluate(() => canvas.primary.background.shader.constructor.name);
    check("at 0 Foundry's own shader draws the map", core === "PrimaryBaseSamplerShader", core);
    await setStrength(100);
    await measure("back at 100% it leans again", WHOLE, spots);
  });

  await group("steep slopes and thin walls", async () => {
    await show(await makeScene("Cliffs", PICTURES.cliffs, {
      tiles: [{ src: PICTURES.cliff, at: [1, 5.5, 4, 4] }],
      plan: {
        // The wall is thinner than a cell of the map's sheet of heights, of which there are 32 to a square.
        areas: [{ name: "Cliff", shape: "rooted", height: 150, slope: 0.1, box: [15, 5.5, 4, 4] }, { name: "Wall", height: 60, box: [13 + (0.2 / 32), 1, 0.6 / 32, 3] }],
        tiles: [{ tile: "cliff.png", shape: "rooted", height: 150, slope: 0.1 }]
      }
    }));
    await look(WHOLE, { save: "1 cliffs" });
    // All over each slope, and halfway up the wall.
    const [tile, area, wall] = await page.evaluate(() => {
      const slope = x => Array.from({ length: 500 }, (_, i) => gspxTest.pixel(x, 6.5 + (0.5 * (i % 5)), 10 + (1.3 * Math.floor(i / 5))));
      return [slope(4.95), slope(15.05), [1.5, 2.5, 3.5].map(y => gspxTest.pixel(13, y, 30))].map(pixels => Math.min(...pixels.flat()));
    });
    check("a steep slope has the picture's own colours, on a tile and on the map", Math.min(tile, area) > 250, `darkest: ${tile}, ${area}`);
    check("the side of a very thin wall isn't see-through", Math.abs(wall - 191) < 15, String(wall));
  });

  /** Do something with the tile on screen that has this picture. */
  const tile = (file, run, ...args) => page.evaluate(([file, source, args]) => {
    const tile = canvas.tiles.placeables.find(t => t.document.texture.src.endsWith(`/${file}`));
    return new Function("tile", "args", `return (${source})(tile, ...args)`)(tile, args);
  }, [file, run.toString(), args]);
  await group("sheer sides", async () => {
    const around = angle => [14 + (2 * Math.cos((angle * Math.PI) / 180)), 3 + (2 * Math.sin((angle * Math.PI) / 180))];
    await show(await makeScene("Sides", PICTURES.sides, {
      plan: {
        areas: [
          { name: "Wall", height: 60, box: [3, 6, 14, 1] }, { name: "Block", height: 60, box: [3, 10, 2, 2] },
          { name: "Low blocks", height: 20, box: [[5.05, 10, 2, 2], [1, 10.5, 2, 1.5]] }, { name: "Pillar", height: 60, outline: Array.from({ length: 24 }, (_, i) => around(15 * i)) }
        ]
      }
    }));
    /** How bright these spots are halfway up a side. */
    const halfway = spots => page.evaluate(spots => spots.map(([x, y]) => gspxTest.pixel(x, y, 30)[0]), spots);
    await look([10, 3, 22], { save: "1 sides" });
    const wall = await halfway(Array.from({ length: 260 }, (_, i) => [3.6 + (i / 20), 6]));
    check("lines across the top of a wall don't run down its side", Math.max(...wall) - Math.min(...wall) < 8, `from ${Math.min(...wall)} to ${Math.max(...wall)}`);
    await look([9.5, 3, 13], { save: "1 sides, pillar" });
    const pillar = await page.evaluate(() => Array.from({ length: 81 }, (_, i) => {
      // Between two corners, 15 degrees apart, an edge is a little nearer the middle than they are.
      const angle = 140 + i, turn = degrees => (degrees * Math.PI) / 180, away = (2 * Math.cos(turn(7.5))) / Math.cos(turn((angle % 15) - 7.5));
      return gspxTest.brightness(14 + (away * Math.cos(turn(angle))), 3 + (away * Math.sin(turn(angle))), 30);
    }));
    const jump = Math.max(...pillar.slice(1).map((value, i) => Math.abs(value - pillar[i])));
    check("the light changes evenly round a pillar with 24 edges", (jump < 3) && (Math.max(...pillar) - Math.min(...pillar) > 20),
      `from ${Math.min(...pillar).toFixed(1)} to ${Math.max(...pillar).toFixed(1)}, by at most ${jump.toFixed(1)} for each degree`);
    await look([5.025, 11, 8], { save: "1 sides, gap" });
    const gap = await page.evaluate(() => Array.from({ length: 17 }, (_, i) => gspxTest.pixel(5.025, 10.2 + (i / 10))));
    check("a gap of a twentieth of a square between a high and a low block stays open", gap.every(([r, g, b]) => (r < 170) && (g < 60) && (b > 200)), gap[8].join(", "));
    await look([2, 9, 8], { save: "1 sides, end" });
    const [middle, end] = await page.evaluate(() => [2, 2.97].map(x => gspxTest.pixel(x, 10.5, 10)));
    check("the side of a low block keeps its colour right up to the high one that it ends at", middle.every((value, i) => Math.abs(value - end[i]) < 10),
      `${middle.join(", ")} and ${end.join(", ")}`);
  });

  let tiles;
  await group("tiles", async () => {
    // A moving picture too, made here because Foundry's own ones have no markers.
    const video = await page.evaluate(async FILES => {
      const drawing = Object.assign(document.createElement("canvas"), { width: 100, height: 100 }), pen = drawing.getContext("2d");
      const recorder = new MediaRecorder(drawing.captureStream(20), { mimeType: "video/webm" }), parts = [];
      recorder.ondataavailable = event => parts.push(event.data);
      const stopped = new Promise(done => { recorder.onstop = done; });
      recorder.start();
      for ( let i = 0; i < 20; i++ ) {
        pen.fillStyle = "rgb(255 128 0)"; pen.fillRect(0, 0, 100, 100);
        pen.fillStyle = "white"; pen.fillRect(0, 0, 100, i % 2 ? 6 : 3);
        await new Promise(done => setTimeout(done, 50));
      }
      recorder.stop();
      await stopped;
      const { path } = await foundry.applications.apps.FilePicker.implementation.upload("data", FILES, new File(parts, "fire.webm", { type: "video/webm" }), {}, { notify: false });
      return path;
    }, FILES);
    tiles = await makeScene("Tiles", PICTURES.floor, {
      plan: {
        areas: [{ name: "Slab", height: 30, box: [2, 2, 4, 4] }],
        tiles: [
          { tile: "chain.png", shape: "level", height: 30 }, { tile: "rock.png", shape: "rooted", height: 30, slope: 0.5 },
          { tile: "spire.png", shape: "leaning", height: 40, direction: 90 }, { tile: "roof.png", shape: "level", height: 20 }
        ]
      },
      tiles: [
        { src: PICTURES.rug, at: [3, 3, 2, 2] }, { src: PICTURES.chain, at: [13, 3, 3, 1], elevation: 20 }, { src: PICTURES.rock, at: [2, 9.5, 3, 3] },
        { src: PICTURES.spire, at: [13, 10.5, 4, 1], elevation: 20 }, { src: PICTURES.flag, at: [9.5, 1, 1, 1], elevation: 20 },
        { src: PICTURES.roof, at: [8.5, 6, 3, 3], elevation: 20, occlusion: { mode: 1, alpha: 0 } }, { src: video, at: [4.8, 2.1, 1, 1], sort: 5 }
      ],
      tokens: [{ name: "GSPX Token", at: [9.5, 7], src: PICTURES.floor }]
    });
    await show(tiles);
    await page.waitForTimeout(1500);
    await measure("tiles lean by their shape and height; one on raised floor goes with it, and an overhead one without a height is flat", WHOLE, TILE_MARKS, { save: "2 tiles" });
    await measure("a moving picture on raised floor leans too", [8, 6, 16], { orange: [5.3, 2.63, 30] }, { slack: 4 });

    await tile("spire.png", tile => tile.document.update({ rotation: 90, x: tile.document.x - 100, y: tile.document.y - 100 }, { animate: false }));
    await measure("a turned tile leans towards its own raised end", WHOLE, { red: [14, 11.5, TILE_MARKS.red[2]], blue: [14, 8.5, TILE_MARKS.blue[2]] });
    await tile("spire.png", tile => tile.document.update({ rotation: 0, x: tile.document.x + 100, y: tile.document.y + 100, "texture.scaleX": -1 }, { animate: false }));
    await measure("so does a mirrored one", WHOLE, { red: [13.5, 11, TILE_MARKS.red[2]], blue: [16.5, 11, TILE_MARKS.blue[2]] });
    await tile("spire.png", tile => tile.document.update({ "texture.scaleX": 1 }, { animate: false }));

    await tile("chain.png", tile => { canvas.tiles.activate(); tile.control(); });
    await page.waitForTimeout(300);
    await measure("a selected tile is flat, in line with its frame", WHOLE, { cyan: [14.5, 3.5, 0], magenta: TILE_MARKS.magenta }, { save: "2 tiles, chain selected" });
    await tile("chain.png", tile => { tile.release(); canvas.tokens.activate(); });
    await measure("it leans again once it is let go", WHOLE, { cyan: TILE_MARKS.cyan });

    const before = await look(WHOLE);
    await page.evaluate(() => canvas.tokens.placeables[0].control());
    await page.waitForTimeout(1500);
    const under = await look(WHOLE, { save: "2 tiles, token under the roof" });
    await page.evaluate(() => canvas.tokens.releaseAll());
    await page.waitForTimeout(1500);
    const after = await look(WHOLE);
    const counts = [before, under, after].map(found => found.purple?.count ?? 0);
    check("a roof still fades for the token under it, and comes back", (counts[0] > 20000) && (counts[1] < 500) && (counts[2] > 20000), `pixels of roof: ${counts.join(", ")}`);

    await tile("rug.png", (tile, src) => tile.document.update({ "texture.src": src }), PICTURES.slate);
    await page.waitForTimeout(500);
    const deleted = await tile("rock.png", async tile => { await tile.document.delete(); await gspxTest.frames(); return canvas.tiles.placeables.length; });
    check("changing a tile's picture and deleting a tile work", deleted === 6, `${deleted} tiles left`);
  });

  await group("lamps on a raised wall, and a block", async () => {
    await show(await makeScene("Standing", PICTURES.standing, {
      plan: {
        areas: [{ name: "Wall", height: 200, box: [8, 4, 0.5, 7] }, { name: "Block", height: 60, box: [16, 3, 2, 3] }],
        tiles: [{ tile: "lamp-magenta.png", shape: "level", height: 30 }, { tile: "crate.png", shape: "block", height: 60 }, { tile: "lamp-cyan.png", shape: "level", height: 30 }]
      },
      tiles: [{ src: PICTURES.magentaLamp, at: [7, 7, 1, 1] }, { src: PICTURES.crate, at: [15, 8, 4, 5] }, { src: PICTURES.cyanLamp, at: [8.5, 7, 1, 1] }]
    }));
    const LEFT = [3.5, 7.5, 20], RIGHT = [13, 7.5, 20], magenta = [7.5, 7.5, 30], cyan = [9, 7.5, 30], yellow = [17, 10.5, 60];
    const isHidden = async (name, colour, view) => {
      const seen = (await look(view))[colour];
      check(name, !seen, seen ? `${seen.count} pixels of its mark are seen` : "");
    };
    await measure("from the right, the lamp on the right of a raised wall is seen", RIGHT, { cyan }, { save: "2 lamps on a wall, from the right" });
    await isHidden("and the lamp on its left is hidden behind it", "magenta", RIGHT);
    await measure("from the left, the lamp on the left is seen", LEFT, { magenta }, { save: "2 lamps on a wall, from the left" });
    await isHidden("and the one on the right is hidden", "cyan", LEFT);

    // From the top of a block, across its side, to the ground in front of it, a few pixels before and after each edge.
    const side = y => page.evaluate(y => [[16.1, 60], [15.96, 60], [16.04, 0], [15.96, 0]].map(([x, height]) => gspxTest.pixel(x, y, height)), y);
    const off = (one, other) => Math.max(...one.flat().map((value, i) => Math.abs(value - other.flat()[i])));
    await look(WHOLE, { save: "2 a block" });
    const map = await side(4.5), block = await side(10.5);
    check("a block has sides in its own colour, like those of a raised part of the map",
      block.slice(1, 3).every(([, green, blue]) => (blue > 100) && (green < 25)) && (off(map, block) < 12), JSON.stringify({ map, block }));
    await tile("crate.png", tile => tile.document.update({ rotation: 180 }, { animate: false }));
    await look(WHOLE);
    const turned = await side(10.5);
    check("turned upside down it is still lit from the same side", off(block, turned) < 12, JSON.stringify({ block, turned }));

    await tile("crate.png", tile => { canvas.tiles.activate(); tile.control(); });
    await tile("lamp-magenta.png", tile => tile.control({ releaseOthers: false }));
    await page.waitForTimeout(300);
    const flat = ([x, y]) => [x, y, 0];
    await measure("selected, the block is flat, and the lamp behind the wall is seen where its frame is", RIGHT, { yellow: flat(yellow), magenta: flat(magenta) }, { save: "2 a block and a hidden lamp, selected" });
    await page.evaluate(() => { canvas.tiles.releaseAll(); canvas.tokens.activate(); });
    await measure("let go, the block stands up again", RIGHT, { yellow });
    await isHidden("and the lamp is behind the wall again", "magenta", RIGHT);
  });

  await group("a map that is a tile over a backdrop", async () => {
    await show(await makeScene("Backdrop", PICTURES.storm, {
      tiles: [{ src: PICTURES.island, at: [4, 3, 12, 9] }],
      plan: { origin: [4, 3], backdrop: -200, areas: [{ name: "Tower", height: 30, box: [1, 5, 2, 2] }] }
    }));
    await measure("the map tile follows heights measured from its corner, and the backdrop lies far below it", WHOLE, { cyan: [6, 9, 30], magenta: [15, 4, -200] }, { save: "3 backdrop" });
    const corners = await page.evaluate(() => [[0.2, 0.8], [19.8, 0.8], [19.8, 14.2], [0.2, 14.2]].map(([x, y]) => gspxTest.pixel(x, y)));
    check("the backdrop still fills the whole map", corners.every(c => String(c) === String(corners[0])), JSON.stringify(corners));
  });

  if ( await page.evaluate(() => !!foundry.documents.Level) ) await group("a scene with levels", async () => {
    const id = await makeScene("Levels", PICTURES.areas, {
      plan: AREAS,
      tiles: [{ src: PICTURES.chain, at: [3, 6, 3, 1] }, { src: PICTURES.rug, at: [9, 11, 2, 2], elevation: 20 }]
    });
    const upstairs = await page.evaluate(async ([id, src]) => {
      const scene = game.scenes.get(id), [map] = scene.levels.contents;
      await map.update({ elevation: { bottom: 0, top: 20 } });
      // Sorted before the map, so that the map isn't the first level in that sense.
      const [level] = await scene.createEmbeddedDocuments("Level", [{
        name: "Upstairs", sort: map.sort - 100, elevation: { bottom: 20, top: 40 }, background: { src }, visibility: { levels: [map.id] }
      }]);
      return level.id;
    }, [id, PICTURES.upstairs]);
    const go = async level => {
      await page.evaluate(async ([id, level]) => { const scene = game.scenes.get(id); await scene.view({ level: level ?? scene.firstLevel.id }); }, [id, level]);
      await page.waitForFunction(level => canvas.ready && (!level || (canvas.level?.id === level)), level, { timeout: 60000 });
      await page.waitForTimeout(700);
    };
    const { yellow, green, red, blue } = AREA_MARKS; // The tiles have the other colours.
    await go(null);
    await measure("the map leans on its own level", WHOLE, { yellow, green, red, blue }, { save: "3 levels, the map" });
    await go(upstairs);
    await measure("seen from the level above, the map still leans and that level's own picture is flat", WHOLE, { yellow, green, red, blue, purple: [10.5, 13.5, 0] }, { save: "3 levels, upstairs" });
    const flat = await page.evaluate(() => {
      const shaderOf = level => canvas.primary.levelTextures.find(m => m.name === `Level.${level.index}.background`)?.shader.constructor.name;
      return { upstairs: shaderOf(canvas.level), map: shaderOf(canvas.scene.firstLevel) };
    });
    check("only the map's own picture has the module's shader", (flat.upstairs === "PrimaryBaseSamplerShader") && (flat.map === "ReliefShader"), JSON.stringify(flat));
    await go(null);
    await measure("and back on the map's level", WHOLE, { yellow, green, red, blue });
    const reshaped = [await reshapedBy([18, 6, 18, 9], { levels: [upstairs] }), await reshapedBy([18, 6, 18, 9])];
    check("a wall along a raised part only counts on the map's own level", reshaped.join() === "false,true", reshaped.join());
    const plan = await page.evaluate(([MOD, id]) => game.modules.get(MOD).api.read(id), [MOD, id]);
    const overhead = picture => plan.tiles.find(tile => tile.picture === picture)?.overhead; // Foundry lists new tiles in any order.
    check("its plan names the picture of the map", (plan.map === "areas.png") && (overhead("chain.png") === false) && (overhead("rug.png") === true), JSON.stringify([plan.map, plan.tiles]));
  });

  await group("a height picture", async () => {
    await show(await makeScene("Picture", PICTURES.areas, { plan: { picture: PICTURES.grey, white: 30, black: 0 } }));
    await measure("white parts of the height picture are raised", WHOLE, { magenta: AREA_MARKS.magenta, cyan: [15.5, 3.5, 0] });
  });

  await group("light", async () => {
    const dark = keepsLightOut => ({
      scene: { environment: { darknessLevel: 1, globalLight: { enabled: false } } },
      tiles: [{ src: PICTURES.slate, at: [13, 5.5, 4, 4], elevation: 20, restrictions: { light: keepsLightOut } }],
      lights: [{ at: [15, 7.5], walls: false, config: { bright: 35, dim: 35, attenuation: 0 } }],
      plan: { tiles: [{ tile: "slate.png", shape: "level", height: 80 }] }
    });
    const lit = {};
    for ( const keepsLightOut of [true, false] ) {
      await show(await makeScene(`Dark ${keepsLightOut}`, PICTURES.floor, dark(keepsLightOut)));
      await page.waitForTimeout(1000);
      await look(WHOLE, { save: `4 light, roof ${keepsLightOut ? "keeps it out" : "is lit"}` });
      lit[keepsLightOut] = await page.evaluate(() => [[13.12, 7.5], [15, 7.5], [17.4, 7.5], [18.2, 7.5]].map(([x, y]) => Math.max(...gspxTest.pixel(x, y))));
    }
    const [floor, roof, lean, beyond] = lit.true;
    check("a roof that keeps light out is dark where it is seen, not where it lies", (floor > 90) && (roof < 80) && (lean < 80) && (beyond > 90), JSON.stringify(lit));
    check("a roof that doesn't is lit", (lit.false[1] > 150) && (lit.false[2] > 150), JSON.stringify(lit.false));
  });

  await group("tile settings", async () => {
    await show(tiles);
    const flag = await page.evaluate(() => canvas.tiles.placeables.find(t => t.document.elevation === 20 && t.document.texture.src.endsWith("/flag.png")).id);
    const flags = () => page.evaluate(([MOD, id]) => canvas.scene.tiles.get(id)._source.flags[MOD] ?? null, [MOD, flag]);
    const open = async () => {
      await page.evaluate(async id => { canvas.tiles.activate(); const tile = canvas.tiles.get(id); tile.control(); await tile.document.sheet.render({ force: true }); }, flag);
      await page.click('.tile-config nav [data-tab="parallax"]');
      await page.waitForSelector('.tile-config section[data-tab="parallax"].active');
    };
    const GREEN = [10, 1.5];
    await open();
    const names = () => page.$$eval('.tile-config section[data-tab="parallax"] .form-group:not([hidden]) label', labels => labels.map(l => l.textContent.trim().split(" (")[0]));
    const first = await names();
    await page.selectOption('.tile-config select[name$=".shape"]', "leaning");
    const leaning = await names();
    await page.selectOption('.tile-config select[name$=".shape"]', "level");
    await page.waitForTimeout(300);
    const level = await names();
    await saveShot("5 tile settings");
    check("the tab shows only the fields that the shape uses", (first.join() === "Shape") && (leaning.join() === "Shape,Height,Stands at,Raised end") && (level.join() === "Shape,Height"), JSON.stringify({ first, leaning, level }));
    const suggested = await page.inputValue('.tile-config input[name$=".height"]');
    check("an overhead tile starts out at its elevation", suggested === "20", suggested);
    await page.fill('.tile-config input[name$=".height"]', "60");
    await page.press('.tile-config input[name$=".height"]', "Tab");
    await page.waitForTimeout(300);
    await measure("a change shows straight away, before it is saved", WHOLE, { green: [...GREEN, 60] });
    await page.evaluate(id => canvas.scene.tiles.get(id).sheet.close(), flag);
    await page.evaluate(() => { canvas.tiles.releaseAll(); });
    await page.waitForTimeout(500);
    await measure("closing the window without saving takes it back", WHOLE, { green: [...GREEN, 0] });
    check("and nothing was saved", (await flags()) === null, JSON.stringify(await flags()));

    await open();
    await page.selectOption('.tile-config select[name$=".shape"]', "level");
    await page.fill('.tile-config input[name$=".height"]', "45");
    await page.click(".tile-config .form-footer button[type=submit]");
    await page.waitForSelector(".tile-config", { state: "detached" });
    await page.evaluate(() => { canvas.tiles.releaseAll(); canvas.tokens.activate(); });
    await page.waitForTimeout(500);
    await measure("saving keeps it", WHOLE, { green: [...GREEN, 45] });
    check("with the settings that the shape uses", (await flags())?.shape === "level" && (await flags())?.height === 45, JSON.stringify(await flags()));
  });

  await group("scene settings", async () => {
    await show(areas);
    const saved = () => page.evaluate(MOD => canvas.scene._source.flags[MOD].areas.map(a => `${a.name} ${a.height}`).join(), MOD);
    const open = async () => {
      await page.evaluate(() => canvas.scene.sheet.render({ force: true }));
      await page.click('.scene-config nav [data-tab="parallax"]');
      await page.waitForSelector('.scene-config section[data-tab="parallax"].active');
    };
    const change = async (name, value) => {
      const field = page.locator(".scene-config").getByLabel(new RegExp(`^${name}`));
      await field.fill(String(value));
      await field.press("Tab");
      await page.waitForTimeout(300);
    };
    await open();
    await saveShot("6 scene settings");
    await change("Slab", 60);
    await measure("a new height shows straight away", WHOLE, { magenta: [4.5, 3.5, 60], cyan: AREA_MARKS.cyan });
    await page.evaluate(() => canvas.scene.sheet.close());
    await page.waitForTimeout(500);
    await measure("closing the window without saving takes it back", WHOLE, { magenta: AREA_MARKS.magenta });

    await open();
    await change("Pit", -60);
    await page.click('.scene-config button[aria-label="Remove Slab"]');
    await page.waitForTimeout(300);
    await measure("removing an area shows straight away", WHOLE, { magenta: [4.5, 3.5, 0], cyan: [15.5, 3.5, -60] });
    await page.click(".scene-config .form-footer button[type=submit]");
    await page.waitForSelector(".scene-config", { state: "detached" });
    await page.waitForTimeout(500);
    check("saving keeps the changes", (await saved()) === "Pit -60,Hill 60,Ramp 20,Edge 60", await saved());
    await measure("and the map stays that way", WHOLE, { magenta: [4.5, 3.5, 0], cyan: [15.5, 3.5, -60], yellow: AREA_MARKS.yellow });

    await open();
    await page.click('.scene-config button:text-is("Copy plan")');
    await page.waitForTimeout(500);
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    check("Copy plan gives the plan as text, one line per area", /^ {4}\{"name":"Pit","shape":"level","height":-60,"box":\[14,2,3,3\]\},$/m.test(copied), copied.slice(0, 300));
    const paste = async text => {
      await page.click('.scene-config button:text-is("Paste plan")');
      await page.fill('dialog textarea[name="plan"]', text);
      await page.click('dialog button[data-action="ok"]');
      await page.waitForTimeout(700);
    };
    await paste('{ "areas": [{ "name": "Pit", "heigth": 5 }] }');
    const notice = await page.$$eval("#notifications li", list => list.map(li => li.textContent.trim()).join(" | "));
    check("a plan with a mistake is refused in plain words", /there is no setting called heigth/.test(notice) && ((await saved()) === "Pit -60,Hill 60,Ramp 20,Edge 60"), notice);
    await saveShot("6 scene settings, a mistake in a plan");
    await page.evaluate(() => ui.notifications.clear());
    await change("Pit", -5); // This isn't saved, so the plan takes its place.
    await paste(JSON.stringify(AREAS));
    check("Paste plan puts the areas back", (await saved()) === "Pit -30,Hill 60,Ramp 20,Edge 60,Slab 30", await saved());
    const listed = await page.$$eval('.scene-config section[data-tab="parallax"] label', labels => labels.map(l => l.textContent.split(" ")[0]).join());
    check("and the open window shows them", /Slab/.test(listed), listed);
    await measure("the pasted plan is what is on the map, with the window still open", WHOLE, AREA_MARKS, { save: "6 after pasting" });
    await change("Pit", -5);
    await paste(JSON.stringify(AREAS));
    await measure("so it is when that plan was in use already", WHOLE, AREA_MARKS);
    const depth = await page.locator(".scene-config").getByLabel(/^Pit/).inputValue();
    check("and the window forgets the unsaved change too", depth === "-30", depth);
    await page.evaluate(() => canvas.scene.sheet.close());
    await page.waitForTimeout(300);
    await measure("closing the window keeps the pasted plan", WHOLE, AREA_MARKS);
  });

  await group("heights view", async () => {
    await show(areas);
    await page.click('#scene-controls [data-control="tiles"]');
    const button = '#scene-controls [data-tool="parallaxHeights"]';
    await page.waitForSelector(button);
    await page.click(button);
    await page.waitForTimeout(500);
    const names = () => page.evaluate(() => { const list = []; const walk = o => { if ( typeof o.text === "string" ) list.push(o.text); o.children?.forEach(walk); }; walk(canvas.interface); return list.filter(text => text.includes("ft")); });
    const words = await names();
    check("it names each area with its height", ["Slab\n30 ft", "Pit\n-30 ft", "Hill\n60 ft"].every(w => words.includes(w)), JSON.stringify(words));
    await page.evaluate(() => canvas.scene.sheet.render({ force: true }));
    await page.click('.scene-config nav [data-tab="parallax"]');
    const field = page.locator(".scene-config").getByLabel(/^Slab/);
    await field.fill("45");
    await field.press("Tab");
    await page.waitForTimeout(300);
    const unsaved = await names();
    await page.evaluate(() => canvas.scene.sheet.close());
    await page.waitForTimeout(500);
    const closed = await names();
    check("it shows a height that isn't saved yet, until the window is closed", unsaved.includes("Slab\n45 ft") && closed.includes("Slab\n30 ft"), JSON.stringify([unsaved, closed]));
    await page.evaluate(MOD => game.modules.get(MOD).api.look(10, 7.5, 22), MOD);
    await page.waitForTimeout(300);
    await saveShot("7 heights view");
    await measure("everything is flat in it", WHOLE, { yellow: [4.5, 11, 0], red: [16.6, 11, 0] }, { slack: 4 });
    check("its button is on", (await page.getAttribute(button, "aria-pressed")) === "true");
    await page.click(button);
    await measure("switching it off brings the lean back", WHOLE, AREA_MARKS);
    await page.evaluate(MOD => game.modules.get(MOD).api.showHeights(), MOD);
    await page.waitForTimeout(300);
    const on = await page.getAttribute(button, "aria-pressed");
    await page.evaluate(MOD => game.modules.get(MOD).api.showHeights(false), MOD);
    await page.waitForTimeout(300);
    check("the API switches it too, and the button follows", (on === "true") && ((await page.getAttribute(button, "aria-pressed")) === "false"), `${on}, then ${await page.getAttribute(button, "aria-pressed")}`);

    // A quarter turn puts the top side of this tile on the right.
    await show(await makeScene("Turned", PICTURES.floor, {
      tiles: [{ src: PICTURES.spire, at: [8, 7, 4, 1], rotation: 90 }], plan: { tiles: [{ tile: "spire.png", shape: "level", height: 10 }] }
    }));
    await page.evaluate(MOD => game.modules.get(MOD).api.showHeights(), MOD);
    await page.waitForTimeout(300);
    await saveShot("7 heights view, a turned tile");
    const nameAndBox = () => page.evaluate(() => {
      const find = o => (o.text?.startsWith?.("spire.png") ? o : o.children?.map(find).find(Boolean)), name = find(canvas.interface);
      if ( !name ) return "gone";
      const { sceneX, sceneY, size } = canvas.dimensions, drawn = name.parent.children, box = drawn[drawn.indexOf(name) - 1].getLocalBounds();
      return [name.x, name.y, box.left, box.top, box.right, box.bottom].map((value, i) => Math.round(((value - (i % 2 ? sceneY : sceneX)) / size) * 10) / 10).join();
    });
    const turned = await nameAndBox();
    check("a turned tile's name and box are turned with it", turned === "10.5,7.5,9.5,5.5,10.5,9.5", turned);
    await page.evaluate(async () => { const { document: tile } = canvas.tiles.placeables[0]; await tile.update({ x: tile.x + (2 * canvas.dimensions.size) }); });
    await page.waitForTimeout(500);
    const moved = await nameAndBox();
    await page.evaluate(async () => { await canvas.tiles.placeables[0].document.delete(); });
    await page.waitForTimeout(500);
    const deleted = await nameAndBox();
    check("they go along when it is moved, and away when it is deleted", (moved === "12.5,7.5,11.5,5.5,12.5,9.5") && (deleted === "gone"), `${moved}, then ${deleted}`);
    await page.evaluate(MOD => game.modules.get(MOD).api.showHeights(false), MOD);
    await page.evaluate(() => canvas.tokens.activate());
  });

  await group("API", async () => {
    // In v14 the first and the last of these tiles sit on their corner, and the one between them on its middle.
    const other = await makeScene("Other", PICTURES.floor, {
      tiles: [{ src: PICTURES.chain, at: [1, 1, 3, 1], elevation: 20 }, { src: PICTURES.rug, at: [6, 8, 4, 2], rotation: 90 }, { src: PICTURES.rock, at: [12, 8, 4, 2], rotation: 90 }],
      tokens: [{ name: "GSPX Ghoul", at: [5, 5], src: PICTURES.token }]
    });
    const got = await page.evaluate(async ([MOD, id]) => {
      const { api } = game.modules.get(MOD), scene = game.scenes.get(id), chain = scene.tiles.find(tile => tile.texture.src.endsWith("/chain.png"));
      const flags = () => JSON.stringify([scene.flags[MOD] ?? null, chain.flags[MOD] ?? null]);
      const plan = { areas: [{ name: "Pit", height: -40, box: [4, 4, 3, 3] }], tiles: [{ tile: "chain.png", shape: "level", height: 25 }] };
      const seen = {};
      seen.empty = api.read(id);
      seen.dry = await api.apply(id, plan, { dryRun: true });
      seen.afterDry = flags();
      seen.applied = await api.apply("GSPX Other", plan);
      seen.after = api.read(scene);
      const mistake = await api.apply(scene, { size: [9, 9], areas: [{ name: "A" }, { name: "Pit", height: "deep" }], tiles: [{ tile: "nope.png", height: 3 }] }).catch(e => e.message);
      seen.mistake = mistake;
      seen.afterMistake = JSON.stringify(api.read(scene)) === JSON.stringify(seen.after);
      await api.apply(scene, { areas: [{ name: "Pit", height: -20 }] });
      seen.changed = api.read(scene).areas;
      await api.apply(scene, seen.applied.before, { replace: true });
      seen.undone = JSON.stringify(api.read(scene)) === JSON.stringify(seen.empty);
      seen.stopped = {};
      for ( const kind of ["Scene", "Tile"] ) {
        const hook = Hooks.on(`preUpdate${kind}`, () => false);
        const error = await api.apply(scene, plan).then(() => "none", e => e.message);
        Hooks.off(`preUpdate${kind}`, hook);
        seen.stopped[kind] = { error, unchanged: JSON.stringify(api.read(scene)) === JSON.stringify(seen.empty) };
      }
      seen.missing = await api.apply("GSPX Nowhere", plan).catch(e => e.message);
      seen.help = await api.help();
      seen.onScreen = canvas.scene.id === id;
      return seen;
    }, [MOD, other]);
    // Foundry can list the tiles of a scene in any order.
    const readBack = (plan, picture) => plan.tiles.find(tile => tile.picture === picture);
    const chain = readBack(got.empty, "chain.png");
    check("a scene that isn't on screen can be read: its size, tiles and places", !got.onScreen && (String(got.empty.size) === "20,15") && (String(chain.at) === "1,1,3,1") && chain.overhead, JSON.stringify(got.empty));
    const places = ["rug.png", "rock.png"].map(picture => readBack(got.empty, picture)).map(({ at, rotation = 0 }) => `${at} turned ${rotation}`).join("; ");
    check("a turned tile is read back where it lies, whether it sits on its middle or its corner", places === "6,8,4,2 turned 90; 12,8,4,2 turned 90", places);
    check("a dry run reports and saves nothing", !got.dry.saved && (got.dry.added.join() === "Pit") && (got.afterDry === "[null,null]"), JSON.stringify([got.dry, got.afterDry]));
    check("a plan is used, with a warning for the token that stands on lowered floor", got.applied.saved && (got.after.areas[0].height === -40) && (readBack(got.after, "chain.png").height === 25) && /GSPX Ghoul stands on Pit/.test(got.applied.warnings[0]), JSON.stringify(got.applied.warnings));
    check("every mistake is named at once, and nothing is saved", ["9 x 9", "A: it needs a height", "A: it needs an outline", 'Pit: height can\'t be "deep"', "nope.png: there is no such tile"].every(w => got.mistake.includes(w)) && got.afterMistake, got.mistake);
    check("a plan can change one thing", (got.changed.length === 1) && (got.changed[0].height === -20) && (String(got.changed[0].box) === "4,4,3,3"), JSON.stringify(got.changed));
    check("the plan from before undoes it all", got.undone);
    check("a plan that another module stops halfway changes nothing, and says why",
      Object.values(got.stopped).every(({ error, unchanged }) => unchanged && /another module stopped/.test(error)), JSON.stringify(got.stopped));
    check("an unknown scene is named", /no scene called GSPX Nowhere/.test(got.missing), got.missing);
    check("help returns the README", /^# \[Grainserver\] Parallax/.test(got.help) && got.help.includes("## The plan"), `${got.help.length} characters`);
  });

  await group("a player's screen", async () => {
    await page.evaluate(async ([PLAYER, id]) => {
      await User.create({ name: PLAYER, role: CONST.USER_ROLES.PLAYER });
      await game.scenes.get(id).activate();
    }, [PLAYER, areas]);
    const player = await enter(PLAYER);
    await show(areas, player);
    await measure("a player sees the same lean", WHOLE, AREA_MARKS, { on: player });
    const tools = await player.evaluate(() => ({ gm: game.user.isGM, button: !!ui.controls.controls.tiles?.tools.parallaxHeights?.visible }));
    check("and has no heights button", !tools.gm && !tools.button, JSON.stringify(tools));
    // Changes by the GM reach the player's screen.
    await page.evaluate(([MOD, id]) => game.modules.get(MOD).api.apply(id, { areas: [{ name: "Slab", height: 60 }] }), [MOD, areas]);
    await player.waitForTimeout(700);
    await measure("a change by the GM reaches the player", WHOLE, { magenta: [4.5, 3.5, 60] }, { on: player });
    await player.evaluate(() => game.logOut()).catch(() => {});
    await player.context().close();
  });

  /** How long a frame takes to draw while the view moves, and how many are shown each second. */
  const speed = (points, across) => page.evaluate(async ([MOD, points, across]) => {
    const { api } = game.modules.get(MOD), { gl } = canvas.app.renderer, pixel = new Uint8Array(4), count = 120;
    const at = i => { const t = (i / count) * points.length, [a, b] = [points[Math.floor(t) % points.length], points[(Math.floor(t) + 1) % points.length]]; return a.map((v, k) => v + ((b[k] - v) * (t % 1))); };
    const time = async strength => {
      await game.settings.set(MOD, "strength", strength);
      for ( let i = 0; i < 20; i++ ) { api.look(...at(i), across); canvas.app.render(); }
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      const start = performance.now();
      for ( let i = 0; i < count; i++ ) { api.look(...at(i), across); canvas.app.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); }
      return Number(((performance.now() - start) / count).toFixed(2));
    };
    const [flat, leaning] = [await time(0), await time(100)];
    let frames = 0;
    const start = performance.now();
    while ( performance.now() - start < 2000 ) { api.look(...at(frames++ % count), across); await new Promise(requestAnimationFrame); }
    return { flat, leaning, fps: Math.round((frames * 1000) / (performance.now() - start)) };
  }, [MOD, points, across]);

  await group("stairs", async () => {
    await show(await makeScene("Steps", PICTURES.steps, { plan: { areas: [{ name: "Steps", shape: "stairs", height: 30, direction: 90, steps: 2, box: [1, 1, 6, 3] }] } }));
    await measure("each step slopes from its raised front to the floor at its back", WHOLE, { red: [2.5, 2.5, 15], blue: [5.5, 2.5, 15] }, { save: "9 stairs" });
  });

  // Seen through the eyes of a token in the room on the left. The room on the right is out of its sight.
  const WALLS = [[3, 3, 17, 3], [17, 3, 17, 12], [17, 12, 3, 12], [3, 12, 3, 3], [12, 3, 12, 12]];
  const ring = [[2.85, 2.85], [17.15, 2.85], [17.15, 12.15], [2.85, 12.15]];
  const rooms = [[[3.15, 3.15], [11.85, 3.15], [11.85, 11.85], [3.15, 11.85]], [[12.15, 3.15], [16.85, 3.15], [16.85, 11.85], [12.15, 11.85]]];
  const setup = {
    walls: WALLS, plan: { areas: [{ name: "Walls", height: 30, outline: [ring, ...rooms] }] },
    tokens: [{ name: "GSPX Seer", at: [7, 7], src: PICTURES.token, sight: { enabled: true, range: 100 } }]
  };
  /** How bright spots are: the tops of the walls on the left, at the top and between the rooms, and the floors in the room, beyond the wall and next door. */
  const bright = async save => {
    await look(WHOLE, { save });
    return page.evaluate(() => Object.fromEntries(Object.entries({ left: [2.95, 6, 30], top: [7, 2.95, 30], between: [12.1, 6, 30], room: [5, 6, 0], beyond: [1.5, 6, 0], next: [15, 6, 0], far: [17.1, 6, 30] })
      .map(([name, spot]) => {
        const [r, g, b] = gspxTest.pixel(...spot), most = Math.max(r, g, b);
        // The tops are cyan. One with the colour of the floor is as wrong as a black one.
        return [name, (spot[2] && (most > 20) && (r > most / 2)) ? -1 : most];
      })));
  };
  const sees = ({ left, top, between }) => Math.min(left, top, between) > 150;
  /** Are the tops as bright as the floor beside them? */
  const matches = ({ left, top, between, room }) => [left, top, between].every(value => Math.abs(value - room) < 15);
  const hides = ({ beyond, next, far }) => Math.max(beyond, next, far) < 110;

  await group("raised walls", async () => {
    const day = await makeScene("Walls", PICTURES.rooms, { ...setup, scene: { tokenVision: true, fog: { exploration: true } } });
    await show(day);
    await see();
    let seen = await bright("9 walls, seen by a token");
    check("a token sees the tops of the walls around it, and nothing behind them", sees(seen) && matches(seen) && hides(seen), JSON.stringify(seen));
    await page.evaluate(() => game.modules.get("grainserver-parallax").api.showHeights());
    await page.evaluate(() => game.modules.get("grainserver-parallax").api.showHeights(false));
    // Here the wall between the rooms leans over the one that the token can't see. The floor right behind it stays hidden.
    await look([5, 7.5, 20], { save: "9 walls, over an unseen room" });
    const over = await page.evaluate(() => [[11.9, 12, 12.1], [12.25, 12.5]].map(across => [5, 6, 8].flatMap(y => across.map(x => Math.max(...gspxTest.pixel(x, y, 30))))));
    check("a top that leans over an unseen room is seen, and nothing of the room", (Math.min(...over[0]) > 150) && (Math.max(...over[1]) < 110), JSON.stringify(over));
    const drawn = await page.evaluate(async () => {
      const [mesh] = canvas.hidden.children.find(child => child.constructor.name === "ParallaxGuide").children, { render } = mesh;
      let count = 0;
      mesh.render = function(renderer) { count++; render.call(this, renderer); };
      await gspxTest.frames(10);
      const still = count;
      game.modules.get("grainserver-parallax").api.look(6, 7.5, 20);
      await gspxTest.frames(10);
      delete mesh.render;
      return { still, moved: count - still };
    });
    check("the guide to the tops is only drawn again when the view changes", (drawn.still === 0) && (drawn.moved === 1), JSON.stringify(drawn));

    // Next door: the walls it saw before stay as explored as the floor beside them.
    await page.evaluate(async () => {
      const { sceneX, sceneY, size } = canvas.dimensions;
      await canvas.scene.tokens.contents[0].update({ x: sceneX + (14 * size), y: sceneY + (7 * size) }, { animate: false, teleport: true });
    });
    await see();
    seen = await bright("9 walls, explored");
    check("what was seen before stays explored, tops of walls included", (seen.far > 150) && (seen.next > 150) && (seen.room > 20) && (seen.room < 200) && (Math.abs(seen.left - seen.room) < 15), JSON.stringify(seen));

    const speeds = await speed([[5, 7.5], [10, 4], [15, 7.5], [10, 11]], 22);
    check("the view moves smoothly with raised walls", speeds.fps >= 50, JSON.stringify(speeds));

    const reshaped = [await reshapedBy([7, 6, 8, 6]), await reshapedBy([3, 5, 3, 6])];
    check("a wall in the middle of a room leaves the heights as they are, and one along a raised wall doesn't", reshaped.join() === "false,true", reshaped.join());
    await page.evaluate(() => canvas.scene.deleteEmbeddedDocuments("Wall", [], { deleteAll: true }));
    await page.waitForTimeout(700);
    check("without walls that block sight everything is left to Foundry", (await added()) === "0,0,0,0,0", await added());

    const dark = { tokenVision: true, environment: { darknessLevel: 1, globalLight: { enabled: false } } };
    // With its luminosity turned up a lamp also shows the map's picture brighter than it is.
    const night = (at, more) => makeScene(`Night ${at}`, PICTURES.rooms, { ...setup, scene: dark, lights: [{ at, config: { bright: 60, dim: 60, attenuation: 0, luminosity: 0.7 } }], ...more });
    const crate = { name: "Crate", height: 29, box: [12.15, 8, 0.7, 0.6] };
    await show(await night([7, 5], { plan: { areas: [...setup.plan.areas, crate] } }));
    await see();
    seen = await bright("9 walls, a light in the room");
    check("a light in the room lights the tops of its walls", sees(seen) && matches(seen) && hides(seen) && ((await added()) === "1,1,1,1,1"), JSON.stringify(seen));
    // The crate stands next door, right at the wall between the rooms, and is almost as high as that.
    await look([12, 8.3, 5], { save: "9 walls, a crate next door" });
    const behind = await page.evaluate(() => [12.16, 12.17, 12.18, 12.25, 12.5].map(x => Math.max(...gspxTest.pixel(x, 8.3, 29))));
    check("what stands right behind a wall stays hidden, even if it is almost as high", Math.max(...behind) < 110, behind.join());
    await show(await night([15, 5]));
    await see();
    seen = await bright("9 walls, a light next door");
    check("a light next door doesn't show on them: they are as dim as the floor in the room", matches(seen) && (seen.room < 170), JSON.stringify(seen));
    // From here the wall between the rooms leans over the lit floor next door, or away from it.
    for ( const view of [[5, 7.5, 20], [16, 7.5, 20]] ) {
      await look(view, { save: `9 walls, a light next door, from ${view[0]}` });
      const tops = await page.evaluate(() => [5, 6, 8].flatMap(y => [11.95, 12, 12.05].map(x => Math.max(...gspxTest.pixel(x, y, 30)))));
      const floor = await page.evaluate(() => Math.max(...gspxTest.pixel(8, 5, 0)));
      check(`nor when the view is at ${view[0]}`, tops.every(top => Math.abs(top - floor) < 15), `${tops.join()}, floor ${floor}`);
    }
    // A Gamemaster sees both rooms. The top of the wall between them has the light from either, but its side only that of the room
    // on the left, which it faces from here.
    const facing = [];
    for ( const at of [[7, 5], [15, 5]] ) {
      await show(await night(at, { tokens: [] }));
      await look([5, 7.5, 20], { save: `9 walls, a light at ${at[0]}, for a Gamemaster` });
      facing.push(await page.evaluate(() => [[12, 6, 30], [11.87, 6, 15]].map(spot => Math.max(...gspxTest.pixel(...spot)))));
    }
    const [[top, side], [topNext, sideNext]] = facing;
    check("the top of a wall has the light of both rooms, and its side that of the room it faces", (Math.min(top, topNext) > 200) && (sideNext < 0.7 * side), JSON.stringify(facing));
    // Two walls at a sharp angle, with the lamp behind the one that goes down. Close to the corner, the floor in front of either
    // is past the other or right behind it. Neither gets any light from there.
    const sharp = [[[3.15, 3.15], [5.97, 3.15], [11.85, 6.09], [11.85, 11.85], [3.15, 11.85]], [[6.63, 3.15], [16.85, 3.15], [16.85, 11.85], [12.15, 11.85], [12.15, 5.91]]];
    await show(await night([5, 8], { tokens: [], walls: [...WALLS.slice(0, 4), [6, 3, 12, 6], [12, 6, 12, 12]], plan: { areas: [{ name: "Walls", height: 30, outline: [ring, ...sharp] }] } }));
    await look([16, 4.5, 22], { save: "9 walls, a sharp corner" });
    const corner = await page.evaluate(() => [
      [6.7, 6.8, 7, 7.5, 9, 11].map(x => [x, 3.13]), [0.75, 0.85, 1, 1.5, 3, 5].map(far => [6.06 + (0.894 * far), 2.88 + (0.447 * far)])
    ].map(spots => spots.map(([x, y]) => Math.max(...gspxTest.pixel(x, y, 15)))));
    check("a side has none of the light behind it or past the next wall, right into a sharp corner", Math.max(...corner.flat()) < 80, JSON.stringify(corner));
    // Where the wall between the rooms meets the one at the top: no bites out of the part beside the room, and nothing past it.
    await show(await night([7, 5]));
    await see();
    await look([16, 7.5, 20], { save: "9 walls, the side that faces an unseen room" });
    const turned = await page.evaluate(() => [[12, 6, 30], [12.13, 6, 15]].map(spot => Math.max(...gspxTest.pixel(...spot))));
    check("a side that faces a room out of sight isn't lit", (turned[0] > 150) && (turned[1] < 0.5 * turned[0]), turned.join());
    await look([9, 5, 12], { save: "9 walls, where they meet" });
    const joint = await page.evaluate(() => [11, 11.4, 11.8, 12, 12.1, 12.2].map(x => [2.88, 3, 3.12].map(y => Math.max(...gspxTest.pixel(x, y, 30))))), past = joint.pop();
    check("the tops are whole up to the far side of the wall that they meet", (Math.min(...joint.flat()) > 150) && (Math.max(...past) < 60), JSON.stringify([joint, past]));

    // A bit of wall that sticks out hides a long, narrow piece of floor along the wall at the top, from 8 to about 5 across.
    await show(await makeScene("Walls cut off", PICTURES.rooms, { ...setup, walls: [...WALLS, [8, 3, 8, 3.6]], tokens: [{ ...setup.tokens[0], at: [10, 3.5] }], scene: { tokenVision: true } }));
    await see();
    await look(WHOLE, { save: "9 walls, where the seen part ends" });
    const [lit, hidden] = await page.evaluate(() => [[4, 4.6], [5.6, 6.2, 6.8, 7.4]].map(along => along.flatMap(x => [2.89, 2.95, 3, 3.05, 3.11].map(y => Math.max(...gspxTest.pixel(x, y, 30))))));
    check("the seen part of a top ends straight across the wall, not in a point", (Math.min(...lit) > 150) && (Math.max(...hidden) < 110), JSON.stringify({ lit, hidden }));

    // Beside the room is the wall of a passage. Up to 6 down both of them are one thick wall, of which the token sees all of the
    // top. From there on the wall of the passage is a thin one of its own, which it can't see.
    await show(await makeScene("Walls that part", PICTURES.rooms, {
      ...setup, walls: [...WALLS, [2.7, 4, 3, 4], [2.7, 4, 2.7, 6], [2.7, 6, 2.7, 8]], scene: { tokenVision: true },
      plan: { areas: [...setup.plan.areas, { name: "Passage", height: 30, box: [[2.55, 4, 0.6, 2], [2.6, 6, 0.2, 2]] }] }
    }));
    await see();
    await look([4, 5, 8], { save: "9 walls, a thick one that parts" });
    const down = await page.evaluate(() => Array.from({ length: 41 }, (_, i) => Math.max(...gspxTest.pixel(2.7, 5.8 + (i * 0.01), 30))));
    // Two pixels lie between two spots, and the edge fades over about four of them. A hard one has only one spot in it.
    const between = down.filter(value => (value > 0.05 * down[0]) && (value < 0.95 * down[0])).length;
    check("the seen part of a top ends right where another wall goes on, and softly", (Math.min(...down.slice(0, 18)) > 150) && (Math.max(...down.slice(24)) < 60) && (between > 1), down.join());
    const thick = await page.evaluate(() => [2.6, 2.7, 2.8, 2.9, 3, 3.08].map(x => [4.05, 4.2, 4.6, 5, 5.5, 5.95].map(y => Math.max(...gspxTest.pixel(x, y, 30)))));
    check("the top of a thick wall is seen whole", Math.min(...thick.flat()) > 150, JSON.stringify(thick));
    // The corner of the passage's wall lies right in the side of the one around the rooms.
    const across = await page.evaluate(() => Array.from({ length: 33 }, (_, i) => Math.max(...gspxTest.pixel(3.15, 3.96 + (i * 0.0025), 15))));
    check("the side of a wall has no bright line where the corner of another one lies in it", Math.max(...across) - Math.min(...across) < 15, across.join());

    // A very thick wall that ends at the one at the top. Right of it the token can't see that one, but this one's own top is whole.
    await show(await makeScene("Walls with a buttress", PICTURES.rooms, {
      ...setup, walls: [...WALLS, [7, 3, 7, 6]], tokens: [{ ...setup.tokens[0], at: [4, 7] }], scene: { tokenVision: true },
      plan: { areas: [...setup.plan.areas, { name: "Buttress", height: 30, box: [6.2, 3.1, 1.6, 2.9] }] }
    }));
    await see();
    await look([5, 5, 10], { save: "9 walls, a very thick one that ends at another" });
    const [meets, right] = await page.evaluate(() => [[6.3, 6.6, 6.9, 7.1, 7.4, 7.55, 7.65, 7.75], [7.9, 8, 9]].map(across => across.flatMap(x => [2.9, 3, 3.1].map(y => Math.max(...gspxTest.pixel(x, y, 30))))));
    check("where a very thick wall ends at another, its top is whole, and nothing past it is seen", (Math.min(...meets) > 150) && (Math.max(...right) < 60), JSON.stringify([meets, right]));

    // A thin wall that meets a thick block, a pillar with walls around it, and one so close to the wall between the rooms that it
    // leans over it. A crate right at that wall does so too, but is lower, and so is the wall that ends at the block.
    const block = [[3.15, 3.15], [11.85, 3.15], [11.85, 11.85], [6, 11.85], [6, 9], [3.15, 9]];
    const pillar = [[6.5, 4.5], [7.7, 4.5], [7.7, 5.7], [6.5, 5.7]], around = pillar.map((corner, i) => [...corner, ...pillar[(i + 1) % 4]]);
    await show(await makeScene("Walls and a block", PICTURES.rooms, {
      ...setup, walls: [...WALLS, ...around, [6, 10, 9, 10]], scene: { tokenVision: true },
      plan: { areas: [
        { name: "Crate", height: 25, box: [11.2, 8, 0.8, 0.6] }, { name: "Walls", height: 30, outline: [ring, block, rooms[1]] },
        { name: "Pillars", height: 30, outline: [pillar, [[11.2, 5], [11.8, 5], [11.8, 5.6], [11.2, 5.6]]] }, { name: "Low wall", height: 20, box: [6, 9.85, 3, 0.3] }
      ] }
    }));
    await see();
    await look([5, 7.5, 20], { save: "9 walls, a thick block and pillars" });
    const beside = await page.evaluate(() => Object.fromEntries(Object.entries({
      wall: [7, 7.5, 8, 8.5, 8.9].map(y => [2.9, y]), pillar: [[6.6, 4.6], [7.6, 4.6], [7.1, 5.1], [6.6, 5.6], [7.6, 5.6]], leaning: [11.3, 11.5, 11.7, 11.78].map(x => [x, 5.3]),
      crate: [11.3, 11.5, 11.7, 11.77, 11.82].map(x => [x, 8.3, 25]), low: [6.03, 6.07, 6.12, 6.3, 7].map(x => [x, 10.08, 20])
    }).map(([name, spots]) => [name, spots.map(([x, y, height = 30]) => Math.max(...gspxTest.pixel(x, y, height)))])));
    check("a thin wall is seen right up to the thick block that it meets", Math.min(...beside.wall) > 150, beside.wall.join());
    check("a pillar with walls around it is seen whole", Math.min(...beside.pillar) > 150, beside.pillar.join());
    check("a pillar that leans over a wall is seen whole", Math.min(...beside.leaning) > 150, beside.leaning.join());
    check("so is something lower, right up to the wall that it stands at", Math.min(...beside.crate) > 150, beside.crate.join());
    check("a low wall is seen whole right up to the higher one that it ends at", Math.min(...beside.low) > 150, beside.low.join());

    // Two walls that meet at a sharp corner, where they are one for longer than they are thick. The token sees the front of the
    // first one. The other goes back behind it, out of sight.
    const spike = [[3.1, 6.87], [8.03, 7.85], [8.01, 8.15], [6.15, 8.34], [6.15, 11.9], [5.85, 11.9], [5.85, 8.06], [6.99, 7.95], [3.1, 7.17]];
    await show(await makeScene("Walls at a sharp corner", PICTURES.rooms, {
      ...setup, walls: [...WALLS, [3, 7, 8, 8], [8, 8, 6, 8.2], [6, 8.2, 6, 12]], tokens: [{ ...setup.tokens[0], at: [9, 4] }], scene: { tokenVision: true },
      plan: { areas: [...setup.plan.areas, { name: "Spike", height: 30, outline: spike }] }
    }));
    await see();
    await look([7, 7, 10], { save: "9 walls, a sharp corner that goes back" });
    const [front, back] = await page.evaluate(() => [[[4.5, 7.3], [6, 7.6], [7, 7.8]], [[6.2, 8.18], [6.6, 8.14], [7, 8.1], [7.3, 8.07]]]
      .map(spots => spots.map(([x, y]) => Math.max(...gspxTest.pixel(x, y, 30)))));
    check("at a sharp corner the wall in front is seen, and nothing of the one that goes back behind it", (Math.min(...front) > 150) && (Math.max(...back) < 60), JSON.stringify([front, back]));

    // A raised wall gets the colour that Foundry gives the same paint when it is flat, whatever the floor. The flat paint is
    // measured a little way from the line that blocks light, because light fades over the last bit before it. Two lamps may
    // come out a bit stronger: what Foundry makes of them together depends on how bright the picture under them is.
    const lamp = (at, color) => ({ at, config: { bright: 60, dim: 60, attenuation: 0, color, alpha: 0.4 } });
    const sight = more => ({ tokens: [{ ...setup.tokens[0], sight: { enabled: true, range: 100, ...more } }] });
    for ( const [name, floor] of [["pale", PICTURES.rooms], ["dark", PICTURES.dusk]] ) {
      for ( const [what, limit, things] of [
        ["coloured lamps tint", 16, { lights: [lamp([7, 5], "#ff4400"), lamp([5, 9], "#4400ff")] }],
        ["a token's coloured sight tints", 12, sight({ color: "#ff4400" })],
        ["a lamp in a token's darkvision colours", 12, { lights: [lamp([7, 5], null)], ...sight({ visionMode: "darkvision" }) }]
      ] ) {
        await show(await makeScene(`${what} ${name}`, floor, { ...setup, scene: dark, ...things }));
        await see();
        const colours = async (away, height) => {
          await look(WHOLE, height ? { save: `9 walls, ${what}, ${name}` } : {});
          return page.evaluate(([away, height]) => Array.from({ length: 13 }, (_, i) => 4 + (i / 2)).flatMap(at => [[3 + away, at], [at, 3 + away], [at, 12 - away]]).map(([x, y]) => gspxTest.pixel(x, y, height)), [away, height]);
        };
        const raised = await colours(-0.05, 30);
        await setStrength(0);
        await page.waitForTimeout(700);
        const flat = await colours(0.115, 0);
        await setStrength(100);
        await page.waitForTimeout(700);
        const off = raised.map((colour, i) => Math.max(...colour.map((value, k) => Math.abs(value - flat[i][k])))), worst = off.indexOf(Math.max(...off));
        check(`${what} raised walls like flat ones, beside a ${name} floor`, off[worst] <= limit, `at most ${off[worst]} of 255 off: ${raised[worst].join()} and ${flat[worst].join()}, ${JSON.stringify(off)}`);
      }
    }
    await show(areas);
    check("and the next scene is left alone", (await added()) === "0,0,0,0,0", await added());
  });

  /** Set Foundry's performance mode. It draws the scene on screen again for that. */
  const setMode = async mode => {
    await page.evaluate(async mode => {
      if ( game.settings.get("core", "performanceMode") === mode ) return;
      const drawn = new Promise((done, fail) => { Hooks.once("canvasReady", done); setTimeout(fail, 20000, new Error("the scene wasn't drawn again")); });
      await game.settings.set("core", "performanceMode", mode);
      await drawn;
    }, mode);
    await page.waitForFunction(() => canvas.ready && !canvas.loading, null, { timeout: 20000 });
  };
  const modeBefore = await page.evaluate(() => game.settings.get("core", "performanceMode"));
  // Below Maximum, Foundry v14 goes by what is being drawn on to tell how sharp the light should be. Right after the outline of a tile
  // was read, that is a picture that is gone. An outline is only read once for each picture, so every mode has a tree of its own.
  for ( const [mode, name] of MODES.entries() ) await group(`scenes at ${name} performance`, async () => {
    const wood = await makeScene(`Walls at ${name}`, PICTURES.rooms, {
      ...setup, scene: { tokenVision: true }, tiles: [{ src: PICTURES.trees[mode], at: [5, 8.5, 3, 3] }],
      plan: { ...setup.plan, tiles: [{ tile: `tree-${name}.png`, shape: "rooted", height: 20 }] }
    });
    await setMode(mode);
    await show(wood);
    check(`${name}: a scene with raised walls and a new tile is set up`, (await added()) === "1,1,1,1,1", await added());
    await see();
    const seen = await bright(`9 walls, at ${name} performance`);
    check(`${name}: a token sees the tops of its walls`, sees(seen) && matches(seen) && hides(seen), JSON.stringify(seen));
    await show(areas);
    check(`${name}: and the next scene is left alone`, (await added()) === "0,0,0,0,0", await added());
  });
  await setMode(modeBefore);

  /**
   * Open or close all doors on screen, or stop them halfway there. Says for each colour where its mark is on the map by then,
   * going by where Foundry has put the door, and at what scale it draws the picture.
   */
  const moveDoors = (ds, { stop = false } = {}) => page.evaluate(async ([ds, stop]) => {
    const { CanvasAnimation } = foundry.canvas.animation, { sceneX, sceneY, size } = canvas.dimensions;
    const doors = canvas.walls.placeables.filter(wall => wall.doorMeshes.size), meshes = doors.flatMap(door => [...door.doorMeshes]);
    const moving = () => meshes.map(mesh => CanvasAnimation.getAnimation(mesh.animationId)).filter(Boolean);
    await canvas.scene.updateEmbeddedDocuments("Wall", doors.map(({ id }) => ({ _id: id, ds })));
    await gspxTest.frames(1);
    for ( const start = performance.now(); moving().length && (performance.now() - start < 5000); await gspxTest.frames(1) ) {
      if ( stop && moving().every(({ time }) => time > 400) ) await CanvasAnimation.terminateAll();
    }
    await gspxTest.frames();
    return Object.fromEntries(doors.map(({ document: { animation }, doorMeshes }) => {
      const spots = [...doorMeshes].map(mesh => mesh.transform.localTransform.apply(new PIXI.Point((0.75 - mesh.anchor.x) * mesh.texture.width, 0)));
      const [x, y] = ["x", "y"].map(key => spots.reduce((sum, spot) => sum + spot[key], 0) / spots.length);
      return [/door-(\w+)\.png$/.exec(animation.texture)[1], { at: [(x - sceneX) / size, (y - sceneY) / size], scale: [...doorMeshes][0].scale.x }];
    }));
  }, [ds, stop]);
  /** Do something with the wall that has the door with this mark. */
  const door = (colour, run, ...args) => page.evaluate(([colour, source, args]) => {
    const wall = canvas.scene.walls.find(wall => wall.animation?.texture?.endsWith(`/door-${colour}.png`));
    return new Function("wall", "args", `return (${source})(wall, ...args)`)(wall, args);
  }, [colour, run.toString(), args]);
  const isDoor = ([red, green]) => green > red + 5, isMarked = ([red, , blue]) => red > blue + 5; // Doors are cyan, and every mark that is looked at like this is red or orange.

  await group("doors", async () => {
    await page.evaluate(() => { canvas.controls.doors.renderable = false; }); // An icon can lie over a mark.
    const measureDoors = (name, spots, more) => measure(name, WHOLE, spots, { share: 0.9, ...more });
    const at = height => Object.fromEntries(Object.entries(DOOR_MARKS).map(([colour, [x, y]]) => [colour, [x, y, height]]));
    const pixels = (...spots) => page.evaluate(spots => spots.map(spot => gspxTest.pixel(...spot)), spots);
    await show(await makeScene("Doors", PICTURES.gates, { walls: GATES, plan: { areas: [{ name: "Wall", height: 30, box: POSTS }] } }));
    await measureDoors("doors with a picture stand up between raised walls, four fifths as high, and one between flat walls is flat", DOOR_MARKS, { save: "10 doors, closed" });
    const [side] = await pixels([2.3, 5.15, 12]);
    check("their sides go down to the floor and are darker", isDoor(side) && (side[2] < 230), side.join());

    const half = await moveDoors(1, { stop: true });
    const down = (0.5 - half.red.scale) / 0.05, up = (half.orange.scale - 0.5) / 0.1; // How far these two have come.
    check("(they were stopped on their way)", [down, up].every(part => (part > 0.2) && (part < 0.8)), JSON.stringify(half));
    await measureDoors("on its way a door leans from where it is by then, and one that sinks into the floor gets lower",
      { magenta: [...half.magenta.at, 24], yellow: [...half.yellow.at, 24], red: [...half.red.at, 24 * (1 - down)] }, { save: "10 doors, on their way" });
    const lifting = await pixels([half.orange.at[0], 5, 24 + (6 * up)], [half.orange.at[0] + 0.2, 5, 24 + (6 * up)]);
    check("one that goes up gets higher", isMarked(lifting[0]) && isDoor(lifting[1]), lifting.join("; "));

    await moveDoors(0); // From halfway Foundry only goes back.
    await moveDoors(1);
    const { green } = await look(WHOLE, { save: "10 doors, open" });
    check("a door that slides is gone into the wall", !green, JSON.stringify(green));
    await measureDoors("open doors stay up", { magenta: [4, 3.5, 24], yellow: [6.5, 5.75, 24], blue: [6, 12.5, 0] });
    // Foundry makes these two darker, and the one that goes up see-through and a fifth larger.
    const sunk = await pixels([14.45, 5, 0], [14.7, 5, 0]);
    check("one that sinks into the floor lies flat in it", isMarked(sunk[0]) && isDoor(sunk[1]), sunk.join("; "));
    const [mark, beside, under] = await pixels([18.05, 5, 30], [17.96, 5, 30], [18, 5.18, 10]); // On both sides of the mark's left edge.
    check("one that goes up hangs over its doorway, as high as the walls", isMarked(mark) && isDoor(beside) && (Math.min(...under) > 250), [mark, beside, under].join("; "));
    await moveDoors(0);
    await measureDoors("closed again they are as they were", DOOR_MARKS);

    const set = doors => page.evaluate(([MOD, doors]) => game.modules.get(MOD).api.apply(canvas.scene, { doors }), [MOD, doors]);
    await set(12);
    await measureDoors("a door height in the plan is for every door, also between flat walls", at(12));
    await set(0);
    await measureDoors("0 keeps them flat", at(0));
    const shaders = await page.evaluate(() => [...new Set(canvas.walls.placeables.flatMap(wall => [...wall.doorMeshes].map(mesh => mesh.shader.constructor.name)))].join());
    check("and leaves them to Foundry", shaders === "PrimaryBaseSamplerShader", shaders);
    await set(null);
    await measureDoors("without a height they go by the walls again", DOOR_MARKS);
    await setStrength(0);
    await measureDoors("at strength 0 they are flat", at(0));
    await setStrength(100);

    await door("magenta", wall => { canvas.walls.activate(); wall.object.control(); });
    await page.waitForTimeout(300);
    await measureDoors("a selected door is flat, in line with its wall", { magenta: at(0).magenta, yellow: DOOR_MARKS.yellow }, { slack: 4 });
    await door("magenta", wall => { wall.object.release(); canvas.tokens.activate(); });
    const c = await door("red", async wall => { const { c } = wall; await wall.delete(); return [...c]; });
    await door("blue", async (wall, c) => { await wall.update({ c }); }, c);
    await door("magenta", async wall => { await wall.update({ "animation.type": "slide" }); });
    await door("yellow", async wall => { await wall.update({ door: CONST.WALL_DOOR_TYPES.SECRET }); });
    await page.waitForTimeout(700);
    await measureDoors("one that is moved there from a flat wall stands up too, one that is made to open in another way stays up, and a secret one is as high as the walls",
      { blue: DOOR_MARKS.red, magenta: DOOR_MARKS.magenta, yellow: [6.5, 5, 30] }, { save: "10 doors, a secret one" });
    await page.evaluate(() => { canvas.controls.doors.renderable = true; });
  });

  await group("the height of doors in the scene settings", async () => {
    await show(await makeScene("Door height", PICTURES.gates, { walls: GATES, plan: { areas: [{ name: "Wall", height: 30, box: POSTS }] } }));
    await page.evaluate(() => canvas.scene.sheet.render({ force: true }));
    await page.click('.scene-config nav [data-tab="parallax"]');
    const field = page.locator('.scene-config input[name$=".doors"]');
    const change = async value => { await field.fill(value); await field.press("Tab"); await page.waitForTimeout(300); };
    const magenta = height => ({ magenta: [2.5, 5, height] });
    await change("12");
    await saveShot("10 doors, scene settings");
    await measure("a door height shows straight away", WHOLE, magenta(12));
    await change("");
    await measure("without one they go by the walls", WHOLE, magenta(24));
    await change("12");
    await page.click(".scene-config .form-footer button[type=submit]");
    await page.waitForSelector(".scene-config", { state: "detached" });
    await page.waitForTimeout(500);
    const saved = await page.evaluate(MOD => game.modules.get(MOD).api.read(canvas.scene).doors, MOD);
    check("saving keeps it", saved === 12, String(saved));
    await measure("and the doors have that height", WHOLE, magenta(12));
  });

  await group("doors that a token sees", async () => {
    const night = { environment: { darknessLevel: 1, globalLight: { enabled: false } } }, lamp = { at: [3, 7], config: { bright: 60, dim: 60, attenuation: 0 } };
    for ( const [when, light] of [["by day", {}], ["by lamplight", { scene: night, lights: [lamp] }]] ) {
      await show(await makeScene(`Doors ${when}`, PICTURES.gates, {
        walls: GATES, plan: { areas: [{ name: "Wall", height: 30, box: POSTS }] }, lights: light.lights, scene: { tokenVision: true, ...light.scene },
        tokens: [{ name: "GSPX Seer", at: [2.5, 7.5], src: PICTURES.slate, sight: { enabled: true, range: 100 } }]
      }));
      await see();
      await look(WHOLE, { save: `10 doors, seen by a token ${when}` });
      const { top, floor, beyond } = await page.evaluate(() => ({
        top: [2.2, 3.6].flatMap(x => [4.88, 4.95, 5.05, 5.12].map(y => gspxTest.pixel(x, y, 24))), floor: gspxTest.pixel(3.6, 5.6), beyond: gspxTest.pixel(3.6, 4.4)
      }));
      check(`${when} a token sees a closed door right up to its far edge, as bright as the floor in front of it, and nothing behind it`,
        top.every(colour => isDoor(colour) && (Math.abs(Math.max(...colour) - Math.max(...floor)) < 15)) && (Math.max(...beyond) < 110), JSON.stringify({ top, floor, beyond }));
      const { magenta } = await moveDoors(1, { stop: true });
      await measure(`${when} it sees a door on its way`, WHOLE, { magenta: [...magenta.at, 24] });
      await moveDoors(0);
      await moveDoors(1);
      await measure(`${when} it sees an open one`, WHOLE, { magenta: [4, 3.5, 24] }, { save: `10 doors, open, seen by a token ${when}` });
    }
    const fps = await page.evaluate(async () => {
      await canvas.scene.updateEmbeddedDocuments("Wall", canvas.scene.walls.filter(wall => wall.door).map(({ id }) => ({ _id: id, ds: 0 })));
      let frames = 0;
      const start = performance.now();
      while ( performance.now() - start < 900 ) { await gspxTest.frames(1); frames++; }
      return Math.round((frames * 1000) / (performance.now() - start));
    });
    check("six doors close smoothly at the same time", fps >= 50, `${fps} frames a second`);

    // Nothing but doors is raised here.
    await show(await makeScene("Doors alone", PICTURES.gates, { walls: GATES, plan: { doors: 12 } }));
    const before = await added();
    await page.evaluate(() => canvas.scene.deleteEmbeddedDocuments("Wall", canvas.scene.walls.filter(wall => wall.door).map(({ id }) => id)));
    await page.waitForTimeout(700);
    const after = await added();
    check("what shows doors to players goes when the last raised one is deleted", !before.includes("0") && !after.includes("1"), `${before}, then ${after}`);
    await show(areas);
    check("and the next scene is left alone", !(await added()).includes("1"), await added());
  });

  /**
   * Open or close all doors, or the one at this place, and see how smoothly: the longest time that a picture stayed on screen
   * on their way, in milliseconds, and how many there were each second.
   */
  const timeDoors = (ds, at) => page.evaluate(async ([ds, at]) => {
    const { CanvasAnimation } = foundry.canvas.animation, { sceneX, sceneY, size } = canvas.dimensions;
    const isThere = ({ document: { c } }) => !at || (Math.hypot(((((c[0] + c[2]) / 2) - sceneX) / size) - at[0], ((((c[1] + c[3]) / 2) - sceneY) / size) - at[1]) < 0.1);
    const doors = canvas.walls.placeables.filter(wall => wall.doorMeshes.size && isThere(wall));
    const moving = () => doors.some(door => [...door.doorMeshes].some(mesh => CanvasAnimation.getAnimation(mesh.animationId)));
    await gspxTest.frames();
    await canvas.scene.updateEmbeddedDocuments("Wall", doors.map(({ id }) => ({ _id: id, ds })));
    const start = performance.now();
    let last = start, frames = 0, longest = 0;
    while ( moving() && (last - start < 20000) ) {
      await gspxTest.frames(1);
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
      frames++;
    }
    return { longest: Math.round(longest), fps: Math.round((frames * 1000) / (last - start)) };
  }, [ds, at]);
  const smooth = times => times.every(({ longest, fps }) => (longest < 150) && (fps >= 50));
  const inWords = times => times.map(({ longest, fps }) => `${longest} ms at most, ${fps} frames a second`).join("; ");

  await group("doors on a map with many outlines", async () => {
    // About as many as the most detailed of the Icecrown maps has. Working out the heights again when a door opened took so long that it stood still.
    const stones = Array.from({ length: 400 }, (_, i) => Array.from({ length: 20 }, (_, k) => [0, 1]
      .map(axis => [0.5 + (0.4 * (i % 48)), 12 + (0.3 * Math.floor(i / 48))][axis] + (0.12 * [Math.cos, Math.sin][axis]((k * Math.PI) / 10)))));
    await show(await makeScene("Many outlines", PICTURES.gates, {
      walls: GATES, plan: { areas: [{ name: "Wall", height: 30, box: POSTS }, { name: "Stones", height: 2, outline: stones }] }
    }));
    await look(WHOLE, { save: "11 many outlines" });
    const times = [await timeDoors(1), await timeDoors(0)];
    check("opening and closing doors doesn't hold up the screen", smooth(times), inWords(times));
    const longest = await page.evaluate(async () => {
      const { sceneX, sceneY, size } = canvas.dimensions;
      await canvas.scene.createEmbeddedDocuments("Wall", [{ c: [sceneX + (9 * size), sceneY + (8 * size), sceneX + (11 * size), sceneY + (8 * size)] }]);
      let last = performance.now(), longest = 0;
      for ( const start = last; last - start < 700; ) { await gspxTest.frames(1); const now = performance.now(); longest = Math.max(longest, now - last); last = now; }
      return Math.round(longest);
    });
    check("nor does a new wall", longest < 150, `${longest} ms at most`);
  });

  for ( const folder of existsSync(ART) ? readdirSync(ART) : [] ) {
    const planFile = join(ART, folder, "plan.json");
    if ( !existsSync(planFile) ) continue;
    await group(`the map ${folder}`, async () => {
      const plan = JSON.parse(readFileSync(planFile, "utf8")), [across, down] = plan.size;
      mkdirSync(join(DATA, folder), { recursive: true });
      for ( const file of readdirSync(join(ART, folder)).filter(f => /\.(webp|png|jpg|webm)$/i.test(f)) ) copyFileSync(join(ART, folder, file), join(DATA, folder, file));
      const src = file => `${FILES}/${folder}/${file}`;
      const sceneFile = join(ART, folder, "scene.json"), own = existsSync(sceneFile) ? JSON.parse(readFileSync(sceneFile, "utf8")) : {};
      const { walls = [], lights = [], tiles = [], scene = {} } = own;
      // The middle of each door, and a spot in front of it.
      const doors = walls.filter(({ animation }) => animation).map(({ c: [x1, y1, x2, y2] }) => {
        const middle = [(x1 + x2) / 2, (y1 + y2) / 2], off = 1.5 / Math.hypot(x2 - x1, y2 - y1);
        return { middle, front: [middle[0] + (off * (y1 - y2)), middle[1] + (off * (x2 - x1))] };
      });
      const width = await page.evaluate(async src => (await foundry.canvas.loadTexture(src)).width, src(plan.map)), size = Math.round(width / across);
      const id = await makeScene(folder, src(plan.map), {
        scene: { width: across * size, height: down * size, grid: { size, alpha: 0.2 }, ...scene }, plan, lights,
        walls: walls.map(({ animation, ...wall }) => ({ ...wall, ...(animation ? { animation: { ...animation, texture: src(animation.texture) } } : {}) })),
        tokens: doors.map(({ front: [x, y] }) => ({ name: "GSPX Seer", at: [Math.floor(x), Math.floor(y)], src: PICTURES.token, sight: { enabled: true, range: 0 } })),
        tiles: [
          ...(plan.tiles ?? []).map(t => ({ src: src(t.picture ?? t.tile), at: t.at, elevation: t.elevation ?? (t.overhead ? 20 : 0), rotation: t.rotation ?? 0 })),
          ...tiles.map(tile => ({ ...tile, src: src(tile.src) }))
        ]
      });
      await show(id);
      await page.waitForTimeout(1500);
      const points = [[0.25, 0.5], [0.5, 0.25], [0.75, 0.5], [0.5, 0.75]].map(([x, y]) => [x * across, y * down]);
      for ( const [i, point] of points.entries() ) await look([...point, 20], { save: `8 ${folder}, view ${i + 1}` });
      const inUse = await page.evaluate(MOD => canvas.scene.flags[MOD].areas.length, MOD);
      check(`${folder}: its plan is in use`, inUse === plan.areas.length, `${inUse} areas, picture ${width} px wide`);
      const small = await speed(points, 22);
      await page.setViewportSize({ width: 2560, height: 1440 });
      await page.waitForTimeout(700);
      const large = await speed(points, 28);
      await page.setViewportSize({ width: 1600, height: 1000 });
      await page.waitForTimeout(700);
      const words = ({ flat, leaning, fps }) => `${flat} ms a frame flat, ${leaning} ms with parallax, ${fps} frames a second`;
      check(`${folder}: moves smoothly`, (small.fps >= 50) && (large.fps >= 50), `1600 x 1000: ${words(small)}; 2560 x 1440: ${words(large)}`);
      for ( const who of doors.length ? ["the Gamemaster", "a token"] : [] ) {
        const times = [];
        for ( const { middle, front } of doors ) {
          if ( who === "a token" ) await see(front);
          await look([...middle, 22], { save: `8 ${folder}, door at ${middle.map(Math.round).join(", ")} for ${who}` });
          times.push(await timeDoors(1, middle), await timeDoors(0, middle));
        }
        check(`${folder}: its doors open and close smoothly for ${who}`, smooth(times), inWords(times));
      }
      await page.evaluate(() => canvas.tokens.releaseAll());
      await page.evaluate(MOD => game.modules.get(MOD).api.showHeights(), MOD);
      await look([across / 2, down / 2, 1.1 * Math.max(across, down * 1.6)], { save: `8 ${folder}, heights` });
      await page.evaluate(MOD => game.modules.get(MOD).api.showHeights(false), MOD);
    });
  }

  phase = "going back and forth";
  if ( !process.env.ONLY ) for ( const scene of [areas, tiles, areas] ) await show(scene);
  const unexpected = errors.filter(e => !e.includes("no setting called heigth")); // Foundry writes that refusal to the console too.
  check("no page errors", unexpected.length === 0, [...new Set(unexpected)].join("\n")); // Some come back with every frame.

  if ( !process.env.KEEP_UP ) {
    await page.evaluate(async ([MOD, PLAYER, active]) => {
      await game.settings.set(MOD, "strength", 100);
      if ( game.scenes.get(active) ) await game.scenes.get(active).activate();
      for ( const scene of game.scenes.filter(s => s.name.startsWith("GSPX ")) ) await scene.delete();
      for ( const user of game.users.filter(u => u.name === PLAYER) ) await user.delete();
    }, [MOD, PLAYER, activeBefore]);
  }
  await page.evaluate(() => game.logOut()).catch(() => {});
}
catch ( e ) {
  console.error(e);
  check("run completed", false, e.message);
}
finally {
  await browser?.close();
}

const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${SHOTS}`);
process.exitCode = failed.length ? 1 : 0;
