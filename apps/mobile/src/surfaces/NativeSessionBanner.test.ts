// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { NativeSessionBanner } from "./NativeSessionBanner";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: { readonly visible: boolean; readonly children: ReactNode }) =>
    props.visible ? props.children : null,
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const threadId = "60000000-0000-4000-8000-000000000002";
let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
});

async function renderBanner(answer: Readonly<Record<string, unknown>>) {
  const transport: MobileRemoteTransport = {
    hostId: "host-1",
    authenticatedFetch: async () => Response.json({ threadId, sessions: [], ...answer }),
  };
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root?.render(
      createElement(ThemeProvider, {
        preference: "light",
        surfaceStyle: "flat",
        children: createElement(NativeSessionBanner, {
          actsAsHostPerson: true,
          emptyThread: true,
          mode: "code",
          onAdopted: () => undefined,
          threadId,
          transport,
          watchingOnly: false,
        }),
      }),
    ),
  );
  const press = (testID: string) =>
    act(async () => container.querySelector<HTMLElement>(`[data-testid="${testID}"]`)?.click());
  return { container, press };
}

describe("sessions started outside Octant on the phone", () => {
  it("offers the ones this folder can continue", async () => {
    const { container, press } = await renderBanner({
      sessions: [
        { nativeSessionId: "session-1", title: "Fix the parser", lastModified: 1 },
        {
          nativeSessionId: "session-2",
          title: "Elsewhere",
          lastModified: 1,
          worktreeBranch: "spike",
        },
      ],
    });
    expect(container.textContent).toContain("1 session in this folder was started outside Octant");
    await press("mobile-native-session-offer-action");
    expect(container.textContent).toContain("Fix the parser");
    expect(container.textContent).not.toContain("Elsewhere");
  });

  it("shows the conversation an adopted session brought along", async () => {
    const { container, press } = await renderBanner({
      adopted: {
        nativeSessionId: "session-1",
        history: {
          status: "imported",
          messages: [{ role: "person", text: "Start with the lexer" }],
        },
      },
    });
    expect(container.textContent).toContain("Continues a session started outside Octant");
    expect(container.textContent).not.toContain("Start with the lexer");
    await press("mobile-native-session-adopted-action");
    expect(container.textContent).toContain("Start with the lexer");
  });
});
