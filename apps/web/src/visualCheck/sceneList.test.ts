import { expect, it } from "vitest";
import {
  CHANNEL_TOLERANCE,
  FULL,
  GROUND_TOLERANCE,
  NARROW,
  SCENE_LIST,
  SETTINGS_PAGES,
  updateMode,
  visualShard,
  visualShots,
  WIDE,
} from "./sceneList";

it("compares, and never writes baselines, unless asked for exactly", () => {
  expect(updateMode(undefined)).toBe("off");
  expect(updateMode("")).toBe("off");
  expect(updateMode("0")).toBe("off");
  expect(updateMode("true")).toBe("off");
  expect(updateMode("1")).toBe("changed");
  expect(updateMode("all")).toBe("all");
});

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

it("splits the pictures into shards that together take each one exactly once", () => {
  const all = visualShots().map((shot) => shot.name);
  const first = visualShots({ index: 1, count: 2 }).map((shot) => shot.name);
  const second = visualShots({ index: 2, count: 2 }).map((shot) => shot.name);
  expect([...first, ...second].toSorted()).toEqual([...all].toSorted());
  expect(first.filter((name) => second.includes(name))).toEqual([]);
});

it("draws every picture when the shard is missing or malformed, never none", () => {
  expect(visualShard("2/2")).toEqual({ index: 2, count: 2 });
  for (const value of [undefined, "", "2", "0/2", "3/2", "1/0", "a/b"])
    expect(visualShard(value)).toBeUndefined();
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
  // A picture's name carries its width, so no two sizes share a baseline.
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
  const measured = visualShots().filter((shot) => !shot.picture);
  expect(SETTINGS_PAGES).toContain("permissions");
  expect(measured.map((shot) => shot.name)).toEqual(
    SETTINGS_PAGES.map((page) => `settings-page-${page}-dark-1280`),
  );
  for (const shot of measured) expect(shot.measureAt).toEqual([NARROW]);
  // A scene that was pictured before keeps its picture.
  expect(SCENE_LIST.every((scene) => !scene.id.startsWith("settings-page-"))).toBe(true);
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
