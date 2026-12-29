import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  NavigatorAssistantClientFailure,
  type NavigatorAssistantClient,
} from "@octant/client-runtime";
import {
  LOCAL_HOST_ID,
  decodeNavigatorFollowedThread,
  decodeProjectId,
  decodeUtcTimestamp,
  type NavigatorAssistantCommand,
  type NavigatorAssistantModelRef,
  type NavigatorAssistantSnapshot,
  type NavigatorSavedFollowingState,
} from "@octant/contracts";
import { navigatorSavedSelectionId } from "@octant/domain";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NAVIGATOR_PROVIDER_ID,
  NAVIGATOR_THREAD_ID,
  navigatorConversation,
  navigatorSnapshot,
  noNavigatorProposals,
} from "./navigatorConversation.test-fixture";
import { NavigatorPanel, type NavigatorConversationClients } from "./NavigatorPanel";
import { useNavigatorAssistant } from "./useNavigatorAssistant";

afterEach(cleanup);

/**
 * Drives the panel through the real hook and a real client, so these assert
 * what a mounted Navigator does rather than what a hand-built state renders.
 */
function Harness(props: {
  readonly client?: NavigatorAssistantClient;
  readonly conversation?: NavigatorConversationClients;
  readonly enabled?: boolean;
  readonly onChooseModel?: (model: NavigatorAssistantModelRef) => void;
  readonly onOpenSettings?: (target: { readonly section: string }) => void;
  readonly variant?: "workspace" | "dock";
}) {
  const controller = useNavigatorAssistant(
    props.client,
    props.enabled === undefined ? undefined : { enabled: props.enabled },
  );
  return (
    <NavigatorPanel
      controller={controller}
      {...(props.conversation === undefined ? {} : { conversation: props.conversation })}
      {...(props.onChooseModel === undefined ? {} : { onChooseModel: props.onChooseModel })}
      onOpenSettings={props.onOpenSettings ?? (() => {})}
      {...(props.variant === undefined ? {} : { variant: props.variant })}
    />
  );
}

/** A client that answers with what the host said, and records what it was told. */
function client(options: {
  readonly snapshot?: NavigatorAssistantSnapshot;
  readonly snapshotError?: unknown;
  readonly opened?: NavigatorAssistantSnapshot;
}): NavigatorAssistantClient & { readonly commands: NavigatorAssistantCommand[] } {
  const commands: NavigatorAssistantCommand[] = [];
  return {
    commands,
    ...noNavigatorProposals,
    snapshot: async () => {
      if (options.snapshotError !== undefined) throw options.snapshotError;
      return options.snapshot ?? navigatorSnapshot();
    },
    execute: async (command) => {
      commands.push(command);
      return {
        kind: "conversation-opened",
        snapshot: options.opened ?? options.snapshot ?? navigatorSnapshot(),
      };
    },
  };
}

const unconfigured = navigatorSnapshot({
  status: "unconfigured",
  defaultProvider: null,
  threadId: null,
});

/**
 * The composer is a lazily loaded chunk that renders after the import settles.
 * On a loaded CI runner it arrived just past the default one-second wait
 * (failed at 1,047 ms), so the wait is longer than the default.
 */
function findComposer(): Promise<HTMLElement> {
  return screen.findByRole("textbox", { name: "Message" }, { timeout: 5_000 });
}

describe("NavigatorPanel", () => {
  it("opens the host's conversation and shows it as a thread the person can message", async () => {
    const requested: string[] = [];
    // The host has no conversation until Navigator is opened.
    const navigator = client({
      snapshot: navigatorSnapshot({ threadId: null }),
      opened: navigatorSnapshot(),
    });

    render(<Harness client={navigator} conversation={navigatorConversation(requested)} />);

    await waitFor(() => expect(requested).toEqual([String(NAVIGATOR_THREAD_ID)]));
    await act(() => vi.dynamicImportSettled());
    expect(await findComposer()).toBeInTheDocument();
    expect(navigator.commands).toEqual([{ kind: "open-conversation" }]);
  });

  it("offers no composer on an existing conversation until opening has put it on the configured model", async () => {
    const requested: string[] = [];
    const opening = Promise.withResolvers<{
      kind: "conversation-opened";
      snapshot: NavigatorAssistantSnapshot;
    }>();
    const execute = vi.fn(() => opening.promise);
    const navigator = { ...client({}), execute };

    render(<Harness client={navigator} conversation={navigatorConversation(requested)} />);

    // "Opening Navigator…" can be on screen before the panel's effect has
    // asked the host to open, so wait for the ask itself.
    await waitFor(() => expect(execute).toHaveBeenCalledOnce());
    // The host already holds a conversation, but a turn sent now could still
    // run on the model it had before this open changes it.
    expect(screen.getByText("Opening Navigator…")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Message" })).not.toBeInTheDocument();
    expect(requested).toEqual([]);

    await act(async () =>
      opening.resolve({ kind: "conversation-opened", snapshot: navigatorSnapshot() }),
    );
    await waitFor(() => expect(requested).toEqual([String(NAVIGATOR_THREAD_ID)]));
    await act(() => vi.dynamicImportSettled());
    expect(await findComposer()).toBeInTheDocument();
  });

  it("opens nothing and offers no composer until a model is chosen", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    const navigator = client({ snapshot: unconfigured });
    render(<Harness client={navigator} onOpenSettings={onOpenSettings} />);

    expect(await screen.findByText("Choose a model for Navigator")).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
    expect(navigator.commands).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Change Navigator avatar" }));
    expect(onOpenSettings).toHaveBeenCalledWith({
      section: "navigator",
      setting: "navigator-avatar",
    });
    expect(navigator.commands).toEqual([]);

    // A surface that cannot save the choice still names where it is made.
    await user.click(screen.getByRole("button", { name: "Open Navigator settings" }));
    expect(onOpenSettings).toHaveBeenCalledWith({
      section: "navigator",
      setting: "default-model",
    });
  });

  it("does not name Navigator a second time under its own dock tab before a model is chosen", async () => {
    render(<Harness client={client({ snapshot: unconfigured })} variant="dock" />);

    expect(await screen.findByText("Choose a model for Navigator")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Navigator" })).toBeNull();
  });

  it("lets the person choose Navigator's model where they opened it", async () => {
    const user = userEvent.setup();
    const onChooseModel = vi.fn<(model: NavigatorAssistantModelRef) => void>();
    render(
      <Harness
        client={client({ snapshot: unconfigured })}
        conversation={navigatorConversation()}
        onChooseModel={onChooseModel}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Navigator default model" }));
    await user.click(screen.getByRole("option", { name: "Model A" }));

    expect(onChooseModel).toHaveBeenCalledWith({
      providerInstanceId: NAVIGATOR_PROVIDER_ID,
      modelId: "model-a",
    });
  });

  it("treats the host's 409 unconfigured refusal as the configure state, not an error", async () => {
    render(
      <Harness
        client={client({
          snapshotError: new NavigatorAssistantClientFailure(
            "Navigator has no default model.",
            409,
            "unconfigured",
            { section: "navigator", setting: "default-model" },
          ),
        })}
      />,
    );

    expect(await screen.findByText("Choose a model for Navigator")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("waits to read Navigator until the window is a live workspace", async () => {
    const snapshotFn = vi.fn(async () => navigatorSnapshot());
    const navigator = client({});
    navigator.snapshot = snapshotFn;
    const { rerender } = render(<Harness client={navigator} enabled={false} />);

    expect(await screen.findByText("Reading Navigator readiness…")).toBeVisible();
    expect(snapshotFn).not.toHaveBeenCalled();
    expect(navigator.commands).toEqual([]);

    rerender(<Harness client={navigator} enabled={true} />);
    await waitFor(() => expect(navigator.commands).toEqual([{ kind: "open-conversation" }]));
    expect(snapshotFn).toHaveBeenCalledOnce();
  });

  it("keeps a live window's 403 as unauthorized rather than hiding it", async () => {
    render(
      <Harness
        enabled={true}
        client={client({
          snapshotError: new NavigatorAssistantClientFailure(
            "Navigator is not authorized for this window.",
            403,
          ),
        })}
      />,
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Navigator is unavailable");
    expect(alert).toHaveTextContent("Navigator is not authorized for this window.");
  });

  it("renders an unavailable host distinctly from an empty conversation", async () => {
    render(
      <Harness
        client={client({
          snapshotError: new NavigatorAssistantClientFailure(
            "The Navigator conversation is unavailable.",
            503,
            "unavailable",
          ),
        })}
        conversation={navigatorConversation()}
      />,
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Navigator is unavailable");
    expect(alert).toHaveTextContent("The Navigator conversation is unavailable.");
    // Unavailable is not empty: no conversation and no composer are offered.
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
  });

  it("sends Report back into Navigator's conversation as the person's turn, not marked as typed", async () => {
    const user = userEvent.setup();
    const requested: string[] = [];
    const conversation = navigatorConversation(requested);
    const followed = decodeNavigatorFollowedThread({
      mode: "code",
      threadId: "dd000000-0000-4000-8000-000000000001",
      title: "Flaky upload test",
      act: "started",
      actedAt: "2026-12-01T10:00:00.000Z",
    });
    render(
      <Harness
        client={client({})}
        conversation={{
          ...conversation,
          following: {
            client: { listFollowed: async () => [followed], clearFollowed: async () => [] },
            // Nothing is running on this computer, so the thread has finished.
            activeWork: {
              read: async () => ({ status: "answered", work: { rows: [], truncated: false } }),
            },
            openThread: () => {},
          },
        }}
      />,
    );
    await waitFor(() => expect(requested).toEqual([String(NAVIGATOR_THREAD_ID)]));
    await act(() => vi.dynamicImportSettled());

    const report = await screen.findByRole("button", { name: "Report back" });
    await waitFor(() => expect(report).toBeEnabled());
    await user.click(report);

    await waitFor(() =>
      expect(conversation.folderlessThreadClient.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.text.sendTurn,
          threadId: NAVIGATOR_THREAD_ID,
          prompt: 'Report on the threads you started or messaged: "Flaky upload test".',
        }),
      ),
    );
    expect(
      vi.mocked(conversation.folderlessThreadClient.execute).mock.calls[0]?.[0],
    ).not.toHaveProperty("typedByPerson");
  });

  it("says so plainly when the host serves no Navigator at all", async () => {
    render(<Harness />);

    expect(await screen.findByText("Navigator is not available on this computer.")).toBeVisible();
  });

  it("renders Saved following in both workspace and dock without starting a provider turn or automatic briefing even before a model is chosen", async () => {
    const projectId = decodeProjectId("dd000000-0000-4000-8000-000000000099");
    const target = {
      kind: "project-conversation" as const,
      hostId: LOCAL_HOST_ID,
      mode: "code" as const,
      projectId,
    };
    const savedState: NavigatorSavedFollowingState = {
      kind: "navigator-saved-following-state",
      entries: [
        {
          access: "accessible",
          selectionId: navigatorSavedSelectionId(target),
          target,
          savedAt: decodeUtcTimestamp("2026-12-29T10:00:00.000Z"),
          role: "project-conversation",
          hostId: LOCAL_HOST_ID,
          hostName: "This Mac",
          projectId,
          projectName: "Octant Site",
          title: "Project conversation",
          state: "idle",
          pendingDecisionCount: 0,
          openTarget: {
            kind: "project-conversation",
            hostId: LOCAL_HOST_ID,
            mode: "code",
            projectId,
          },
        },
      ],
      uniqueDecisionCount: 0,
      briefing: null,
    };
    const requestFollowingBriefing = vi.fn(async () => savedState);
    const conversation = navigatorConversation();
    const following = {
      client: {
        listFollowed: vi.fn(async () => []),
        clearFollowed: vi.fn(async () => []),
        readSavedFollowing: vi.fn(async () => savedState),
        listSavedFollowingCandidates: vi.fn(async () => []),
        saveFollowing: vi.fn(async () => savedState),
        removeSavedFollowing: vi.fn(async () => savedState),
        clearSavedFollowing: vi.fn(async () => savedState),
        requestFollowingBriefing,
        dismissFollowingBriefing: vi.fn(async () => savedState),
      },
      activeWork: {
        read: vi.fn(async () => ({
          status: "answered" as const,
          work: { rows: [], truncated: false },
        })),
      },
      openThread: vi.fn(),
    };

    const navigator = client({ snapshot: unconfigured });
    const { rerender } = render(
      <Harness
        client={navigator}
        conversation={{ ...conversation, following }}
        variant="workspace"
      />,
    );

    expect(await screen.findByText("Octant Site")).toBeVisible();
    expect(screen.getByRole("button", { name: "Report back" })).toBeEnabled();
    expect(navigator.commands).toEqual([]);
    expect(conversation.folderlessThreadClient.execute).not.toHaveBeenCalled();
    expect(requestFollowingBriefing).not.toHaveBeenCalled();

    rerender(
      <Harness client={navigator} conversation={{ ...conversation, following }} variant="dock" />,
    );
    expect(await screen.findByText("Octant Site")).toBeVisible();
    expect(document.querySelector(".navigator-following--narrow")).not.toBeNull();
    expect(requestFollowingBriefing).not.toHaveBeenCalled();
  });
});
