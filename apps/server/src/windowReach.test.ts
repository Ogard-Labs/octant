import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  LOCAL_HOST_ID,
  decodeThreadId,
  decodeHostId,
  decodeProjectId,
  decodeWindowId,
  type HostId,
  type ProjectId,
  type ZenElementPayload,
  type ZenSourceContext,
  type ZenSpace,
} from "@octant/contracts";
import { contextKeyForProject, createZenSpace, defaultWindowWorkspace } from "@octant/domain";
import { windowAdmitsProject } from "@octant/domain/shell-policy";
import { describe, expect, it, vi } from "vitest";
import { CodeProjectAccess } from "./codeProjectAccess";
import { createWindowReachReader, type ZenDeskSlot } from "./windowReach";

const windowId = decodeWindowId("00000000-0000-4000-8000-00000000d001");
const otherWindow = decodeWindowId("00000000-0000-4000-8000-00000000d002");
const project = (suffix: string) => decodeProjectId(`00000000-0000-4000-8000-00000000d0${suffix}`);
const lead = project("10");
const onDesk = project("11");
const elsewhere = project("12");
const ids = {
  code: decodeThreadId("00000000-0000-4000-8000-00000000d020"),
  work: decodeThreadId("00000000-0000-4000-8000-00000000d021"),
  chat: decodeThreadId("00000000-0000-4000-8000-00000000d022"),
};

function card(
  mode: ZenSourceContext["mode"],
  threadId: ZenSourceContext["threadId"],
  input: { readonly projectId?: ProjectId | null; readonly hostId?: HostId } = {},
): ZenElementPayload {
  return {
    kind: "thread",
    sourceContext: {
      hostId: input.hostId ?? LOCAL_HOST_ID,
      mode,
      threadKind: mode,
      projectId: input.projectId === undefined ? onDesk : input.projectId,
      threadId,
    },
  } as unknown as ZenElementPayload;
}

function desk(...elements: ReadonlyArray<ZenElementPayload>): ZenSpace {
  return { ...createZenSpace(windowId, LOCAL_HOST_ID), elements };
}

/** A window leading with one checkout Project, and what stands on its desk. */
function fixture(input: {
  readonly space?: ZenSpace;
  readonly slot?: ZenDeskSlot;
  readonly closed?: boolean;
  readonly savedNothing?: boolean;
  readonly codeProject?: ProjectId;
  readonly checkoutThreadLifecycle?: string;
}) {
  const workspace = defaultWindowWorkspace(windowId);
  const inFront = vi.fn((id: typeof windowId) =>
    String(id) === String(windowId) ? input.space : undefined,
  );
  const readWindowReach = createWindowReachReader({
    persistence: {
      readWindowWorkspace: (id: typeof windowId) =>
        String(id) === String(windowId) && input.savedNothing !== true
          ? {
              workspace: {
                ...workspace,
                contextByMode: {
                  ...workspace.contextByMode,
                  chat: contextKeyForProject("chat", LOCAL_HOST_ID, lead, null),
                  code: contextKeyForProject("code", LOCAL_HOST_ID, lead, "/lead"),
                },
              },
            }
          : undefined,
      readThreadWithCheckout: (id: unknown) =>
        id === ids.code
          ? {
              projectId: input.codeProject ?? onDesk,
              lifecycle: input.checkoutThreadLifecycle ?? "active",
            }
          : undefined,
      readThreadWithoutFolder: (id: unknown) =>
        id === ids.chat ? { lifecycle: "active" } : undefined,
    } as never,
    folderThreads: {
      read: (id: unknown) =>
        id === ids.work ? { projectId: onDesk, lifecycle: "active" } : undefined,
    } as never,
    zenDesk: input.slot ?? {
      current: { inFront, isWindowLive: (id) => id === windowId && input.closed !== true },
    },
  });
  const admits = (mode: ThreadRoute, projectId: ProjectId | null) => {
    const reach = readWindowReach(windowId);
    return reach !== undefined && windowAdmitsProject(reach, mode, projectId);
  };
  return { admits, inFront, readWindowReach };
}

describe("what a window shows", () => {
  it("counts the thread on the Zen desk in front of it, in that thread's own mode and Project only", () => {
    const { admits } = fixture({ space: desk(card("code", ids.code)) });
    expect(admits("code", lead)).toBe(true);
    expect(admits("code", onDesk)).toBe(true);
    expect(admits("code", elsewhere)).toBe(false);
    expect(admits("work", onDesk)).toBe(false);
  });

  it("counts a folder thread, and a text thread outside every Project", () => {
    const bare = fixture({ space: desk() });
    expect(bare.admits("work", onDesk)).toBe(false);
    expect(bare.admits("chat", null)).toBe(false);
    const shown = fixture({
      space: desk(card("work", ids.work), card("chat", ids.chat, { projectId: null })),
    });
    expect(shown.admits("work", onDesk)).toBe(true);
    expect(shown.admits("chat", null)).toBe(true);
  });

  it("reaches nothing through a desk that is closed, or before the Zen area is built", () => {
    expect(fixture({}).admits("code", onDesk)).toBe(false);
    expect(fixture({ slot: {} }).admits("code", onDesk)).toBe(false);
  });

  it("reaches nothing through the desk a closed window left open", () => {
    const { admits } = fixture({ space: desk(card("code", ids.code)), closed: true });
    expect(admits("code", lead)).toBe(true);
    expect(admits("code", onDesk)).toBe(false);
  });

  it("asks the thread where it belongs now, not the card that was pinned", () => {
    const { admits } = fixture({
      space: desk(card("code", ids.code, { projectId: elsewhere })),
      codeProject: onDesk,
    });
    expect(admits("code", onDesk)).toBe(true);
    expect(admits("code", elsewhere)).toBe(false);
  });

  it("counts no thread that is gone or belongs to another computer", () => {
    const missing = decodeThreadId("00000000-0000-4000-8000-00000000d029");
    expect(fixture({ space: desk(card("code", missing)) }).admits("code", onDesk)).toBe(false);
    expect(
      fixture({ space: desk(card("code", ids.code)), checkoutThreadLifecycle: "deleted" }).admits(
        "code",
        onDesk,
      ),
    ).toBe(false);
    const remote = card("code", ids.code, { hostId: decodeHostId("remote-host") });
    expect(fixture({ space: desk(remote) }).admits("code", onDesk)).toBe(false);
  });

  it("counts the desk of a window that went straight there and saved nothing yet", () => {
    const shown = fixture({ space: desk(card("code", ids.code)), savedNothing: true });
    expect(shown.admits("code", onDesk)).toBe(true);
    expect(shown.admits("code", lead)).toBe(false);
    expect(shown.admits("work", onDesk)).toBe(false);
    expect(fixture({ space: desk(), savedNothing: true }).readWindowReach(windowId)).toBe(
      undefined,
    );
    expect(
      fixture({
        space: desk(card("code", ids.code)),
        savedNothing: true,
        closed: true,
      }).readWindowReach(windowId),
    ).toBeUndefined();
  });

  it("gives a scope that is no window of this computer nothing, and never asks for its desk", () => {
    const { inFront, readWindowReach } = fixture({ space: desk(card("code", ids.code)) });
    expect(readWindowReach(otherWindow)).toBeUndefined();
    expect(inFront).not.toHaveBeenCalled();
  });

  it("reads the desk only for a Project no pane shows", () => {
    const { admits, inFront } = fixture({ space: desk(card("code", ids.code)) });
    admits("code", lead);
    expect(inFront).not.toHaveBeenCalled();
    admits("code", onDesk);
    expect(inFront).toHaveBeenCalledTimes(1);
  });
});

describe("a checkout thread on the Zen desk", () => {
  it("can be reached while the desk is in front, and a turn there still reaches only its own Project", () => {
    let space: ZenSpace | undefined = desk(card("code", ids.code));
    const { readWindowReach } = fixture({
      slot: { current: { inFront: () => space, isWindowLive: () => true } },
    });
    const access = new CodeProjectAccess({
      readWorkspace: readWindowReach,
      hasActiveCheckoutProject: () => true,
      isWindowLive: () => true,
    });
    expect(access.canAccessProject(windowId, onDesk)).toBe(true);
    const inTurnOf = (turnProject: ProjectId, projectId: ProjectId) =>
      access.standingAuthority(turnProject, () => access.canAccessProject(windowId, projectId));
    expect(inTurnOf(onDesk, onDesk)).toBe(true);
    expect(inTurnOf(onDesk, lead)).toBe(false);
    expect(inTurnOf(lead, onDesk)).toBe(false);
    // Leaving the desk ends its reach, as closing a pane does.
    space = undefined;
    expect(access.canAccessProject(windowId, onDesk)).toBe(false);
    expect(access.canAccessProject(windowId, lead)).toBe(true);
  });

  it("stays out of reach in a Project that is no longer active", () => {
    const { readWindowReach } = fixture({ space: desk(card("code", ids.code)) });
    const access = new CodeProjectAccess({
      readWorkspace: readWindowReach,
      hasActiveCheckoutProject: (id) => id !== onDesk,
      isWindowLive: () => true,
    });
    expect(access.canAccessProject(windowId, onDesk)).toBe(false);
  });
});
