// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ThemeProvider, useTheme } from "../../design-system/theme";
import { CloneRepositoriesScreen } from "./CloneRepositoriesScreen";

const laptop = { hostId: "laptop", label: "Travel MacBook", credentialGeneration: 1 };
const studio = { hostId: "studio", label: "Studio Mac", credentialGeneration: 1 };
const session = {
  environment: { kind: "live" },
  hosts: [studio, laptop],
  health: [studio, laptop].map(({ hostId }) => ({ hostId, kind: "ready" })),
  placementHostId: "studio",
  transportForHost: (hostId: string) => [studio, laptop].find((host) => host.hostId === hostId),
};
const refresh = vi.fn();
let canWrite = true;
const profiles = vi.fn(async (_host: unknown) => ({
  status: "ready",
  value: { status: "ready", profiles: [] },
}));
const list = vi.fn();
const catalogue = vi.fn();
vi.mock("../session/MobileSessionContext", () => ({ useMobileSession: () => session }));
vi.mock("../inbox/MobileThreadsContext", () => ({
  useMobileThreadActions: () => ({
    refresh,
    lastStanding: () => ({ actsAsHostPerson: true, accessLevel: canWrite ? "full" : "read-only" }),
  }),
}));
vi.mock("@octant/client-runtime/mobile-github-clone-client", () => ({
  listMobileGithubProfiles: (host: unknown) => profiles(host),
  listMobileGithubCloneOperations: (host: unknown) => list(host),
  readMobileGithubCatalogue: (_host: unknown, asked: unknown) => catalogue(asked),
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("./HostFolderBrowser", () => ({ HostFolderBrowserSheet: () => null }));
vi.mock("../runtime/mobileId", () => ({ mobileId: () => "id" }));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../navigation/ScreenBody", () => ({
  ScreenBody: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../navigation/pageScroll", () => ({
  PageScroll: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../navigation/ScreenHeader", () => ({
  ScreenHeader: ({ subtitle }: { subtitle: string }) => subtitle,
}));

it("opens the completed Code project on the chosen computer, never a disk-only clone or another pairing", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const container = document.createElement("div");
  const root = createRoot(container);
  const onOpenProject = vi.fn();
  const render = () =>
    act(async () =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(CloneRepositoriesScreen, {
            initialHostId: "laptop",
            onOpenProject,
            onDone: vi.fn(),
          }),
        }),
      ),
    );
  const batch = (completed: boolean) => ({
    status: "ready",
    value: {
      operations: ["with-project", "disk-only"].map((name) => ({
        operation: {
          requestId: name,
          state: completed ? "completed" : "queued",
          mode: "clone",
          version: completed ? 2 : 1,
          repository: { owner: "lab", name },
          destination: { destinationPath: `/selected/folder/${name}` },
          ...(completed && name === "with-project" ? { projectId: "destination" } : {}),
        },
      })),
    },
  });
  const button = (name: string) =>
    container.querySelector<HTMLElement>(`[data-testid="mobile-clone-start-${name}"]`);
  try {
    list
      .mockResolvedValueOnce(batch(false))
      .mockResolvedValueOnce(batch(true))
      .mockResolvedValue({ status: "ready", value: { operations: [] } });
    await render();
    expect(profiles).toHaveBeenCalledWith(laptop);
    expect(button("with-project")).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(900));
    expect(container.textContent).toContain("Travel MacBook");
    expect(container.textContent).toContain("/selected/folder/with-project");
    expect(button("disk-only")).toBeNull();
    canWrite = false;
    await render();
    expect(button("with-project")).toBeNull();
    canWrite = true;
    session.health = [{ hostId: "laptop", kind: "stale" }];
    await render();
    expect(button("with-project")).toBeNull();
    session.health = [{ hostId: "laptop", kind: "ready" }];
    await render();
    await act(async () => button("with-project")?.click());
    expect(onOpenProject).toHaveBeenCalledWith({ hostId: "laptop", projectId: "destination" });
    expect(refresh).toHaveBeenCalledOnce();
    session.hosts = [studio, { ...laptop, credentialGeneration: 2 }];
    await render();
    expect(button("with-project")).toBeNull();
    expect(container.textContent).not.toContain("/selected/folder/");
    session.hosts = [studio];
    await render();
    expect(profiles).not.toHaveBeenCalledWith(studio);
    expect(container.textContent).toContain("Choose another computer");
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("stands a button that cannot be pressed yet on the page's own colour", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const at = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const write = (field: Element | null | undefined, text: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, text);
      field?.dispatchEvent(new Event("input", { bubbles: true }));
    });
  session.hosts = [studio];
  session.health = [{ hostId: "studio", kind: "ready" }];
  list.mockResolvedValue({ status: "ready", value: { operations: [] } });
  profiles.mockResolvedValue({
    status: "ready",
    value: {
      status: "ready",
      profiles: [{ host: "github.com", login: "lab", state: "ready" }] as never,
    },
  });
  catalogue.mockImplementation(async (asked: { readonly kind: string }) => ({
    status: "ready",
    value:
      asked.kind === "repository"
        ? { kind: "repository", row: { nodeId: "site", owner: "lab", name: "site" } }
        : { kind: "repositories", page: { rows: [], hasNextPage: false } },
  }));
  let canvas = "";
  const Page = () => {
    canvas = useTheme().colors.canvas;
    return createElement(CloneRepositoriesScreen, {
      initialHostId: "studio",
      onOpenProject: vi.fn(),
      onDone: vi.fn(),
    });
  };
  await act(async () =>
    root.render(
      createElement(ThemeProvider, { preference: "light", children: createElement(Page) }),
    ),
  );
  await write(at("mobile-clone-search"), "lab/site");
  await act(async () => at("mobile-clone-add-link")?.click());
  await act(async () => at("mobile-clone-configure-button")?.click());
  await write(container.querySelector('[aria-label="Subfolder name for lab/site"]'), "a/b");
  const button = at("mobile-clone-review-button");
  expect(button?.getAttribute("aria-disabled")).toBe("true");
  expect(Number(getComputedStyle(button as Element).opacity)).toBeLessThan(1);
  const paper = document.createElement("i");
  paper.style.backgroundColor = canvas;
  expect(getComputedStyle(button?.parentElement as Element).backgroundColor).toBe(
    paper.style.backgroundColor,
  );
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
