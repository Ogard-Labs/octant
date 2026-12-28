// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { decodeArtifactLibraryListing } from "@octant/contracts/artifact-library";
import { LibraryVideo } from "../canvas/LibraryVideo.native";
import { ThemeProvider } from "../../design-system/theme";
import { ThreadVideoClips, ReadOnlyClip } from "./ThreadVideoClips";

const { cache, remove, pickDirectory, copy, mobile, native, opened } = vi.hoisted(() => ({
  cache: vi.fn(),
  remove: vi.fn(),
  pickDirectory: vi.fn(),
  copy: vi.fn(),
  mobile: { platform: "android", supportsPicker: true },
  native: { share: vi.fn(), pick: vi.fn(), copy: vi.fn(), discard: vi.fn() },
  // The players the screen set up, after its own setup ran on each.
  opened: [] as Array<{ status: string; audioMixingMode?: string }>,
}));
vi.mock("expo-file-system", () => ({ Directory: { pickDirectoryAsync: pickDirectory } }));
vi.mock("./videoClipCache", () => ({ cacheVideoClip: cache, cacheVideoSource: cache }));
vi.mock("react-native", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("react-native-web")),
  Platform: {
    get OS() {
      return mobile.platform;
    },
  },
  Share: { share: native.share },
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock("expo", () => ({
  useEvent: () => ({ status: "readyToPlay" }),
  requireOptionalNativeModule: () => (mobile.supportsPicker ? native : null),
}));
vi.mock("expo-video", () => ({
  useVideoPlayer: (_source: string, setup?: (player: { audioMixingMode?: string }) => void) => {
    const player: { status: string; audioMixingMode?: string } = { status: "readyToPlay" };
    setup?.(player);
    opened.push(player);
    return player;
  },
  VideoView: ({
    style,
    fullscreenOptions,
  }: {
    style: ReadonlyArray<{ aspectRatio?: number }>;
    fullscreenOptions: { enable: boolean };
  }) =>
    createElement("div", {
      "data-testid": "video-playing",
      "data-ratio": style.at(-1)?.aspectRatio,
      "data-fullscreen": String(fullscreenOptions.enable),
    }),
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("plays an embedded clip without the save action and removes the temporary copy on close", async () => {
  vi.clearAllMocks();
  cache.mockResolvedValue({ uri: "file:///cache/preview.mp4", exists: true, delete: remove, copy });
  const container = document.createElement("div");
  const root = createRoot(container);
  const read = vi.fn(async () => undefined);
  await act(async () => {
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(ReadOnlyClip, { read }),
      }),
    );
  });
  expect(cache).toHaveBeenCalledWith(expect.any(AbortSignal), read);
  expect(container.querySelector('[data-testid="video-playing"]')).toBeTruthy();
  expect(container.querySelector('[aria-label="Save video"]')).toBeNull();
  await act(async () => root.unmount());
  expect(remove).toHaveBeenCalledTimes(1);
  expect(cache.mock.calls[0]?.[0].aborted).toBe(true);
});

it.each(["ios", "android"])(
  "shares only supported library videos while authorized on %s",
  async (platform) => {
    vi.clearAllMocks();
    mobile.platform = platform;
    const item = decodeArtifactLibraryListing({
      kind: "artifact-library-listing",
      entries: [],
      projects: [],
      matchCount: 0,
      truncated: false,
      generatedAt: "2026-11-22T12:00:00.000Z",
      videos: [
        {
          prompt: "Private prompt",
          jobId: "e4000000-0000-4000-8000-000000000001",
          threadKind: "thread.folder",
          scopeId: "e4000000-0000-4000-8000-000000000003",
          size: 2,
          durationSeconds: 5,
          resolution: "720p",
          aspectRatio: "9:16",
          audio: false,
          createdAt: "2026-11-22T12:00:00.000Z",
        },
      ],
    }).videos?.[0];
    if (!item) throw new Error("Missing generated video fixture");
    const node = document.createElement("div");
    const root = createRoot(node);
    const render = (transport: MobileRemoteTransport, canExport: boolean) =>
      act(async () => {
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(LibraryVideo, { transport, item, canExport }),
          }),
        );
      });
    const old = Promise.withResolvers<never>();
    const transport = { hostId: "host", authenticatedFetch: vi.fn() };
    const file = { uri: "file:///cache/clip.mp4", exists: true, delete: remove, copy };
    cache.mockReturnValueOnce(old.promise).mockResolvedValue(file);
    try {
      await render({ ...transport }, true);
      await render(transport, true);
      expect(cache.mock.calls[0]?.[1].signal.aborted).toBe(true);
      await act(async () => old.reject(new Error("old transport")));
      expect(node.querySelector('[data-testid="video-playing"]')?.getAttribute("data-ratio")).toBe(
        String(9 / 16),
      );
      expect(
        node.querySelector('[data-testid="video-playing"]')?.getAttribute("data-fullscreen"),
      ).toBe("true");
      expect(node.querySelector('[aria-label="Save video"]')).toBeTruthy();
      const share = node.querySelector<HTMLElement>('[aria-label="Share video"]');
      if (platform === "ios") {
        await act(async () => share?.click());
        expect(native.share).toHaveBeenCalledWith({ url: file.uri, title: "video.mp4" });
        native.share.mockRejectedValueOnce(new Error("provider error"));
        await act(async () => share?.click());
        expect(node.textContent).toContain("Could not share the video.");
        mobile.supportsPicker = false;
        await render(transport, true);
        expect(node.querySelector('[aria-label="Save video"]')).toBeNull();
        expect(node.querySelector('[aria-label="Share video"]')).toBeTruthy();
      } else {
        expect(share).toBeNull();
      }
      await render(transport, false);
      expect(node.querySelector('[aria-label="Save video"]')).toBeNull();
      expect(node.querySelector('[aria-label="Share video"]')).toBeNull();
      expect(node.querySelector('[data-testid="video-playing"]')).toBeTruthy();
    } finally {
      mobile.supportsPicker = true;
      await act(async () => root.unmount());
    }
    expect(remove).toHaveBeenCalledOnce();
  },
);

it.each(["android", "ios"])(
  "keeps playback and refuses to save after access is lost on %s",
  verifySave,
);

async function verifySave(platform: string) {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mobile.platform = platform;
  const fileUri = "file:///cache/clip.mp4";
  cache.mockResolvedValue({ uri: fileUri, exists: true, delete: remove, copy });
  const directory = platform === "ios" ? "folder-token" : { uri: "file:///chosen-folder" };
  const pick = platform === "ios" ? native.pick : pickDirectory;
  pick.mockResolvedValueOnce(directory);
  const threadId = "e4000000-0000-4000-8000-000000000002";
  const options = { durationSeconds: 10, resolution: "720p", aspectRatio: "16:9", audio: true };
  const jobs = [
    {
      id: "e4000000-0000-4000-8000-000000000003",
      status: "completed",
      threadKind: "thread.folder",
      scopeId: threadId,
      profileInstanceId: "e4000000-0000-4000-8000-000000000001",
      driverKind: "gemini-video",
      modelId: "gemini-omni-1.2-flash",
      promptHash: "a".repeat(64),
      options,
      imageCount: 0,
      estimatedCostUsdMicros: 695_040,
      clip: {
        clipId: "e4000000-0000-4000-8000-000000000004",
        hash: "b".repeat(64),
        size: 100,
        durationSeconds: options.durationSeconds,
        resolution: options.resolution,
        aspectRatio: options.aspectRatio,
      },
      providerCopy: "removed",
      version: 2,
      createdAt: "2026-11-22T12:00:00.000Z",
      updatedAt: "2026-11-22T12:00:00.000Z",
    },
  ];
  let listStatus = 200;
  const transport: MobileRemoteTransport = {
    hostId: "host",
    authenticatedFetch: async () =>
      listStatus === 200 ? Response.json({ jobs }) : new Response(null, { status: listStatus }),
  };
  const node = document.createElement("div");
  const root = createRoot(node);
  const playing = () => node.querySelector('[data-testid="video-playing"]');
  const poll = async (status: number) => {
    listStatus = status;
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
  };
  const render = async (transport: MobileRemoteTransport | undefined) =>
    act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(ThreadVideoClips, {
            hostId: "host",
            transport,
            threadId,
            threadKind: "thread.folder",
          }),
        }),
      ),
    );
  try {
    await render(transport);
    await act(async () => node.querySelector<HTMLElement>('[aria-label="Open video"]')?.click());
    const player = playing();
    expect(player).not.toBeNull();
    // On iOS a clip takes over from other apps' audio, as it did before SDK 58.
    expect(opened.at(-1)?.audioMixingMode).toBe(platform === "ios" ? "doNotMix" : undefined);
    const save = () => node.querySelector<HTMLElement>('[aria-label="Save video"]');
    await act(async () => save()?.click());
    expect(pick).toHaveBeenCalledOnce();
    const saveCopy = platform === "ios" ? native.copy : copy;
    if (platform === "ios") {
      expect(saveCopy).toHaveBeenCalledWith(directory, fileUri);
      expect(native.discard).toHaveBeenCalledWith(directory);
    } else {
      expect(saveCopy).toHaveBeenCalledWith(directory, { overwrite: false });
    }
    expect(node.textContent).toContain("Video saved.");
    expect(remove).not.toHaveBeenCalled();
    await render(undefined);
    await poll(503);
    expect(playing()).toBe(player);
    expect(remove).not.toHaveBeenCalled();
    const reconnectFetch = vi.fn(transport.authenticatedFetch);
    await render({ ...transport, authenticatedFetch: reconnectFetch });
    await poll(503);
    expect(reconnectFetch).toHaveBeenCalledOnce();
    expect(playing()).toBe(player);
    expect(remove).not.toHaveBeenCalled();
    await poll(200);
    expect(cache).toHaveBeenCalledOnce();
    let finishPicking: (value: typeof directory) => void = () => undefined;
    pick.mockReturnValueOnce(
      new Promise((resolve) => {
        finishPicking = resolve;
      }),
    );
    await act(async () => save()?.click());
    expect(pick).toHaveBeenCalledTimes(2);
    await poll(404);
    await act(async () => finishPicking(directory));
    expect(saveCopy).toHaveBeenCalledOnce();
    if (platform === "ios") expect(native.discard).toHaveBeenCalledTimes(2);
    expect(playing()).toBeNull();
    expect(remove).toHaveBeenCalledOnce();
    await poll(503);
    expect(node.querySelector('[aria-label="Open video"]')).toBeNull();
    await poll(200);
    expect(node.querySelector('[aria-label="Open video"]')).not.toBeNull();
    expect(cache).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
  }
}
