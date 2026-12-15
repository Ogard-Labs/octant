// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { MobileThreadDetail } from "@octant/contracts";
import type { MobileInboxRow } from "@octant/client-runtime";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { ThreadRow } from "./ThreadRow";

vi.mock("react-native", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("react-native-web")),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));
vi.mock("../outbox/OutboxContext", () => ({ useOutbox: () => ({ waitingFor: () => [] }) }));
vi.mock("./MobileThreadsContext", () => ({
  useMobileThreadActions: () => ({
    transportFor: () => undefined,
    hostLabel: () => "Studio Mac",
    projectName: () => "Octant",
    provider: () => undefined,
    refresh: async () => undefined,
    offerUndo: () => undefined,
  }),
}));
vi.mock("./ThreadRowMenu", () => ({
  ThreadRowMenu: (props: { readonly children: (offer: object) => unknown }) =>
    props.children({ onOffer: () => undefined }),
}));
vi.mock("./useThreadRowAction", () => ({ useThreadRowAction: () => ({ run: () => undefined }) }));
const { picture } = vi.hoisted(() => ({ picture: { uri: undefined as string | undefined } }));
vi.mock("./projectIcons", () => ({ useProjectIcon: () => picture.uri }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });

const row = (fields: Partial<MobileInboxRow>): MobileInboxRow => ({
  hostId: "11111111-1111-4111-8111-111111111111",
  mode: "code",
  threadId: "t",
  title: "Speed up the sync worker",
  status: "active",
  freshness: new Date(Date.now() - 11 * 60_000).toISOString(),
  ...fields,
});

let mounted: { readonly root: ReturnType<typeof createRoot>; readonly host: HTMLElement } | null =
  null;
async function draw(
  shown: MobileInboxRow,
  inset = false,
  hidden: ReadonlyArray<MobileThreadDetail> = [],
): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted = { root, host };
  await act(async () => {
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(ThreadRow, {
          row: shown,
          inset,
          hidden,
          last: true,
          onOpen: () => undefined,
        }),
      ),
    );
  });
  return host;
}
afterEach(async () => {
  const held = mounted;
  mounted = null;
  if (held === null) return;
  await act(async () => held.root.unmount());
  held.host.remove();
});

const byId = (host: HTMLElement, id: string) => host.querySelector(`[data-testid="${id}"]`);

it("shows a thread in play with its state, where it runs, its branch and its age", async () => {
  const host = await draw(row({ live: "needs-input", branch: "feature/sync-worker" }));
  expect(byId(host, "mobile-thread-row-state-code-t")?.textContent).toBe("Needs you");
  expect(byId(host, "mobile-thread-row-branch-code-t")?.textContent).toBe("feature/sync-worker");
  expect(host.textContent).toContain("Studio Mac · Code");
  expect(host.textContent).toContain("11m");
  expect(byId(host, "mobile-home-thread-row-code-t")?.getAttribute("aria-label")).toBe(
    "Speed up the sync worker, Needs you, Octant, Studio Mac · Code, Branch feature/sync-worker",
  );
});

it("shows a quiet thread's age in the same column, with no state beside its place", async () => {
  const host = await draw(row({}));
  expect(byId(host, "mobile-thread-row-state-code-t")).toBeNull();
  expect(host.textContent).toContain("Studio Mac · Code");
  expect(host.textContent).toContain("11m");
});

it("keeps the Project visible in the sidebar while the thread is working", async () => {
  const host = await draw(row({ live: "working" }), true);
  expect(host.textContent).toContain("OC");
  expect(byId(host, "mobile-thread-row-state-code-t")?.textContent).toBe("Working");
  expect(host.textContent).toContain("Studio Mac · Code");
  expect(host.querySelector('[role="progressbar"]')).not.toBeNull();
  expect(byId(host, "mobile-home-thread-row-code-t")?.getAttribute("aria-label")).toContain(
    "Octant, Studio Mac · Code",
  );
});

it("shows a settled thread as one line: its title and how long ago it settled", async () => {
  const host = await draw(
    row({
      branch: "feature/sync-worker",
      completedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    }),
  );
  expect(byId(host, "mobile-thread-row-title-code-t")?.textContent).toBe(
    "Speed up the sync worker",
  );
  expect(host.textContent).toContain("2d");
  expect(host.textContent).not.toContain("Studio Mac");
  expect(byId(host, "mobile-thread-row-branch-code-t")).toBeNull();
  // What the line leaves out is still spoken.
  expect(byId(host, "mobile-home-thread-row-code-t")?.getAttribute("aria-label")).toContain(
    "Settled 2d ago, Octant, Studio Mac · Code",
  );
});

it("draws the Project's own icon in place of its letters, where it has one", async () => {
  const lettered = await draw(row({}));
  expect(lettered.textContent).toContain("OC");
  expect(byId(lettered, "mobile-thread-row-project-icon-code-t")).toBeNull();
  await act(async () => mounted?.root.unmount());
  mounted?.host.remove();
  mounted = null;

  picture.uri = "data:image/png;base64,iVBORw0KGgo=";
  try {
    const pictured = await draw(row({}));
    expect(byId(pictured, "mobile-thread-row-project-icon-code-t")).not.toBeNull();
    expect(pictured.textContent).not.toContain("OC");
    // The picture adds nothing a screen reader needs: the row still names the Project.
    expect(byId(pictured, "mobile-home-thread-row-code-t")?.getAttribute("aria-label")).toContain(
      "Octant",
    );
  } finally {
    picture.uri = undefined;
  }
});

it("keeps the title and request visible when only the mode is chosen for the row", async () => {
  const host = await draw(row({ live: "needs-input", branch: "feature/private" }), true, [
    "project",
    "computer",
    "age",
    "branch",
  ]);
  expect(host.textContent).toBe("Speed up the sync workerNeeds you· Code");
  expect(byId(host, "mobile-home-thread-row-code-t")?.getAttribute("aria-label")).toBe(
    "Speed up the sync worker, Needs you, Code",
  );
});

it("keeps the running status without announcing a hidden timestamp", async () => {
  const host = await draw(row({ live: "working" }), false, ["age"]);
  expect(host.textContent).not.toContain("11m");
  expect(byId(host, "mobile-home-thread-row-code-t")?.getAttribute("aria-label")).toBe(
    "Speed up the sync worker, Working, Octant, Studio Mac · Code",
  );
});
