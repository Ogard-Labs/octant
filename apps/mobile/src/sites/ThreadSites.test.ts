// @vitest-environment jsdom
import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalServerListener } from "@octant/contracts";
import { ThemeProvider } from "../../design-system/theme";
import type { OpenSite, OpenSiteInput, SiteOpening } from "./openSite";
import type { SitePageProps } from "./SitePage";
import { SITES_COPY } from "./sitesCopy";
import { ThreadServerRows } from "./ThreadServerRows";
import { ThreadSite } from "./ThreadSite";
import { useOpenSite } from "./useOpenSite";

const seams = vi.hoisted(() => ({
  openSite: vi.fn(),
  openURL: vi.fn(async (_url: string) => true),
  appState: undefined as ((next: string) => void) | undefined,
  page: undefined as unknown,
  environment: { kind: "live" },
}));
vi.mock("react-native", async () => ({
  ...(await vi.importActual<object>("react-native-web")),
  AppState: {
    addEventListener: (_name: string, listener: (next: string) => void) => {
      seams.appState = listener;
      return { remove: () => (seams.appState = undefined) };
    },
  },
  Linking: { openURL: seams.openURL },
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../ui/haptics", () => ({ hapticSuccess: vi.fn(), hapticFailure: vi.fn() }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));
vi.mock("../session/mobileBuildVersion", () => ({ mobileBuildVersion: () => "0.1.0" }));
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => ({
    deviceKeyStore: {},
    environment: seams.environment,
    hosts: [
      { hostId: "studio", label: "Studio Mac", origin: "https://a" },
      { hostId: "laptop", label: "Laptop", origin: "https://b" },
    ],
    registry: { routesFor: async () => undefined },
  }),
}));
vi.mock("./openSite", () => ({ openSite: seams.openSite }));
vi.mock("./SitePage", () => ({
  SitePage: (props: SitePageProps) => {
    seams.page = props;
    return createElement("div", { "data-testid": "page", "data-entry": props.entry });
  },
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const listener = (over: Partial<LocalServerListener> = {}) =>
  ({
    listenerId: `lsn_${"0".repeat(31)}1`,
    port: 5173,
    processName: "node",
    health: "listening",
    startSource: "octant",
    openAvailable: true,
    ...over,
  }) as unknown as LocalServerListener;

let root: Root | undefined;
let entries = 0;
const site = (over: Partial<OpenSite> = {}) => ({
  serverPort: 5173,
  pageOrigin: "http://127.0.0.1:50123",
  entryUrl: vi.fn((path = "/") => `entry-${String((entries += 1))}:${path}`),
  close: vi.fn(),
  ...over,
});
const opens = (opened: OpenSite) =>
  seams.openSite.mockResolvedValueOnce({ status: "opened", site: opened } satisfies SiteOpening);

function Harness(props: {
  readonly hostId: string;
  readonly threadId: string;
  readonly beside: boolean;
  readonly listeners: ReadonlyArray<LocalServerListener>;
}) {
  const sites = useOpenSite({ hostId: props.hostId, threadId: props.threadId, projectId: "p" });
  return createElement(
    Fragment,
    null,
    createElement(ThreadServerRows, { listeners: props.listeners, sites }),
    createElement(ThreadSite, { beside: props.beside, sites }),
  );
}

const find = (testID: string) => document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
const text = () => document.body.textContent ?? "";
const page = () => seams.page as SitePageProps;
const press = async (testID: string) => {
  const target = find(testID);
  if (target === null) throw new Error(`No ${testID}.`);
  await act(async () => target.click());
};

async function render(over: Partial<Parameters<typeof Harness>[0]> = {}) {
  if (root === undefined) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () =>
    root?.render(
      createElement(ThemeProvider, {
        preference: "light",
        surfaceStyle: "flat",
        children: createElement(Harness, {
          hostId: "studio",
          threadId: "t1",
          beside: true,
          listeners: [listener()],
          ...over,
        }),
      }),
    ),
  );
}

beforeEach(() => {
  seams.environment = { kind: "live" };
  seams.openSite.mockReset();
  seams.openURL.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

describe("a thread's servers on the phone", () => {
  it("offers Open only where the computer would open the server", async () => {
    await render({
      listeners: [
        listener(),
        listener({ listenerId: "b", port: 3000, startSource: "outside" } as never),
        listener({ listenerId: "c", port: 4000, openAvailable: false } as never),
      ],
    });
    expect(find("mobile-thread-server-5173")?.textContent).toContain(SITES_COPY.open);
    expect(find("mobile-thread-server-3000")?.textContent).not.toContain(SITES_COPY.open);
    expect(find("mobile-thread-server-note-3000")?.textContent).toBe(
      SITES_COPY.startedElsewhere("Studio Mac"),
    );
    expect(find("mobile-thread-server-4000")?.textContent).not.toContain(SITES_COPY.open);
    expect(text()).toContain(SITES_COPY.limits);
  });

  it("asks the thread's own computer for the server, and shows its refusal under the row", async () => {
    seams.openSite.mockResolvedValueOnce({ status: "refused", message: "Not this one." });
    await render();
    await press("mobile-thread-server-5173");
    expect(seams.openSite.mock.lastCall?.[0]).toMatchObject({
      host: { hostId: "studio" },
      source: {
        surface: "local-servers",
        threadId: "t1",
        projectId: "p",
        listenerId: listener().listenerId,
      },
    });
    expect(find("mobile-thread-server-note-5173")?.textContent).toBe("Not this one.");
    expect(find("mobile-site")).toBeNull();
  });
});

describe("an open site on the phone", () => {
  it("names the server by its own port and place, and closes for good", async () => {
    const opened = site();
    opens(opened);
    await render();
    await press("mobile-thread-server-5173");
    expect(find("mobile-site-address")?.textContent).toBe("localhost:5173");
    await act(async () => page().onPlace({ path: "/walks?week=2", canGoBack: true }));
    expect(find("mobile-site-address")?.textContent).toBe("localhost:5173/walks?week=2");
    expect(text()).not.toContain("50123");
    await press("mobile-site-close");
    expect(opened.close).toHaveBeenCalledTimes(1);
    expect(find("mobile-site")).toBeNull();
  });

  it("opens the page where it was when it moves between the column and the whole screen", async () => {
    const opened = site();
    opens(opened);
    await render();
    await press("mobile-thread-server-5173");
    await act(async () => page().onPlace({ path: "/walks", canGoBack: false }));
    const before = find("page")?.dataset.entry;
    await press("mobile-site-full-screen");
    expect(find("page")?.dataset.entry).not.toBe(before);
    expect(opened.close).not.toHaveBeenCalled();
  });

  it("asks above the page before anything opens outside it", async () => {
    opens(site());
    await render();
    await press("mobile-thread-server-5173");
    const ask = { kind: "ask", url: "https://example.com/a", address: "example.com" } as const;
    await act(async () => page().onElsewhere(ask));
    expect(text()).toContain(SITES_COPY.outsideAsk("example.com"));
    expect(seams.openURL).not.toHaveBeenCalled();
    await press("mobile-site-stay");
    expect(find("mobile-site-note")).toBeNull();
    await act(async () => page().onElsewhere(ask));
    await press("mobile-site-open-outside");
    expect(seams.openURL).toHaveBeenCalledWith("https://example.com/a");
    // An address that reaches into an app is dropped without a word.
    await act(async () => page().onElsewhere({ kind: "refuse" }));
    expect(find("mobile-site-note")).toBeNull();
  });

  it("closes as soon as Octant leaves the front, and opens again when asked", async () => {
    const opened = site();
    opens(opened);
    await render();
    await press("mobile-thread-server-5173");
    await act(async () => seams.appState?.("inactive"));
    expect(opened.close).not.toHaveBeenCalled();
    await act(async () => seams.appState?.("background"));
    expect(opened.close).toHaveBeenCalledTimes(1);
    expect(find("page")).toBeNull();
    expect(text()).toContain(SITES_COPY.leftOpen);
    opens(site());
    await press("mobile-site-open-again");
    expect(find("page")).not.toBeNull();
  });

  it("closes with its thread, its computer and its panes, and when it opens too late", async () => {
    const first = site();
    opens(first);
    await render();
    await press("mobile-thread-server-5173");
    await render({ threadId: "t2" });
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(find("mobile-site")).toBeNull();

    const late = site();
    let answer: (opening: SiteOpening) => void = () => undefined;
    seams.openSite.mockReturnValueOnce(new Promise((done) => (answer = done)));
    await press("mobile-thread-server-5173");
    await render({ hostId: "laptop", threadId: "t2" });
    const [asked] = seams.openSite.mock.lastCall as [OpenSiteInput];
    expect(asked.signal.aborted).toBe(true);
    await act(async () => answer({ status: "opened", site: late }));
    expect(late.close).toHaveBeenCalledTimes(1);
    expect(find("mobile-site")).toBeNull();

    const last = site();
    opens(last);
    await press("mobile-thread-server-5173");
    act(() => root?.unmount());
    root = undefined;
    expect(last.close).toHaveBeenCalledTimes(1);
  });

  it("says why the computer ended it", async () => {
    const opened = site();
    opens(opened);
    await render();
    await press("mobile-thread-server-5173");
    const [asked] = seams.openSite.mock.lastCall as [OpenSiteInput];
    await act(async () => asked.onEnded("server-stopped"));
    expect(text()).toContain(SITES_COPY.ended("Studio Mac")["server-stopped"]);
    expect(opened.close).toHaveBeenCalledTimes(1);
  });

  it("opens a stand-in in the sample workspace without a computer", async () => {
    seams.environment = { kind: "mock" };
    await render();
    await press("mobile-thread-server-5173");
    expect(seams.openSite).not.toHaveBeenCalled();
    expect(page().sample).toContain("Field notes");
  });
});
