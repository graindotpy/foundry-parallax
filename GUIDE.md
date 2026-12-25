---
category: Maps and scenes
audience: GM
---

# Parallax

Gives maps depth: mountains, walls, stairs and hanging chains lean as you move the view, and pits sink into the floor.

## What it's for

A battle map is a flat picture, so a cliff and a rug look equally tall. With this module the tall parts of a map lean away from the middle of your screen as you pan and zoom, and the deep parts sink away, the way they would if you were looking down on the real place. A mountain's foot stays where it is while its peak moves, so it looks like one solid thing that rises from the ground. Pillars, blocks and the walls of a pit show their sides as you move past them, in the colour of their own stone and darker towards the foot. A curved wall is shaded as a curve.

Only the look of the map changes. Tokens, sight, movement, doors, lights, the grid and measuring all work exactly as before.

## When to use it

Use it on maps with something tall or deep that nobody walks on: cliffs and rocks, pillars and statues, the walls of a building, flights of stairs, chasms and pits, hanging chains, roofs, bridges overhead, or a storm far below a tower.

Leave the floor that characters walk on alone. Tokens always stay flat on the map, so a raised balcony would seem to slide about under the feet of whoever stands on it. A low step or platform, up to about one square high, is fine.

A map does nothing until its heights have been filled in, so you can turn the module on in any world without changing how your other maps look.

## How it plays at the table

There is nothing to click. Move around the map and the scenery leans; stop and it stays still. Everybody at the table sees it for their own view, and anyone who doesn't like the movement can turn it down or off for themselves.

Overhead tiles still fade when a token walks under them.

A drawing always lies flat on top of the map, so take away any shape that you have drawn over a pillar or a pit, or it covers the sides.

### Walls and stairs

Raised walls give a dungeon the most depth: they stand up around the rooms, and you see their stone sides as you move past. For a map from Dungeondraft, Claude takes their outlines straight from its file, so a corner that is cut off or round on the map stands up that way too. Where a wall that blocks sight runs along a raised wall, players see its top next to all the floor that they can see, and it is lit like that floor. Each side is lit by the room that it faces, so the outside of a building stays dark while the lamps burn inside. Players still can't see what is behind a wall, and nothing changes in what their tokens can see. This works for walls and for pillars up to about two squares thick. A pillar with walls through it or around it is lit evenly, from all sides. A bigger block with sight walls along its edges leans for everybody, but its sides stay hidden from players. Pillars and other things that stand close to a wall are seen whole too, also where they lean over it.

Doors stand up with the walls when they have a picture of their own. In the door's wall settings, pick a picture and an animation: Foundry then draws the door and moves it when somebody opens it. Between raised walls the module makes that door nearly as tall as they are, closed, open and on its way, and players see it like the walls. It can swing open, slide into the wall, go up over the doorway or sink into the floor. You still click the icon on the floor. Until it opens, a secret door is exactly as tall as the walls, so that it doesn't give itself away.

A door that is only painted on the map can't stand up. When Claude raises the walls of a map with such doors, it leaves them out along with a little of the wall on each side, so that they stay flat and line up with the icon you click. If you draw the walls yourself, do the same.

Stairs get a raised front on every step, so a flight looks like stairs and not like stripes on the floor. Both ends stay on the ground, so tokens can walk up and down without anything sliding about under them.

### Giving a map its heights

The easy way is to ask Claude: "Add parallax to the Crimson Hall." Claude works out which parts of the map are raised or lowered, can show you a preview to approve before anything changes, and puts the result on the scene. Each part gets a name and a height, such as "Ice mountain, 60 ft".

If Claude gives you a plan as text instead, open the scene's settings, go to the **Parallax** tab, click **Paste plan** and paste it in. The plan changes what it mentions and leaves the rest of the map as it is.

**Copy plan** on the same tab gives you the scene's plan as text, to hand to Claude for changes or to keep as a backup. To go back to a backup, first remove the areas on the tab and save, then paste it in.

### Checking and changing heights

- **Show parallax heights**, the mountain button among the Tiles tools on the left, draws the map flat and puts an outline with a name and a height over every raised part (orange) and lowered part (blue). Click it again to go back.
- The **Parallax** tab in the scene's settings lists the raised and lowered areas. Change a height or remove an area, and the map behind the window shows it straight away. Save to keep it, or close the window to forget it.
- The same tab has a height for the scene's backdrop, for a map that is a tile over something far below, and a height picture for terrain that is too intricate for outlines.
- **Door height** on that tab sets one height for all doors with a picture, each measured from the floor it stands on. Leave it empty and each door goes by the walls beside it. Put in 0 to keep them all flat.

### Tiles

A tile that lies on the floor follows the heights of the map by itself. For anything else, open the tile's settings and pick a shape on its **Parallax** tab:

| Shape | What it does | Good for |
| --- | --- | --- |
| Automatic | Follows the map when it lies on the floor, and stays flat when it's overhead | Rugs, rubble, a map that is itself a tile |
| Flat | Never moves | Anything that has to stay lined up with the grid |
| Level | All of it is at one height | Hanging chains, roofs, bridges, beams |
| Block | Its top is at one height and its sides go straight down to the ground | Statues, crates, altars, coffins |
| Rooted | Its outline stays on the ground and it rises to its middle | Rocks, hills, trees, tents |
| Leaning | One end is on the ground and it rises to the other end | Leaning spires, ramps, fallen pillars |

A tile with a height goes behind the higher parts of the map, so you don't see a lamp on the far side of a raised wall until you move round it. If a tile disappears for no good reason, it is probably lower than the thing it lies on. Give a roof at least the height of its walls. For a statue on a platform, put the height of the platform in **Stands at**. Which of two tiles is in front of the other still goes by their elevation and order.

While a tile is selected it is drawn flat and in front of the map, so it lines up with its frame and is easy to place.

### Scenes with several levels

In Foundry version 14 a scene can have several levels. The heights belong to the level that the scene started with, so they are for the ground floor of most maps. You still see that map lean when you look down on it from a higher level. The pictures of the other levels stay flat, but a tile there can have a shape and a height of its own.

## Settings

Found under **Game Settings > Configure Settings > [Grainserver] Parallax**.

| Setting | Who | Default | What it does |
| --- | --- | --- | --- |
| Parallax strength | Each person | 100% | How far raised and lowered scenery leans on your own screen, from 0 to 200%. Turn it down if the movement bothers you or your computer struggles. At 0 the module is off for you. |
