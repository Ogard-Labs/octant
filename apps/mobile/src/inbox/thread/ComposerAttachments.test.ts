// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ThemeProvider } from "../../../design-system/theme";
import { ComposerAttachments } from "./ComposerAttachments";

Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../../design-system", async () => ({
  ...(await import("../../../design-system/theme")),
  ...(await import("../../../design-system/tokens")),
  ...(await import("../../../design-system/tone")),
}));
// The opened view, as a plain element: the system's modal is not drawn here.
vi.mock("../../ui/ImagePreviewModal", () => ({
  ImagePreviewModal: (props: { readonly visible: boolean; readonly uri?: string }) =>
    props.visible
      ? createElement("figure", { "data-testid": "opened", "data-uri": props.uri ?? "" })
      : null,
}));

it("shows a picked picture as itself, opens it before it is sent and names any other file", async () => {
  const onRemove = vi.fn();
  const host = document.createElement("div");
  const root = createRoot(host);
  const seen = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  await act(async () =>
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(ComposerAttachments, {
          attachments: [
            {
              id: "a1",
              displayName: "error.png",
              mediaType: "image/png",
              previewUri: "file:///cache/error.png",
            },
            { id: "a2", displayName: "notes.pdf", mediaType: "application/pdf" },
          ],
          uploading: true,
          onRemove,
        }),
      ),
    ),
  );
  try {
    expect(host.textContent).toContain("notes.pdf");
    expect(seen("mobile-thread-pending-picture-a2")).toBeNull();
    expect(seen("mobile-thread-uploading")).not.toBeNull();
    const picture = seen("mobile-thread-pending-picture-a1");
    expect(picture?.getAttribute("aria-label")).toContain("error.png");
    await act(async () => picture?.click());
    expect(seen("opened")?.getAttribute("data-uri")).toBe("file:///cache/error.png");
    await act(async () => seen("mobile-thread-pending-remove-a2")?.click());
    expect(onRemove).toHaveBeenCalledExactlyOnceWith("a2");
  } finally {
    act(() => root.unmount());
  }
});
