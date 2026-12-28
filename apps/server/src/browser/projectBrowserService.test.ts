import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  decodeProject,
  decodeProjectId,
  decodeWindowId,
  type BrowserContextId,
  type BrowserContextPolicy,
  type BrowserThreadId,
  type Project,
  type ProjectBrowserResult,
  type WindowId,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { BrowserAutomationService } from "./browserAutomationService";
import type { BrowserRuntimeAction, BrowserRuntimePort } from "./browserRuntimePort";
import { ProjectBrowserService, projectBrowserSubjectId } from "./projectBrowserService";

const now = "2026-09-25T10:00:00.000Z";
const ids = {
  actor: "a0000000-0000-4000-8000-000000000001",
  project: "a0000000-0000-4000-8000-000000000002",
  chat: "a0000000-0000-4000-8000-000000000003",
  revision: "a0000000-0000-4000-8000-000000000004",
  relinked: "a0000000-0000-4000-8000-000000000005",
  window: "a0000000-0000-4000-8000-000000000006",
  otherWindow: "a0000000-0000-4000-8000-000000000007",
} as const;
const projectId = decodeProjectId(ids.project);
const windowId = decodeWindowId(ids.window);
const otherWindowId = decodeWindowId(ids.otherWindow);

function project(
  overrides: {
    readonly id?: string;
    readonly type?: ThreadRoute;
    readonly lifecycle?: "active" | "archived";
    readonly revisionId?: string;
  } = {},
): Project {
  const type = overrides.type ?? "work";
  const actor = { kind: "local-user", actorId: ids.actor } as const;
  return decodeProject({
    id: overrides.id ?? ids.project,
    name: "Research",
    lifecycle: overrides.lifecycle ?? "active",
    pinned: false,
    rank: "1/1",
    version: 1,
    createdAt: now,
    updatedAt: now,
    type,
    ...(type === "chat"
      ? {}
      : {
          binding: { canonicalRoot: "/Users/person/research" },
          bindingHistory: [
            {
              revisionId: overrides.revisionId ?? ids.revision,
              revision: 1,
              currentBinding: { canonicalRoot: "/Users/person/research" },
              actor,
              changedAt: now,
            },
          ],
        }),
    ...(type === "code" ? { codeAccessPersistence: "current-session" } : {}),
  });
}

/** A browser runtime stand-in that records every page it was asked to open. */
class FakeRuntime {
  readonly created: Array<{
    readonly contextId: BrowserContextId;
    readonly policy: BrowserContextPolicy;
    readonly owner: { readonly windowId: WindowId; readonly threadId: BrowserThreadId };
  }> = [];
  readonly actions: Array<{
    readonly contextId: BrowserContextId;
    readonly action: BrowserRuntimeAction;
  }> = [];
  readonly closed: BrowserContextId[] = [];
  peeks = 0;
  presentation: "native-live" | "headless" = "headless";
  native = true;

  readonly available = async () => true;
  readonly nativeAvailable = async () => this.native;
  readonly createContext: BrowserRuntimePort["createContext"] = async (
    contextId,
    policy,
    _signal,
    owner,
  ) => {
    this.created.push({ contextId, policy, owner });
    return this.presentation;
  };
  readonly act: BrowserRuntimePort["act"] = async (contextId, action) => {
    this.actions.push({ contextId, action });
    return { url: action.target ?? "", title: "Page" };
  };
  readonly peek: NonNullable<BrowserRuntimePort["peek"]> = async () => {
    this.peeks += 1;
    return {
      url: "https://example.com/later",
      title: "Later",
      screenshotDataUrl: "data:image/png;base64,AAAA",
    };
  };
  readonly closeContext: BrowserRuntimePort["closeContext"] = async (contextId) => {
    this.closed.push(contextId);
  };
}

function harness(
  options: {
    readonly projects?: Map<string, Project>;
    readonly access?: (window: string, project: string, mode: string) => boolean;
    readonly modesOn?: () => ReadonlyArray<string>;
  } = {},
) {
  const projects = options.projects ?? new Map([[ids.project, project()]]);
  const runtime = new FakeRuntime();
  let clock = Date.parse(now);
  let sequence = 0;
  const service = new ProjectBrowserService({
    runtime,
    readProject: (id) => projects.get(String(id)),
    canAccessProject: (window, id, mode) =>
      options.access?.(String(window), String(id), mode) ??
      (String(window) === ids.window && String(id) === ids.project),
    isModeEnabled: (mode) => (options.modesOn?.() ?? ["chat", "work", "code"]).includes(mode),
    uuid: () => `b0000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`,
    now: () => clock,
    schedule: () => () => undefined,
  });
  return {
    service,
    runtime,
    projects,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

function refusal(result: ProjectBrowserResult) {
  return result.kind === "project-browser-refused" ? result.reason : undefined;
}

const open = (url = "https://example.com/start") => ({ kind: "open", projectId, url }) as const;

describe("Project browsers", () => {
  it("checks live native Project ownership without observing the page and refuses a delayed session expiry", async () => {
    const { service, runtime, advance } = harness();
    runtime.presentation = "native-live";
    const opened = await service.execute(windowId, "local-window", open());
    if (opened.kind !== "project-browser" || opened.browser.context === undefined)
      throw new Error("Expected fixture Project page");
    const contextId = opened.browser.context.contextId;
    const subject = opened.browser.subjectId;
    const peeks = runtime.peeks;
    expect(service.ownsHumanPresentation(windowId, contextId, subject)).toBe(true);
    expect(service.ownsHumanPresentation(otherWindowId, contextId, subject)).toBe(false);
    advance(600_000);
    expect(service.ownsHumanPresentation(windowId, contextId, subject)).toBe(false);
    expect(runtime.peeks).toBe(peeks);
  });

  it("does not authorize human native presentation for a headless Project page", async () => {
    const { service } = harness();
    const opened = await service.execute(windowId, "local-window", open());
    if (opened.kind !== "project-browser" || opened.browser.context === undefined)
      throw new Error("Expected fixture Project page");
    expect(
      service.ownsHumanPresentation(
        windowId,
        opened.browser.context.contextId,
        opened.browser.subjectId,
      ),
    ).toBe(false);
  });

  it("opens the person's page in an isolated context owned by the Project, never by a thread", async () => {
    const { service, runtime } = harness();

    const result = await service.execute(windowId, "local-window", open());

    const subjectId = projectBrowserSubjectId(projectId);
    expect(String(subjectId)).not.toBe(ids.project);
    expect(result).toMatchObject({
      kind: "project-browser",
      browser: { projectId: ids.project, mode: "work", subjectId, context: { state: "active" } },
    });
    expect(runtime.created).toEqual([
      expect.objectContaining({
        owner: { windowId, threadId: subjectId },
        policy: expect.objectContaining({
          profileMode: "isolated",
          allowedOrigins: ["https://example.com"],
          credentialFieldProtection: true,
        }),
      }),
    ]);
    expect(runtime.actions).toEqual([
      expect.objectContaining({
        action: {
          kind: "navigate",
          target: "https://example.com/start",
          include: ["screenshot"],
        },
      }),
    ]);
  });

  it("refuses a paired device outright and opens nothing", async () => {
    const { service, runtime } = harness();

    expect(refusal(await service.execute(windowId, "remote-device", open()))).toBe("unauthorized");
    expect(runtime.created).toEqual([]);
  });

  it("gives a memory Project no browser and refuses a window that does not hold the Project", async () => {
    const projects = new Map([
      [ids.project, project()],
      [ids.chat, project({ id: ids.chat, type: "chat" })],
    ]);
    const { service, runtime } = harness({ projects, access: () => true });
    const chat = await service.execute(windowId, "local-window", {
      kind: "open",
      projectId: decodeProjectId(ids.chat),
      url: "https://example.com",
    });
    expect(refusal(chat)).toBe("unavailable");

    const guarded = harness();
    expect(refusal(await guarded.service.execute(otherWindowId, "local-window", open()))).toBe(
      "unauthorized",
    );
    expect(runtime.created).toEqual([]);
    expect(guarded.runtime.created).toEqual([]);
  });

  it("opens only web addresses", async () => {
    const { service, runtime } = harness();

    const result = await service.execute(windowId, "local-window", open("file:///etc/passwd"));

    expect(refusal(result)).toBe("invalid");
    expect(runtime.created).toEqual([]);
  });

  it("keeps one page per site and starts a fresh isolated context for another site", async () => {
    const { service, runtime } = harness();
    await service.execute(windowId, "local-window", open("https://example.com/a"));
    await service.execute(windowId, "local-window", open("https://example.com/b"));
    expect(runtime.created).toHaveLength(1);

    await service.execute(windowId, "local-window", open("https://other.example/"));

    expect(runtime.created).toHaveLength(2);
    expect(runtime.closed).toEqual([runtime.created[0]?.contextId]);
    expect(runtime.created[1]?.policy.allowedOrigins).toEqual(["https://other.example"]);
  });

  it("pictures a headless page no more often than the interval, and a native page not at all", async () => {
    const { service, runtime, advance } = harness();
    await service.execute(windowId, "local-window", open());
    advance(2_000);

    const first = await service.execute(windowId, "local-window", { kind: "current", projectId });
    await service.execute(windowId, "local-window", { kind: "current", projectId });

    expect(runtime.peeks).toBe(1);
    expect(first).toMatchObject({ browser: { page: { title: "Later" } } });

    const native = harness();
    native.runtime.presentation = "native-live";
    await native.service.execute(windowId, "local-window", open());
    native.advance(2_000);
    await native.service.execute(windowId, "local-window", { kind: "current", projectId });
    expect(native.runtime.peeks).toBe(0);
  });

  it("closes the page when its Project is archived or relinked, and keeps it otherwise", async () => {
    const { service, runtime, projects } = harness();
    await service.execute(windowId, "local-window", open());

    await service.settle();
    expect(runtime.closed).toEqual([]);

    projects.set(ids.project, project({ revisionId: ids.relinked }));
    await service.settle();
    expect(runtime.closed).toHaveLength(1);

    await service.execute(windowId, "local-window", open());
    projects.set(ids.project, project({ revisionId: ids.relinked, lifecycle: "archived" }));
    const current = await service.execute(windowId, "local-window", { kind: "current", projectId });
    expect(refusal(current)).toBe("authority-revoked");
    expect(runtime.closed).toHaveLength(2);
  });

  it("closes the page when Work is turned off, even though the window kept its Work context", async () => {
    let modes: ReadonlyArray<string> = ["chat", "work", "code"];
    const { service, runtime } = harness({ modesOn: () => modes });
    await service.execute(windowId, "local-window", open());

    modes = ["chat", "code"];
    await service.settle();

    expect(runtime.closed).toHaveLength(1);
    const again = await service.execute(windowId, "local-window", open());
    expect(refusal(again)).toBe("authority-revoked");
    expect(runtime.created).toHaveLength(1);
  });

  it("closes the page when its window moves to another Project", async () => {
    let bound: string = ids.project;
    const { service, runtime } = harness({
      access: (window, id) => window === ids.window && id === bound,
    });
    await service.execute(windowId, "local-window", open());

    bound = ids.chat;
    await service.settle();

    expect(runtime.closed).toHaveLength(1);
  });

  it("closes a window's pages when the window's authority ends", async () => {
    const { service, runtime } = harness();
    await service.execute(windowId, "local-window", open());

    await service.revokeWindow(windowId);

    expect(runtime.closed).toHaveLength(1);
    const current = await service.execute(windowId, "local-window", { kind: "current", projectId });
    expect(current).toMatchObject({ kind: "project-browser", browser: { projectId: ids.project } });
    expect(
      current.kind === "project-browser" ? current.browser.context : "refused",
    ).toBeUndefined();
  });

  it("is unreachable from the agent's browser tools", async () => {
    const { service, runtime } = harness();
    const opened = await service.execute(windowId, "local-window", open());
    const contextId =
      opened.kind === "project-browser" ? opened.browser.context?.contextId : undefined;
    if (contextId === undefined) throw new Error("the Project page did not open");
    const agentBrowser = new BrowserAutomationService({
      runtime: runtime as unknown as BrowserRuntimePort,
      authority: { resolve: () => undefined, canAccessWindow: () => false },
      uuid: () => "c0000000-0000-4000-8000-000000000001",
      clock: () => now,
      now: () => Date.parse(now),
    });

    await expect(
      agentBrowser.act({
        windowId,
        request: {
          actionId: "c0000000-0000-4000-8000-000000000002" as never,
          correlationId: "c0000000-0000-4000-8000-000000000003" as never,
          contextId,
          authority: {} as never,
          kind: "extract-text",
        },
      }),
    ).rejects.toThrow(/stale or unknown/);
    expect(runtime.actions).toHaveLength(1);
  });
});

describe("Project browser profiles", () => {
  const openIn = (profile: "private" | "project" | "personal", url = "https://example.com/start") =>
    ({ kind: "open", projectId, url, profile }) as const;

  it("opens a page in this Project's own profile and says so in the view", async () => {
    const { service, runtime } = harness();

    const result = await service.execute(windowId, "local-window", openIn("project"));

    expect(result).toMatchObject({
      kind: "project-browser",
      browser: { context: { profile: "project" } },
    });
    expect(runtime.created[0]?.policy.profile).toEqual({ kind: "project", projectId });
  });

  it("opens a page in the Personal profile", async () => {
    const { service, runtime } = harness();

    await service.execute(windowId, "local-window", openIn("personal"));

    expect(runtime.created[0]?.policy.profile).toEqual({ kind: "personal" });
  });

  it("keeps a page Private unless the person chose a profile", async () => {
    const { service, runtime } = harness();

    await service.execute(windowId, "local-window", open());

    expect(runtime.created[0]?.policy.profile).toBeUndefined();
  });

  it("refuses a profile page with profile-unavailable when no desktop Browser holds the store", async () => {
    const { service, runtime } = harness();
    runtime.native = false;

    const result = await service.execute(windowId, "local-window", openIn("personal"));

    expect(refusal(result)).toBe("profile-unavailable");
    expect(runtime.created).toEqual([]);
    // A Private page still opens headless, as it always did.
    expect((await service.execute(windowId, "local-window", openIn("private"))).kind).toBe(
      "project-browser",
    );
  });

  it("opens the same address in a new context when the person switches profile, closing the old one", async () => {
    const { service, runtime } = harness();
    await service.execute(windowId, "local-window", openIn("private"));

    const switched = await service.execute(windowId, "local-window", openIn("project"));

    expect(runtime.created).toHaveLength(2);
    expect(runtime.closed).toEqual([runtime.created[0]?.contextId]);
    expect(runtime.created[1]?.contextId).not.toBe(runtime.created[0]?.contextId);
    expect(switched).toMatchObject({ browser: { context: { profile: "project" } } });
  });

  it("keeps the page the person was on when a profile switch is refused", async () => {
    const { service, runtime } = harness();
    await service.execute(windowId, "local-window", openIn("private"));
    runtime.native = false;

    expect(refusal(await service.execute(windowId, "local-window", openIn("project")))).toBe(
      "profile-unavailable",
    );

    expect(runtime.closed).toEqual([]);
    expect(
      await service.execute(windowId, "local-window", { kind: "current", projectId }),
    ).toMatchObject({
      browser: { context: { state: "active" } },
    });
  });

  it("closes every page of a profile when the person signs out of it, and leaves Private pages alone", async () => {
    const { service, runtime } = harness();
    await service.execute(windowId, "local-window", openIn("personal"));
    const created = runtime.created[0]?.contextId;

    await service.closeProfile({ kind: "personal" });

    expect(runtime.closed).toEqual([created]);
    expect(
      await service.execute(windowId, "local-window", { kind: "current", projectId }),
    ).toMatchObject({ browser: { projectId: ids.project } });

    await service.execute(windowId, "local-window", openIn("private"));
    await service.closeProfile({ kind: "personal" });
    expect(runtime.closed).toHaveLength(1);
  });

  it("never opens a profile page for a paired device", async () => {
    const { service, runtime } = harness();

    expect(refusal(await service.execute(windowId, "remote-device", openIn("personal")))).toBe(
      "unauthorized",
    );
    expect(runtime.created).toEqual([]);
  });
});
