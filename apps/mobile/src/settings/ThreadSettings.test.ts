// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { MobileThreadViews } from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { ThemeProvider } from "../../design-system/theme";
import { ThreadSettings } from "./ThreadSettings";

type FetchInput = Parameters<MobileRemoteTransport["authenticatedFetch"]>[0];

const state = vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
  return {
    arrangement: "status",
    whileTurnRuns: undefined as string | undefined,
    alerts: [] as string[],
    sources: [] as unknown[],
    computers: [] as Array<{ hostId: string; label: string; on: boolean }>,
  };
});
const turn = vi.hoisted(() =>
  vi.fn(async (_hostId: string, _on: boolean): Promise<string | undefined> => undefined),
);
const save = vi.hoisted(() => vi.fn(async (..._saved: ReadonlyArray<unknown>) => undefined));
vi.mock("react-native", async () => ({
  ...(await vi.importActual<object>("react-native-web")),
  Alert: { alert: (title: string) => void state.alerts.push(title) },
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
vi.mock("../appearance/AppearanceContext", () => ({
  useAppearance: () => ({
    preferences: {
      threadArrangement: state.arrangement,
      threadDensity: "comfortable",
      whileTurnRuns: state.whileTurnRuns,
    },
    setGeneral: (choice: { readonly whileTurnRuns?: string }) => {
      state.whileTurnRuns = choice.whileTurnRuns;
    },
    setThreadArrangement: () => undefined,
    setThreadDensity: () => undefined,
    setHiddenActivity: () => undefined,
  }),
}));
vi.mock("../inbox/useThreadViews", () => ({
  useThreadViews: () => ({ demo: false, save, sources: state.sources }),
}));
vi.mock("../inbox/useThreadFolders", () => ({
  useThreadFolders: () => ({
    computers: state.computers,
    on: state.computers.some(({ on }) => on),
    turn,
  }),
}));
// The real row opens a sheet; its choices stand open here.
vi.mock("../ui/ChoiceRow", () => ({
  ChoiceRow: (props: {
    readonly label: string;
    readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
    readonly selected: string;
    readonly onSelect: (id: string) => void;
    readonly testID: string;
  }) =>
    createElement(
      "div",
      { "data-testid": props.testID, "data-selected": props.selected },
      props.label,
      ...props.options.map(({ id }) =>
        createElement("button", {
          key: id,
          "data-testid": `${props.testID}-${id}`,
          onClick: () => props.onSelect(id),
        }),
      ),
    ),
}));

const views: MobileThreadViews = { filters: [], hidden: { activity: ["branch"], projects: [] } };

function computer(
  hostId: string,
  options: { readonly refuses?: boolean; readonly changedElsewhereTo?: string } = {},
) {
  let settings = { ...defaultShellSettings(), replyDetail: "medium" };
  const authenticatedFetch = vi.fn(async (request: FetchInput) => {
    if (request.path === "/api/reply-detail")
      return Response.json({ defaultLevel: settings.replyDetail, threads: [] });
    if (request.method === "POST") {
      if (options.refuses === true) return new Response(null, { status: 403 });
      if (options.changedElsewhereTo !== undefined) {
        settings = { ...settings, replyDetail: options.changedElsewhereTo };
        return new Response(null, { status: 409 });
      }
      settings = JSON.parse(String(request.body)).settings;
    }
    return Response.json({ kind: "settings-replaced", settings, version: 1 });
  });
  return {
    source: { transport: { hostId, authenticatedFetch }, label: `Computer ${hostId}`, views },
    level: () => settings.replyDetail,
  };
}

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
  state.alerts.length = 0;
  state.arrangement = "status";
  state.computers = [];
});
afterEach(() => {
  act(() => root.unmount());
  save.mockClear();
  turn.mockReset();
});
const seen = (testId: string) => {
  const found = host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (found === null) throw new Error(`Missing ${testId}`);
  return found;
};
const press = (testId: string) => act(async () => seen(testId).click());
const open = () =>
  act(async () => root.render(createElement(ThemeProvider, null, createElement(ThreadSettings))));

it("sets where replies start on the computer chosen and on no other", async () => {
  const [studio, laptop] = [computer("a"), computer("b")];
  state.sources = [studio.source, laptop.source];
  await open();
  expect(seen("mobile-reply-detail-a").dataset.selected).toBe("medium");
  await press("mobile-reply-detail-b-answers");
  expect(seen("mobile-reply-detail-b").dataset.selected).toBe("answers");
  expect([studio.level(), laptop.level()]).toEqual(["medium", "answers"]);
});

it("puts the choice back and says so when the computer refuses it", async () => {
  state.sources = [computer("a", { refuses: true }).source];
  await open();
  await press("mobile-reply-detail-a-high");
  expect(seen("mobile-reply-detail-a").dataset.selected).toBe("medium");
  expect(state.alerts).toEqual(["Couldn’t change Reply detail"]);
});

it("shows the level another device chose first when the computer turns the choice down", async () => {
  state.sources = [computer("a", { changedElsewhereTo: "low" }).source];
  await open();
  await press("mobile-reply-detail-a-high");
  expect(seen("mobile-reply-detail-a").dataset.selected).toBe("low");
  expect(state.alerts).toEqual(["Couldn’t change Reply detail"]);
});

it("changes what a row shows for the arrangement in use, on the computer chosen", async () => {
  const [studio, laptop] = [computer("a"), computer("b")];
  state.sources = [studio.source, laptop.source];
  await open();
  await press("mobile-thread-detail-branch");
  expect(save).toHaveBeenLastCalledWith(studio.source.transport, views, {
    ...views,
    hidden: { activity: [], projects: [] },
  });

  state.arrangement = "projects";
  await open();
  await press("mobile-settings-details-computer-b");
  await press("mobile-thread-detail-age");
  expect(save).toHaveBeenLastCalledWith(laptop.source.transport, views, {
    ...views,
    hidden: { activity: ["branch"], projects: ["age"] },
  });
});

it("steers while a turn runs until the person chooses to queue, whatever computers are paired", async () => {
  state.sources = [];
  await open();
  expect(seen("mobile-settings-while-turn-runs").dataset.selected).toBe("steer");
  await press("mobile-settings-while-turn-runs-queue");
  await open();
  expect(seen("mobile-settings-while-turn-runs").dataset.selected).toBe("queue");
});

it("turns thread folders on for one computer, and offers the arrangement once one has them", async () => {
  state.sources = [];
  state.computers = [
    { hostId: "a", label: "Studio", on: false },
    { hostId: "b", label: "Laptop", on: false },
  ];
  await open();
  expect(host.querySelector('[data-testid="mobile-settings-arrangement-folders"]')).toBeNull();
  const flip = (testId: string) =>
    act(async () => seen(testId).querySelector<HTMLElement>("input")?.click());
  await flip("mobile-settings-folders-b");
  expect(turn).toHaveBeenLastCalledWith("b", true);
  expect(state.alerts).toEqual([]);

  turn.mockResolvedValue("The computer didn’t save the change. Try again.");
  await flip("mobile-settings-folders-a");
  expect(state.alerts).toEqual(["Couldn’t save the change"]);

  state.computers = [{ hostId: "b", label: "Laptop", on: true }];
  await open();
  expect(seen("mobile-settings-arrangement-folders")).toBeDefined();
});
