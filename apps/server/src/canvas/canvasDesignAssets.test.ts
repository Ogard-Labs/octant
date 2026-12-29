import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CANVAS_DESIGN_ASSET_MAX_BYTES,
  CanvasDesignAssetId,
  canvasImageBlockAssets,
  decodeBrowserCaptureId,
  decodeImageArtifactId,
  type CanvasDesignBlock,
} from "@octant/contracts";
import { NO_PROTECTED_FILES_CHANGES } from "@octant/domain/secret-guard-policy";
import { applyProtectedFilesChoice } from "../process/secretGuard";
import { liveWorkFilesystem, type WorkFilesystemPort } from "../folder/workFilesystemPort";
import {
  readCanvasDesignAssetFile,
  resolveCanvasDesignAssets,
  resolveCanvasShareImages,
  type CanvasDesignAssetPorts,
} from "./canvasDesignAssets";
import type { CanvasEnclosedCopies } from "./canvasEnclosedCopies";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
const decodeCanvasDesignAssetId = Schema.decodeUnknownSync(CanvasDesignAssetId);
const imageId = decodeImageArtifactId("11111111-1111-4111-8111-111111111111");
const projectId = "22222222-2222-4222-8222-222222222222";
const threadId = "33333333-3333-4333-8333-333333333333";

let root: string;
let outside: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "octant-design-assets-root-"));
  outside = await mkdtemp(join(tmpdir(), "octant-design-assets-outside-"));
  await mkdir(join(root, "screens"));
  await writeFile(join(root, "screens", "home.png"), PNG);
  await writeFile(join(root, "screens", "logo.svg"), SVG);
  await writeFile(join(root, "notes.txt"), "not an image");
  await writeFile(join(outside, "secret.png"), PNG);
  await symlink(join(outside, "secret.png"), join(root, "screens", "escape.png"));
  await symlink(join(root, "screens", "home.png"), join(root, "inside.png"));
});

afterEach(async () => {
  applyProtectedFilesChoice(NO_PROTECTED_FILES_CHANGES);
  await rm(root, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

function filePorts(
  generated: CanvasDesignAssetPorts["generatedImage"] = async () => ({
    status: "unavailable",
    reason: "missing",
  }),
  browserCapture: CanvasDesignAssetPorts["browserCapture"] = async () => ({
    status: "unavailable",
    reason: "missing",
  }),
): CanvasDesignAssetPorts & { readonly projectFile: ReturnType<typeof vi.fn> } {
  const projectFile = vi.fn(async (input: Parameters<CanvasDesignAssetPorts["projectFile"]>[0]) =>
    readCanvasDesignAssetFile({
      filesystem: liveWorkFilesystem,
      root,
      path: input.path,
      maximumBytes: input.maximumBytes,
    }),
  );
  return { generatedImage: generated, browserCapture, projectFile };
}

const reads = (
  path: string,
  more: {
    readonly filesystem?: WorkFilesystemPort;
    readonly root?: string;
    readonly unfitAt?: bigint | undefined;
  } = {},
) =>
  readCanvasDesignAssetFile({
    filesystem: liveWorkFilesystem,
    root,
    path,
    maximumBytes: CANVAS_DESIGN_ASSET_MAX_BYTES,
    ...more,
  });

function design(assets: NonNullable<CanvasDesignBlock["assets"]>) {
  return { assets };
}

const file = (assetId: string, path: string) =>
  ({ assetId, source: { kind: "project-file", path } }) as NonNullable<
    CanvasDesignBlock["assets"]
  >[number];

const generated = { assetId: "hero", source: { kind: "generated-image", imageId } } as never;
const HERO = `generated-image:${String(imageId)}`;
/** What came along with an artifact from another computer, and what is still to come. */
function cameAlong(
  things: Readonly<Record<string, Uint8Array | "comes">>,
  isFromElsewhere = true,
): CanvasEnclosedCopies {
  const digestOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  return {
    isFromElsewhere,
    names: () => new Set(Object.keys(things)),
    find: (name) => {
      const thing = things[name];
      if (thing === undefined) return undefined;
      if (thing === "comes") return { status: "comes" };
      const [sha256, bytes] = [digestOf(thing), thing.byteLength];
      return { status: "here", sha256, bytes, isOfVersion: true };
    },
    read: async (sha256) =>
      Object.values(things).find(
        (thing): thing is Uint8Array => thing !== "comes" && digestOf(thing) === sha256,
      ),
  };
}

describe("resolveCanvasDesignAssets", () => {
  it("draws an image block's kept screenshot from its Project's copies, and never in Chat", async () => {
    const keptImage = vi.fn(async () => ({ status: "read" as const, bytes: PNG }));
    const kept = canvasImageBlockAssets({
      keptImage: { sha256: "a".repeat(64), byteLength: PNG.byteLength },
    });
    const work = await resolveCanvasDesignAssets(
      { assets: kept },
      { mode: "code", projectId: projectId as never, threadId: threadId as never },
      { ...filePorts(), keptImage },
    );
    expect(work).toEqual([
      {
        assetId: "image",
        status: "resolved",
        mediaType: "image/png",
        data: Buffer.from(PNG).toString("base64"),
      },
    ]);
    expect(keptImage).toHaveBeenCalledWith({
      projectId,
      sha256: "a".repeat(64),
      byteLength: PNG.byteLength,
      maximumBytes: expect.any(Number),
    });
    const chat = await resolveCanvasDesignAssets(
      { assets: kept },
      { mode: "chat", projectId: projectId as never, threadId: threadId as never },
      { ...filePorts(), keptImage },
    );
    expect(chat).toEqual([{ assetId: "image", status: "unavailable", reason: "refused" }]);
    expect(keptImage).toHaveBeenCalledTimes(1);
  });

  it("resolves a Project screenshot by id in Work and Code", async () => {
    for (const mode of ["work", "code"] as const) {
      const ports = filePorts();
      const resolved = await resolveCanvasDesignAssets(
        design([file("home", "screens/home.png"), file("linked", "inside.png")]),
        { mode, projectId: projectId as never, threadId: threadId as never },
        ports,
      );
      expect(resolved).toEqual([
        {
          assetId: "home",
          status: "resolved",
          mediaType: "image/png",
          data: Buffer.from(PNG).toString("base64"),
        },
        {
          assetId: "linked",
          status: "resolved",
          mediaType: "image/png",
          data: Buffer.from(PNG).toString("base64"),
        },
      ]);
      expect(ports.projectFile).toHaveBeenCalledWith(
        expect.objectContaining({ mode, projectId, threadId, path: "screens/home.png" }),
      );
    }
  });

  it("refuses a Project path in a Chat Canvas without reading anything", async () => {
    const ports = filePorts();
    const resolved = await resolveCanvasDesignAssets(
      design([file("home", "screens/home.png")]),
      { mode: "chat", projectId: projectId as never, threadId: threadId as never },
      ports,
    );
    expect(resolved).toEqual([{ assetId: "home", status: "unavailable", reason: "refused" }]);
    expect(ports.projectFile).not.toHaveBeenCalled();
  });

  describe("captured pages", () => {
    const captureId = decodeBrowserCaptureId("55555555-5555-4555-8555-555555555555");
    const shot = design([
      {
        assetId: decodeCanvasDesignAssetId("before"),
        source: { kind: "browser-capture", captureId },
      },
    ]);

    it("draws the screenshot a folder or checkout thread kept, asked for by that thread alone", async () => {
      for (const mode of ["work", "code"] as const) {
        const capture = vi.fn(async (_input: { readonly threadId: string }) => ({
          status: "read" as const,
          bytes: PNG,
        }));
        const resolved = await resolveCanvasDesignAssets(
          shot,
          { mode, projectId: projectId as never, threadId: threadId as never },
          filePorts(undefined, capture),
        );
        expect(resolved[0]).toMatchObject({ assetId: "before", status: "resolved" });
        expect(capture).toHaveBeenCalledWith(expect.objectContaining({ captureId, threadId }));
      }
    });

    it("draws a video recording as a placeholder that says it is not an image", async () => {
      const webm = Uint8Array.from([
        0x1a, 0x45, 0xdf, 0xa3, 0x87, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d, 0x00,
      ]);
      for (const answer of [
        // The host answers a recording without reading its video.
        { status: "unavailable" as const, reason: "not-an-image" as const },
        // Bytes that are a video are no picture either.
        { status: "read" as const, bytes: webm },
      ]) {
        const resolved = await resolveCanvasDesignAssets(
          shot,
          { mode: "work", projectId: projectId as never, threadId: threadId as never },
          filePorts(undefined, async () => answer),
        );
        expect(resolved).toEqual([
          { assetId: "before", status: "unavailable", reason: "not-an-image" },
        ]);
      }
    });

    it("refuses a capture in a Chat Canvas without asking for it", async () => {
      const capture = vi.fn(async () => ({ status: "read" as const, bytes: PNG }));
      const resolved = await resolveCanvasDesignAssets(
        shot,
        { mode: "chat", projectId: null, threadId: threadId as never },
        filePorts(undefined, capture),
      );
      expect(resolved).toEqual([{ assetId: "before", status: "unavailable", reason: "refused" }]);
      expect(capture).not.toHaveBeenCalled();
    });

    it("reports a capture the thread does not hold as missing so the design keeps its other assets", async () => {
      const resolved = await resolveCanvasDesignAssets(
        design([...(shot.assets ?? []), file("home", "screens/home.png")]),
        { mode: "work", projectId: projectId as never, threadId: threadId as never },
        filePorts(),
      );
      expect(resolved.map((entry) => entry.status)).toEqual(["unavailable", "resolved"]);
      expect(resolved[0]).toEqual({ assetId: "before", status: "unavailable", reason: "missing" });
    });
  });

  it("draws a generated image in a Chat Canvas only when its Project says so", async () => {
    const generated = vi.fn(async (input: { readonly projectId: string | null }) =>
      input.projectId === projectId
        ? ({ status: "read", bytes: PNG } as const)
        : ({ status: "unavailable", reason: "refused" } as const),
    );
    const block = design([
      { assetId: decodeCanvasDesignAssetId("hero"), source: { kind: "generated-image", imageId } },
    ]);
    const ours = await resolveCanvasDesignAssets(
      block,
      { mode: "chat", projectId: projectId as never, threadId: threadId as never },
      filePorts(generated),
    );
    expect(ours[0]).toMatchObject({ assetId: "hero", status: "resolved" });
    const theirs = await resolveCanvasDesignAssets(
      block,
      {
        mode: "chat",
        projectId: "44444444-4444-4444-8444-444444444444" as never,
        threadId: threadId as never,
      },
      filePorts(generated),
    );
    expect(theirs).toEqual([{ assetId: "hero", status: "unavailable", reason: "refused" }]);
  });

  it("asks for a generated image by thread, not Project, in a Canvas owned by its thread, and refuses a file path there", async () => {
    const generated = vi.fn(async (_input: { readonly projectId: string | null }) => ({
      status: "read" as const,
      bytes: PNG,
    }));
    const resolved = await resolveCanvasDesignAssets(
      design([
        {
          assetId: decodeCanvasDesignAssetId("hero"),
          source: { kind: "generated-image", imageId },
        },
        file("home", "screens/home.png"),
      ]),
      { mode: "chat", projectId: null, threadId: threadId as never },
      filePorts(generated),
    );
    expect(generated).toHaveBeenCalledWith(
      expect.objectContaining({ imageId, projectId: null, threadId }),
    );
    expect(resolved).toEqual([
      expect.objectContaining({ assetId: "hero", status: "resolved" }),
      { assetId: "home", status: "unavailable", reason: "refused" },
    ]);
  });

  it("refuses traversal, an absolute path, and a symlink out of the folder, and never returns the bytes", async () => {
    const resolved = await resolveCanvasDesignAssets(
      design([
        file("up", "../secret.png"),
        file("deep", "screens/../../secret.png"),
        file("absolute", join(outside, "secret.png")),
        file("link", "screens/escape.png"),
        file("dir", "screens"),
      ]),
      { mode: "work", projectId: projectId as never, threadId: threadId as never },
      filePorts(),
    );
    expect(resolved).toEqual(
      ["up", "deep", "absolute", "link", "dir"].map((assetId) => ({
        assetId,
        status: "unavailable",
        reason: "refused",
      })),
    );
    expect(JSON.stringify(resolved)).not.toContain(Buffer.from(PNG).toString("base64"));
  });

  it("reports a missing file, a non-image, an SVG, and an oversize image as values", async () => {
    await writeFile(join(root, "huge.png"), new Uint8Array(CANVAS_DESIGN_ASSET_MAX_BYTES + 1));
    const resolved = await resolveCanvasDesignAssets(
      design([
        file("gone", "screens/gone.png"),
        file("text", "notes.txt"),
        file("svg", "screens/logo.svg"),
        file("huge", "huge.png"),
      ]),
      { mode: "code", projectId: projectId as never, threadId: threadId as never },
      filePorts(),
    );
    expect(resolved).toEqual([
      { assetId: "gone", status: "unavailable", reason: "missing" },
      { assetId: "text", status: "unavailable", reason: "not-an-image" },
      { assetId: "svg", status: "unavailable", reason: "not-an-image" },
      { assetId: "huge", status: "unavailable", reason: "too-large" },
    ]);
  });

  it("tells where there is certainly no such file, and does not read one again that it could not use", async () => {
    const opened = vi.spyOn(liveWorkFilesystem, "openFile");
    const missing = { status: "unavailable", reason: "missing" };
    for (const path of ["screens/gone.png", "gone/home.png", "notes.txt/home.png"]) {
      expect(await reads(path)).toEqual({ ...missing, hasNoFile: true });
    }
    // The disk that the folder is on may be back in a moment.
    expect(await reads("screens/home.png", { root: join(root, "away") })).toEqual(missing);
    const lstat = vi.spyOn(liveWorkFilesystem, "lstat");
    lstat.mockRejectedValueOnce(Object.assign(new Error("Not now."), { code: "EACCES" }));
    expect(await reads("screens/home.png")).toEqual(missing);
    lstat.mockRestore();
    // It may also go just when somebody looks in it.
    let isAway = false;
    const goes: WorkFilesystemPort["lstat"] = async (path) => {
      if (!isAway) await rename(root, join(outside, "away"));
      isAway = true;
      return await liveWorkFilesystem.lstat(path);
    };
    const filesystem = { ...liveWorkFilesystem, lstat: goes };
    expect(await reads("screens/home.png", { filesystem })).toEqual(missing);
    await rename(join(outside, "away"), root);

    const read = await reads("screens/logo.svg");
    const unfitAt = read.status === "read" ? read.changedAt : undefined;
    expect(unfitAt).toBeDefined();
    opened.mockClear();
    const still = { status: "unavailable", reason: "not-an-image" };
    expect(await reads("screens/logo.svg", { unfitAt })).toEqual(still);
    expect(opened).not.toHaveBeenCalled();
    await writeFile(join(root, "screens", "logo.svg"), PNG);
    expect(await reads("screens/logo.svg", { unfitAt })).toMatchObject({
      status: "read",
      bytes: PNG,
    });
    opened.mockRestore();
  });

  it("reads one again that it could not use where a link that a link leads to is another one", async () => {
    for (const [name, bytes] of [
      ["v1", SVG],
      ["v2", PNG],
    ] as const) {
      await mkdir(join(root, name));
      await writeFile(join(root, name, "logo.png"), bytes);
    }
    const current = join(root, "current");
    await symlink("v1", current);
    await symlink("current/logo.png", join(root, "logo.png"));
    const read = await reads("logo.png");
    expect(read).toMatchObject({ status: "read", bytes: SVG });
    const unfitAt = read.status === "read" ? read.changedAt : undefined;
    await rm(current);
    await symlink("v2", current);
    // Nothing that is on the way to it by its name tells of that, but that there is a link.
    expect(await reads("logo.png")).toMatchObject({ changedAt: unfitAt, isLinked: true });
    expect(await reads("v2/logo.png")).not.toHaveProperty("isLinked");
    expect(await reads("logo.png", { unfitAt })).toMatchObject({ status: "read", bytes: PNG });
  });

  it("stops at the design's budget once earlier images have spent it", async () => {
    const big = new Uint8Array(CANVAS_DESIGN_ASSET_MAX_BYTES);
    big.set(PNG);
    await writeFile(join(root, "a.png"), big);
    await writeFile(join(root, "b.png"), big);
    const resolved = await resolveCanvasDesignAssets(
      design([file("a", "a.png"), file("b", "b.png"), file("small", "screens/home.png")]),
      { mode: "work", projectId: projectId as never, threadId: threadId as never },
      filePorts(),
    );
    expect(resolved.map((entry) => entry.status)).toEqual(["resolved", "unavailable", "resolved"]);
    expect(resolved[1]).toEqual({ assetId: "b", status: "unavailable", reason: "design-budget" });
  });

  it("compares Project files against recorded digests, withholds changed bytes, and leaves generated images and captures untouched", async () => {
    const pngB = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6]);
    const shaA = createHash("sha256").update(PNG).digest("hex");
    const captureId = decodeBrowserCaptureId("55555555-5555-4555-8555-555555555555");
    const block = design([
      file("kept", "screens/home.png"),
      file("changed", "screens/changed.png"),
      file("appeared", "screens/appeared.png"),
      {
        assetId: decodeCanvasDesignAssetId("hero"),
        source: { kind: "generated-image", imageId },
      },
      {
        assetId: decodeCanvasDesignAssetId("before"),
        source: { kind: "browser-capture", captureId },
      },
    ]);
    await writeFile(join(root, "screens", "changed.png"), pngB);
    await writeFile(join(root, "screens", "appeared.png"), pngB);
    const ports = filePorts(
      async () => ({ status: "read", bytes: PNG }),
      async () => ({ status: "read", bytes: PNG }),
    );
    const recorded = new Map([
      [
        "kept",
        {
          blockId: "phone" as never,
          assetId: "kept" as never,
          status: "recorded" as const,
          sha256: shaA,
        },
      ],
      [
        "changed",
        {
          blockId: "phone" as never,
          assetId: "changed" as never,
          status: "recorded" as const,
          sha256: shaA,
        },
      ],
      [
        "appeared",
        {
          blockId: "phone" as never,
          assetId: "appeared" as never,
          status: "unavailable" as const,
        },
      ],
    ]);

    const compared = await resolveCanvasDesignAssets(
      block,
      { mode: "work", projectId: projectId as never, threadId: threadId as never },
      ports,
      { mode: "compare", recorded },
    );
    expect(compared).toEqual([
      {
        assetId: "kept",
        status: "resolved",
        mediaType: "image/png",
        data: Buffer.from(PNG).toString("base64"),
      },
      { assetId: "changed", status: "unavailable", reason: "changed" },
      { assetId: "appeared", status: "unavailable", reason: "changed" },
      {
        assetId: "hero",
        status: "resolved",
        mediaType: "image/png",
        data: Buffer.from(PNG).toString("base64"),
      },
      {
        assetId: "before",
        status: "resolved",
        mediaType: "image/png",
        data: Buffer.from(PNG).toString("base64"),
      },
    ]);
    expect(JSON.stringify(compared)).not.toContain(Buffer.from(pngB).toString("base64"));

    // Restoring identical bytes draws the image again.
    await writeFile(join(root, "screens", "changed.png"), PNG);
    const restored = await resolveCanvasDesignAssets(
      design([file("changed", "screens/changed.png")]),
      { mode: "work", projectId: projectId as never, threadId: threadId as never },
      ports,
      { mode: "compare", recorded },
    );
    expect(restored[0]).toMatchObject({ assetId: "changed", status: "resolved" });

    // Older clients that do not ask for marks get `missing` instead of `changed`.
    await writeFile(join(root, "screens", "changed.png"), pngB);
    const legacy = await resolveCanvasDesignAssets(
      design([file("changed", "screens/changed.png")]),
      { mode: "work", projectId: projectId as never, threadId: threadId as never },
      ports,
      { mode: "compare", recorded, clientSupportsMarks: false },
    );
    expect(legacy).toEqual([{ assetId: "changed", status: "unavailable", reason: "missing" }]);

    // Unrecorded versions draw live Project files with `mark: "unrecorded"`,
    // while leaving generated images and Browser captures unmarked, and omit
    // the mark for older clients.
    const unrecorded = await resolveCanvasDesignAssets(
      design([
        file("kept", "screens/home.png"),
        {
          assetId: decodeCanvasDesignAssetId("hero"),
          source: { kind: "generated-image", imageId },
        },
        {
          assetId: decodeCanvasDesignAssetId("before"),
          source: { kind: "browser-capture", captureId },
        },
      ]),
      { mode: "work", projectId: projectId as never, threadId: threadId as never },
      ports,
      { mode: "compare" },
    );
    expect(unrecorded[0]).toMatchObject({
      assetId: "kept",
      status: "resolved",
      mark: "unrecorded",
    });
    expect(unrecorded[1]).not.toHaveProperty("mark");
    expect(unrecorded[2]).not.toHaveProperty("mark");

    const unrecordedLegacy = await resolveCanvasDesignAssets(
      design([file("kept", "screens/home.png")]),
      { mode: "work", projectId: projectId as never, threadId: threadId as never },
      ports,
      { mode: "compare", clientSupportsMarks: false },
    );
    expect(unrecordedLegacy[0]).toMatchObject({ assetId: "kept", status: "resolved" });
    expect(unrecordedLegacy[0]).not.toHaveProperty("mark");
  });
});

describe("an artifact that came from another computer", () => {
  const provenance = { projectId: projectId as never, threadId: threadId as never };
  const theirs = new Uint8Array([...PNG, 9, 9]);
  const drawn = (assetId: string, bytes: Uint8Array) => ({
    assetId,
    status: "resolved",
    mediaType: "image/png",
    data: Buffer.from(bytes).toString("base64"),
  });

  it("draws the pictures that came along, whatever kind of thread has it here", async () => {
    const copies = cameAlong({ [HERO]: PNG, "project-file:screens/home.png": theirs });
    for (const mode of ["chat", "work"] as const) {
      const resolved = await resolveCanvasDesignAssets(
        design([generated, file("home", "screens/home.png")]),
        { mode, ...provenance },
        filePorts(),
        { copies },
      );
      // The Project here has another file by that name.
      expect(resolved).toEqual([drawn("hero", PNG), drawn("home", theirs)]);
    }
  });

  it("tells of one on its way, and an older window only that it is missing", async () => {
    const copies = cameAlong({ [HERO]: "comes", "project-file:screens/home.png": "comes" });
    const resolve = (clientSupportsMarks: boolean) =>
      resolveCanvasDesignAssets(
        design([generated, file("theirs", "screens/home.png"), file("ours", "inside.png")]),
        { mode: "work", ...provenance },
        filePorts(),
        { copies, clientSupportsMarks },
      );
    const without = { status: "unavailable", reason: "missing" };
    expect(await resolve(true)).toEqual([
      { assetId: "hero", ...without, onItsWay: true },
      { assetId: "theirs", ...without, onItsWay: true },
      drawn("ours", PNG),
    ]);
    expect(await resolve(false)).toEqual([
      { assetId: "hero", ...without },
      { assetId: "theirs", ...without },
      drawn("ours", PNG),
    ]);
  });

  it("draws only pictures, and no more of them than a design may hold", async () => {
    const large = (last: number) => {
      const bytes = new Uint8Array(CANVAS_DESIGN_ASSET_MAX_BYTES);
      bytes.set(PNG);
      bytes[bytes.length - 1] = last;
      return bytes;
    };
    const copies = cameAlong({
      "project-file:logo.svg": SVG,
      "project-file:one.png": large(1),
      "project-file:two.png": large(2),
      "project-file:three.png": new Uint8Array([...large(3), 0]),
    });
    const names = ["logo.svg", "three.png", "one.png", "two.png"];
    const resolved = await resolveCanvasDesignAssets(
      design(names.map((name) => file(name, name))),
      { mode: "work", ...provenance },
      filePorts(),
      { copies },
    );
    expect(resolved).toEqual([
      { assetId: "logo.svg", status: "unavailable", reason: "not-an-image" },
      { assetId: "three.png", status: "unavailable", reason: "too-large" },
      drawn("one.png", large(1)),
      { assetId: "two.png", status: "unavailable", reason: "design-budget" },
    ]);
  });

  it("is shared with the pictures that came along", async () => {
    const blocks = [
      {
        blockId: "deck",
        schemaVersion: 46,
        kind: "design",
        title: "Deck",
        size: "desktop",
        frames: [{ frameId: "home", title: "Home", html: '<img src="octant-asset:hero" alt="">' }],
        assets: [generated],
      },
    ] as never;
    const definition = { provenance: { mode: "work", ...provenance } as never, blocks };
    const shared = async (copies?: CanvasEnclosedCopies) =>
      [...(await resolveCanvasShareImages(definition, filePorts(), undefined, copies))].map(
        ([name, { data }]) => [name, data],
      );
    expect(await shared()).toEqual([]);
    expect(await shared(cameAlong({ [HERO]: "comes" }))).toEqual([]);
    expect(await shared(cameAlong({ [HERO]: theirs }))).toEqual([
      [HERO, Buffer.from(theirs).toString("base64")],
    ]);
  });
});

it("draws a file of this computer's own Project as it was when the version was made", async () => {
  const provenance = { mode: "work", projectId, threadId } as never;
  const asMade = new Uint8Array([...PNG, 7]);
  const resolve = (copies: CanvasEnclosedCopies, options = {}) =>
    resolveCanvasDesignAssets(
      design([file("home", "screens/home.png"), file("moved", "screens/moved.png")]),
      provenance,
      filePorts(),
      { copies, ...options },
    );
  const names = ["project-file:screens/home.png", "project-file:screens/moved.png"] as const;
  const copies = cameAlong({ [names[0]]: asMade, [names[1]]: asMade }, false);
  const data = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
  // The newest version shows the file as it is now, and its copy once that is gone.
  expect(await resolve(copies)).toMatchObject([{ data: data(PNG) }, { data: data(asMade) }]);
  const digest = createHash("sha256").update(asMade).digest("hex");
  const recorded = new Map([
    ["home", { blockId: "brief", assetId: "home", status: "recorded", sha256: digest }],
  ]) as never;
  for (const compared of [{ mode: "compare" }, { mode: "compare", recorded }] as const) {
    const [home] = await resolve(copies, compared);
    expect(home).toMatchObject({ status: "resolved", data: data(asMade) });
    expect(home).not.toHaveProperty("mark");
  }
});

describe("resolveCanvasShareImages", () => {
  it("reads every image a version shows, once each, under its provenance, as sniffed rasters with their digest", async () => {
    const svgId = decodeImageArtifactId("44444444-4444-4444-8444-444444444444");
    const generated = vi.fn(
      async (input: Parameters<CanvasDesignAssetPorts["generatedImage"]>[0]) =>
        String(input.imageId) === String(imageId)
          ? ({ status: "read", bytes: PNG } as const)
          : ({ status: "read", bytes: SVG } as const),
    );
    const ports = filePorts(generated);
    const resolved = await resolveCanvasShareImages(
      {
        provenance: { mode: "work", projectId, threadId } as never,
        blocks: [
          {
            blockId: "cover",
            schemaVersion: 30,
            kind: "image",
            generatedImageId: imageId,
            alt: "Cover",
          },
          {
            blockId: "logo",
            schemaVersion: 30,
            kind: "image",
            generatedImageId: svgId,
            alt: "Logo",
          },
          {
            blockId: "phone",
            schemaVersion: 30,
            kind: "design",
            title: "Phone",
            size: "phone",
            frames: [
              {
                frameId: "home",
                title: "Home",
                html: '<img src="octant-asset:hero" alt=""><img src="octant-asset:shot" alt="">',
              },
            ],
            assets: [
              { assetId: "hero", source: { kind: "generated-image", imageId } },
              file("shot", "screens/home.png"),
              // Declared and named nowhere, so never read.
              file("unused", "screens/escape.png"),
            ],
          },
        ] as never,
      },
      ports,
    );
    const png = {
      mediaType: "image/png",
      data: Buffer.from(PNG).toString("base64"),
      byteLength: PNG.byteLength,
      sha256: createHash("sha256").update(PNG).digest("hex"),
    };
    // The SVG is not a raster image and is left out.
    expect([...resolved.entries()]).toEqual([
      [`generated-image:${String(imageId)}`, png],
      ["project-file:screens/home.png", png],
    ]);
    // The same image shown twice is read once, and a file through the Work
    // confinement sequence under the thread's folder.
    expect(generated).toHaveBeenCalledTimes(2);
    expect(generated).toHaveBeenCalledWith(
      expect.objectContaining({ imageId, projectId, threadId }),
    );
    expect(ports.projectFile).toHaveBeenCalledTimes(1);
  });

  it("refuses reading a design asset file under a protected secret path", async () => {
    const protectedAsset = join(root, "screens", "home.png");
    applyProtectedFilesChoice({ added: [protectedAsset], removed: [] });

    const direct = await readCanvasDesignAssetFile({
      filesystem: liveWorkFilesystem,
      root,
      path: "screens/home.png",
      maximumBytes: CANVAS_DESIGN_ASSET_MAX_BYTES,
    });
    expect(direct).toEqual({ status: "unavailable", reason: "refused" });

    // A symlink inside the Project pointing to the protected file is also refused.
    const linked = await readCanvasDesignAssetFile({
      filesystem: liveWorkFilesystem,
      root,
      path: "inside.png",
      maximumBytes: CANVAS_DESIGN_ASSET_MAX_BYTES,
    });
    expect(linked).toEqual({ status: "unavailable", reason: "refused" });
  });
});
