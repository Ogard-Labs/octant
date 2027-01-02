import { ZenClientFailure, type ZenClient } from "@octant/client-runtime/zen-client";
import type { AggregateVersion } from "@octant/contracts/events";
import { decodeWindowId } from "@octant/contracts/shell";
import {
  DEFAULT_ZEN_APPEARANCE,
  DEFAULT_ZEN_VIEWPORT,
  type ZenAppearance,
  type ZenBackground,
  type ZenBackgroundAssetId,
  type ZenCommand,
  type ZenElementId,
  type ZenElementPayload,
  type ZenFocusZone,
  type ZenSpace,
  type ZenSpaceId,
} from "@octant/contracts/zen";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useZenController } from "./useZenController";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
const FIRST = "00000000-0000-4000-8000-000000000902" as ZenSpaceId;
const SECOND = "00000000-0000-4000-8000-000000000903" as ZenSpaceId;
const at = "2026-07-26T12:00:00.000Z" as ZenSpace["createdAt"];

const LOFOTEN = {
  kind: "builtin",
  presetId: "lofoten-night",
  overlay: 20,
  fill: "cover",
} as const satisfies ZenBackground;
const PINES = {
  kind: "scene",
  scene: "pines",
  dots: "medium",
  still: false,
} as const satisfies ZenBackground;
const own = (end: string) =>
  ({
    kind: "image",
    assetId: `00000000-0000-4000-8000-0000000009${end}` as ZenBackgroundAssetId,
    overlay: 40,
    fill: "cover",
  }) as const satisfies ZenBackground;
/** The picture a space was given before, the other space's, and the one that is added. */
const [GIVEN, OTHERS, ADDED] = [own("11"), own("12"), own("13")];
/** One that moves, with the frame that is shown instead to a person who asked for less motion. */
const MOVING = { ...GIVEN, stillAssetId: own("14").assetId } as const satisfies ZenBackground;

/** A card, which every space here has one of. */
const NOTE = {
  elementId: "00000000-0000-4000-8000-000000000915" as ZenElementId,
  kind: "notes",
  widgetVersion: 0 as AggregateVersion,
  content: "",
  geometry: { x: 10, y: 10, width: 240, height: 160 },
  zIndex: 1,
  minimized: false,
  locked: false,
} as const satisfies ZenElementPayload;

/**
 * What a host takes its time over: saving, saying that it has saved, handing out a
 * picture, and saying that it has opened a space.
 */
type Slow = "saves" | "answers" | "reads" | "opens";
type Zen = { readonly current: ReturnType<typeof useZenController> };
type Upload = Pick<Parameters<ZenClient["uploadBackground"]>[0], "spaceId" | "expectedVersion">;

const DIALS = { dimming: 20, elementOpacity: 1 };
const FILE = {
  name: "sunrise.png",
  size: 1,
  type: "image/png",
  arrayBuffer: async () => new Uint8Array([1]).buffer,
} as unknown as File;

const spaceOn = (spaceId: ZenSpaceId, background: ZenBackground): ZenSpace => ({
  spaceId,
  windowId,
  version: 1 as AggregateVersion,
  elements: [NOTE],
  viewport: DEFAULT_ZEN_VIEWPORT,
  appearance: { ...DEFAULT_ZEN_APPEARANCE, background },
  active: true,
  barCollapsed: false,
  layout: "arrange",
  assistant: null,
  research: null,
  createdAt: at,
  updatedAt: at,
});

/**
 * A host with two spaces, which keeps the files of their pictures and takes one for the
 * open space. It saves only what was changed on the newest version of a space.
 */
function hostWith(first: ZenBackground, second: ZenBackground = LOFOTEN) {
  const spaces = new Map([
    [FIRST, spaceOn(FIRST, first)],
    [SECOND, spaceOn(SECOND, second)],
  ]);
  const host = {
    files: new Set<string>([GIVEN.assetId, OTHERS.assetId, MOVING.stillAssetId]),
    /** Each of these waits for `answer`. */
    slow: undefined as Slow | undefined,
    /** From before the sceneries that came later. */
    older: false,
    reachable: true,
  };
  const waiting: Array<() => void> = [];
  const turn = (kind: Slow) =>
    host.slow === kind
      ? new Promise<void>((resolve) => {
          waiting.push(resolve);
        })
      : Promise.resolve();
  const open = (spaceId: ZenSpaceId) => {
    const space = spaces.get(spaceId);
    if (space === undefined) throw new Error("There is no such space.");
    return space;
  };
  const save = (spaceId: ZenSpaceId, appearance: ZenAppearance) => {
    const space = open(spaceId);
    const saved = { ...space, version: (space.version + 1) as AggregateVersion, appearance };
    spaces.set(spaceId, saved);
    return saved;
  };
  let inFront: ZenSpaceId = FIRST;
  const zone = (): ZenFocusZone => ({
    windowId,
    version: 1 as AggregateVersion,
    spaces: [
      { spaceId: FIRST, name: "Focus", position: 0 },
      { spaceId: SECOND, name: "Review", position: 1 },
    ],
    activeSpaceId: inFront,
    createdAt: at,
    updatedAt: at,
  });
  const client = {
    bootstrap: async () => ({ space: open(inFront), focusZone: zone(), windowId }),
    space: async ({ spaceId }: { readonly spaceId: ZenSpaceId }) => {
      // The one that is left no longer shows and the other does, which moves both on.
      for (const each of [inFront, spaceId]) save(each, open(each).appearance);
      inFront = spaceId;
      const opened = { result: "focus-zone-updated", zone: zone(), space: open(spaceId) };
      await turn("opens");
      return opened;
    },
    command: async (command: ZenCommand) => {
      if (command.command !== "update-appearance" && command.command !== "update-element")
        throw new Error("Unexpected command.");
      await turn("saves");
      if (command.expectedVersion !== open(command.spaceId).version)
        throw new ZenClientFailure("Zen error: stale-version", 409);
      if (command.command === "update-element")
        return {
          result: "mutation",
          space: save(command.spaceId, open(command.spaceId).appearance),
        };
      if (host.older && command.appearance.background.kind === "scene")
        throw new ZenClientFailure("Zen command is invalid.", 400);
      const saved = save(command.spaceId, command.appearance);
      await turn("answers");
      return { result: "mutation", space: saved };
    },
    uploadBackground: vi.fn(async ({ spaceId, expectedVersion }: Upload) => {
      await turn("saves");
      if (spaceId !== inFront || expectedVersion !== open(spaceId).version)
        throw new ZenClientFailure("Zen background changed elsewhere.", 409);
      host.files.add(ADDED.assetId);
      const saved = save(spaceId, { ...open(spaceId).appearance, background: ADDED });
      await turn("answers");
      return saved;
    }),
    readBackground: async (assetId: ZenBackgroundAssetId) => {
      await turn("reads");
      if (!host.reachable) throw new ZenClientFailure("Zen background is unavailable.", 0);
      if (!host.files.has(assetId))
        throw new ZenClientFailure("Zen background is unavailable.", 404);
      return Object.assign(new Blob(), { assetId });
    },
  };
  /** Answers what has waited longest. */
  const answer = () => act(async () => waiting.shift()?.());
  /** Changes a look without a word to the window, as Navigator can. */
  const change = (spaceId: ZenSpaceId, patch: Partial<ZenAppearance>) =>
    save(spaceId, { ...open(spaceId).appearance, ...patch });
  return { host, client, answer, change };
}

/** Zen open on the first of two spaces. */
async function openZen(first: ZenBackground, second?: ZenBackground) {
  vi.stubGlobal("URL", {
    createObjectURL: (blob: Blob & { readonly assetId: string }) => `blob:${blob.assetId}`,
    revokeObjectURL: () => undefined,
  });
  const { host, client, answer, change } = hostWith(first, second);
  const { result: zen } = renderHook(() =>
    useZenController({ client: client as unknown as ZenClient, windowId }),
  );
  await act(async () => zen.current.enterZen());
  return {
    zen,
    host,
    client,
    answer,
    change,
    background: () => zen.current.space?.appearance.background,
    /** Presses, and does not wait for the host. */
    press: (patch: Partial<ZenAppearance>) =>
      act(async () => void zen.current.updateAppearance({ ...DIALS, ...patch })),
    /** The window says what became of it, so whoever adds it need not. */
    add: () => act(async () => void zen.current.uploadBackground(FILE).catch(() => undefined)),
    show: (spaceId: ZenSpaceId) => act(async () => zen.current.showSpace(spaceId)),
  };
}

afterEach(() => {
  window.sessionStorage.clear();
  delete document.documentElement.dataset["octantReducedMotion"];
  vi.unstubAllGlobals();
});

const NOT_SAVED = "That change was not saved, because another space opened first.";
const NOT_ADDED = "That picture was not added, because another space opened first.";

describe("a background chosen in Zen", () => {
  it("is refused with a reason that stays to be read when the change pressed after it is saved", async () => {
    const { zen, host, answer, background, press } = await openZen(LOFOTEN);
    host.older = true;
    host.slow = "saves";
    await press({ background: PINES });
    await press({ dimming: 45 });
    await answer();
    await answer();
    expect(background()).toEqual({ ...LOFOTEN, overlay: 45 });
    expect(zen.current.space?.appearance.dimming).toBe(45);
    expect(zen.current.message).toMatch(/is older and does not have this background/);

    host.slow = undefined;
    await press({ dimming: 30 });
    expect(zen.current.message).toBeUndefined();
  });

  it("does not come back with a dial that was turned on it while a picture was on its way", async () => {
    const { host, answer, background, press, add } = await openZen(LOFOTEN);
    host.slow = "saves";
    await add();
    await press({ background: { ...LOFOTEN, overlay: 65, fill: "contain" } });
    expect(background()).toMatchObject({ presetId: "lofoten-night", overlay: 65 });

    await answer();
    await answer();
    expect(background()).toEqual({ ...ADDED, overlay: 65, fill: "contain" });
  });

  it("stays when it was chosen while a picture was on its way, and the picture has a way back", async () => {
    const { zen, host, answer, background, press, add } = await openZen(LOFOTEN);
    host.slow = "saves";
    await add();
    await press({ background: PINES });
    await answer();
    await answer();
    expect(background()).toEqual(PINES);
    expect(zen.current.ownPicture).toEqual(ADDED);
    expect(zen.current.backgroundObjectUrl).toBe(`blob:${ADDED.assetId}`);

    host.slow = undefined;
    await press({ background: ADDED });
    expect(background()).toEqual(ADDED);
    expect(zen.current.message).toBeUndefined();
  });

  it("is saved when its space was left and opened again before the host had it", async () => {
    const { zen, host, answer, background, press, show } = await openZen(LOFOTEN, GIVEN);
    host.slow = "saves";
    await press({ background: PINES });
    await show(SECOND);
    await show(FIRST);
    // Turned down for the version it went out with, and then saved on the newest.
    await answer();
    await answer();
    expect(background()).toEqual(PINES);
    expect(zen.current.message).toBeUndefined();
  });

  it("is said not to be saved when another space opened before the host had it", async () => {
    const { zen, host, answer, background, press, show } = await openZen(LOFOTEN, GIVEN);
    host.slow = "saves";
    await press({ background: PINES });
    await show(SECOND);
    await answer();
    expect(zen.current.message).toBe(NOT_SAVED);
    expect(background()).toEqual(GIVEN);

    await show(FIRST);
    expect(background()).toEqual(LOFOTEN);
  });

  it("is saved on a space that changed without a word, and what changed there stays", async () => {
    const { zen, background, press, change } = await openZen(LOFOTEN);
    change(FIRST, { increasedContrast: true });
    await press({ background: PINES });
    expect(background()).toEqual(PINES);
    expect(zen.current.space?.appearance.increasedContrast).toBe(true);
    expect(zen.current.message).toBeUndefined();
  });

  it("is refused when the host turns it down for a space the window has the newest of", async () => {
    const { zen, client, background, press } = await openZen(LOFOTEN);
    const refusal = new ZenClientFailure("Zen error: stale-version", 409);
    vi.spyOn(client, "command").mockRejectedValue(refusal);
    await press({ background: PINES });
    expect(background()).toEqual(LOFOTEN);
    expect(zen.current.message).toBe(refusal.message);
  });
});

describe("a picture added to a space", () => {
  it("does not bring its space back over one that was opened before the answer came", async () => {
    const { zen, host, answer, background, add, show } = await openZen(LOFOTEN, PINES);
    host.slow = "answers";
    await add();
    await show(SECOND);
    await answer();
    expect(zen.current.space?.spaceId).toBe(SECOND);
    expect(background()).toEqual(PINES);

    await show(FIRST);
    expect(background()).toEqual(ADDED);
  });

  it("does not take its space back to what it was when the answer came", async () => {
    const { zen, host, answer, background, add, show } = await openZen(LOFOTEN, PINES);
    host.slow = "answers";
    await add();
    await show(SECOND);
    await show(FIRST);
    const newest = zen.current.space?.version;
    await answer();
    expect(zen.current.space?.version).toBe(newest);
    expect(background()).toEqual(ADDED);
  });

  it("is added to a space that changed without a word", async () => {
    const { zen, background, add, change } = await openZen(LOFOTEN);
    change(FIRST, { increasedContrast: true });
    await add();
    expect(background()).toEqual(ADDED);
    expect(zen.current.space?.appearance.increasedContrast).toBe(true);
    expect(zen.current.message).toBeUndefined();
  });

  it("is added when its space was left and opened again while it was on its way", async () => {
    const { zen, host, answer, background, add, show } = await openZen(LOFOTEN, PINES);
    host.slow = "saves";
    await add();
    await show(SECOND);
    await show(FIRST);
    await answer();
    await answer();
    expect(background()).toEqual(ADDED);
    expect(zen.current.message).toBeUndefined();
  });

  it("is said not to be added when another space opened while it was on its way", async () => {
    const { zen, host, answer, background, press, add, show } = await openZen(LOFOTEN, PINES);
    host.slow = "saves";
    await add();
    await press({ dimming: 45 });
    await show(SECOND);
    await answer();
    // The dial that waited behind it is left behind as well, and that is the smaller loss.
    expect(zen.current.message).toBe(NOT_ADDED);
    expect(background()).toEqual(PINES);
    expect(zen.current.space?.appearance.dimming).toBe(0);
  });

  const pressed: ReadonlyArray<readonly [string, (zen: Zen) => Promise<void>]> = [
    [
      "a card in the other space was",
      ({ current }) => current.updateElement({ ...NOTE, zIndex: 2 }),
    ],
    ["the way back to its space was", ({ current }) => current.showSpace(FIRST)],
  ];
  it.each(pressed)("is said not to be added also when %s pressed by then", async (_, press) => {
    const { zen, host, answer, add, show } = await openZen(LOFOTEN, PINES);
    host.slow = "saves";
    await add();
    await show(SECOND);
    host.slow = "opens";
    await act(async () => void press(zen));
    await answer();
    await answer();
    expect(zen.current.message).toBe(NOT_ADDED);
  });

  it("is not sent when another space opened while it waited its turn", async () => {
    const { zen, host, client, answer, background, press, add, show } = await openZen(
      LOFOTEN,
      GIVEN,
    );
    host.slow = "saves";
    await press({ dimming: 45 });
    await add();
    await show(SECOND);
    await answer();
    expect(zen.current.message).toBe(NOT_ADDED);
    expect(client.uploadBackground).not.toHaveBeenCalled();
    expect(background()).toEqual(GIVEN);
  });
});

describe("the picture a space was given", () => {
  it("is said to be gone when its file is, and has no way back from then on", async () => {
    const { zen, host, background, press } = await openZen(GIVEN);
    await press({ background: PINES });
    expect(zen.current.ownPicture).toEqual(GIVEN);

    host.files.clear();
    await press({ background: GIVEN });
    expect(background()).toEqual(PINES);
    expect(zen.current.message).toBe("Octant no longer has that picture. Add it again.");
    expect(zen.current.ownPicture).toBeUndefined();
  });

  it("is not said to be gone in another space that opened while the host looked for it", async () => {
    const { zen, host, answer, background, press, show } = await openZen(GIVEN);
    await press({ background: PINES });
    host.files.clear();
    host.slow = "reads";
    await press({ background: GIVEN });
    await show(SECOND);
    await answer();
    expect(zen.current.message).toBe(NOT_SAVED);
    expect(background()).toEqual(LOFOTEN);
  });

  it("is gone back to when its space was left and opened again while the host looked for it", async () => {
    const { zen, host, answer, background, press, show } = await openZen(GIVEN);
    await press({ background: PINES });
    host.slow = "reads";
    await press({ background: GIVEN });
    await show(SECOND);
    await show(FIRST);
    await answer();
    expect(background()).toEqual(GIVEN);
    expect(zen.current.message).toBeUndefined();
  });

  it("is gone back to when the host cannot say whether it is there", async () => {
    const { zen, host, background, press } = await openZen(GIVEN);
    await press({ background: PINES });
    host.reachable = false;
    await press({ background: GIVEN });
    expect(background()).toEqual(GIVEN);
    expect(zen.current.message).toBeUndefined();
  });

  it("is never drawn behind another space that waits for its own", async () => {
    const { zen, host, answer, show } = await openZen(GIVEN, OTHERS);
    await waitFor(() => expect(zen.current.backgroundObjectUrl).toBe(`blob:${GIVEN.assetId}`));
    host.slow = "reads";
    await show(SECOND);
    expect(zen.current.backgroundObjectUrl).toBeUndefined();
    expect(zen.current.backgroundStatus).toBe("loading");

    await answer();
    expect(zen.current.backgroundObjectUrl).toBe(`blob:${OTHERS.assetId}`);
    expect(zen.current.backgroundStatus).toBe("ready");
  });

  it("stands still for a person who asked for less motion, each time its space opens", async () => {
    document.documentElement.dataset["octantReducedMotion"] = "true";
    const { zen, show } = await openZen(MOVING, OTHERS);
    await waitFor(() =>
      expect(zen.current.backgroundObjectUrl).toBe(`blob:${MOVING.stillAssetId}`),
    );
    await show(SECOND);
    await waitFor(() => expect(zen.current.backgroundObjectUrl).toBe(`blob:${OTHERS.assetId}`));
    await show(FIRST);
    await waitFor(() =>
      expect(zen.current.backgroundObjectUrl).toBe(`blob:${MOVING.stillAssetId}`),
    );
  });
});
