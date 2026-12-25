/**
 * The script of the preview page. tools/preview.mjs puts it in the page along with the module's own scripts, the plan
 * and the pictures.
 */
import {
  blockHeights, greyHeights, labelSpot, liesNearHeights, mapHeights, nearbyHeights, placeOnSheet, sheetForCard, tileRise, toHalfFloats
} from "../../scripts/heights.mjs";
import { fileName, readScene, readTile } from "../../scripts/plan.mjs";
import { FRAGMENT, PAINT_FRAGMENTS, PAINT_VERTEX, VERTEX } from "../../scripts/shader.mjs";
import { LEAN, followingPiece, groundPiece, liesOnMap, openSides, shaderValues, standingPiece } from "../../scripts/view.mjs";

/** Heights worked out from a tile's outline have at most this many cells along its longer side. */
const TILE_CELLS = 512;

const plan = JSON.parse(document.getElementById("plan").textContent);
const [ACROSS, DOWN] = plan.size;
const EDGES = { left: 0, top: 0, right: ACROSS, bottom: DOWN };
const settings = readScene(plan);

const map = document.getElementById("map"), labels = document.getElementById("labels");
const gl = map.getContext("webgl2", { alpha: false });

/** What is on screen: the spot in the middle and how many squares there are from side to side. */
const view = { x: ACROSS / 2, y: DOWN / 2, across: Math.min(ACROSS, 24) };

/** For a close-up: the view that it is a part of, so that everything leans as it does there. */
let within = null;
let show = "parallax", strength = 1, touched = false, changed = true;

/* -------------------------------------------- */
/*  Pictures and heights                        */
/* -------------------------------------------- */

function makeProgram(vertex, fragment) {
  const program = gl.createProgram();
  const add = (type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, `#version 300 es\nprecision highp float;\n${source}`);
    gl.compileShader(shader);
    if ( !gl.getShaderParameter(shader, gl.COMPILE_STATUS) ) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  };
  add(gl.VERTEX_SHADER, vertex);
  add(gl.FRAGMENT_SHADER, fragment);
  gl.linkProgram(program);
  gl.useProgram(program);
  return program;
}

/** What the pictures are drawn with. */
const PICTURE_SHADERS = [`${VERTEX}
    uniform vec2 size;
    out vec2 vUvs;
    void main() {
      vec2 at;
      _main(at, vUvs);
      gl_Position = vec4(((at / size) * vec2(2.0, -2.0)) + vec2(-1.0, 1.0), 0.0, 1.0);
    }`, `in vec2 vUvs;
    uniform sampler2D sampler;
    ${FRAGMENT}
    out vec4 colour;
    void main() { colour = relief(); }`];

function makeTexture(filter, fill) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  for ( const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T] ) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  fill();
  return texture;
}

/** Keep numbers on the graphics card: one or more for each cell. */
const numbersTexture = (numbers, cols, rows, inside, format, filter) => makeTexture(filter, () => {
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, inside, cols, rows, 0, format, gl.HALF_FLOAT, (numbers instanceof Uint16Array) ? numbers : toHalfFloats(numbers));
});

const colourTexture = (colours, cols, rows) => makeTexture(gl.LINEAR, () => {
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, colours);
});

const pictureTexture = image => makeTexture(gl.LINEAR, () => {
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
});

/** Fill in a program's values, and the textures that it reads. */
function fill(program, values, textures) {
  for ( const [name, value] of Object.entries(values) ) gl[`uniform${KINDS[name]}`](gl.getUniformLocation(program, name), value);
  for ( const [i, [name, texture]] of Object.entries(textures).entries() ) {
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(gl.getUniformLocation(program, name), i);
  }
}

/** Work out the colours of a picture's sheer sides. */
function paintSides({ piece, texture, maps }, { cols, rows }) {
  const [across, down] = [0, 1].map(i => Math.ceil(Math.hypot(piece.sheet[2 + (2 * i)] * cols, piece.sheet[3 + (2 * i)] * rows)));
  const frame = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  gl.viewport(0, 0, across, down);
  for ( const fragment of PAINT_FRAGMENTS ) {
    const program = makeProgram(PAINT_VERTEX, fragment);
    const paint = makeTexture(gl.LINEAR, () => gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, across, down));
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, paint, 0);
    fill(program, { reliefArt: [0, 0, 1, 0, 0, 1], reliefSheet: piece.sheet, reliefSides: piece.sides }, { sampler: texture, ...maps });
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    texture = paint;
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return texture;
}

/** Draw a picture at another size. */
function resize(image, cols, rows) {
  const canvas = Object.assign(document.createElement("canvas"), { width: cols, height: rows });
  const drawing = canvas.getContext("2d");
  drawing.imageSmoothingQuality = "high";
  drawing.drawImage(image, 0, 0, cols, rows);
  return canvas;
}

/** The colours of a picture at another size: red, green, blue and how solid it is, for each cell. */
const readPixels = (image, cols, rows) => resize(image, cols, rows).getContext("2d").getImageData(0, 0, cols, rows).data;

/** The pictures in the page by name, made smaller if this graphics card can't hold them. */
function findPictures() {
  const most = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  return Object.fromEntries(Array.from(document.querySelectorAll("#pictures img"), image => {
    const { naturalWidth: width, naturalHeight: height } = image, scale = most / Math.max(width, height);
    return [image.dataset.name, resize(image, Math.floor(width * Math.min(1, scale)), Math.floor(height * Math.min(1, scale)))];
  }));
}

/** The corners of a tile, in squares: top left, top right, bottom right, bottom left. */
function cornersOf([x, y, width, height], rotation = 0) {
  const turn = (rotation * Math.PI) / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([h, v]) => {
    const dx = (h * width) / 2, dy = (v * height) / 2;
    return [x + (width / 2) + (dx * cos) - (dy * sin), y + (height / 2) + (dx * sin) + (dy * cos)];
  });
}

/** Get everything ready to draw, from the bottom up. */
function makeLayers() {
  const images = findPictures();
  const white = numbersTexture([1], 1, 1, gl.R16F, gl.RED, gl.NEAREST), none = colourTexture(new Uint8Array([128, 128, 0, 0]), 1, 1);

  // The heights of the map.
  const grey = images[fileName(settings.picture)];
  const ground = grey && ((cols, rows) => greyHeights(readPixels(grey, cols, rows), settings.black, settings.white));
  const field = mapHeights({ across: ACROSS, down: DOWN, areas: settings.areas, origin: settings.origin, ground });
  const near = nearbyHeights(field, (2 * LEAN) / plan.square);
  const onCard = map => ({
    reliefHeights: numbersTexture(sheetForCard(map), map.cols, map.rows, gl.RGBA16F, gl.RGBA, gl.LINEAR),
    reliefFaces: colourTexture(map.faces, map.cols, map.rows),
    reliefLayers: numbersTexture(map.layers.numbers, map.layers.cols, map.layers.rows, gl.RG16F, gl.RG, gl.LINEAR)
  });
  const ofMap = { ...onCard(field), reliefNear: numbersTexture(near.range, near.cols, near.rows, gl.RG16F, gl.RG, gl.NEAREST) };

  const layer = (picture, at, rotation, given) => {
    const corners = cornersOf(at, rotation), image = images[picture], cutOff = liesOnMap(corners, EDGES, 0.02);
    const made = { corners, cutOff, texture: pictureTexture(image), maps: { reliefHeights: white, reliefNear: white, reliefFaces: none, reliefLayers: white, reliefPaint: none } };
    if ( given?.shape === "auto" ) {
      const sheet = placeOnSheet(field, corners);
      if ( liesNearHeights(near, sheet) ) {
        const follows = { ...made, piece: followingPiece(field, sheet), maps: ofMap };
        return { ...follows, maps: { ...ofMap, reliefPaint: paintSides(follows, field) } };
      }
    }
    if ( !given || (given.shape === "auto") ) return { ...made, piece: standingPiece({ shape: "level", height: 0 }) };
    if ( (given.shape !== "backdrop") && (field.low || field.high) ) {
      made.ground = groundPiece(field, placeOnSheet(field, corners), plan.square);
      for ( const name of ["Heights", "Near", "Faces", "Layers"] ) made.maps[`ground${name}`] = ofMap[`relief${name}`];
    }
    if ( ["rooted", "leaning", "block"].includes(given.shape) ) {
      const scale = Math.min(1, TILE_CELLS / Math.max(image.width, image.height)), [, , across, down] = at;
      const cols = Math.ceil(image.width * scale), rows = Math.ceil(image.height * scale), pixels = readPixels(image, cols, rows);
      const alpha = Uint8Array.from({ length: cols * rows }, (_, i) => pixels[(4 * i) + 3]);
      if ( given.shape === "block" ) {
        const block = blockHeights(alpha, cols, rows, { across, down }), stands = { ...made, piece: standingPiece(given, block) };
        Object.assign(stands.maps, onCard(block));
        stands.maps.reliefPaint = paintSides(stands, block);
        return stands;
      }
      const rise = tileRise(alpha.map(value => value >> 7), cols, rows, { ...given, across, down, open: openSides(corners, EDGES, 0.02) });
      made.maps.reliefHeights = numbersTexture(rise, cols, rows, gl.R16F, gl.RED, gl.LINEAR);
    }
    return { ...made, piece: standingPiece(given) };
  };
  const { backdrop } = settings;
  const tiles = plan.tiles.filter(tile => !tile.hidden && images[tile.picture]).sort((a, b) => a.elevation - b.elevation);
  return [
    ...(images[plan.map] ? [layer(plan.map, [0, 0, ACROSS, DOWN], 0, backdrop ? { shape: "backdrop", height: backdrop } : { shape: "auto" })] : []),
    ...tiles.map(tile => layer(tile.picture, tile.at, tile.rotation, readTile(tile, tile.overhead)))
  ];
}

/* -------------------------------------------- */
/*  Drawing                                     */
/* -------------------------------------------- */

const KINDS = {
  reliefArt: "2fv", reliefSheet: "2fv", reliefQuad: "4fv", reliefScale: "2fv", reliefRange: "2fv", reliefCentre: "4fv",
  reliefClip: "4fv", reliefSides: "2fv", reliefSkip: "1i", reliefEndless: "1i", reliefSun: "2fv", size: "2fv",
  groundSheet: "2fv", groundScale: "2fv", groundRange: "2fv", groundSides: "2fv", groundSkip: "1i", groundMargin: "1f"
};

/** Where a place on the map is on the screen. */
function onScreen(x, y) {
  const square = map.width / view.across;
  return [((x - view.x) * square) + (map.width / 2), ((y - view.y) * square) + (map.height / 2)];
}

function draw(program, layers) {
  const { width, height } = map, whole = within ?? view, screen = whole.across / view.across, [x, y] = onScreen(whole.x, whole.y);
  const looking = {
    x, y, width: width * screen, height: height * screen, unit: width / view.across / plan.square, strength: (show === "parallax") ? strength : 0
  };
  const clip = [...onScreen(0, 0), ...onScreen(ACROSS, DOWN)];
  gl.viewport(0, 0, width, height);
  gl.clear(gl.COLOR_BUFFER_BIT);
  for ( const { corners, cutOff, piece, ground, texture, maps } of layers ) {
    const spots = [0, 2, 4, 6].flatMap(i => onScreen(corners[i], corners[i + 1]));
    const values = { size: [width, height], reliefArt: [0, 0, 1, 0, 0, 1], ...shaderValues(piece, spots, looking, cutOff ? clip : undefined, ground) };
    fill(program, values, { sampler: texture, ...maps });
    gl.drawArrays(gl.TRIANGLE_FAN, 0, 4);
  }
  drawLabels();
}

/** Draw the grid, which never moves, and the names and heights when they are asked for. */
function drawLabels() {
  const pen = labels.getContext("2d"), square = map.width / view.across;
  pen.clearRect(0, 0, labels.width, labels.height);
  pen.strokeStyle = "rgb(0 0 0 / 0.16)";
  pen.lineWidth = 1;
  pen.beginPath();
  const line = (...ends) => ends.forEach((end, i) => pen[i ? "lineTo" : "moveTo"](...onScreen(...end)));
  const lines = apart => {
    for ( let i = 0; i <= ACROSS / apart; i++ ) line([i * apart, 0], [i * apart, DOWN]);
    for ( let i = 0; i <= DOWN / apart; i++ ) line([0, i * apart], [ACROSS, i * apart]);
  };
  lines(1);
  pen.stroke();
  if ( show !== "heights" ) return;

  // Number the squares along the top and the left, to read positions from: parts of squares too when zoomed in.
  const size = 15 * (labels.width / labels.clientWidth), every = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20].find(step => (step * square) > (3 * size)) ?? 50;
  const words = [], round = value => Math.round(value * 10) / 10;
  for ( let x = 0; x <= ACROSS; x = round(x + every) ) words.push([x, [onScreen(x, 0)[0], Math.max(size, onScreen(0, 0)[1] - size)]]);
  for ( let y = 0; y <= DOWN; y = round(y + every) ) words.push([y, [Math.max(size, onScreen(0, 0)[0] - size), onScreen(0, y)[1]]]);
  if ( every < 1 ) lines(every);
  pen.stroke();

  const outline = (name, height, rings, spot, fill) => {
    pen.beginPath();
    for ( const ring of rings ) { line(...ring); pen.closePath(); }
    pen.strokeStyle = (height < 0) ? "#3aa0ff" : "#ff9d2e";
    pen.fillStyle = (height < 0) ? `rgb(58 160 255 / ${fill})` : `rgb(255 157 46 / ${fill})`;
    pen.lineWidth = Math.max(2, square / 24);
    pen.fill("evenodd");
    pen.stroke();
    words.push([`${name}, ${height} ${plan.units}`, onScreen(...spot)]);
  };
  const [ox, oy] = settings.origin;
  for ( const [i, { name, height, parts }] of settings.areas.entries() ) {
    const above = settings.areas.slice(i + 1).flatMap(area => area.parts);
    for ( const part of parts ) {
      const rings = part.map(ring => ring.map(([x, y]) => [x + ox, y + oy])), [x, y] = labelSpot(part, above);
      outline(name, height, rings, [x + ox, y + oy], 0.2);
    }
  }
  for ( const tile of plan.tiles ) {
    const given = readTile(tile, tile.overhead), c = cornersOf(tile.at, tile.rotation);
    if ( !given || (given.shape === "auto") ) continue;
    outline(tile.picture, given.height, [[[c[0], c[1]], [c[2], c[3]], [c[4], c[5]], [c[6], c[7]]]], [(c[0] + c[2]) / 2, (c[1] + c[3]) / 2], 0);
  }

  pen.font = `600 ${size}px system-ui, sans-serif`;
  Object.assign(pen, { textAlign: "center", textBaseline: "middle", lineJoin: "round", lineWidth: size / 3, strokeStyle: "#10181b", fillStyle: "#ffffff" });
  for ( const [text, at] of words ) { pen.strokeText(text, ...at); pen.fillText(text, ...at); }
}

/* -------------------------------------------- */
/*  Moving about                                */
/* -------------------------------------------- */

const keep = (value, least, most) => Math.min(most, Math.max(least, value));

/** Move the view, and stay near the map. */
function move(x, y, across = view.across) {
  view.across = keep(across, 3, 2 * Math.max(ACROSS, DOWN));
  view.x = keep(x, 0, ACROSS);
  view.y = keep(y, 0, DOWN);
  changed = true;
}

/** Zoom in or out around a spot on the screen, measured from its middle as a part of its width. */
function zoom(factor, dx = 0, dy = 0) {
  const was = view.across;
  move(view.x, view.y, was * factor);
  move(view.x + (dx * (was - view.across)), view.y + (dy * (was - view.across)));
}

function choose(what) {
  show = what;
  for ( const button of document.querySelectorAll("[data-show]") ) button.setAttribute("aria-pressed", String(button.dataset.show === show));
  changed = true;
}

function listen() {
  for ( const button of document.querySelectorAll("[data-show]") ) button.addEventListener("click", () => choose(button.dataset.show));
  document.getElementById("strength").addEventListener("input", event => { strength = event.target.valueAsNumber; choose("parallax"); });

  const fingers = new Map();
  const place = event => [(event.offsetX / map.clientWidth) - 0.5, (event.offsetY - (map.clientHeight / 2)) / map.clientWidth];
  const middle = () => [0, 1].map(axis => [...fingers.values()].reduce((sum, at) => sum + at[axis], 0) / fingers.size);
  const apart = () => { const [a, b] = fingers.values(); return b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0; };
  map.addEventListener("pointerdown", event => { touched = true; map.setPointerCapture(event.pointerId); fingers.set(event.pointerId, place(event)); });
  map.addEventListener("pointermove", event => {
    if ( !fingers.has(event.pointerId) ) return;
    const [x, y] = middle(), before = apart();
    fingers.set(event.pointerId, place(event));
    const [nx, ny] = middle(), now = apart();
    move(view.x - ((nx - x) * view.across), view.y - ((ny - y) * view.across));
    if ( before && now ) zoom(before / now, nx, ny);
  });
  for ( const end of ["pointerup", "pointercancel"] ) map.addEventListener(end, event => fingers.delete(event.pointerId));
  map.addEventListener("wheel", event => {
    event.preventDefault();
    touched = true;
    zoom(Math.exp(event.deltaY * 0.0014), ...place(event));
  }, { passive: false });
  map.addEventListener("keydown", event => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if ( step ) move(view.x + step[0], view.y + step[1]);
    else if ( ["+", "="].includes(event.key) ) zoom(1 / 1.2);
    else if ( event.key === "-" ) zoom(1.2);
    else return;
    touched = true;
    event.preventDefault();
  });
}

/** Look round slowly until someone takes over, because the effect only shows while the view moves. */
function wander(time) {
  const turn = (time / 10000) * 2 * Math.PI;
  move((ACROSS / 2) + (ACROSS * 0.22 * Math.cos(turn)), (DOWN / 2) + (DOWN * 0.22 * Math.sin(turn)));
}

/* -------------------------------------------- */
/*  Start                                       */
/* -------------------------------------------- */

function start() {
  if ( !gl ) throw new Error("this browser can't draw 3D graphics");
  const layers = makeLayers(), program = makeProgram(...PICTURE_SHADERS);
  gl.clearColor(0.078, 0.102, 0.11, 1);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  // The address can ask for one view, to take a picture of: a spot and the squares from side to side (or else the
  // whole map), and what to show, such as ?look=9,12,20 or ?look=heights or ?look=9,12,20,heights. Another spot and
  // number of squares make it a close-up of that part of the view: ?look=9,12,20,2,3,4.
  const look = new URLSearchParams(location.search).get("look")?.split(",");
  document.body.classList.toggle("bare", !!look);
  touched = !!look;
  choose(look?.find(part => ["flat", "heights"].includes(part)) ?? "parallax");
  const [x, y, across, nearX, nearY, nearAcross] = (look ?? []).map(Number), whole = look && !across;
  if ( nearAcross ) within = { x, y, across };
  if ( nearAcross ) Object.assign(view, { x: nearX, y: nearY, across: nearAcross });
  else if ( across ) move(x, y, across);

  const fit = () => {
    for ( const canvas of [map, labels] ) {
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * devicePixelRatio));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * devicePixelRatio));
    }
    if ( whole ) move(ACROSS / 2, DOWN / 2, 1.08 * Math.max(ACROSS, (DOWN * map.width) / map.height));
    draw(program, layers);
  };
  const resized = new ResizeObserver(fit);
  resized.observe(map);
  fit();
  listen();

  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const frame = time => {
    if ( !touched && !still ) wander(time);
    if ( changed ) draw(program, layers);
    changed = false;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

addEventListener("load", () => {
  try { start(); }
  catch ( error ) { document.getElementById("note").textContent = `The preview can't be shown: ${error.message}.`; }
});
