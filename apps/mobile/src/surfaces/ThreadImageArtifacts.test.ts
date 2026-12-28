// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { ThreadImageArtifacts } from "./ThreadImageArtifacts";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("expo-file-system", () => ({ File: vi.fn(), Paths: {} }));
vi.mock("../ui/ImagePreviewModal", () => ({ ImagePreviewModal: () => null }));
vi.mock("../ui/octantNativeUi", () => ({ presentNativeFilePreview: vi.fn() }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
vi.mock("@octant/client-runtime", async () => ({
  ...(await vi.importActual<typeof import("@octant/client-runtime")>("@octant/client-runtime")),
  listMobileThreadImageArtifacts: vi.fn(),
}));

const { listMobileThreadImageArtifacts } = await import("@octant/client-runtime");

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const transport: MobileRemoteTransport = {
  hostId: "host-1",
  authenticatedFetch: async () => new Response(null, { status: 500 }),
};
let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
});

it("lists an image the thread makes while it is open and keeps it through a failed read", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const render = (refreshKey: string) =>
    act(async () =>
      root?.render(
        createElement(ThemeProvider, {
          preference: "light",
          surfaceStyle: "flat",
          children: createElement(ThreadImageArtifacts, {
            refreshKey,
            threadId: "thread-1",
            threadKind: "thread.folder",
            transport,
          }),
        }),
      ),
    );
  const list = vi.mocked(listMobileThreadImageArtifacts);
  list.mockResolvedValue([]);
  await render("work:1");
  expect(container.textContent).toBe("");

  list.mockResolvedValue([
    {
      jobId: "job-1",
      attachmentId: "image-1",
      mediaType: "image/png",
      label: "Generated image",
      createdAt: "2026-12-10T10:00:00.000Z",
    },
  ]);
  await render("work:2");
  expect(container.textContent).toContain("Generated image");

  list.mockResolvedValue([]);
  await render("work:3");
  expect(container.textContent).toContain("Generated image");
});
