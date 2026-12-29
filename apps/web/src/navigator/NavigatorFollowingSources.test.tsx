import {
  LOCAL_HOST_ID,
  decodeProjectId,
  decodeThreadId,
  type NavigatorSavedTarget,
  type ProjectSummary,
} from "@octant/contracts";
import { navigatorSavedSelectionId } from "@octant/domain";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoordinatorMenu } from "../checkout/CoordinatorWorkersPanel";
import { ProjectActionsMenuItems } from "../projects/ProjectActionsMenuItems";
import { ThreadRowMenu } from "../projects/ThreadRowMenuItems";
import { ThreadRestMenuContext } from "../shell/draftHeaderTools";
import { useThreadRestMenu } from "../thread/useThreadRestMenu";
import { OctantContextMenuRoot } from "../ui/base/OctantContextMenu";
import { OctantMenuRoot, OctantMenuTrigger } from "../ui/base/OctantMenu";
import {
  NavigatorSavedFollowingContext,
  type NavigatorSavedFollowingController,
} from "./useNavigatorSavedFollowing";

afterEach(cleanup);

const PROJECT_ID = decodeProjectId("10000000-0000-4000-8000-000000000001");
const THREAD_ID = decodeThreadId("20000000-0000-4000-8000-000000000001");

function makeController(initialSaved: ReadonlyArray<NavigatorSavedTarget> = []): {
  readonly controller: NavigatorSavedFollowingController;
  readonly toggle: ReturnType<typeof vi.fn>;
} {
  const savedSet = new Set(initialSaved.map((target) => String(navigatorSavedSelectionId(target))));
  const toggle = vi.fn(async (target: NavigatorSavedTarget) => {
    const id = String(navigatorSavedSelectionId(target));
    if (savedSet.has(id)) savedSet.delete(id);
    else savedSet.add(id);
    return true;
  });
  const controller: NavigatorSavedFollowingController = {
    supported: true,
    state: {
      kind: "navigator-saved-following-state",
      entries: [],
      uniqueDecisionCount: 0,
      briefing: null,
    },
    loading: false,
    busy: false,
    error: undefined,
    isSaved: (target) => savedSet.has(String(navigatorSavedSelectionId(target))),
    follow: vi.fn(async () => true),
    unfollow: vi.fn(async () => true),
    toggle,
    clearSaved: vi.fn(async () => true),
    requestBriefing: vi.fn(async () => true),
    dismissBriefing: vi.fn(async () => true),
    refresh: vi.fn(async () => {}),
  };
  return { controller, toggle };
}

function ThreadRestProbe(props: { readonly threadId: string }) {
  const menu = useThreadRestMenu("code", props.threadId);
  return (
    <div>
      {menu.items.map((item) => (
        <button key={item.value} onClick={() => menu.run(item.value)} type="button">
          {item.label}
        </button>
      ))}
    </div>
  );
}

describe("Source Follow / Unfollow controls for Navigator", () => {
  it("offers Follow / Unfollow in Navigator from a Project menu for an untouched permanent Project conversation without sending a message", async () => {
    const user = userEvent.setup();
    const projectTarget: NavigatorSavedTarget = {
      kind: "project-conversation",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_ID,
    };
    const { controller, toggle } = makeController();
    const project: ProjectSummary = {
      id: PROJECT_ID,
      type: "code",
      name: "Octant Site",
      pinned: false,
      rank: "a0" as never,
      lifecycle: "active",
      origin: "default-folder",
      codeAccessPersistence: "project-default",
      createdAt: "2026-12-29T10:00:00.000Z" as never,
      updatedAt: "2026-12-29T10:00:00.000Z" as never,
      binding: { canonicalRoot: "/tmp/octant-site" as never },
      bindingRevisionId: "10000000-0000-4000-8000-000000000099" as never,
      version: 1 as never,
    };

    render(
      <NavigatorSavedFollowingContext.Provider value={controller}>
        <OctantMenuRoot defaultOpen>
          <OctantMenuTrigger>Project menu</OctantMenuTrigger>
          <ProjectActionsMenuItems
            canMoveDown={false}
            canMoveUp={false}
            colors={{ items: [], valueOf: () => "", fromValue: () => undefined }}
            onArchive={vi.fn()}
            onMove={vi.fn()}
            onOpen={vi.fn()}
            onReorder={vi.fn()}
            onRestore={vi.fn()}
            project={project}
            railFullReason=""
            railLimit={8}
          />
        </OctantMenuRoot>
      </NavigatorSavedFollowingContext.Provider>,
    );

    const followItem = await screen.findByRole("menuitem", {
      name: "Follow Project conversation in Navigator",
    });
    await user.click(followItem);
    expect(toggle).toHaveBeenCalledWith(projectTarget);
  });

  it("offers Follow / Unfollow in Navigator from the Coordinator menu for named coordinators and permanent Project conversations", async () => {
    const user = userEvent.setup();
    const target: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_ID,
      threadId: THREAD_ID,
    };
    const { controller, toggle } = makeController([target]);

    render(
      <NavigatorSavedFollowingContext.Provider value={controller}>
        <CoordinatorMenu
          actions={{}}
          modelRouting={() => ({
            choices: undefined,
            client: {
              projectRoutingState: vi.fn(),
              routing: vi.fn(),
              updateRouting: vi.fn(),
            },
            groups: [],
            hostId: LOCAL_HOST_ID,
            onEditInSettings: vi.fn(),
            onSave: vi.fn(async () => ({ status: "ok" as const })),
            projectId: String(PROJECT_ID),
            projectReviewFlowsOff: false,
            readiness: new Map(),
          })}
          navigatorTarget={target}
          serverUrl="http://127.0.0.1:4000"
          thread={{
            threadId: String(THREAD_ID),
            projectId: String(PROJECT_ID),
            title: "Release 2.0",
            coordinator: true,
          }}
          windowCapability="cap"
        />
      </NavigatorSavedFollowingContext.Provider>,
    );

    await user.click(screen.getByRole("button", { name: "Coordinator" }));
    const unfollow = await screen.findByRole("menuitem", { name: "Unfollow in Navigator" });
    await user.click(unfollow);
    expect(toggle).toHaveBeenCalledWith(target);
  });

  it("offers Follow / Unfollow in Navigator from the thread header actions menu and sidebar row menu", async () => {
    const user = userEvent.setup();
    const target: NavigatorSavedTarget = {
      kind: "thread",
      hostId: LOCAL_HOST_ID,
      mode: "code",
      projectId: PROJECT_ID,
      threadId: THREAD_ID,
    };
    const { controller, toggle } = makeController();

    render(
      <NavigatorSavedFollowingContext.Provider value={controller}>
        <ThreadRestMenuContext.Provider
          value={{
            actions: { chat: {}, work: {}, code: {} },
            row: () => ({
              title: "Release checklist",
              projectId: String(PROJECT_ID),
            }),
          }}
        >
          <ThreadRestProbe threadId={String(THREAD_ID)} />
        </ThreadRestMenuContext.Provider>
      </NavigatorSavedFollowingContext.Provider>,
    );

    await user.click(screen.getByRole("button", { name: "Follow in Navigator" }));
    expect(toggle).toHaveBeenCalledWith(target);

    // Also verify ThreadRowMenuItems renders Follow / Unfollow in Navigator cleanly.
    const rowToggle = vi.fn();
    render(
      <OctantContextMenuRoot defaultOpen>
        <ThreadRowMenu
          actions={{
            navigatorFollow: {
              isFollowed: () => false,
              onToggle: rowToggle,
            },
          }}
          thread={{
            threadId: String(THREAD_ID),
            projectId: String(PROJECT_ID),
            title: "Release checklist",
          }}
        />
      </OctantContextMenuRoot>,
    );
    const rowMenuItem = await screen.findByRole("menuitem", { name: "Follow in Navigator" });
    await user.click(rowMenuItem);
    expect(rowToggle).toHaveBeenCalledOnce();
  });
});
