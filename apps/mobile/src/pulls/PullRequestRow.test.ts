// @vitest-environment jsdom
import { decodeCodeProjectPullRequestRow } from "@octant/contracts";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { PullRequestRow } from "./PullRequestRow";
import { pullRequestChecks, type MobilePullRequest } from "./pullRequestPresentation";

const phone = vi.hoisted(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 }));
vi.mock("react-native", async () => ({
  ...(await vi.importActual<typeof import("react-native")>("react-native-web")),
  useWindowDimensions: () => phone,
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("./PullRequestChecksDonut", () => ({
  PullRequestChecksDonut: () => createElement("i", { "data-testid": "meter" }),
}));
vi.mock("../inbox/ThreadRowSwipe", () => ({
  ThreadRowSwipe: (props: { readonly children: unknown }) => props.children,
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: true });

const host = document.createElement("div");
document.body.append(host);
const root = createRoot(host);
afterEach(() => {
  phone.fontScale = 1;
  act(() => root.render(null));
});

const title = "Speed up the sync worker";
const pullRequest = {
  row: decodeCodeProjectPullRequestRow({
    projectId: "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b",
    projectName: "octant",
    repositoryOwner: "octant",
    repositoryName: "octant",
    number: 815,
    title,
    draft: false,
    state: "open",
    mergeability: "unknown",
    author: "someone",
    baseBranch: "main",
    headBranch: "feature/sync-worker",
    updatedAt: "2026-12-01T10:00:00Z",
    checks: "failing",
    review: "none",
    linkedThreads: [],
  }),
} as MobilePullRequest;

const render = (shown: MobilePullRequest = pullRequest, inset = false) =>
  act(async () =>
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(PullRequestRow, {
          pullRequest: shown,
          hostLabel: "Studio Mac",
          last: true,
          inset,
          onOpen: () => undefined,
        }),
      ),
    ),
  );
const said = (words: string) => host.textContent?.split(words).length ?? 0;

it.each([1, 2])(
  "gives the title a line of its own at %ix text, with how it stands under it",
  async (scale) => {
    phone.fontScale = scale;
    await render();
    const body = [...host.querySelectorAll("div")].findLast(
      (node) => node.textContent === title,
    )?.parentElement;
    expect(body?.firstElementChild?.textContent).toBe(title);
    expect(body?.lastElementChild?.textContent).toBe("Checks fail");
    expect(said("Checks fail")).toBe(2);
  },
);

it("lets the count of its checks say that they fail", async () => {
  const counted = {
    ...pullRequest,
    row: { ...pullRequest.row, checkCounts: { passed: 11, total: 12 } },
  } as MobilePullRequest;
  await render(counted);
  expect(host.textContent).toContain(pullRequestChecks(counted.row).label);
  expect(host.textContent).not.toContain("Checks fail");
});

it("still says what stops it beside the count of its checks", async () => {
  await render({
    ...pullRequest,
    row: {
      ...pullRequest.row,
      checks: "passing",
      checkCounts: { passed: 12, total: 12 },
      review: "changes-requested",
    },
  } as MobilePullRequest);
  expect(host.textContent).toContain("Changes requested");
});

it("keeps the checks in words in the sidebar, without the meter that takes their line", async () => {
  const counted = {
    ...pullRequest,
    row: { ...pullRequest.row, checkCounts: { passed: 4, total: 6 } },
  } as MobilePullRequest;
  await render(counted);
  expect(host.querySelector('[data-testid="meter"]')).not.toBeNull();
  await render(counted, true);
  expect(host.querySelector('[data-testid="meter"]')).toBeNull();
  expect(host.textContent).toContain("4 of 6 passed");
});
