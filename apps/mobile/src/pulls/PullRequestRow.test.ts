// @vitest-environment jsdom
import { decodeCodeProjectPullRequestRow } from "@octant/contracts";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { PullRequestRow } from "./PullRequestRow";
import type { MobilePullRequest } from "./pullRequestPresentation";

const phone = vi.hoisted(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 }));
vi.mock("react-native", async () => ({
  ...(await vi.importActual<typeof import("react-native")>("react-native-web")),
  useWindowDimensions: () => phone,
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("./PullRequestChecksDonut", () => ({ PullRequestChecksDonut: () => null }));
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

const line = async () => {
  await act(async () =>
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(PullRequestRow, {
          pullRequest,
          hostLabel: "Studio Mac",
          last: true,
          onOpen: () => undefined,
        }),
      ),
    ),
  );
  const words = [...host.querySelectorAll("div")].findLast((node) => node.textContent === title);
  return words?.parentElement?.textContent;
};

it("gives the title the row's width at large text, with its chips below", async () => {
  expect(await line()).toBe(`${title}Checks fail`);
  phone.fontScale = 2;
  expect(await line()).toBe(title);
  expect(host.textContent).toContain("Checks fail");
});
