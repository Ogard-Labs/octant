import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { CHOSEN_PICTURES } from "./chosenPictures.test-support";
import { SCENE_LIST, visualShots } from "./sceneList";

const pictures = visualShots().filter((shot) => shot.picture);
const chosen = visualShots(CHOSEN_PICTURES).filter((shot) => shot.picture);
/** A scene's id starts with the area it shows: "shell-open", "settings-usage". */
const areaOf = (scene: string) => scene.split("-")[0];

it("names each picture once, and only pictures a scene is drawn as", () => {
  const drawn = new Set(pictures.map((shot) => shot.name));
  expect(CHOSEN_PICTURES.filter((name) => !drawn.has(name))).toEqual([]);
  expect(new Set(CHOSEN_PICTURES).size).toBe(CHOSEN_PICTURES.length);
});

it("shows every area of the app that has a scene", () => {
  const shown = new Set(chosen.map((shot) => areaOf(shot.scene)));
  const areas = new Set(SCENE_LIST.map((scene) => areaOf(scene.id)));
  expect([...areas].filter((area) => !shown.has(area))).toEqual([]);
});

it("stays short enough to be drawn twice on every pull request", () => {
  // At the ceiling, a new surface takes the place of a picture that says less.
  expect(CHOSEN_PICTURES.length).toBeLessThanOrEqual(160);
});

it("keeps the scenes whose faults are looked for beyond their picture", () => {
  const sizes = pictures.filter((shot) => shot.measureAt.length > 0).map((shot) => shot.name);
  expect(CHOSEN_PICTURES).toEqual(expect.arrayContaining(sizes));
  // The browser run asks some scenes a question of their own, by their id.
  const run = readFileSync(new URL("visualCheck.chromium.test.ts", import.meta.url), "utf8");
  const asked = [...run.matchAll(/shot\.scene === "([^"]+)"/g)].map((match) => match[1]);
  expect(asked.length).toBeGreaterThan(0);
  expect(chosen.map((shot) => shot.scene)).toEqual(expect.arrayContaining(asked));
});
