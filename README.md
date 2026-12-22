# [Grainserver] Parallax

A Foundry VTT module that gives maps depth. Mountains, pillars and hanging chains lean away from the middle of the
screen as the view moves, and pits sink into the floor. A map's heights are one readable list, its **plan**, which
people and scripts can write, check, preview and change.

- Foundry VTT v13, any game system (tested on 13.351)
- GM-facing guide: [GUIDE.md](GUIDE.md) (shown on the Grainserver module docs site)
- In a world, `await game.modules.get("grainserver-parallax").api.help()` returns this page for the installed version.

## Install

Paste this manifest URL into Foundry's **Install Module** dialog:

```
https://github.com/graindotpy/foundry-parallax/releases/latest/download/module.json
```

## Give a map parallax

These steps need no Foundry until step 4, and nothing to install: Node 22, a copy of this repo, and Chrome for the
pictures.

1. **Look at the map with numbered squares.** Put its picture in a folder with a `plan.json` that says how big it is, and
   take a picture of it. Zoom in to read outlines to a tenth of a square: the numbers in `--shot` are the spot in the
   middle and how many squares to show from side to side.

   ```
   echo '{ "scene": "Crimson Hall", "size": [31, 23], "map": "floor.webp" }' > plan.json
   node tools/preview.mjs plan.json --shot heights --shot 9,12,5,heights
   ```

   For a scene that already exists, start from `api.read(scene)`, which also lists its tiles and where they are.
2. **Write the areas and tiles** into the plan. If the map was drawn in Dungeondraft, take outlines from its file instead
   of tracing the picture. First list what is drawn at a spot, then ask for one of the list by its number:

   ```
   node tools/outlines.mjs "Crimson Hall.dungeondraft_map" 9,12
   node tools/outlines.mjs "Crimson Hall.dungeondraft_map" 9,12,3
   ```
3. **Preview it.** Take pictures with the raised part near the edge of the screen, where it leans most. The page that is
   made along the way shows the whole effect and holds everything it needs, so it can be sent to someone to approve.

   ```
   node tools/preview.mjs plan.json --shot heights --shot 9,9,20 --shot 22,14,20
   ```
4. **Use it on the scene.** This works for any scene in the world, on screen or not, and without a graphics card. Try it
   with `dryRun` first, and keep `before`: it is the way back.

   ```js
   const { api } = game.modules.get("grainserver-parallax");
   await api.apply("Crimson Hall", plan, { dryRun: true });
   const { before, warnings } = await api.apply("Crimson Hall", plan);
   await api.apply("Crimson Hall", before, { replace: true }); // undo
   ```

   Without access to the world, give the plan to its GM: **Paste plan** is on the Parallax tab of the scene's settings.
5. **Check it in Foundry:** `api.showHeights()` draws everything flat with the name and height of each part over it, and
   `api.look(9, 9, 20)` goes to a spot.

### What to raise and lower

- **Never the floor that tokens walk on.** Tokens, walls, doors, the grid and lights stay flat, so a raised floor slides
  about under them. Up to one square high (5 ft) nobody notices.
- Something one square high leans a tenth of a square in the corner of the screen, at any zoom. So 30 ft (6 squares)
  leans about half a square: fine for a pillar or a chain. Mountains can take 60 to 150 ft, pits -20 to -60 ft.
- Anything drawn with its foot on the ground (mountains, rocks, cliffs at the map's edge) is `rooted`. A flat top with
  sheer sides (pillars, walls, plinths, pits) is `level`. Something that hangs in the air is a `level` tile.
- To make a peak, put a smaller, higher rooted area on top of the mountain, and keep it inside the mountain's outline.
- An outline should follow the drawn edge. Around something `rooted`, just outside it is better than just inside: a strip
  of ground that rises with the rock is harder to see than a strip of rock left behind.
- The sides of a `level` or `leaning` area get the colours that the picture has just behind the outline, a little darker. So
  put the outline on the outer edge of the line drawn around the thing, to a hundredth of a square: for a pillar, take a
  picture three squares wide. Leave feet, a toothed rim or a row of studs outside it: they stay on the ground as the foot,
  and would be drawn out into streaks otherwise.

## The plan

```json
{
  "scene": "The Frozen Throne", "size": [31, 23], "square": 5, "units": "ft", "map": "floor.webp",
  "areas": [
    { "name": "Ice mountain", "shape": "rooted", "height": 60, "outline": [[0, 2], [4, 3.2], [3.5, 14], [0, 22]] },
    { "name": "Peak", "shape": "rooted", "height": 120, "circle": [1.75, 10.9, 2.7] },
    { "name": "Pillars", "height": 30, "circle": [[6, 8, 0.5], [24, 8, 0.5]] },
    { "name": "Pit", "height": -60, "box": [14, 2, 5, 4] }
  ],
  "tiles": [
    { "tile": "chains.webp", "shape": "level", "height": 30, "at": [5, 8, 4, 6], "overhead": true },
    { "tile": "spire.webp", "shape": "leaning", "height": 35, "direction": 135, "at": [14, 6, 4, 4], "overhead": true }
  ]
}
```

Positions and lengths are in **grid squares** from the map's top left corner, across and then down. Heights are in the
**scene's units** and measured from the floor (0), not from what lies underneath; below 0 is lowered.

| For the map | |
| --- | --- |
| `areas` | The parts of the map that are raised or lowered. A later one lies on top of the earlier ones. |
| `tiles` | How tiles stand up. |
| `origin` | Where the areas' positions are measured from, if not the scene's corner. For a map that is a tile: the tile's corner, such as `[4, 2]`. |
| `backdrop` | The height of the scene's background when the map is a tile over it, such as `-200` for a storm far below. |
| `picture`, `white`, `black` | A picture in shades of grey, stretched over the map, that gives every spot a height: `white` is the height of white, `black` that of black. The areas lie on top of it. |
| `size` | Its size in squares. Not needed to change a scene, but a plan with the wrong size is refused, so it can't end up on the wrong map. |

| For an area | |
| --- | --- |
| `name` | Its own name, which is how a later plan finds it again. |
| `shape` | `level` (if left out): all of it at one height, with sheer sides. `rooted`: its outline stays on the ground and it rises, or sinks, to its middle. `leaning`: one end is on the ground and it rises evenly to the other end. |
| `height` | The height of its highest (or deepest) part. |
| `outline`, `circle`, `box` | Where it is: points `[across, down]`, or `[across, down, radius]`, or `[across, down, width, height]`. Each can also be a list of several, and an outline inside another one is a hole. |
| `base` | `rooted` and `leaning`: the height of its foot. If left out, it stands on whatever lies underneath. |
| `slope` | `rooted`: how many squares in from its outline it reaches its full height. If left out, it rises all the way to the middle. |
| `direction` | `leaning`: which way its raised end points. 0 is the top of the map, 90 the right side. |
| `remove` | `true` takes the area away. |

| For a tile | |
| --- | --- |
| `tile` | Its id, or the file name of its picture, which stands for every tile with that picture. |
| `shape` | `auto` (how every tile starts): a tile on the floor follows the heights of the map and an overhead one is flat. `flat`: it never moves. Or `level`, `rooted` or `leaning`, going by the outline of what is in its picture. |
| `height`, `base`, `slope`, `direction` | As for an area, but a `leaning` tile's direction goes by its picture: 0 is the top of the picture. `base` starts at 0. |
| `at`, `overhead`, `rotation`, `picture` | Where and what it is. `api.read` fills these in, the preview needs `at`, and changing them does nothing to the scene. |

A plan only has to hold what should change: `{ "areas": [{ "name": "Peak", "height": 90 }] }` changes that one height.
Everything it doesn't mention stays as it is, unless it is used with `replace`. An area's new `outline`, `circle` or `box`
takes the place of what it had. A plan is checked as a whole before anything is saved. If something is wrong with it, the
error lists every problem and nothing changes.

## API

`game.modules.get("grainserver-parallax").api`, once the world has loaded. A scene can be given as a document, an id or
a name, and doesn't have to be on screen.

| | |
| --- | --- |
| `read(scene)` | The scene's plan, along with the id, picture, place and elevation of each tile. |
| `await apply(scene, plan, { replace, dryRun })` | Check a plan and use it. Returns `{ scene, saved, added, changed, removed, tiles, warnings, before }`. `replace: true` also removes the areas and settings that the plan leaves out. `dryRun: true` checks and reports without saving. |
| `showHeights(on)` | Draw everything flat with names and heights over it, or stop doing that (`false`). |
| `look(x, y, across)` | Put a spot in the middle of the screen, with this many squares from side to side. |
| `await help()` | This page. |

## Preview tool

`node tools/preview.mjs plan.json [--pictures folder] [--out page.html] [--shot view]...`

It checks a plan as `apply` does, and makes a page with the plan and the pictures in it that draws with the module's own
maths and shader. Pictures are found by file name, next to the plan or in `--pictures`. They go into the page as they
are, so use smaller copies if it has to be small.

`--shot` takes a picture with Chrome (`CHROME` can say where that is), 1500 by 1000 pixels. A view is
`across,down,width` in squares, `heights` for the whole map with numbered squares, names and heights, or both, such as
`9,12,5,heights`. Close up, tenths of squares are numbered.

## Outline tool

`node tools/outlines.mjs map.dungeondraft_map across,down[,number]... [--level name]`

It lists the patterns that cover a spot in a Dungeondraft map and the objects next to it, starting with what lies on top.
With a number from that list, it prints that one as an area for a plan: a pattern with its outline, an object as a circle
whose size has to come from the picture. Positions match a picture of the whole map.

## How it works

- Only how pictures are drawn changes. `scripts/shader.mjs` subclasses the shaders that Foundry draws tiles and scene
  backgrounds with, and their depth, so tint, transparency, roof fading, occlusion and the hiding of light and weather
  keep working. Pictures without any heights in or near them stay with Foundry's own shader.
- The view is that of a camera above the middle of the screen: a spot `p` that leans by `lean` is seen at
  `c + (p - c) * (1 + lean)`. For each pixel the shader looks along the line of sight, from the highest part of the
  picture down, and shows the first part it meets. That is why a mountain's foot stays put while its peak hides what is
  behind it (`scripts/view.mjs`).
- Outlines become one sheet of heights per map, with up to 32 cells along a square (`scripts/heights.mjs`). Cells next to
  a sheer side hold the height on both sides of it and how far away it is, so it is drawn exactly at its outline however
  close the view is. A second sheet with the lowest and highest height around each square lets the shader skip flat
  ground. `rooted` and `leaning` tiles get a sheet of their own from the see-through parts of their picture.
- A sheer side takes the colour that the picture has 0.02 squares behind its outline, which is the middle of most drawn
  lines, and is 30% darker than that. Right at the outline a picture is half of what lies around the thing.
- Where the edge of something in front runs through a pixel, the shader looks from four places in it, which makes the edge
  smooth.
- The plan is saved as is: areas and scene settings in `flags.grainserver-parallax` on the scene, and `shape`, `height`,
  `base`, `slope` and `direction` in the same flag on tiles (`scripts/plan.mjs`). Taking the module out leaves maps as
  they were.
- A tile that is selected or being dragged is drawn flat, in line with its frame, unless its settings are open.
- Everyone can set the strength for their own screen. At 0 everything is left to Foundry.

## Development

- `npm test` runs the unit tests in `tests/` (Node 22, no install needed).
- `node tests/live/run-live.mjs [instance]` runs the live test on Adam-PC's private Foundry instances (FoundryKeeper's
  `tools/live/fk-live.mjs`; instance `px2` by default). It measures on screenshots how far things lean, tries the
  settings windows and the API, and saves pictures in `live-test/parallax-shots`. Any map in
  `live-test/parallax-art/<map>` (a `plan.json` and its pictures) is tried as well, with its speed.
- `scripts/heights.mjs`, `plan.mjs` and `view.mjs` have no Foundry in them, and the tools run on them too.

## Releases

Every merge to `main` publishes a GitHub release (`.github/workflows/release.yml`): the version is MAJOR.MINOR from
`module.json` plus the workflow run number, and the manifest URL above always points at the latest one.
