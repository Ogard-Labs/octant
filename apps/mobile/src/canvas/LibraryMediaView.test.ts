// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { decodeArtifactLibraryListing } from "@octant/contracts/artifact-library";
import { ThemeProvider } from "../../design-system/theme";
import { LibraryMediaView } from "./LibraryMediaView";
import { exportLibraryImage } from "./libraryImageExport";

const { platform, share, cleanup, pickDirectory, showViewer } = vi.hoisted(() => ({
  platform: {
    OS: "ios",
    nativeViewer: true,
    select: (choices: Record<string, unknown>) => choices["ios"] ?? choices["default"],
  },
  share: vi.fn(),
  cleanup: vi.fn(),
  pickDirectory: vi.fn(),
  showViewer: vi.fn(),
}));
vi.mock("react-native", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("react-native-web")),
  Platform: platform,
  Share: { share },
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("expo-file-system", () => ({ Directory: { pickDirectoryAsync: pickDirectory } }));
vi.mock("../surfaces/filePreviewCache", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../surfaces/filePreviewCache")),
  writeFilePreviewCache: () => ({ uri: "file:///cache/image.png", cleanup }),
}));
vi.mock("./CanvasFullScreen", () => ({
  ZoomImage: ({ uri, onOpenNativeViewer }: { uri: string; onOpenNativeViewer?: () => void }) =>
    createElement("button", { onClick: onOpenNativeViewer, disabled: !onOpenNativeViewer }, uri),
}));
vi.mock("../ui/NativeChrome", () => ({
  ListRow: ({
    label,
    onPress,
    disabled,
  }: {
    label: string;
    onPress?: () => void;
    disabled?: boolean;
  }) => createElement("button", { onClick: onPress, disabled }, label),
}));
vi.mock("../surfaces/presentFilePreview", () => ({ openCachedNativePreview: showViewer }));
vi.mock("../ui/octantNativeUi", () => ({ supportsNativeFilePreview: () => platform.nativeViewer }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const roots: Root[] = [];
afterEach(async () => {
  await act(async () => roots.splice(0).forEach((root) => root.unmount()));
  vi.clearAllMocks();
  platform.OS = "ios";
  platform.nativeViewer = true;
});
const time = "2026-11-22T12:00:00.000Z";
const listing = decodeArtifactLibraryListing({
  kind: "artifact-library-listing",
  entries: [],
  projects: [],
  matchCount: 0,
  truncated: false,
  generatedAt: time,
  images: [
    {
      prompt: "Private prompt",
      jobId: "e4000000-0000-4000-8000-000000000001",
      attachmentId: "e4000000-0000-4000-8000-000000000002",
      threadKind: "thread.folder",
      scopeId: "e4000000-0000-4000-8000-000000000003",
      size: 2,
      mime: "image/png",
      createdAt: time,
    },
  ],
});
function picture(bytes = "OK", mime = "image/png") {
  return new Response(bytes, {
    status: 206,
    headers: { "content-range": "bytes 0-1/2", "content-type": mime },
  });
}
function mount() {
  const item = listing.images?.[0];
  if (!item) throw new Error("Missing generated image fixture");
  const node = document.createElement("div");
  const root = createRoot(node);
  roots.push(root);
  const render = (
    transport: MobileRemoteTransport,
    canExport = true,
    visible = true,
    standalone = false,
  ) =>
    act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(LibraryMediaView, {
            transport,
            canExport,
            visible,
            media: {
              kind: "image",
              item: standalone ? { ...item, threadKind: "image-library" } : item,
            },
            computerLabel: "Editing Mac",
            onBack: () => undefined,
          }),
        }),
      );
    });
  const click = (label: string) =>
    act(async () => {
      const button = Array.from(node.querySelectorAll("button")).find(
        (b) => b.textContent === label,
      );
      expect(button).toBeTruthy();
      button?.click();
    });
  const open = () =>
    act(async () => node.querySelector<HTMLElement>('[aria-label="Open image"]')?.click());
  return { node, render, click, open };
}

it("keeps standalone images on their computer and never spends a remote read", async () => {
  const { node, render } = mount();
  const transport = { hostId: "host", authenticatedFetch: vi.fn() };
  await render(transport, true, true, true);
  expect(node.textContent).toContain("Artifacts → Images → Private prompt");
  expect(transport.authenticatedFetch).not.toHaveBeenCalled();
  expect(node.textContent).not.toContain("Save");
});

it("releases a hidden preview and rechecks access when it reopens", async () => {
  const { node, render, open } = mount();
  const transport = {
    hostId: "host",
    authenticatedFetch: vi
      .fn(async () => new Response(null, { status: 403 }))
      .mockResolvedValueOnce(picture()),
  };
  platform.nativeViewer = false;
  await render(transport);
  await open();
  expect(node.querySelector("button:disabled")?.textContent).toContain("data:image/");
  await render(transport, false, false);
  expect(node.textContent).toBe("");
  expect(transport.authenticatedFetch).toHaveBeenCalledOnce();
  await render(transport);
  expect(transport.authenticatedFetch).toHaveBeenCalledTimes(2);
  expect(node.textContent).toContain("Try again");
  expect(node.textContent).not.toContain("Save");
  expect(node.textContent).not.toContain("data:image/");
});

it("opens a verified image and shares a temporary copy without the private prompt", async () => {
  const { node, render, click, open } = mount();
  const transport = { hostId: "host", authenticatedFetch: vi.fn(async () => picture()) };
  await render(transport);
  expect(node.textContent).toContain("Editing Mac");
  await click("Save or share image");
  expect(share).toHaveBeenCalledWith({ title: "image.png", url: "file:///cache/image.png" });
  expect(cleanup).toHaveBeenCalledOnce();
  await open();
  await click("data:image/png;base64,T0s=");
  expect(showViewer).toHaveBeenCalledWith(
    expect.objectContaining({ title: "image.png", mediaType: "image/png" }),
    expect.any(Function),
  );
  await render(transport, false);
  expect(node.textContent).not.toContain("Save or share image");
  await open();
  await click("data:image/png;base64,T0s=");
  expect(showViewer).toHaveBeenCalledOnce();
});

it("drops a late failure, hides previous bytes on reconnect and never sends old identifiers to a different computer", async () => {
  const { node, render, open } = mount();
  const pending = Promise.withResolvers<Response>();
  let signal: AbortSignal | undefined;
  await render({
    hostId: "host",
    authenticatedFetch: (request) => {
      signal = request.signal;
      return pending.promise;
    },
  });
  await render({ hostId: "host", authenticatedFetch: async () => picture() });
  expect(signal?.aborted).toBe(true);
  await act(async () => pending.resolve(new Response(null, { status: 403 })));
  await open();
  expect(node.textContent).toContain("data:image/png;base64,T0s=");
  const next = Promise.withResolvers<Response>();
  await render({ hostId: "host", authenticatedFetch: async () => next.promise });
  expect(node.textContent).not.toContain("data:image/");
  const different = vi.fn(async () => picture());
  await render({ hostId: "elsewhere", authenticatedFetch: different });
  await act(async () => next.resolve(picture()));
  expect(node.textContent).toContain("The computer changed.");
  expect(different).not.toHaveBeenCalled();
});

it("rejects a stale image type and lets web users retry and view, without native exports", async () => {
  platform.OS = "web";
  const { node, render, click, open } = mount();
  const read = vi.fn(async () => picture()).mockResolvedValueOnce(picture("OK", "image/gif"));
  await render({ hostId: "host", authenticatedFetch: read });
  expect(node.textContent).toContain("The image changed.");
  await click("Try again");
  expect(node.textContent).not.toContain("Save");
  await open();
  expect(node.textContent).toContain("data:image/png;base64,T0s=");
});

it("checks permission after the Android folder picker returns before writing any bytes", async () => {
  platform.OS = "android";
  const controller = new AbortController();
  const write = vi.fn();
  const createFile = vi.fn(() => ({ write }));
  pickDirectory
    .mockImplementationOnce(async () => {
      controller.abort();
      return { createFile };
    })
    .mockResolvedValueOnce({ createFile });
  const bytes = new Uint8Array([1, 2]);
  await exportLibraryImage(bytes, "image/jpeg", controller.signal);
  expect(createFile).not.toHaveBeenCalled();
  expect(await exportLibraryImage(bytes, "image/jpeg", new AbortController().signal)).toBe("saved");
  expect(createFile).toHaveBeenCalledWith(expect.stringMatching(/-image\.jpg$/), "image/jpeg");
  expect(write).toHaveBeenCalledWith(bytes);
  expect(share).not.toHaveBeenCalled();
});

it("cleans up the temporary share file on failure", async () => {
  share.mockRejectedValueOnce(new Error("unavailable"));
  await expect(
    exportLibraryImage(new Uint8Array([1]), "image/gif", new AbortController().signal),
  ).rejects.toThrow("unavailable");
  expect(cleanup).toHaveBeenCalledOnce();
});
