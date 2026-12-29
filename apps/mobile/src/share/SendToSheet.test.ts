// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Alert } from "react-native";
import { expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { SendToSheet } from "./SendToSheet";
import { shareDrafts } from "./shareDrafts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("../../design-system", async () => ({
  GlassSurface: (props: { children: ReactNode }) => props.children,
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: {
    children: ReactNode;
    onClose: () => void;
    onCloseRequest: (close: () => void, stay: () => void) => void;
  }) =>
    createElement(
      "div",
      null,
      createElement("button", {
        id: "close",
        onClick: () => props.onCloseRequest(props.onClose, () => undefined),
      }),
      props.children,
    ),
}));
const host = { hostId: "studio", label: "Studio", keyId: "phone", hostKeyFingerprint: "fp" };
const transport = { hostId: host.hostId, authenticatedFetch: vi.fn() };
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => ({
    hosts: [host],
    health: [{ hostId: host.hostId, kind: "ready" }],
    placementHostId: host.hostId,
    transportForHost: () => transport,
  }),
}));
vi.mock("../session/usePlacementHostModels", () => ({
  usePlacementHostModels: () => ({ options: [] }),
}));

it("asks on close, keeping the same draft on Cancel or Keep and discarding only by choice", async () => {
  const node = document.createElement("div");
  const root = createRoot(node);
  const alert = vi.spyOn(Alert, "alert").mockImplementation(() => undefined);
  const share = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    textParts: ["Shared link"],
    attachments: [],
  };
  const onKeep = vi.fn();
  const onDiscard = vi.fn();
  const render = async (key: string) => {
    await act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(SendToSheet, {
            key,
            share,
            onKeep,
            onDiscard,
            onNewThreadSent: vi.fn(),
            onPopulateThread: vi.fn(),
            standingForHost: () => ({ actsAsHostPerson: true }),
            rows: [],
            projectName: () => undefined,
          }),
        }),
      ),
    );
  };
  const click = async (selector: string) => {
    const button = node.querySelector<HTMLElement>(selector);
    expect(button).not.toBeNull();
    await act(async () => button?.click());
  };
  const answer = async (index: number) => {
    await click("#close");
    const buttons = alert.mock.calls.at(-1)?.[2];
    expect(buttons?.map((button) => button.style)).toEqual([undefined, "destructive", "cancel"]);
    await act(async () => buttons?.[index]?.onPress?.());
  };
  try {
    await render("initial");
    await click('[data-testid="mobile-share-dest-new-thread"]');
    await answer(2);
    expect(onDiscard).not.toHaveBeenCalled();
    expect(onKeep).not.toHaveBeenCalled();
    await answer(0);
    expect(onKeep).toHaveBeenCalledWith(share.id);
    expect(onDiscard).not.toHaveBeenCalled();
    await render("reopened");
    expect(
      node.querySelector<HTMLTextAreaElement>('[data-testid="mobile-share-new-thread-input"]')
        ?.value,
    ).toBe("Shared link");
    await answer(1);
    expect(onDiscard).toHaveBeenCalledWith(share.id);
    expect(transport.authenticatedFetch).not.toHaveBeenCalled();
  } finally {
    alert.mockRestore();
    shareDrafts().forget(share.id);
    await act(async () => root.unmount());
  }
});
