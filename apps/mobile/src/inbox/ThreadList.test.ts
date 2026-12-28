// @vitest-environment jsdom
import { act, createElement, Fragment, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MobileInboxRow } from "@octant/client-runtime";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { flattenThreadGroups } from "./threadArrangement";
import type { JoinedThreadFolder } from "@octant/domain/thread-folder-catalog";
import { ThreadList } from "./ThreadList";
import type { ThreadSelection } from "./useThreadSelection";

interface ListProps {
  readonly data: ReadonlyArray<{ readonly key: string }>;
  readonly keyboardShouldPersistTaps?: string;
  readonly renderItem: (info: { readonly item: unknown }) => ReactNode;
}
const drawn = vi.hoisted(() => ({ taps: undefined as string | undefined }));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: (props: ListProps) => {
    drawn.taps = props.keyboardShouldPersistTaps;
    return props.data.map((item) =>
      createElement(Fragment, { key: item.key }, props.renderItem({ item })),
    );
  },
}));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => true }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));
vi.mock("./ThreadRow", () => ({ ThreadRow: () => null }));
vi.mock("./FolderSheet", () => ({
  FolderSheet: (props: { readonly folder: { readonly name: string } }) =>
    createElement("div", { "data-testid": "folder-sheet" }, props.folder.name),
}));
vi.mock("./ThreadSelectionBar", () => ({
  ThreadSelectionHeader: () => null,
  ThreadSelectionFooter: () => null,
}));
vi.mock("./MobileThreadsContext", () => ({
  useMobileThreadActions: () => ({
    lastStanding: (hostId: string) => ({
      accessLevel: hostId === "watched" ? "read-only" : "full",
    }),
  }),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
});

const row = (threadId: string, fields: Partial<MobileInboxRow> = {}): MobileInboxRow => ({
  hostId: "studio",
  mode: "code",
  threadId,
  title: threadId,
  status: "active",
  freshness: "2026-12-17T10:00:00.000Z",
  ...fields,
});
function draw(
  rows: ReadonlyArray<MobileInboxRow>,
  group: Partial<Parameters<typeof flattenThreadGroups>[0][number]> = {},
): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root?.render(
      createElement(
        ThemeProvider,
        null,
        createElement(ThreadList, {
          items: flattenThreadGroups([
            {
              id: "ready-for-review",
              label: "Finished",
              rows,
              folded: false,
              foldable: false,
              ...group,
            },
          ]),
          selection: { active: false, keys: undefined } as unknown as ThreadSelection,
          namesComputer: true,
          onOpen: () => undefined,
        }),
      ),
    ),
  );
  return host;
}

it("leaves the count to Settle all only where that settles the whole group", () => {
  expect(draw([row("a"), row("b")]).textContent).toBe("FinishedSettle all 2");
  const mixed = draw([
    row("a"),
    row("b"),
    row("watched", { hostId: "watched" }),
    row("tools off", { mode: "chat", toolsOff: true }),
  ]);
  expect(mixed.textContent).toBe("Finished4Settle 2 eligible");
  expect(mixed.querySelector('[aria-label="Finished, 4"]')).not.toBeNull();
});

it("lets a tap through while a search field's keyboard is up", () => {
  draw([row("a")]);
  expect(drawn.taps).toBe("handled");
});

it("says what waits inside a folded folder, and opens the folder's own sheet from its heading", () => {
  const folder = {
    key: "launch",
    name: "Launch",
    icon: { kind: "monogram", text: "la" },
    colour: "purple",
    pinned: false,
    parts: [],
  } as unknown as JoinedThreadFolder;
  const standing = { folder, needsYou: true, working: true };
  const drawnFolder = (folded: boolean) =>
    draw([row("a")], { id: "folder:launch", label: "Launch", folded, folder: standing });
  expect(drawnFolder(true).textContent).toContain("Needs you");
  act(() => root?.unmount());
  const host = drawnFolder(false);
  // An open folder's rows each say how they stand; the threads at work are on their own shelf.
  expect(host.textContent).not.toContain("Needs you");
  expect(host.textContent).toContain("Working");
  act(() => host.querySelector<HTMLElement>('[aria-label="Options for Launch"]')?.click());
  expect(host.querySelector('[data-testid="folder-sheet"]')?.textContent).toBe("Launch");
});
