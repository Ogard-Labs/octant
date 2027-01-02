import { expect, it } from "vitest";
import {
  CHANNEL_TOLERANCE,
  FULL,
  GROUND_TOLERANCE,
  inShard,
  NARROW,
  SCENE_LIST,
  SETTINGS_PAGES,
  visualShard,
  visualShots,
  WIDE,
} from "./sceneList";
import { SMALL_DESKS } from "./zenSceneList";

it("compares every ground picture at the finer tolerance and every other at the default", () => {
  const shots = visualShots();
  // A ground scene names its ground: "ground-pixels", "thread-ground-everywhere".
  const drawsGround = (scene: string) => /(?:^|-)ground-/.test(scene);
  const grounds = shots.filter((shot) => drawsGround(shot.scene));
  expect(grounds.length).toBeGreaterThan(0);
  for (const shot of grounds) expect(shot.tolerance).toBe(GROUND_TOLERANCE);
  for (const shot of shots.filter((each) => !drawsGround(each.scene)))
    expect(shot.tolerance).toBe(CHANNEL_TOLERANCE);
});

it("draws every scene, or only the chosen pictures, and measures the Settings pages in both", () => {
  const every = visualShots();
  const chosen = visualShots(["home-page-light-760"]);
  expect(chosen.filter((shot) => shot.picture).map((shot) => shot.name)).toEqual([
    "home-page-light-760",
  ]);
  expect(chosen.filter((shot) => !shot.picture)).toEqual(every.filter((shot) => !shot.picture));
});

it("splits the drawings into parts that together take each one exactly once", () => {
  const all = visualShots();
  const first = inShard(all, { index: 1, count: 2 });
  const second = inShard(all, { index: 2, count: 2 });
  expect(new Set([...first, ...second])).toEqual(new Set(all));
  expect(first.length + second.length).toBe(all.length);
});

it("draws everything when the part is missing or malformed, never nothing", () => {
  expect(visualShard("2/2")).toEqual({ index: 2, count: 2 });
  for (const value of [undefined, "", "2", "0/2", "3/2", "1/0", "a/b"])
    expect(visualShard(value)).toEqual({ index: 1, count: 1 });
});

it("draws a scene wide, and narrow too where it reflows, or at the full width alone where it asks", () => {
  const sizesOf = (scene: string) =>
    visualShots()
      .filter((shot) => shot.scene === scene && shot.scheme === "dark")
      .map((shot) => shot.size);
  expect(sizesOf("shell-panel-tabs")).toEqual([WIDE]);
  expect(sizesOf("thread-auto-fix-offer")).toEqual([WIDE, NARROW]);
  expect(sizesOf("new-thread")).toEqual([WIDE, NARROW]);
  expect(sizesOf("shell-open")).toEqual([FULL]);
  // A picture's name carries its width, so no two sizes share a name.
  expect(visualShots().map((shot) => shot.name)).toContain("shell-open-dark-1600");
  for (const scene of SCENE_LIST.filter((each) => each.full === true))
    expect(
      scene.narrow,
      `${scene.id} asks for the full width and for the narrow one`,
    ).toBeUndefined();
});

it("draws with motion only the scenes that ask for it", () => {
  const moving = visualShots().filter((shot) => shot.motion);
  expect([...new Set(moving.map((shot) => shot.scene))]).toEqual(["thread-dictation"]);
});

it("measures every Settings page wide and narrow without asking for a picture of it", () => {
  const measured = visualShots().filter(
    (shot) => !shot.picture && shot.scene.startsWith("settings-page-"),
  );
  expect(SETTINGS_PAGES).toContain("permissions");
  expect(measured.map((shot) => shot.name)).toEqual(
    SETTINGS_PAGES.map((page) => `settings-page-${page}-dark-1280`),
  );
  for (const shot of measured) expect(shot.measureAt).toEqual([NARROW]);
  // A scene that was pictured before keeps its picture.
  expect(SCENE_LIST.every((scene) => !scene.id.startsWith("settings-page-"))).toBe(true);
});

it("measures a thread of a few words under Environment's card, a desk where four threads wait, and the Settings pages a computer must answer for", () => {
  const measured = visualShots().filter(
    (shot) => !shot.picture && !shot.scene.startsWith("settings-page-"),
  );
  expect(measured.map((shot) => [shot.scene, shot.measureAt])).toEqual([
    ["shell-environment-browser-brief", [FULL]],
    ["shell-environment-margin", [FULL]],
    ["shell-environment-server", [FULL]],
    ["zen-requests", SMALL_DESKS],
    ["settings-usage-unpriced", [NARROW]],
    ["settings-usage-health", [NARROW]],
    ["settings-threads-access", [NARROW]],
    ["settings-web-search", [NARROW]],
    ["settings-secret-stores-unavailable", [NARROW]],
    ["settings-instructions-empty", [NARROW]],
    ["settings-harness-off", [NARROW]],
    ["settings-harness-empty", [NARROW]],
    ["settings-harness-provider-off", [NARROW]],
    ["settings-harness-experimental", [NARROW]],
    ["settings-harness-add-provider", [NARROW]],
    ["settings-harness-server-project", [NARROW]],
    ["thread-model-picker-harness", [NARROW]],
    ["thread-harness-off", [NARROW]],
    ["settings-harness-roles-off", [NARROW]],
    ["remote-harness", [NARROW]],
    ["connector-library", [NARROW]],
  ]);
});

it("measures the card above a long transcript at the sizes it was squeezed at, once", () => {
  const drawings = visualShots().filter((shot) => shot.scene === "harness-approval-long-thread");
  expect(drawings.map((shot) => shot.name)).toEqual([
    "harness-approval-long-thread-light-1280",
    "harness-approval-long-thread-light-760",
    "harness-approval-long-thread-dark-1280",
    "harness-approval-long-thread-dark-760",
  ]);
  expect(drawings.flatMap((shot) => shot.measureAt)).toEqual([
    { width: 1440, height: 900 },
    { width: 1000, height: 900 },
    { width: 1440, height: 600 },
  ]);
});
