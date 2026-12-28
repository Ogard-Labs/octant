// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { RewindSheet } from "./RewindSheet";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("./BottomSheet", () => ({
  BottomSheet: (props: { readonly visible: boolean; readonly children: unknown }) =>
    props.visible ? props.children : null,
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it.each([true, false])("keeps the folder opt-in with other edits %s", async (otherEdits) => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onRewind = vi.fn();
  try {
    await act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "dark",
          surfaceStyle: "flat",
          children: createElement(RewindSheet, {
            visible: true,
            busy: false,
            removedTurns: 2,
            returnsMessage: true,
            onClose: vi.fn(),
            onRewind,
            files: {
              kind: "changes",
              total: otherEdits ? 2 : 1,
              previewOperationId: "preview" as never,
              threadPaths: ["mine.ts"],
              otherPaths: otherEdits ? ["theirs.ts"] : [],
            },
          }),
        }),
      ),
    );
    const click = async (id: string) => {
      const control = host.querySelector<HTMLElement>('[data-testid="mobile-rewind-' + id + '"]')!;
      await act(async () => (control.querySelector("input") ?? control).click());
    };
    expect(host.textContent).toContain("Changed during this thread’s turns · Restoremine.ts");
    if (otherEdits) expect(host.textContent).toContain("Other edits · Keeptheirs.ts");
    else expect(host.textContent).not.toContain("Other edits");
    await click("confirm");
    expect(onRewind).toHaveBeenLastCalledWith("both", "thread");
    await click("folder");
    if (otherEdits) expect(host.textContent).toContain("Other edits · Restoretheirs.ts");
    expect(host.textContent).toContain("also overwrites");
    await click("confirm");
    expect(onRewind).toHaveBeenLastCalledWith("both", "folder");
    await click("scope-files");
    expect(host.textContent).toContain("Your conversation stays as it is.");
    await click("confirm");
    expect(onRewind).toHaveBeenLastCalledWith("files", "thread");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
