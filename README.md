# [Grainserver] Parallax

A Foundry VTT module that gives maps depth. Mountains, pillars and hanging chains lean away from the middle of the
screen as the view moves, and pits sink into the floor. A map's heights are one readable list, its **plan**, which
people and scripts can write, check, preview and change.

- Foundry VTT v13 or v14, any game system (tested on 13.351 and 14.371)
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

   For a scene that already exists, save what `api.read(scene)` returns as `scene.json` and use that in the place of
   `plan.json`. It lists the scene's tiles and where they are. The pictures need the file names that it mentions.
2. **Write the areas and tiles** into the plan. If the map was drawn in Dungeondraft, take outlines from its file instead
   of tracing the picture. First list what is drawn at a spot, then ask for one of the list by its number, or for
   everything of its kind. All the painted walls come as one area:

   ```
   node tools/outlines.mjs "Crimson Hall.dungeondraft_map" 9,12
   node tools/outlines.mjs "Crimson Hall.dungeondraft_map" 9,12,3 --all
   node tools/outlines.mjs "Crimson Hall.dungeondraft_map" --walls
   ```
3. **Preview it.** Take pictures with the raised part near the edge of the screen, where it leans most. The page that is
   made along the way shows the whole effect and holds everything it needs, so it can be sent to someone to approve. With
   `--scene`, the plan only has to hold what should change on that scene.

   ```
   node tools/preview.mjs plan.json --shot heights --shot 9,9,20 --shot 22,14,20
   node tools/preview.mjs plan.json --scene scene.json --pictures pictures --shot 9,9,20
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

- **Never the floor that tokens walk on.** Tokens, the grid, lights and the lines and icons of walls and doors stay flat, so
  a raised floor slides about under them. Up to one square high (5 ft) nobody notices.
- Something one square high leans a tenth of a square in the corner of the screen, at any zoom. So 30 ft (6 squares)
  leans about half a square: fine for a pillar or a chain. Mountains can take 60 to 150 ft, pits -20 to -60 ft. A pit
  only shows inside its own outline, so a chasm can go down to -120 ft or more.
- Anything drawn with its foot on the ground (mountains, rocks, cliffs at the map's edge) is `rooted`. A flat top with
  sheer sides (pillars, walls, plinths, pits) is `level`. A tile with sheer sides (a statue, a crate, a coffin) is a
  `block`, and one that hangs in the air is `level`.
- To make a peak, put a smaller, higher rooted area on top of the mountain, and keep it inside the mountain's outline.
- An outline should follow the drawn edge. Around something `rooted`, just outside it is better than just inside: a strip
  of ground that rises with the rock is harder to see than a strip of rock left behind.
- What stands in a pit or reaches out over it, such as a walkway, a balcony or the feet of a row of pillars, is a later
  area of height 0.
- A chain or a beam that runs from a wall up to something higher is a `leaning` tile: `base` is the height of its lower end
  and `height` that of its upper end. If its foot is painted on the floor too, give that an area that leans along.
- A tile with a height goes behind what is higher on the map and stands in front of it, such as a lamp on the far side of a
  raised wall. A fifth of a square (1 ft) of difference is enough. So give each tile its true height: a roof has to be as
  high as the walls it lies on, and what stands on a platform needs the height of that as its `base`. If it is lower than
  that, it is inside the thing and can't be seen. Which of two tiles is in front still goes by their elevation and order.
- If a wall is painted over the edge of a pillar, the raised pillar takes that strip of the wall along. The outline tool
  says so. Where the wall only touches the pillar, end the pillar's outline at the outer edge of the wall (`--cut`). Leave
  a pillar flat if the wall runs through its middle. If a low wall ends on top of a pillar, let its end climb there: a
  `leaning` area with the pillar's height that goes 0.1 squares into the pillar's outline, listed after the pillar. Walls
  that are raised as high as the pillars need none of this.
- The sides of a `level` or `leaning` area get the colour that most of the picture has in the strip just inside the
  outline, an eighth of a square wide, and the sides of a pit that of the ground around it. The dark line drawn around the
  thing doesn't count, and neither do cracks. So put the outline on the outer edge of that line, to a hundredth of a
  square: for a pillar, take a picture three squares wide. Leave feet, a toothed rim or a row of studs outside it: they
  stay on the ground as the foot. If a side comes out in the wrong colour, such as that of the windows in a rim, move the
  outline a tenth of a square.
- **Walls:** one `level` area with the painted walls in it, 10 to 20 ft high, and the pillars listed after it. Its outline
  has to turn every corner like the paint, which Dungeondraft mostly cuts off, so take it from the map's file (`--walls`,
  see [Outline tool](#outline-tool)). Leave the doorways out of it. Where a raised part runs along a wall that blocks
  sight, and is nowhere thicker than a square from it, it counts as a wall: players see it, and light falls on it, as on
  the floor right beside it. A stretch without such a wall is drawn like any raised part. A bigger raised thing with such
  a wall along its edge shows its sides only to a Gamemaster, but a thin wall that starts at it is seen from end to end.
  What stands within a square of such a wall, such as a pillar, can lean over it: that is seen and lit like the ground
  under it.
- **Doors:** a door that has a picture and an animation in its wall settings stands up by itself between such walls, a little
  lower than they are, also while it swings or slides. The raised walls have to come within half a square of both its ends,
  so take them right up to the doorway. The map's own picture is best without the door in it. A door that is only painted
  on the map can't be raised: leave the wall right around it on the ground too.
- **Stairs:** a `stairs` area. The front of each step stands up and its back lies on the ground, so a flight joins two
  floors that are both flat. Give outlines that follow the drawn lines, one for each step, from the lowest up. Without
  them, `steps` cuts one outline evenly along `direction`. A `height` of 3 to 8 ft is plenty. List them after what they
  stand on, and before the walls beside them.
- A drawing lies flat on top of the map, so one that covers a raised thing covers its sides for everybody.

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
| `doors` | How high the doors are that have a picture in their wall settings, from the floor under each of them, or `0` to keep them flat. If left out, each goes by the raised walls at both its ends: four fifths of the height of the lower one. Without those it lies on the floor. Until it opens, a secret door is always as high as the walls beside it. |
| `picture`, `white`, `black` | The path of a picture in shades of grey, which is stretched over the map and gives every spot a height: `white` is the height of white, `black` that of black. The areas lie on top of it. |
| `size` | Its size in squares. Not needed to change a scene, but a plan with the wrong size is refused, so it can't end up on the wrong map. |
| `scene`, `id`, `square`, `units`, `map` | The scene's name and id, how much a square is and in which units, and the file name of its background. `api.read` fills these in, the preview uses them, and changing them does nothing to the scene. |

| For an area | |
| --- | --- |
| `name` | Its own name, which is how a later plan finds it again. |
| `shape` | `level` (if left out): all of it at one height, with sheer sides. `rooted`: its outline stays on the ground and it rises, or sinks, to its middle. `leaning`: one end is on the ground and it rises evenly to the other end. `stairs`: a flight of steps, each with a raised front and its back on the ground. |
| `height` | The height of its highest (or deepest) part. For `stairs`, the front of the highest step. |
| `outline`, `circle`, `box` | Where it is: points `[across, down]`, or `[across, down, radius]`, or `[across, down, width, height]`. Each can also be a list of several, and an outline inside another one is a hole. For `stairs` they are the steps, from the lowest up; one may go on under the next. |
| `base` | `rooted`, `leaning` and `stairs`: the height of its foot. If left out, it stands on whatever lies underneath. |
| `slope` | `rooted`: how many squares in from its outline it reaches its full height. If left out, it rises all the way to the middle. |
| `direction` | `leaning`: which way its raised end points. `stairs`: which way they go up. 0 is the top of the map, 90 the right side. |
| `steps` | `stairs`: how many steps to cut one outline into, 100 at most. |
| `climb` | `stairs`: how much higher the floor at the top is than that at the foot. 0 if left out. |
| `remove` | `true` takes the area away. |

| For a tile | |
| --- | --- |
| `tile` | Its id, or the file name of its picture, which stands for every tile with that picture. In a plan that is only for a preview any name will do for an id, along with the file name in `picture`. |
| `shape` | `auto` (how every tile starts): a tile on the floor follows the heights of the map and an overhead one is flat. `flat`: it never moves. `block`: its top is at one height, and its sides go straight down to its `base`. Or `level`, `rooted` or `leaning`. Its outline is that of what is in its picture. |
| `height`, `base`, `slope`, `direction` | As for an area, but a `leaning` tile's direction goes by its picture: 0 is the top of the picture. `base` starts at 0. |
| `picture`, `at`, `rotation`, `elevation`, `overhead`, `hidden` | What and where it is. `api.read` fills these in, the preview needs `at`, and changing them does nothing to the scene. |

A plan only has to hold what should change: `{ "areas": [{ "name": "Peak", "height": 90 }] }` changes that one height.
Everything it doesn't mention stays as it is, unless it is used with `replace`. An area's new `outline`, `circle` or `box`
takes the place of what it had, and `null` puts a setting back to what it is when it is left out. An area keeps its place
in the list, and a new one goes on top of the others: for another order, use the whole plan with `replace`.

A plan is checked as a whole before anything is saved. If something is wrong with it, the error lists every problem and
nothing changes. Nothing changes either if a part of it can't be saved.

## API

`game.modules.get("grainserver-parallax").api`, once the world has loaded. A scene can be given as a document, an id or
a name, and doesn't have to be on screen.

| | |
| --- | --- |
| `read(scene)` | The scene's plan, along with the id, picture, place and elevation of each tile. |
| `await apply(scene, plan, { replace, dryRun })` | Check a plan and use it. Returns `{ scene, saved, settings, added, changed, removed, tiles, warnings, before }`: which of the scene's own settings changed, which areas were added, changed and removed, which tiles changed, and the plan from before. `replace: true` also removes the areas and settings that the plan leaves out. `dryRun: true` checks and reports without saving. |
| `showHeights(on)` | Draw everything flat with names and heights over it, or stop doing that (`false`). |
| `look(x, y, across)` | Put a spot in the middle of the screen, with this many squares from side to side. |
| `await help()` | This page. |

## Preview tool

`node tools/preview.mjs plan.json [--scene scene.json] [--pictures folder] [--out page.html] [--shot view]...`

It checks a plan as `apply` does, and makes a page with the plan and the pictures in it that draws with the module's own
maths and shader. Pictures are found by file name, next to the plan or in `--pictures`. They go into the page as they
are, so use smaller copies if it has to be small.

`--scene` is what `api.read` returned for the scene that the plan is for. The page then shows that scene with the plan
used on it, and the tool lists what the plan would change there.

`--shot` takes a picture with Chrome (`CHROME` can say where that is), 1500 by 1000 pixels. A view is
`across,down,width` in squares, `heights` for the whole map with numbered squares, names and heights, or both, such as
`9,12,5,heights`. Close up, tenths of squares are numbered. Three more numbers enlarge a part of a view, in which
everything leans as it does in the whole of it: `24,15,26,16.4,14.6,5` is the 5 squares around 16.4, 14.6.

## Outline tool

```
node tools/outlines.mjs map.dungeondraft_map across,down[,number]... [--all] [--cut] [--grow n] [--size n] [--level name]
node tools/outlines.mjs map.dungeondraft_map --walls [--doors=apart|raised] [--grow n] [--size n] [--level name]
```

It lists the closed walls and patterns around a spot in a Dungeondraft map and the objects next to it, starting with what
lies on top. With a number from that list, it prints that one as an area for a plan: a wall or a pattern with its outline,
an object as a circle, or as a square if it is a square pillar. It knows the size of some common pillars. For anything
else the size has to come from the picture. Positions match a picture of the whole map. If a painted wall lies over part
of an object, it says where, and how much of the object that is.

With `--walls` it prints one area with everything that is painted as a wall, to a hundredth of a square. Corners are cut
off, pointed or round as they are on the map. Walls that touch or cross are one outline, with holes for the rooms. A gap
that is too narrow to draw is closed, and a bit of wall that is too thin is left out. Windows stay in the wall, but it is
left open for doors and their posts. The tool lists those doors: which picture, where, and how wide. It lists the walls
that go back to their start too, because one can be a solid block: give that an area of its own, after the walls, with the
outer one of its two outlines.

| | |
| --- | --- |
| `--all` | Every object of that kind on the level in one area, each at its own size. |
| `--cut` | Leave out the part of an object that a painted wall lies over. |
| `--doors` | With `--walls`: `apart` if the picture has no doors in it. The wall then goes on under a door's posts, right up to the opening. With `raised` it isn't left open for doors at all. |
| `--size n` | The radius of an object in squares, read off the picture. With `--all` the others follow from how much larger or smaller they are drawn. With `--walls`: how wide a wall is painted that the tool doesn't know. |
| `--grow n` | Move the outline this many squares outwards, or inwards with `--grow=-0.1`. A wall or a pattern is given by the middle of the line drawn along it, so this takes it to the line's outer edge. With `--walls` the outline is at that edge already. |
| `--level name` | Another level than the first one. |

## How it works

- Only how pictures are drawn changes. `scripts/shader.mjs` subclasses the shaders that Foundry draws tiles and scene
  backgrounds with, and their depth, so tint, transparency, roof fading, occlusion and the hiding of light and weather
  keep working. Pictures without any heights in or near them stay with Foundry's own shader.
- The view is that of a camera above the middle of the screen: a spot `p` that leans by `lean` is seen at
  `c + (p - c) * (1 + lean)`. For each pixel the shader looks along the line of sight, from the highest part of the
  picture down, and shows the first part it meets. That is why a mountain's foot stays put while its peak hides what is
  behind it (`scripts/view.mjs`).
- For a tile with heights of its own the shader also follows that line of sight through the heights of the map. A pixel is
  left out if the map is met first, a fifth of a square or more higher than the tile is there. That margin keeps in view
  what only touches: a chain across pillars of its own height, or a lamp whose back plate reaches a hair into its wall. On
  a slope that is higher than the tile, only what stands up from the slope hides it.
- Outlines become one sheet of heights per map, with up to 32 cells along a square (`scripts/heights.mjs`). Cells next to
  a sheer side hold the height on both sides of it and how far away it is, so it is drawn exactly at its outline however
  close the view is. A second sheet with the lowest and highest height around each square lets the shader skip flat
  ground. `rooted`, `leaning` and `block` tiles get a sheet of their own from the see-through parts of their picture. That
  of a `block` is like the map's, with up to 128 cells along a square. Its outline runs where the picture is half
  see-through, so a soft shadow around the thing stays on the ground.
- One side for each cell isn't enough where several things meet, such as a flight of stairs that ends at a wall, or two
  walls that are a tenth of a square apart. At those places a small third sheet keeps the outline of each thing on its own,
  up to four of them.
- The colour of the sheer sides is worked out once for each picture: for every bit of an outline the colour that most of
  the strip behind it has, 0.03 to 0.13 squares in, and then evened out along the outline. So a crack, a grid line or the
  dark line drawn around the thing doesn't run down its side as a stripe. What is left of that line outside the outline
  doesn't show either: less than 0.03 squares from a foot, the floor is that of a little further out. A side gets darker
  towards its foot, and is a little lighter where it faces the top left of the map. That changes evenly round a gentle
  bend, and at once at a corner of more than about 35 degrees. A slope keeps the picture's own colours, however steep it
  is.
- Foundry hides what lies past a wall that blocks sight, and such a wall is mostly drawn along the middle of a painted
  one. So `scripts/sight.mjs` draws a guide the size of the screen, which says for each pixel with a raised wall on it
  where that bit of wall is on the ground, and which of the scene's walls runs along it. Filters on the vision mask, the
  explored fog and the light then look at the floor right beside that wall: at three spots on either side of it, and past
  both ends of a thick wall. All pixels across a wall look at the same spots, so what is seen of its top ends straight
  across it. A pillar of at most two squares across, all of it within a square of such walls, is one thing, whether they end
  at it or run through it or around it: it goes by the floor on all sides of it.
  - A top is seen when one of the spots is. It is lit like the brighter side, and where both sides are about as bright, it
    goes over from one into the other. Light only counts where it can be seen, so that a lamp next door doesn't show.
  - Where walls meet, their tops lie on each other. Each goes on to the far side of the others, and the one that shows the
    most counts. So a wall that can be seen is whole up to its end, and one that goes on out of sight ends right there.
  - A side is lit like the floor in front of it, and unlit where that can't be seen. In a corner that spot of floor could be
    past the next wall, so there a side goes by the nearest floor that is still in the same room.
  - The colour of a lamp, or of a token's sight, goes by how bright the picture under it is, so it is worked out again for
    the wall's own paint. In some places Foundry also draws the picture itself anew: in the light of a lamp, for darkvision
    or when the lamp changes its luminosity, contrast and the like, and as a token sees it that has a colour of its own. A
    wall gets its own picture there, as much brighter or darker as the floor beside it.
  - What tokens can see and the saved fog don't change. A scene without raised walls has no guide or filters.
- Where the edge of something in front runs through a pixel, the shader looks from four places in it, which makes the edge
  smooth.
- The plan is saved as is: areas and scene settings in `flags.grainserver-parallax` on the scene, and `shape`, `height`,
  `base`, `slope` and `direction` in the same flag on tiles (`scripts/plan.mjs`). Taking the module out leaves maps as
  they were.
- Foundry draws the picture of a door, and moves it (`DoorMesh`). `scripts/doors.mjs` gives it its height and puts it on the
  guide, so that players see it. Where it is gets looked up for each frame, so it leans right while it moves. A door that
  goes down (`descend`) sinks until it lies in the floor. One that goes up (`ascend`) ends up right above its doorway, with
  its top at the height of the walls. On a v14 scene with several levels, only the doors on the level of the map are raised.
- A tile that is selected or being dragged is drawn flat, in line with its frame, unless its settings are open. So is a door
  while its wall is selected.
- Everyone can set the strength for their own screen. At 0 everything is left to Foundry.
- One version runs on Foundry v13 and v14. Plans and what is saved are the same on both, so a world that moves to v14 keeps
  its parallax. The differences are in `scripts/plan.mjs` (`mapLevel`, `tileBox`) and `mapMesh` in `scripts/pieces.mjs`.
- On a v14 scene with several levels, the heights belong to the level that the scene was made with. They show wherever that
  level's picture does, also from a level above it. Pictures of other levels are flat, and tiles that are only on other
  levels don't follow the heights or go behind them (`api.read` calls them `overhead`), but can have a shape and a height
  of their own. Walls that are only on other levels don't make a raised part a wall.

## Development

- `npm test` runs the unit tests in `tests/` (Node 22, no install needed).
- `node tests/live/run-live.mjs [instance]` runs the live test on Adam-PC's private Foundry instances (FoundryKeeper's
  `tools/live/fk-live.mjs`; instance `px2` by default). It measures on screenshots how far things lean, tries the
  settings windows and the API, switches scenes at each of Foundry's performance modes, and saves pictures in
  `live-test/parallax-shots`. `FK_LIVE_HOME` picks the test home, so run it once for Foundry v13 (`live-test`, the default)
  and once for v14 (`live-test-v14`). Any map in `live-test/parallax-art/<map>` (a `plan.json` and its pictures) is tried as
  well, with its speed.
- `scripts/heights.mjs`, `plan.mjs` and `view.mjs` have no Foundry in them, and the tools run on them too.

## Releases

Every merge to `main` publishes a GitHub release (`.github/workflows/release.yml`): the version is MAJOR.MINOR from
`module.json` plus the workflow run number, and the manifest URL above always points at the latest one.
