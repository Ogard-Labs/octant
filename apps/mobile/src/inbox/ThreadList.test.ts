// @vitest-environment jsdom
import { act, createElement, Fragment, useImperativeHandle, type ReactNode, type Ref } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Dimensions, StyleSheet, type ViewStyle } from "react-native";
import type { MobileInboxRow } from "@octant/client-runtime";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { PageFootContext } from "../navigation/pageFoot";
import { createPlaceListState } from "../navigation/placeListState";
import { CLEARS, SHORE } from "../navigation/sceneryPlan";
import { flattenThreadGroups } from "./threadArrangement";
import type { JoinedThreadFolder } from "@octant/domain/thread-folder-catalog";
import { ThreadList } from "./ThreadList";
import type { ThreadSelection } from "./useThreadSelection";

interface ListProps {
  readonly data: ReadonlyArray<{ readonly key: string }>;
  readonly keyboardShouldPersistTaps?: string;
  readonly ref?: Ref<unknown>;
  readonly renderItem: (info: { readonly item: unknown }) => ReactNode;
  readonly style?: object;
  readonly contentContainerStyle?: object;
  readonly testID?: string;
}
const drawn = vi.hoisted(() => ({
  taps: undefined as string | undefined,
  styles: new Map<string | undefined, object | undefined>(),
  contents: new Map<string | undefined, object>(),
  /** How tall a list's contents are, and whom it tells when that changes. */
  content: 0,
  told: new Set<() => void>(),
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: (props: ListProps) => {
    drawn.taps = props.keyboardShouldPersistTaps;
    drawn.styles.set(props.testID, props.style);
    drawn.contents.set(props.testID, StyleSheet.flatten(props.contentContainerStyle) ?? {});
    useImperativeHandle(props.ref, () => ({
      getState: () => ({
        contentLength: drawn.content,
        listen: (_part: string, tell: () => void) => {
          drawn.told.add(tell);
          return () => drawn.told.delete(tell);
        },
      }),
    }));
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
  vi.restoreAllMocks();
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

/** A page of threads on a phone, with what is at work in a group of its own at the foot. */
function drawPage() {
  vi.spyOn(Dimensions, "get").mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const group = (id: string) => ({
    id,
    label: id,
    rows: [row(id)],
    folded: false,
    foldable: true,
  });
  drawn.content = 0;
  const list = createElement(ThreadList, {
    items: flattenThreadGroups([group("idle"), group("working")]),
    selection: { active: false, keys: undefined } as unknown as ThreadSelection,
    shelves: createPlaceListState().shelves,
    namesComputer: true,
    onOpen: () => undefined,
    testID: "threads",
  });
  act(() =>
    root?.render(
      createElement(
        ThemeProvider,
        null,
        createElement(PageFootContext, { value: { tabs: true, covered: 34 } }, list),
      ),
    ),
  );
}

it("lets the list fill the page over the last groups, no taller than what it holds", () => {
  drawPage();
  // Nothing here lays a page out. A phone does, and reads a `flexBasis` once: a
  // list whose first was none stayed at no height. Nor is a list that has not
  // placed its rows held to none, where it never would.
  expect(drawn.styles.get("threads")).toEqual({ flex: 1 });
  for (const height of [300, 420]) {
    drawn.content = height;
    act(() => drawn.told.forEach((tell) => tell()));
    expect(drawn.styles.get("threads")).toEqual({ flex: 1, maxHeight: height });
  }
  expect(drawn.styles.get("mobile-threads-shelves")).toMatchObject({ flexGrow: 0 });
});

it("scrolls the list over the last groups only when its rows do not fit", () => {
  drawPage();
  // The system adds what the bar covers to what a list holds. Stretched to the
  // list's own height, that is always more than the list has room for.
  expect(drawn.contents.get("threads")).toEqual({});
});

it("lets the last groups' rows go out of sight under the edge of the low picture", () => {
  drawPage();
  const { paddingBottom } = drawn.contents.get("mobile-threads-shelves") as ViewStyle;
  const { marginBottom } = drawn.styles.get("mobile-threads-shelves") as ViewStyle;
  expect(paddingBottom).toBe(CLEARS);
  expect(marginBottom).toBe(34 + SHORE);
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
