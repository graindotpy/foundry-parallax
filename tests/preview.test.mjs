import test from "node:test";
import assert from "node:assert/strict";
import { checkPlan, inPage, makePage } from "../tools/preview.mjs";

const plan = {
  scene: "Cave </script>", size: [30, 20], map: "cave.webp",
  areas: [{ name: "Pit", height: -40, box: [3, 3, 5, 4] }],
  tiles: [
    { tile: "chains.webp", at: [5, 8, 4, 6], overhead: true, shape: "level", height: 30 },
    { tile: "abc123", picture: "rock.webp", at: [12, 2, 2, 2], elevation: 0, shape: "rooted", height: 10 }
  ]
};

test("a plan is checked and filled in without Foundry", () => {
  const { plan: full, warnings } = checkPlan(plan);
  assert.deepEqual([full.size, full.square, full.units, full.map, full.areas[0].shape], [[30, 20], 5, "ft", "cave.webp", "level"]);
  assert.deepEqual(full.tiles.map(tile => [tile.picture, tile.overhead, tile.shape, tile.height, tile.at]), [
    ["chains.webp", true, "level", 30, [5, 8, 4, 6]], ["rock.webp", false, "rooted", 10, [12, 2, 2, 2]]
  ]);
  assert.deepEqual([warnings, checkPlan(full).plan], [[], full], "what api.read gives works too");
});

test("a plan for a scene in a world only needs what it changes", () => {
  const read = { ...checkPlan(plan).plan, id: "scene1" };
  const changes = { areas: [{ name: "Pillar", height: 20, circle: [20, 8, 0.5] }], tiles: [{ tile: "rock.webp", height: 15 }] };
  const { plan: full, report } = checkPlan(changes, read);
  assert.deepEqual([full.scene, full.size, full.map, full.areas.map(area => area.name)], [plan.scene, [30, 20], "cave.webp", ["Pit", "Pillar"]]);
  assert.deepEqual(full.tiles.map(tile => [tile.tile, tile.shape, tile.height]), [["chains.webp", "level", 30], ["abc123", "rooted", 15]]);
  assert.deepEqual([report.added, report.changed, report.tiles], [["Pillar"], [], ["rock.webp"]]);
  assert.throws(() => checkPlan({ ...changes, size: [31, 20] }, read), /31 x 20/);
  assert.throws(() => checkPlan({ tiles: [{ tile: "ghost.webp", shape: "flat" }] }, read), /ghost\.webp/);
});

test("a picture that is on the map twice is raised in both places", () => {
  const chains = [[1, 1, 3, 1], [1, 5, 3, 1]].map(at => ({ tile: "chain.webp", at, shape: "level", height: 20 }));
  const { plan: full } = checkPlan({ size: [30, 20], tiles: chains });
  assert.deepEqual(full.tiles.map(tile => [tile.at, tile.shape, tile.height]), chains.map(({ at }) => [at, "level", 20]));
});

test("mistakes are put into words", () => {
  assert.throws(() => checkPlan({ areas: [] }), /size of the map in squares/);
  const wrong = { ...plan, areas: [{ name: "Pit", height: "deep", box: [3, 3, 5] }], tiles: [{ tile: "nowhere.webp", shape: "level", height: 5 }] };
  assert.throws(() => checkPlan(wrong), error => {
    assert.match(error.message, /Pit: height can't be "deep"\.\nPit: a box is \[across, down, width, height\] in squares/);
    return !/[{}]/.test(error.message);
  });
  const { plan: left, warnings } = checkPlan({ ...plan, tiles: wrong.tiles });
  assert.deepEqual(left.tiles, []);
  assert.match(warnings[0], /nowhere\.webp: left out/);
  assert.throws(() => checkPlan({ ...plan, tiles: [{ picture: "rock.webp", at: [12, 2, 2, 2], shape: "level", height: 5 }] }), /no such tile/, "on a scene it would be refused too");
  const { warnings: [low], report } = checkPlan({ size: [30, 20], areas: [{ name: "Stairs", shape: "stairs", height: 5, climb: 10, box: [3, 3, 5, 4] }] });
  assert.match(low, /^Stairs: .* 10, .* 5 /);
  assert.deepEqual(Object.keys(report), ["settings", "added", "changed", "removed", "tiles"], "what changes, without the warnings");
});

test("the page holds everything it needs", () => {
  const page = makePage(checkPlan(plan).plan, { "cave.webp": "data:image/webp;base64,AAAA" });
  assert.match(page, /<img data-name="cave\.webp" src="data:image\/webp;base64,AAAA"/);
  assert.match(page, /<title>Cave &#60;\/script&#62;<\/title>/);
  assert.equal(page.match(/<\/script>/g).length, 2, "a scene's name can't end the script");
  const script = page.slice(page.lastIndexOf("<script>") + 8, page.lastIndexOf("</script>"));
  assert.doesNotMatch(script, /^\s*(import|export) /m);
  assert.doesNotThrow(() => new Function(script));
});

test("scripts fit into the page with Windows line endings too", () => {
  for ( const end of ["\n", "\r\n"] ) {
    const script = ["import {", "  a", '} from "./a.mjs";', 'import b from "./b.mjs";', "export const c = a + b;", ""].join(end);
    assert.equal(inPage(script), `const c = a + b;${end}`);
  }
});
