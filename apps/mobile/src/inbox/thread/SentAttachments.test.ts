// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../../design-system/theme";
import { forgetAttachmentPictures } from "./attachmentPictures";
import { SentAttachments, type SentAttachment } from "./SentAttachments";

const { read, loadAttachment, present } = vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
  return { read: vi.fn(), loadAttachment: vi.fn(), present: vi.fn(async () => undefined) };
});
vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("@octant/client-runtime", () => ({
  readMobileAttachmentPicture: read,
  loadMobileSentAttachmentPreview: loadAttachment,
}));
vi.mock("../../surfaces/presentFilePreview", () => ({
  handleFilePreviewRead: present,
}));
vi.mock("../../../design-system", async () => ({
  ...(await import("../../../design-system/theme")),
  ...(await import("../../../design-system/tokens")),
}));
// The opened view, as a plain element: the system's modal is not drawn here.
vi.mock("../../ui/ImagePreviewModal", () => ({
  ImagePreviewModal: (props: { readonly visible: boolean; readonly uri?: string }) =>
    props.visible
      ? createElement("figure", { "data-testid": "opened", "data-uri": props.uri ?? "" })
      : null,
}));

const transport: MobileRemoteTransport = {
  hostId: "11111111-1111-4111-8111-111111111111",
  authenticatedFetch: vi.fn(),
};
const source = { transport, mode: "work", threadId: "thread-1" } as const;
const screenshot: SentAttachment = {
  id: "a1",
  displayName: "error.png",
  mediaType: "image/png",
  byteLength: 2048,
  digest: "a".repeat(64),
};
const notes: SentAttachment = {
  id: "a2",
  displayName: "notes.pdf",
  mediaType: "application/pdf",
  byteLength: 512,
  digest: "b".repeat(64),
};
const found = (first: number) => ({
  status: "found",
  mediaType: "image/jpeg",
  bytes: new Uint8Array([first, 2, 3]),
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  forgetAttachmentPictures();
  vi.clearAllMocks();
});
const show = (attachments: ReadonlyArray<SentAttachment>, from: typeof source | undefined) =>
  act(async () =>
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(SentAttachments, { attachments, source: from, user: true }),
      ),
    ),
  );
const seen = (testId: string) =>
  host.querySelector<HTMLElement>(`[data-testid="${testId}"]`) ?? undefined;

it("draws a sent picture as a picture, and names a file that is not one", async () => {
  read.mockResolvedValueOnce(found(1));
  await show([screenshot, notes], source);

  expect(seen("mobile-attachment-picture-a1")?.getAttribute("aria-label")).toBe(
    "Preview error.png",
  );
  expect(seen("mobile-attachment-a2")?.textContent).toBe("notes.pdf");
  // The computer is asked once, for the small picture, by what the thread recorded.
  expect(read).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledWith(
    transport,
    {
      mode: "work",
      threadId: "thread-1",
      attachmentId: "a1",
      mediaType: "image/png",
      byteLength: 2048,
      digest: screenshot.digest,
    },
    "small",
  );
});

it("names a picture its computer makes none of", async () => {
  read.mockResolvedValueOnce({ status: "none" });
  await show([screenshot], source);
  expect(seen("mobile-attachment-picture-a1")).toBeUndefined();
  expect(seen("mobile-attachment-a1")?.textContent).toBe("error.png");
});

it("opens the picture larger on a tap, asking for the large one only then", async () => {
  read.mockResolvedValueOnce(found(1));
  await show([screenshot], source);
  expect(seen("opened")).toBeUndefined();

  read.mockResolvedValueOnce(found(9));
  await act(async () => seen("mobile-attachment-picture-a1")?.click());
  expect(read).toHaveBeenLastCalledWith(transport, expect.anything(), "large");
  // The large one, once it has arrived, takes the small one's place.
  expect(seen("opened")?.dataset.uri).toBe(`data:image/jpeg;base64,${btoa("\x09\x02\x03")}`);
});

it("names every file where nothing can be read, and asks no computer", async () => {
  await show([screenshot], undefined);
  expect(seen("mobile-attachment-a1")?.textContent).toBe("error.png");
  expect(read).not.toHaveBeenCalled();
});

it("downloads and previews a non-image PDF attachment when tapped", async () => {
  loadAttachment.mockResolvedValueOnce({
    status: "ready-bytes",
    fileName: "notes.pdf",
    mediaType: "application/pdf",
    bytes: new Uint8Array([37, 80, 68, 70]),
  });
  await show([notes], source);
  await act(async () => {
    seen("mobile-attachment-a2")?.click();
    await Promise.resolve();
  });
  expect(loadAttachment).toHaveBeenCalledWith(
    expect.objectContaining({
      mode: "work",
      threadId: "thread-1",
      attachmentId: "a2",
      displayName: "notes.pdf",
    }),
  );
  expect(present).toHaveBeenCalledTimes(1);
});
