// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadMobileCheckoutThread } from "@octant/client-runtime";
import type { ThreadWithCheckout } from "@octant/contracts";
import { ThemeProvider } from "../../design-system/theme";
import { createMobileMockScenario } from "../dev/mobileMockScenario";
import { CodeGitActions, codeGitOffers, type CodeGitStanding } from "./CodeGitActions";
import { CODE_GIT_COPY as COPY } from "./codeGitCopy";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@legendapp/list/react-native", () => ({ LegendList: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: { visible: boolean; children: unknown }) =>
    props.visible ? props.children : null,
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
Element.prototype.scrollTo ??= () => undefined;

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

/** The rows over the sample computer's Full access thread, whose checkout has four changes. */
async function render(standing: Partial<CodeGitStanding> = {}, refuse?: string) {
  const { transport, thread } = await sample();
  let revision = "a".repeat(40);
  const sent: Array<Record<string, unknown>> = [];
  const done = vi.fn();
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root?.render(
      createElement(ThemeProvider, {
        preference: "light",
        surfaceStyle: "flat",
        children: createElement(CodeGitActions, {
          place: "environment",
          thread,
          standing: { watchingOnly: false, actsAsHostPerson: true, onServer: false, ...standing },
          onDone: done,
          transport: {
            ...transport,
            authenticatedFetch: async (request) => {
              const body =
                request.path === "/api/code/commands" && typeof request.body === "string"
                  ? (JSON.parse(request.body) as Record<string, unknown>)
                  : undefined;
              if (body !== undefined) sent.push(body);
              if (body?.kind === "observe-git") {
                const observed = (await (await transport.authenticatedFetch(request)).json()) as {
                  head: { oid: string };
                };
                observed.head.oid = revision;
                return Response.json(observed);
              }
              if (body?.kind === "create-pull-request" && body.kind === refuse)
                return new Response("", { status: 502 });
              if (body !== undefined && body.kind === refuse)
                return Response.json({
                  kind: "git-mutation-state",
                  operationId: body.operationId,
                  gitOperationId: body.gitOperationId,
                  mutation: "commit",
                  state: "rejected",
                  reason: "identity-missing",
                });
              return transport.authenticatedFetch(request);
            },
          },
        }),
      }),
    ),
  );
  await settle();
  const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const press = async (id: string) => {
    const target = find(id);
    if (target === null) throw new Error(`no ${id}: ${container.textContent ?? ""}`);
    await act(async () => target.click());
    await settle();
  };
  const type = async (id: string, text: string) => {
    const field = find(id) as HTMLInputElement | HTMLTextAreaElement | null;
    if (field === null) throw new Error(`no ${id}`);
    const prototype =
      field instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const kinds = () => sent.map(({ kind }) => kind).filter((kind) => kind !== "observe-git");
  return {
    container,
    done,
    find,
    kinds,
    press,
    sent,
    type,
    advance: () => {
      revision = "b".repeat(40);
    },
  };
}

async function sample() {
  const transport = createMobileMockScenario("full").transports[0];
  if (transport === undefined) throw new Error("no sample computer");
  const thread = await loadMobileCheckoutThread(transport, "60000000-0000-4000-8000-000000000002");
  expect(thread.executionPolicy).toBe("full-access");
  return { transport, thread };
}

describe("what the phone offers on a checkout thread's checkout", () => {
  const offers = (
    policy: ThreadWithCheckout["executionPolicy"],
    standing: Partial<CodeGitStanding>,
  ) =>
    codeGitOffers(
      { executionPolicy: policy },
      { watchingOnly: false, actsAsHostPerson: true, onServer: false, ...standing },
    );
  const nothing = { commits: false, movesBranch: false, suggests: false };

  it("moves the branch only for the computer's own person, and never on a server", () => {
    expect(offers("full-access", {})).toEqual({
      commits: true,
      movesBranch: true,
      suggests: true,
    });
    expect(offers("full-access", { actsAsHostPerson: false }).movesBranch).toBe(false);
    expect(offers("full-access", { onServer: true })).toEqual({
      commits: true,
      movesBranch: false,
      suggests: false,
    });
  });

  it("offers nothing to a watching device, on a Plan thread, or where it cannot confirm", () => {
    expect(offers("full-access", { watchingOnly: true })).toEqual(nothing);
    expect(offers("plan", {})).toEqual(nothing);
    expect(offers("approval-gated", {})).toEqual(nothing);
    expect(offers("approval-gated", { confirmOperation: async () => "x" }).commits).toBe(true);
  });
});

describe("committing on the phone", () => {
  it("commits the ticked files on a new branch, then pushes it and offers a pull request", async () => {
    const view = await render();
    expect(view.find("mobile-code-git-commit")?.textContent).toContain("4 files");
    await view.press("mobile-code-git-commit");
    expect(view.container.textContent).toContain(COPY.included(4));
    expect(view.find("mobile-commit-submit")?.getAttribute("aria-disabled")).toBe("true");

    await view.press("mobile-commit-file-3");
    await view.type("mobile-commit-message", "Open on Environment");
    await view.press("mobile-commit-new-branch");
    expect(view.container.textContent).toContain(COPY.needsBranch);
    await view.type("mobile-commit-branch-name", "feature/environment first");
    expect(view.container.textContent).toContain(COPY.newBranchInvalid);
    await view.type("mobile-commit-branch-name", "feature/environment-first");
    expect(view.container.textContent).toContain("acme/octant");
    expect(view.container.textContent).toContain("aaaaaaa");
    expect(view.container.textContent).toContain("→ feature/environment-first");
    expect(view.find("mobile-commit-submit")?.textContent).toBe("Commit 3 files");
    await view.press("mobile-commit-submit");

    expect(view.kinds()).toEqual(["create-git-branch", "stage-git", "commit-git"]);
    expect(view.sent.find(({ kind }) => kind === "commit-git")).toMatchObject({
      message: "Open on Environment",
      stagedSummary: [{ index: "M" }, { index: "M" }, { index: "M" }],
    });
    expect(view.container.textContent).toContain(COPY.committed(3, "feature/environment-first"));
    expect(view.container.textContent).toContain(COPY.leftOver(1));
    // The place under the sheet is read again only once the sheet is gone.
    expect(view.done).not.toHaveBeenCalled();

    await view.press("mobile-commit-push");
    expect(view.sent.at(-1)).toMatchObject({
      kind: "push-git",
      remoteRef: "refs/heads/feature/environment-first",
    });
    expect(view.container.textContent).toContain(
      COPY.pushed("feature/environment-first", "origin"),
    );
    await view.press("mobile-commit-create-pr");
    expect(view.find("mobile-create-pr-target")?.textContent).toContain(
      "feature/environment-first",
    );
    expect(view.container.textContent).toContain("Local revision aaaaaaa won’t be pushed.");
    await view.type("mobile-create-pr-title", "Keep this PR");
    await view.type("mobile-create-pr-body", "And this description");
    view.advance();
    const sentBefore = view.kinds();
    await view.press("mobile-create-pr-submit");
    expect(view.kinds()).toEqual(sentBefore);
    expect(view.find("mobile-create-pr-error")?.textContent).toContain("checkout changed");
    expect(view.find("mobile-create-pr-target")?.textContent).toContain("bbbbbbb");
    expect((view.find("mobile-create-pr-title") as HTMLInputElement).value).toBe("Keep this PR");
    expect((view.find("mobile-create-pr-body") as HTMLTextAreaElement).value).toBe(
      "And this description",
    );
  });

  it("shows which step finished and retries only creation if its answer was lost", async () => {
    const view = await render({}, "create-pull-request");
    await view.press("mobile-code-git-commit");
    await view.type("mobile-commit-message", "Keep this change");
    await view.press("mobile-commit-new-branch");
    await view.type("mobile-commit-branch-name", "feature/keep");
    await view.press("mobile-commit-submit");
    await view.press("mobile-commit-create-pr");
    await view.type("mobile-create-pr-title", "Keep the title");
    await view.press("mobile-create-pr-submit");
    const error = view.find("mobile-create-pr-error")?.textContent;
    expect(error).toContain(COPY.pushed("feature/keep", "origin"));
    expect(error).toContain("did not confirm pull request creation");
    expect((view.find("mobile-create-pr-title") as HTMLInputElement).value).toBe("Keep the title");
    await view.press("mobile-create-pr-submit");
    expect(view.kinds().slice(-3)).toEqual([
      "push-git",
      "create-pull-request",
      "create-pull-request",
    ]);
  });

  it("keeps the message and ticks when the commit is refused after the branch was made", async () => {
    const view = await render({}, "commit-git");
    await view.press("mobile-code-git-commit");
    await view.press("mobile-commit-file-0");
    await view.type("mobile-commit-message", "Keep these words");
    await view.press("mobile-commit-new-branch");
    await view.type("mobile-commit-branch-name", "feature/kept");
    await view.press("mobile-commit-submit");

    const notice = view.find("mobile-commit-notice")?.textContent ?? "";
    expect(notice).toContain("Commit needs an identity");
    expect(notice).toContain(COPY.branchMade("feature/kept"));
    expect((view.find("mobile-commit-message") as HTMLTextAreaElement).value).toBe(
      "Keep these words",
    );
    expect(view.container.textContent).toContain(COPY.onBranch("feature/kept"));
    expect(view.container.textContent).toContain(COPY.included(3));
    // The next try commits on the branch that is there now.
    expect(view.find("mobile-commit-branch-name")).toBeNull();
  });

  it("puts a suggested message in the field and commits nothing", async () => {
    const view = await render();
    await view.press("mobile-code-git-commit");
    await view.press("mobile-commit-suggest");
    expect((view.find("mobile-commit-message") as HTMLTextAreaElement).value).toContain(
      "Open the thread panes on Environment",
    );
    expect(view.kinds()).toEqual(["stage-git", "draft-git-text"]);
  });
});

describe("switching branch on the phone", () => {
  it("shows the changes in the way before anything is sent, and stashes only on that choice", async () => {
    const view = await render();
    await view.press("mobile-code-git-switch");
    await view.type("mobile-switch-search", "widgets");
    expect(view.find("mobile-switch-branch-fix/settings-spacing")).toBeNull();
    await view.press("mobile-switch-branch-feature/home-widgets");
    await view.press("mobile-switch-submit");
    expect(view.container.textContent).toContain(COPY.dirtyBody);
    expect(view.find("mobile-switch-dirty")?.textContent).toContain("aaaaaaa");
    expect(view.find("mobile-switch-dirty")?.textContent).toContain("→ feature/home-widgets");
    expect(view.container.textContent).toContain("docs/notes/mobile-panes.md");
    expect(view.kinds()).toEqual(["list-code-worktree-refs"]);
    await view.press("mobile-switch-stash");
    expect(view.sent.at(-1)).toMatchObject({ kind: "switch-git-branch", dirty: "stash" });
    expect(view.done).toHaveBeenCalledWith(COPY.switched("feature/home-widgets"));
  });

  it("goes to the commit form instead when the person asks for it", async () => {
    const view = await render();
    await view.press("mobile-code-git-switch");
    await view.press("mobile-switch-branch-feature/home-widgets");
    await view.press("mobile-switch-submit");
    await view.press("mobile-switch-commit-first");
    expect(view.find("mobile-commit-message")).not.toBeNull();
  });

  it("offers no switch to a device that is not the computer's own person", async () => {
    const view = await render({ actsAsHostPerson: false });
    expect(view.find("mobile-code-git-switch")).toBeNull();
    await view.press("mobile-code-git-commit");
    expect(view.find("mobile-commit-new-branch")).toBeNull();
  });
});
