import { THREAD_COMMAND, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { TURN_ENDED_FOR_LEVEL } from "@octant/domain/turn-outcome-words";
import { cleanedUpWorktreeSentence } from "@octant/domain";
import { agentThreadMessageText } from "../agents/agentThreadMessage.test-support";
import { WindowConnectionContext } from "../transcript/ThreadConnectionNotice";
import { ReplyDetailContext } from "../transcript/replyDetail";
import { writeTurnSendPreference } from "../messageQueue/turnSendPreference";
import {
  decodeCodeApprovalId,
  decodeHostId,
  decodeThreadMessageQueueSnapshot,
} from "@octant/contracts";
import { threadImageOfferKey, threadImageOffers } from "../composer/threadImageOffers";
import { nativeFolderTransfer } from "../composer/folderDrop.test-fixture";
import { queueTestHost } from "../messageQueue/queueTestHost.test-fixture";
import { decodeThreadMentionCandidate, type ThreadMessageQueueResult } from "@octant/contracts";
import type { ThreadMentionClient } from "@octant/client-runtime";
import {
  decodeCheckoutAttachmentId,
  decodeCodeCheckoutId,
  decodeCodeRelativePath,
} from "@octant/contracts/checkout-threads";
import { decodeExtensionSelection } from "@octant/contracts/extensions";
import { PlanClientFailure, type PlanClient } from "@octant/client-runtime/plan-client";
import type { CodeBoardCard, CodeBoardView, ThreadPlan } from "@octant/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  WorkflowRunsContext,
  type WorkflowRunsAccess,
} from "../automation/workflows/workflowRunsAccess";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { StrictMode, useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SavedNotesContext } from "../todos/savedNotes";
import { savedNotesSource } from "../todos/savedNotes.test-support";
import { writeComposerSendKey } from "../composer/composerSendKey";
import { chooseFromPlus, plusMenuRows } from "../composer/plusMenuTestSupport";
import { AgentProfileNamesProvider } from "../agentProfile/AgentProfileNames";
import { ThreadPlanProvider } from "../plan/ThreadPlanContext";
import { CompactingThread } from "../context/compactionTestSupport";
import {
  ComposerContextMeterGate,
  ComposerContextMeterProvider,
} from "../context/composerContextMeterScope";
import { compactionStateFixture, contextFixture } from "../context/contextFixtures";
import { CheckoutWorkspace } from "./CheckoutWorkspace";
import { movePromptFixture } from "../environment/threadMove/movePrompt.test-fixture";
import {
  DocumentComposerContext,
  DocumentComposerProvider,
  DocumentPaneActive,
} from "../preview/documentComposer";
import { ThreadHeaderActionsContext } from "../shell/draftHeaderTools";
import { ArchivedThreadRestoreContext } from "../composer/archivedThreadNotice";
import { noticePill, openNotices } from "../composer/composerNotices.test-support";
import { callableThread } from "../voice/callableThread.test-support";
import { SpeechCapabilityProvider } from "../voice/SpeechCapabilityContext";
import {
  fakeSpeechClient,
  installFakeMicrophone,
  speechTestInstances,
  speechTestSettings,
  uninstallFakeMicrophone,
} from "../voice/speechTestSupport";
import type { CheckoutAttachmentClient, CheckoutWorkspaceProps } from "./CheckoutWorkspace";
import type { CheckoutThreadController } from "./useCheckoutThreadController";
import type { PickerGroup } from "@octant/domain";
import { WorktreeLaunchContext, type WorktreeLaunch } from "./worktreeLaunchContext";
import { AgentsModelSettingsContext } from "../providers/agentsModelSettings";
import { OctantHarnessOffContext } from "../providers/octantHarnessOff";

const threadId = "10000000-0000-4000-8000-000000000001" as never;
const anotherThreadId = "10000000-0000-4000-8000-000000000002" as never;
const projectId = "30000000-0000-4000-8000-000000000001" as never;
const providerId = "80000000-0000-4000-8000-0000000000a1" as never;
const modelId = "model-one" as never;
const mentionedThreadId = "90000000-0000-4000-8000-000000000001" as never;
const alternateProviderId = "80000000-0000-4000-8000-0000000000a2" as never;
const alternateModelId = "model-two" as never;

afterEach(() => writeComposerSendKey("enter"));

describe("Babysitting a pull request", () => {
  it("keeps equal GitHub and GitLab numbers separate in the thread and bulk chooser", async () => {
    const user = userEvent.setup();
    const github = { projectId, repositoryOwner: "octant", repositoryName: "app", number: 42 };
    const gitlab = { ...github, forge: "gitlab" };
    const client = {
      ...controller().client,
      queryProjectPullRequests: vi.fn().mockResolvedValue({
        rows: [github, gitlab].map((target) => ({
          ...target,
          state: "open",
          title: "Linked change",
          linkedThreads: [{ threadId }],
        })),
      }),
      queryProjectPullRequestSwitches: vi.fn().mockResolvedValue({ autoFix: { status: "off" } }),
      setProjectPullRequestAutoFix: vi.fn().mockResolvedValue({ status: "applied" }),
    };
    render(<CheckoutWorkspace controller={controller({ client })} threadId={threadId} />);
    await user.type(screen.getByLabelText("Follow-up message"), "/babysit{Enter}");
    await user.click(await screen.findByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: /octant\/app!42/ }));
    expect(client.queryProjectPullRequests).toHaveBeenCalledWith({
      version: 1,
      threadId,
      forges: ["gitlab"],
    });
    expect(client.queryProjectPullRequestSwitches).toHaveBeenCalledWith(gitlab);
    await user.click(screen.getByRole("button", { name: /Babysit multiple/ }));
    await user.click(await screen.findByRole("checkbox", { name: /octant\/app!42/ }));
    expect(screen.getByRole("checkbox", { name: /octant\/app#42/ })).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Start babysitting 1 merge request" }));
    expect(client.setProjectPullRequestAutoFix).toHaveBeenCalledExactlyOnceWith({
      kind: "enable",
      target: gitlab,
      threadId,
      babysit: { checks: "required" },
    });
  });

  it("requires an explicit PR when one thread is linked to two, and reads the selected target", async () => {
    const user = userEvent.setup();
    const target = { projectId, repositoryOwner: "octant", repositoryName: "app", number: 42 };
    const second = { ...target, repositoryName: "cli" };
    const read = vi.fn().mockResolvedValue({ autoFix: { status: "off" } });
    const client = {
      ...controller().client,
      queryProjectPullRequests: vi.fn().mockResolvedValue({
        rows: [target, second].map((pr) => ({
          ...pr,
          state: "open",
          title: pr.repositoryName,
          linkedThreads: [{ threadId }],
        })),
      }),
      queryProjectPullRequestSwitches: read,
      setProjectPullRequestAutoFix: vi.fn(),
    };
    render(<CheckoutWorkspace controller={controller({ client })} threadId={threadId} />);
    await user.type(screen.getByLabelText("Follow-up message"), "/babysit{Enter}");
    const chooser = await screen.findByRole("combobox", { name: "Linked pull request" });
    expect(read).not.toHaveBeenCalled();
    await user.click(chooser);
    await user.click(await screen.findByRole("option", { name: /octant\/cli#42/ }));
    await screen.findByRole("button", { name: "Start babysitting" });
    expect(read).toHaveBeenCalledWith(second);
    await user.click(chooser);
    await user.click(await screen.findByRole("option", { name: /octant\/app#42/ }));
    await waitFor(() => expect(read).toHaveBeenLastCalledWith(target));
    expect(client.setProjectPullRequestAutoFix).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /Babysit multiple/ }));
    const bulk = within(
      await screen.findByRole("dialog", { name: "Babysit multiple pull requests" }),
    );
    expect(bulk.getByText("Tick a pull request first.")).toBeVisible();
    await user.click(bulk.getByRole("checkbox", { name: /octant\/cli#42/ }));
    // Here one thread repairs every ticked request, and the line says so.
    expect(
      bulk.getByText("This thread repairs each pull request until it is ready to merge."),
    ).toBeVisible();
    await user.click(bulk.getByRole("button", { name: "Start babysitting 1 pull request" }));
    expect(client.setProjectPullRequestAutoFix).toHaveBeenCalledExactlyOnceWith({
      kind: "enable",
      target: second,
      threadId,
      babysit: { checks: "required" },
    });
  });

  it("starts and stops from the composer with the person's checks and label on this thread's PR", async () => {
    const user = userEvent.setup();
    const target = { projectId, repositoryOwner: "octant", repositoryName: "app", number: 42 };
    const babysit = { checks: "all", requiredLabel: "qa" };
    const set = vi
      .fn()
      .mockResolvedValueOnce({
        status: "applied",
        view: { autoFix: { status: "on", threadId, babysit } },
      })
      .mockResolvedValueOnce({ status: "applied", view: { autoFix: { status: "off" } } });
    const client = {
      ...controller().client,
      queryProjectPullRequests: vi.fn().mockResolvedValue({
        rows: [
          { ...target, state: "open", title: "Linked change", linkedThreads: [{ threadId }] },
          {
            ...target,
            number: 43,
            state: "open",
            title: "Other change",
            linkedThreads: [{ threadId: anotherThreadId }],
          },
        ],
      }),
      queryProjectPullRequestSwitches: vi.fn().mockResolvedValue({ autoFix: { status: "off" } }),
      setProjectPullRequestAutoFix: set,
    };
    const code = controller({ client });
    render(<CheckoutWorkspace controller={code} threadId={threadId} />);
    await user.type(screen.getByLabelText("Follow-up message"), "/babysit{Enter}");
    const dialog = within(await screen.findByRole("dialog", { name: "Babysit a pull request" }));
    await user.click(await dialog.findByRole("checkbox", { name: /all checks/ }));
    await user.type(dialog.getByLabelText("Required label (optional)"), "qa");
    const start = dialog.getByRole("button", { name: "Start babysitting" });
    await waitFor(() => expect(start).toBeEnabled());
    await user.click(start);
    expect(set).toHaveBeenCalledWith({ kind: "enable", target, threadId, babysit });
    await user.click(await dialog.findByRole("button", { name: "Stop babysitting" }));
    expect(set).toHaveBeenCalledWith({ kind: "disable", target, threadId });
    expect(code.sendFollowUp).not.toHaveBeenCalled();
  });

  it("offers to create a pull request when nothing is linked to babysit", async () => {
    const user = userEvent.setup();
    const onCreatePullRequest = vi.fn();
    const client = {
      ...controller().client,
      queryProjectPullRequests: vi.fn().mockResolvedValue({ rows: [] }),
      queryProjectPullRequestSwitches: vi.fn().mockResolvedValue({ autoFix: { status: "off" } }),
      setProjectPullRequestAutoFix: vi.fn(),
    };
    render(
      <CheckoutWorkspace
        controller={controller({ client })}
        onCreatePullRequest={onCreatePullRequest}
        threadId={threadId}
      />,
    );
    await user.type(screen.getByLabelText("Follow-up message"), "/babysit{Enter}");
    const dialog = within(
      await screen.findByRole("dialog", { name: "Babysit a pull or merge request" }),
    );
    await user.click(await dialog.findByRole("button", { name: "Create pull request" }));
    expect(onCreatePullRequest).toHaveBeenCalledOnce();
  });
});

describe("Signing in to a server from a checkout thread", () => {
  it("offers sign-in to a server this thread's next turn needs", async () => {
    const awaiting = vi.fn(async () => ({
      servers: [
        {
          extensionId: "44000000-0000-4000-8000-000000000011",
          packageId: "44000000-0000-4000-8000-000000000012",
          componentId: "mcp",
          packageName: "Linear",
          serverName: "Linear",
          transport: "streamable-http",
          state: "needs-sign-in",
        },
      ],
    }));
    const extensionClient = {
      toolGrantsAvailable: true,
      snapshot: vi.fn(async () => ({ packages: [] })),
      listToolApprovals: vi.fn(async () => []),
      mcpServersAwaitingSignIn: awaiting,
      mcpServerSignIn: vi.fn(async () => ({ kind: "signed-out" })),
    };
    render(
      <CheckoutWorkspace
        controller={controller({})}
        extensionClient={extensionClient as never}
        threadId={threadId}
      />,
    );
    const notice = await screen.findByRole(
      "status",
      { name: "Linear needs sign-in" },
      { timeout: 10_000 },
    );
    expect(noticePill()).toContainElement(notice);
    const messages = await openNotices(userEvent.setup());
    expect(await within(messages).findByRole("button", { name: "Sign in" })).toBeEnabled();
    expect(awaiting).toHaveBeenCalledWith(
      { mode: "code", threadId, selections: [], references: [] },
      expect.any(AbortSignal),
    );
  });

  it("asks about the servers a queued message carries", async () => {
    const scope = { mode: "code", threadId } as const;
    const selection = decodeExtensionSelection({
      kind: "plugin",
      extensionId: "44000000-0000-4000-8000-000000000011",
      packageId: "44000000-0000-4000-8000-000000000012",
      componentId: "mcp",
      packageVersion: "1.0.0",
      packageDigest: `sha256:${"a".repeat(64)}`,
      catalogEpoch: `sha256:${"b".repeat(64)}`,
      origin: { kind: "draft", reference: "linear" },
    });
    const host = queueTestHost();
    await host.execute({
      kind: "enqueue",
      scope,
      requestId: crypto.randomUUID(),
      messageId: crypto.randomUUID(),
      expectedVersion: 0,
      payload: { mode: "code", prompt: "Look it up", extensionSelections: [selection] },
    } as never);
    const awaiting = vi.fn(async () => ({ servers: [] }));
    render(
      <CheckoutWorkspace
        controller={controller({ turnStatus: "running" })}
        extensionClient={
          {
            toolGrantsAvailable: true,
            snapshot: vi.fn(async () => ({ packages: [] })),
            listToolApprovals: vi.fn(async () => []),
            mcpServersAwaitingSignIn: awaiting,
          } as never
        }
        messageQueueClient={host}
        threadId={threadId}
      />,
    );
    await waitFor(
      () =>
        expect(awaiting).toHaveBeenCalledWith(
          { ...scope, selections: [selection], references: [] },
          expect.any(AbortSignal),
        ),
      { timeout: 10_000 },
    );
  });
});

describe("Code plan proposals", () => {
  it.each([0, 503])(
    "keeps plan retry reachable after an initial read fails with %s",
    async (status) => {
      const retry = Promise.withResolvers<Awaited<ReturnType<PlanClient["read"]>>>();
      const read = vi
        .fn<PlanClient["read"]>()
        .mockRejectedValueOnce(new PlanClientFailure("Plan read failed", status))
        .mockImplementationOnce(() => retry.promise);
      const client: PlanClient = { read, execute: vi.fn() };
      const user = userEvent.setup();
      render(
        <ThreadPlanProvider client={client} threadId={String(threadId)}>
          <CheckoutWorkspace controller={controller()} threadId={threadId} />
        </ThreadPlanProvider>,
      );

      await chooseFromPlus(user, "Propose plan");
      const dialog = await screen.findByRole("dialog", { name: "New plan" });
      expect(within(dialog).queryByRole("textbox", { name: "Plan title" })).not.toBeInTheDocument();
      await user.click(within(dialog).getByRole("button", { name: "Retry" }));
      expect(screen.getByRole("dialog", { name: "New plan" })).toBe(dialog);
      expect(within(dialog).queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
      await act(async () => retry.resolve({ plan: null, history: [] }));
      expect(await within(dialog).findByRole("textbox", { name: "Plan title" })).toBeVisible();
      expect(read).toHaveBeenCalledTimes(2);
      expect(client.execute).not.toHaveBeenCalled();
    },
  );

  it.each(["missing", "withdrawn"])(
    "opens a first-plan form for a %s plan without starting a turn",
    async (state) => {
      const { approvedRevisionId: _approved, ...previous } = approvedPlan();
      const proposed = { ...previous, status: "proposed" as const, title: "Review the change" };
      const execute = vi.fn(async () => ({ plan: proposed, history: [] }));
      const client: PlanClient = {
        read: vi.fn(async () => ({
          plan: state === "missing" ? null : { ...previous, status: "withdrawn" as const },
          history: [],
        })),
        execute,
      };
      const code = controller();
      const user = userEvent.setup();
      render(
        <ThreadPlanProvider client={client} threadId={String(threadId)}>
          <CheckoutWorkspace controller={code} threadId={threadId} />
        </ThreadPlanProvider>,
      );

      await chooseFromPlus(user, "Propose plan");
      await screen.findByRole("dialog", { name: "New plan" });
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      await chooseFromPlus(user, "Propose plan");
      const dialog = await screen.findByRole("dialog", { name: "New plan" });
      await user.type(
        within(dialog).getByRole("textbox", { name: "Plan title" }),
        "Review the change",
      );
      await user.type(
        within(dialog).getByRole("textbox", { name: "Plan steps" }),
        "Read the diff\nCheck the result",
      );
      await user.click(within(dialog).getByRole("button", { name: "Propose plan" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(execute).toHaveBeenCalledOnce();
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "propose-thread-plan", title: "Review the change" }),
      );
      expect(code.sendFollowUp).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: /^Add attachment/ }));
      expect(await screen.findByRole("menuitem", { name: "Thread info" })).toBeVisible();
      expect(screen.queryByRole("menuitem", { name: "Propose plan" })).not.toBeInTheDocument();
    },
  );
});

describe("updated native session tools", () => {
  it("offers an explicit fresh-session send in the composer's pill while retaining the refused checkout draft", async () => {
    const code = controller({
      turnStatus: "waiting",
      turnErrorCategory: "tools-changed",
      turnError: "The saved session has different tools.",
      pendingDraft: "Use updated tools",
    });
    const { container } = render(<CheckoutWorkspace controller={code} threadId={threadId} />);
    const action = await screen.findByRole("button", { name: "Continue with updated tools" });
    expect(noticePill()).toContainElement(action);
    expect(action.closest(".thread-composer__surface")).toBeNull();
    expect(container.querySelector(".checkout-workspace__waiting")).toBeNull();
    expect(screen.getByLabelText("Follow-up message")).toHaveValue("Use updated tools");
    expect(code.sendFollowUp).not.toHaveBeenCalled();
    fireEvent.drop(screen.getByLabelText("Follow-up message"), {
      dataTransfer: nativeFolderTransfer(),
    });
    expect(await screen.findByText(/Folder drops need the desktop app/)).toBeVisible();
    expect(screen.getByLabelText("Follow-up message")).toHaveValue("Use updated tools");
    expect(action).toBeVisible();
    expect(code.sendFollowUp).not.toHaveBeenCalled();
    await userEvent.click(action);
    await waitFor(() => expect(code.sendFollowUp).toHaveBeenCalledOnce());
    expect(vi.mocked(code.sendFollowUp).mock.calls[0]?.[11]).toBe(true);
    expect(vi.mocked(code.sendFollowUp).mock.calls[0]?.[0]).toBe("Use updated tools");
  });
});

describe("Code host queue", () => {
  it("reviews a reboot handoff without steering or queueing a local checkout turn", async () => {
    const host = queueTestHost();
    const move = movePromptFixture(threadId);
    const code = controller({ turnStatus: "running" });
    const user = userEvent.setup();
    render(<CheckoutWorkspace controller={code} threadId={threadId} messageQueueClient={host} />, {
      wrapper: move.Scope,
    });
    const field = screen.getByLabelText("Follow-up message");
    await user.click(field);
    const request =
      'Hi need to reboot this mac, please move this thread to @"Office Mac" and continue';
    await user.paste(request);
    await user.keyboard("{Enter}");
    expect(move.open).toHaveBeenCalledOnce();
    expect(move.run).toHaveBeenCalledExactlyOnceWith({
      kind: "prompt",
      prompt: {
        target: { name: "Office Mac", expectedMemberId: move.computer.memberId },
        continuing: true,
      },
    });
    expect(field).toHaveValue(request);
    expect(host.execute).not.toHaveBeenCalled();
    expect(code.sendFollowUp).not.toHaveBeenCalled();
  });

  it.each(["mention resolution", "queue acknowledgment"] as const)(
    "allows a new submission after switching threads during %s",
    async (pendingStep) => {
      const host = queueTestHost();
      const response = Promise.withResolvers<ThreadMessageQueueResult>();
      const resolution =
        Promise.withResolvers<Awaited<ReturnType<ThreadMentionClient["resolve"]>>>();
      const mentions: ThreadMentionClient = {
        search: vi.fn(async () => [
          decodeThreadMentionCandidate({
            threadId: mentionedThreadId,
            mode: "chat",
            title: "Release plan",
            placement: { kind: "recents" },
            updatedAt: "2026-08-15T09:00:00.000Z",
          }),
        ]),
        searchThread: vi.fn(async () => []),
        resolve: vi.fn(() => resolution.promise),
        openSideChat: vi.fn(),
        execute: vi.fn(),
      };
      const attachments: CheckoutAttachmentClient = {
        putAttachment: vi.fn(async (input) => ({
          attachmentId: input.attachmentId,
          displayName: input.displayName,
          mediaType: input.mediaType,
          byteLength: input.bytes.byteLength,
          digest: "a".repeat(64),
        })),
        discardAttachment: vi.fn(async () => undefined),
        attachment: vi.fn(),
      };
      if (pendingStep === "queue acknowledgment")
        host.execute.mockImplementationOnce(() => response.promise);
      const user = userEvent.setup();
      const { rerender } = render(
        <CheckoutWorkspace
          messageQueueClient={host}
          threadMentionClient={mentions}
          attachmentClient={attachments}
          controller={controller({ turnStatus: "running" })}
          threadId={threadId}
        />,
      );
      const composer = screen.getByLabelText("Follow-up message");
      if (pendingStep === "mention resolution") {
        await user.type(composer, "#Rel");
        await user.click(await screen.findByRole("option", { name: /Release plan/ }));
      }
      await user.type(composer, "First");
      await user.click(screen.getByRole("button", { name: "Send into the running turn" }));
      if (pendingStep === "mention resolution") expect(mentions.resolve).toHaveBeenCalledOnce();
      else await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());

      const nextController = controller(
        { turnStatus: "running", pendingDraft: "Second" },
        anotherThreadId,
      );
      rerender(
        <CheckoutWorkspace
          messageQueueClient={host}
          threadMentionClient={mentions}
          attachmentClient={attachments}
          controller={nextController}
          threadId={anotherThreadId}
        />,
      );
      expect(composer).toHaveValue("Second");
      pasteImage(composer, "second.png");
      await screen.findByAltText("second.png");
      await act(async () => {
        if (pendingStep === "mention resolution")
          resolution.resolve({ mentions: [], unavailable: [] });
        else {
          const command = host.execute.mock.calls[0]?.[0];
          if (command === undefined) throw new Error("Expected enqueue");
          response.resolve(host.apply(command));
        }
      });
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Send into the running turn" })).toBeEnabled(),
      );
      expect(screen.getByRole("button", { name: "Remove second.png" })).toBeEnabled();
      expect(composer).toHaveValue("Second");
      expect(nextController.setPendingDraft).not.toHaveBeenCalledWith("");
      const earlierSubmissions = pendingStep === "mention resolution" ? 0 : 1;
      expect(host.execute).toHaveBeenCalledTimes(earlierSubmissions);

      const nextResponse = Promise.withResolvers<ThreadMessageQueueResult>();
      host.execute.mockImplementationOnce(() => nextResponse.promise);
      await user.click(screen.getByRole("button", { name: "Send into the running turn" }));
      await waitFor(() => expect(host.execute).toHaveBeenCalledTimes(earlierSubmissions + 1));
      expect(screen.getByRole("button", { name: "Send into the running turn" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Remove second.png" })).toBeDisabled();
      await user.click(composer);
      await user.keyboard("{Enter}");
      expect(host.execute).toHaveBeenCalledTimes(earlierSubmissions + 1);
      const command = host.execute.mock.calls[earlierSubmissions]?.[0];
      if (command?.kind !== "enqueue") throw new Error("Expected new thread enqueue");
      expect(command.scope.threadId).toBe(anotherThreadId);
      expect(command.payload.prompt).toBe("Second");
      expect(command.payload.attachmentIds).toHaveLength(1);
      await act(async () => {
        nextResponse.resolve(host.apply(command));
      });
      await waitFor(() => expect(composer).toHaveValue(""));
      expect(screen.queryByAltText("second.png")).not.toBeInTheDocument();
      await user.type(composer, "Third");
      expect(screen.getByRole("button", { name: "Send into the running turn" })).toBeEnabled();
    },
  );

  it("queues multiple messages without sending after a turn finishes", async () => {
    const host = queueTestHost();
    const user = userEvent.setup();
    const sendFollowUp = vi.fn(async () => true);
    const { rerender, unmount } = render(
      <CheckoutWorkspace
        messageQueueClient={host}
        controller={controller({ sendFollowUp, turnStatus: "running" })}
        threadId={threadId}
      />,
    );
    const composer = screen.getByLabelText("Follow-up message");
    await user.type(composer, "First");
    await user.click(screen.getByRole("button", { name: "Send into the running turn" }));
    await waitFor(() => expect(composer).toHaveValue(""));
    await user.type(composer, "Second");
    expect(host.execute).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Send into the running turn" }));
    expect(await screen.findByText("2 messages in queue")).toBeVisible();
    rerender(
      <CheckoutWorkspace
        messageQueueClient={host}
        controller={controller({ sendFollowUp, turnStatus: "idle" })}
        threadId={threadId}
      />,
    );
    unmount();
    expect(sendFollowUp).not.toHaveBeenCalled();
    expect(host.execute).toHaveBeenCalledTimes(2);
    expect(host.execute.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        payload: expect.objectContaining({ mode: "code", prompt: "First" }),
      }),
    );
  });

  it("⌘↩ steers when the default is Queue, and the send button says it queues", async () => {
    writeTurnSendPreference("queue");
    try {
      const host = queueTestHost();
      const user = userEvent.setup();
      render(
        <CheckoutWorkspace
          messageQueueClient={host}
          controller={controller({ turnStatus: "running" })}
          threadId={threadId}
        />,
      );
      const composer = screen.getByLabelText("Follow-up message");
      await user.type(composer, "Wait for the next turn");
      await user.click(screen.getByRole("button", { name: "Queue for the next turn" }));
      await waitFor(() => expect(composer).toHaveValue(""));
      await user.type(composer, "Steer this one");
      await user.keyboard("{Meta>}{Enter}{/Meta}");
      await waitFor(() => expect(host.execute).toHaveBeenCalledTimes(2));
      expect(host.execute.mock.calls[0]?.[0]).toMatchObject({ timing: "next-turn" });
      expect(host.execute.mock.calls[1]?.[0]).not.toHaveProperty("timing");
    } finally {
      writeTurnSendPreference("steer");
    }
  });

  it("with ⌘↩ always, ⌘⇧↩ sends the opposite way to While a turn runs", async () => {
    writeComposerSendKey("mod-enter");
    writeTurnSendPreference("queue");
    try {
      const host = queueTestHost();
      const user = userEvent.setup();
      render(
        <CheckoutWorkspace
          messageQueueClient={host}
          controller={controller({ turnStatus: "running" })}
          threadId={threadId}
        />,
      );
      const composer = screen.getByLabelText("Follow-up message");
      await user.type(composer, "Wait for the next turn");
      // Enter breaks the line and sends nothing.
      await user.keyboard("{Enter}");
      expect(host.execute).not.toHaveBeenCalled();
      await user.keyboard("{Meta>}{Enter}{/Meta}");
      await waitFor(() => expect(host.execute).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(composer).toHaveValue(""));
      await user.type(composer, "Steer this one");
      await user.keyboard("{Meta>}{Shift>}{Enter}{/Shift}{/Meta}");
      await waitFor(() => expect(host.execute).toHaveBeenCalledTimes(2));
      expect(host.execute.mock.calls[0]?.[0]).toMatchObject({ timing: "next-turn" });
      expect(host.execute.mock.calls[1]?.[0]).not.toHaveProperty("timing");
    } finally {
      writeTurnSendPreference("steer");
    }
  });

  it("⌘⇧↩ sends the first queued message now, and with none queued sends the other way", async () => {
    writeComposerSendKey("mod-enter");
    const host = queueTestHost();
    const user = userEvent.setup();
    render(
      <CheckoutWorkspace
        messageQueueClient={host}
        controller={controller({ turnStatus: "running" })}
        threadId={threadId}
      />,
    );
    const composer = screen.getByLabelText("Follow-up message");
    // Nothing is queued: ⌘⇧↩ is the other send, which queues for the next turn.
    await user.type(composer, "Later");
    await user.keyboard("{Meta>}{Shift>}{Enter}{/Shift}{/Meta}");
    await waitFor(() => expect(host.execute).toHaveBeenCalledTimes(1));
    expect(host.execute.mock.calls[0]?.[0]).toMatchObject({
      kind: "enqueue",
      timing: "next-turn",
    });
    const queued = host.snapshot({ mode: "code", threadId }).items[0]?.messageId;
    await screen.findByText("1 message in queue");

    // With a message waiting, the same chord sends it now and keeps the draft.
    await user.type(composer, "More");
    await user.keyboard("{Meta>}{Shift>}{Enter}{/Shift}{/Meta}");
    await waitFor(() => expect(host.execute).toHaveBeenCalledTimes(2));
    expect(host.execute.mock.calls[1]?.[0]).toMatchObject({ kind: "send-now", messageId: queued });
    expect(composer).toHaveValue("More");
  });

  it("queues a message on an idle thread with a paused queue without the running-turn choice", async () => {
    writeTurnSendPreference("queue");
    try {
      const host = queueTestHost();
      host.publish(
        decodeThreadMessageQueueSnapshot({
          scope: { mode: "code", threadId },
          version: 1,
          paused: true,
          items: [],
        }),
      );
      const user = userEvent.setup();
      render(
        <CheckoutWorkspace
          messageQueueClient={host}
          controller={controller()}
          threadId={threadId}
        />,
      );
      const composer = screen.getByLabelText("Follow-up message");
      await user.type(composer, "After Resume");
      await user.click(await screen.findByRole("button", { name: "Queue message" }));
      await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
      expect(host.execute.mock.calls[0]?.[0]).toMatchObject({ kind: "enqueue" });
      expect(host.execute.mock.calls[0]?.[0]).not.toHaveProperty("timing");
    } finally {
      writeTurnSendPreference("steer");
    }
  });

  it("keeps newer draft attachments across a delayed queue acknowledgment", async () => {
    const host = queueTestHost();
    const response = Promise.withResolvers<ThreadMessageQueueResult>();
    host.execute.mockImplementationOnce(() => response.promise);
    const user = userEvent.setup();
    const attachments: CheckoutAttachmentClient = {
      putAttachment: vi.fn(async (input) => ({
        attachmentId: input.attachmentId,
        displayName: input.displayName,
        mediaType: input.mediaType,
        byteLength: input.bytes.byteLength,
        digest: "a".repeat(64),
      })),
      discardAttachment: vi.fn(async () => undefined),
      attachment: vi.fn(),
    };
    const { unmount } = render(
      <CheckoutWorkspace
        messageQueueClient={host}
        attachmentClient={attachments}
        controller={controller({ turnStatus: "running" })}
        threadId={threadId}
      />,
    );
    const composer = screen.getByLabelText("Follow-up message");
    await user.type(composer, "First");
    pasteImage(composer, "first.png");
    await screen.findByAltText("first.png");
    await user.click(screen.getByRole("button", { name: "Send into the running turn" }));
    await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
    expect(composer).toHaveValue("First");
    await user.clear(composer);
    await user.type(composer, "New draft");
    pasteImage(composer, "later.png");
    await screen.findByAltText("later.png");
    const command = host.execute.mock.calls[0]?.[0];
    if (command === undefined) throw new Error("Expected enqueue");
    await act(async () => {
      response.resolve(host.apply(command));
    });
    expect(composer).toHaveValue("New draft");
    expect(screen.queryByAltText("first.png")).not.toBeInTheDocument();
    expect(screen.getByAltText("later.png")).toBeVisible();
    unmount();
    expect(attachments.discardAttachment).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "releases only captured images after retry refusal with composer closed=%s",
    async (closed) => {
      const host = queueTestHost();
      host.execute.mockRejectedValueOnce(new Error("offline"));
      const response = Promise.withResolvers<ThreadMessageQueueResult>();
      host.execute.mockImplementationOnce(() => response.promise);
      const user = userEvent.setup();
      const attachments: CheckoutAttachmentClient = {
        putAttachment: vi.fn(async (input) => ({
          attachmentId: input.attachmentId,
          displayName: input.displayName,
          mediaType: input.mediaType,
          byteLength: input.bytes.byteLength,
          digest: "a".repeat(64),
        })),
        discardAttachment: vi.fn(async () => undefined),
        attachment: vi.fn(),
      };
      const { unmount } = render(
        <CheckoutWorkspace
          messageQueueClient={host}
          attachmentClient={attachments}
          controller={controller({ turnStatus: "running" })}
          threadId={threadId}
        />,
      );
      const composer = screen.getByLabelText("Follow-up message");
      await user.type(composer, "First");
      pasteImage(composer, "first.png");
      await screen.findByAltText("first.png");
      await user.click(screen.getByRole("button", { name: "Send into the running turn" }));
      await waitFor(() =>
        expect(screen.getByRole("region", { name: "Message queue" })).toHaveTextContent(
          /This computer has not confirmed/,
        ),
      );
      pasteImage(composer, "later.png");
      await screen.findByAltText("later.png");
      await user.click(screen.getByRole("button", { name: "Check queue" }));
      const command = host.execute.mock.calls[0]?.[0];
      if (command?.kind !== "enqueue") throw new Error("Expected enqueue");
      if (closed) unmount();
      await act(async () => {
        response.resolve({ status: "refused", requestId: command.requestId, reason: "queue-full" });
      });
      if (!closed) {
        await user.click(screen.getByRole("button", { name: "Remove first.png" }));
        expect(screen.getByAltText("later.png")).toBeVisible();
      }
      await waitFor(() => expect(attachments.discardAttachment).toHaveBeenCalledOnce());
      expect(attachments.discardAttachment).toHaveBeenCalledWith(
        threadId,
        command.payload.attachmentIds?.[0],
      );
    },
  );

  it("leaves a draft editable when the host queue is unavailable", async () => {
    const user = userEvent.setup();
    const sendFollowUp = vi.fn(async () => true);
    render(
      <CheckoutWorkspace
        controller={controller({ turnStatus: "running", sendFollowUp })}
        threadId={threadId}
      />,
    );
    await user.type(screen.getByLabelText("Follow-up message"), "Keep this");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Send into the running turn" })).toBeDisabled();
    expect(sendFollowUp).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Follow-up message")).toHaveValue("Keep this");
  });

  it("queues on an idle held queue or automatic compaction without running-turn timing, and holds manual compaction", async () => {
    writeTurnSendPreference("queue");
    try {
      const heldHost = queueTestHost();
      heldHost.publish(
        decodeThreadMessageQueueSnapshot({
          scope: { mode: "code", threadId },
          version: 1,
          paused: false,
          holdReason: "failed",
          items: [],
        }),
      );
      const user = userEvent.setup();
      const heldView = render(
        <CheckoutWorkspace
          messageQueueClient={heldHost}
          controller={controller()}
          threadId={threadId}
        />,
      );
      await user.type(screen.getByLabelText("Follow-up message"), "After hold");
      await user.click(await screen.findByRole("button", { name: "Queue message" }));
      await waitFor(() => expect(heldHost.execute).toHaveBeenCalledOnce());
      expect(heldHost.execute.mock.calls[0]?.[0]).toMatchObject({ kind: "enqueue" });
      expect(heldHost.execute.mock.calls[0]?.[0]).not.toHaveProperty("timing");
      heldView.unmount();

      const autoHost = queueTestHost();
      const autoView = render(
        <CompactingThread cause={{ kind: "window-fill", filledPercent: 85, thresholdPercent: 80 }}>
          <CheckoutWorkspace
            messageQueueClient={autoHost}
            controller={controller()}
            threadId={threadId}
          />
        </CompactingThread>,
      );
      await user.type(screen.getByLabelText("Follow-up message"), "After auto compact");
      await user.click(await screen.findByRole("button", { name: "Queue message" }));
      await waitFor(() => expect(autoHost.execute).toHaveBeenCalledOnce());
      expect(autoHost.execute.mock.calls[0]?.[0]).toMatchObject({ kind: "enqueue" });
      expect(autoHost.execute.mock.calls[0]?.[0]).not.toHaveProperty("timing");
      autoView.unmount();

      const manualSend = vi.fn(async () => true);
      const manualHost = queueTestHost();
      render(
        <CompactingThread>
          <CheckoutWorkspace
            messageQueueClient={manualHost}
            controller={controller({ sendFollowUp: manualSend })}
            threadId={threadId}
          />
        </CompactingThread>,
      );
      await user.type(screen.getByLabelText("Follow-up message"), "Blocked during manual compact");
      expect(screen.getByRole("button", { name: "Send follow-up" })).toBeDisabled();
      expect(manualHost.execute).not.toHaveBeenCalled();
      expect(manualSend).not.toHaveBeenCalled();
    } finally {
      writeTurnSendPreference("steer");
    }
  });

  it.each(["thread", "host"] as const)(
    "preserves the newly active draft and distinct host attachment ownership when a late checkout queue ack resolves after switching %s",
    async (switchKind) => {
      const firstQueueHost = queueTestHost();
      const secondQueueHost = switchKind === "host" ? queueTestHost() : firstQueueHost;
      const response = Promise.withResolvers<ThreadMessageQueueResult>();
      firstQueueHost.execute.mockImplementationOnce(() => response.promise);
      const makeAttachments = (): CheckoutAttachmentClient => ({
        putAttachment: vi.fn(async (input) => ({
          attachmentId: input.attachmentId,
          displayName: input.displayName,
          mediaType: input.mediaType,
          byteLength: input.bytes.byteLength,
          digest: "a".repeat(64),
        })),
        discardAttachment: vi.fn(async () => undefined),
        attachment: vi.fn(),
      });
      const firstAttachments = makeAttachments();
      const secondAttachments = switchKind === "host" ? makeAttachments() : firstAttachments;
      const user = userEvent.setup();
      const firstController = controller({ turnStatus: "running", pendingDraft: "" });
      const targetThreadId = switchKind === "thread" ? anotherThreadId : threadId;
      const baseView = firstController.activeView;
      if (baseView === undefined) throw new Error("Expected active view");
      const secondController = controller({
        turnStatus: "running",
        pendingDraft: "Keep second draft",
        activeView: {
          ...baseView,
          thread: { ...baseView.thread, id: targetThreadId },
        },
      });
      const { rerender } = render(
        <CheckoutWorkspace
          hostId={decodeHostId("local")}
          messageQueueClient={firstQueueHost}
          attachmentClient={firstAttachments}
          controller={firstController}
          threadId={threadId}
        />,
      );
      const composer = screen.getByLabelText("Follow-up message");
      await user.type(composer, "First draft");
      pasteImage(composer, "host-a.png");
      await screen.findByAltText("host-a.png");
      await user.click(screen.getByRole("button", { name: "Send into the running turn" }));
      await waitFor(() => expect(firstQueueHost.execute).toHaveBeenCalledOnce());
      const command = firstQueueHost.execute.mock.calls[0]?.[0];
      if (command === undefined) throw new Error("Expected enqueue");

      rerender(
        <CheckoutWorkspace
          hostId={decodeHostId(switchKind === "host" ? "remote-mac" : "local")}
          messageQueueClient={secondQueueHost}
          attachmentClient={secondAttachments}
          controller={secondController}
          threadId={targetThreadId}
        />,
      );
      const nextComposer = screen.getByLabelText("Follow-up message");
      expect(nextComposer).toHaveValue("Keep second draft");
      expect(screen.queryByAltText("host-a.png")).not.toBeInTheDocument();
      pasteImage(nextComposer, "host-b.png");
      await screen.findByAltText("host-b.png");

      await act(async () => {
        response.resolve(firstQueueHost.apply(command));
      });
      expect(screen.getByLabelText("Follow-up message")).toHaveValue("Keep second draft");
      expect(screen.getByAltText("host-b.png")).toBeVisible();
      expect(secondController.setPendingDraft).not.toHaveBeenCalledWith("");
      if (switchKind === "host") {
        expect(secondQueueHost.execute).not.toHaveBeenCalled();
        expect(secondAttachments.putAttachment).toHaveBeenCalledOnce();
      }
      expect(firstAttachments.discardAttachment).not.toHaveBeenCalled();
      expect(secondAttachments.discardAttachment).not.toHaveBeenCalled();
    },
  );

  it("discards only host A's attachment on host A's client when a delayed refusal resolves after switching to host B with the same thread ID", async () => {
    const firstQueueHost = queueTestHost();
    const secondQueueHost = queueTestHost();
    const response = Promise.withResolvers<ThreadMessageQueueResult>();
    firstQueueHost.execute.mockImplementationOnce(() => response.promise);
    const makeAttachments = (): CheckoutAttachmentClient => ({
      putAttachment: vi.fn(async (input) => ({
        attachmentId: input.attachmentId,
        displayName: input.displayName,
        mediaType: input.mediaType,
        byteLength: input.bytes.byteLength,
        digest: "a".repeat(64),
      })),
      discardAttachment: vi.fn(async () => undefined),
      attachment: vi.fn(),
    });
    const firstAttachments = makeAttachments();
    const secondAttachments = makeAttachments();
    const user = userEvent.setup();
    const firstController = controller({ turnStatus: "running", pendingDraft: "" });
    const secondController = controller({ turnStatus: "running", pendingDraft: "Host B draft" });
    const { rerender } = render(
      <CheckoutWorkspace
        hostId={decodeHostId("local")}
        messageQueueClient={firstQueueHost}
        attachmentClient={firstAttachments}
        controller={firstController}
        threadId={threadId}
      />,
    );
    const composer = screen.getByLabelText("Follow-up message");
    await user.type(composer, "Host A message");
    pasteImage(composer, "host-a.png");
    await screen.findByAltText("host-a.png");
    await user.click(screen.getByRole("button", { name: "Send into the running turn" }));
    await waitFor(() => expect(firstQueueHost.execute).toHaveBeenCalledOnce());
    const command = firstQueueHost.execute.mock.calls[0]?.[0];
    if (command?.kind !== "enqueue") throw new Error("Expected enqueue");

    rerender(
      <CheckoutWorkspace
        hostId={decodeHostId("remote-mac")}
        messageQueueClient={secondQueueHost}
        attachmentClient={secondAttachments}
        controller={secondController}
        threadId={threadId}
      />,
    );
    const hostBComposer = screen.getByLabelText("Follow-up message");
    pasteImage(hostBComposer, "host-b.png");
    await screen.findByAltText("host-b.png");

    await act(async () => {
      response.resolve({
        status: "refused",
        requestId: command.requestId,
        reason: "queue-full",
      });
    });

    await waitFor(() => expect(firstAttachments.discardAttachment).toHaveBeenCalledOnce());
    expect(firstAttachments.discardAttachment).toHaveBeenCalledWith(
      threadId,
      command.payload.attachmentIds?.[0],
    );
    expect(secondAttachments.discardAttachment).not.toHaveBeenCalled();
    expect(secondQueueHost.execute).not.toHaveBeenCalled();
    expect(screen.getByAltText("host-b.png")).toBeVisible();
    expect(screen.getByLabelText("Follow-up message")).toHaveValue("Host B draft");
  });

  it("sends only the attachments staged at submission start when another file is added during Compact first preparation", async () => {
    const user = userEvent.setup();
    const host = queueTestHost();
    let resolveCompact: (outcome: "started") => void = () => undefined;
    const compactFirst = vi.fn(
      () =>
        new Promise<"started">((resolve) => {
          resolveCompact = resolve;
        }),
    );
    const compactionController = {
      state: compactionStateFixture(contextFixture().subject, {
        compaction: { status: "available" },
        executor: {
          kind: "runtime",
          driverKind: "claude",
          providerInstanceId: contextFixture().modelLimits.providerInstanceId,
          modelId: "claude-test",
        },
        returnOffer: { cacheExpiresAt: "2026-07-18T19:00:00.000Z" },
      }),
      starting: false,
      stateUnknown: false,
      compact: vi.fn(async () => undefined),
      compactFirst,
    };
    const attachments: CheckoutAttachmentClient = {
      putAttachment: vi.fn(async (input) => ({
        attachmentId: input.attachmentId,
        displayName: input.displayName,
        mediaType: input.mediaType,
        byteLength: input.bytes.byteLength,
        digest: "a".repeat(64),
      })),
      discardAttachment: vi.fn(async () => undefined),
      attachment: vi.fn(),
    };
    render(
      <CheckoutWorkspace
        messageQueueClient={host}
        attachmentClient={attachments}
        controller={controller()}
        threadId={threadId}
      />,
      {
        wrapper: ({ children }) => (
          <ComposerContextMeterProvider
            compaction={{
              controller: compactionController,
              names: { provider: () => undefined, model: () => undefined },
            }}
            status="not-planned"
            subjectKey="returning-checkout-thread"
          >
            <ComposerContextMeterGate enabled>{children}</ComposerContextMeterGate>
          </ComposerContextMeterProvider>
        ),
      },
    );

    const composer = screen.getByLabelText("Follow-up message");
    await user.type(composer, "First with image");
    pasteImage(composer, "first.png");
    await screen.findByAltText("first.png");
    const firstAttachmentId = vi.mocked(attachments.putAttachment).mock.calls[0]?.[0]?.attachmentId;
    expect(firstAttachmentId).toBeDefined();

    await user.keyboard("{Enter}");
    await waitFor(() => expect(compactFirst).toHaveBeenCalledOnce());

    // Add a second file while Compact first preparation is still blocked.
    pasteImage(composer, "second.png");
    await screen.findByAltText("second.png");

    await act(async () => resolveCompact("started"));

    await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
    expect(host.execute.mock.calls[0]?.[0]).toMatchObject({
      kind: "enqueue",
      payload: {
        mode: "code",
        prompt: "First with image",
        attachmentIds: [firstAttachmentId],
      },
    });
    expect(screen.queryByAltText("first.png")).not.toBeInTheDocument();
    expect(screen.getByAltText("second.png")).toBeVisible();
    expect(attachments.discardAttachment).not.toHaveBeenCalled();
  });

  it("recovers a refused checkout receipt after remount and discards only its original attachments once", async () => {
    const host = queueTestHost();
    host.execute.mockRejectedValueOnce(new Error("offline"));
    const user = userEvent.setup();
    const attachments: CheckoutAttachmentClient = {
      putAttachment: vi.fn(async (input) => ({
        attachmentId: input.attachmentId,
        displayName: input.displayName,
        mediaType: input.mediaType,
        byteLength: input.bytes.byteLength,
        digest: "a".repeat(64),
      })),
      discardAttachment: vi.fn(async () => undefined),
      attachment: vi.fn(),
    };
    const first = render(
      <CheckoutWorkspace
        messageQueueClient={host}
        attachmentClient={attachments}
        controller={controller({ turnStatus: "running" })}
        threadId={threadId}
      />,
    );
    const composer = screen.getByLabelText("Follow-up message");
    await user.type(composer, "Retry me");
    pasteImage(composer, "original.png");
    await screen.findByAltText("original.png");
    await user.click(screen.getByRole("button", { name: "Send into the running turn" }));
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Message queue" })).toHaveTextContent(
        /This computer has not confirmed/,
      ),
    );
    const command = host.execute.mock.calls[0]?.[0];
    if (command?.kind !== "enqueue") throw new Error("Expected enqueue");
    first.unmount();

    host.execute.mockImplementationOnce(async (retried) => ({
      status: "refused",
      requestId: retried.requestId,
      reason: "queue-full",
    }));
    render(
      <CheckoutWorkspace
        messageQueueClient={host}
        attachmentClient={attachments}
        controller={controller({ turnStatus: "running" })}
        threadId={threadId}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Check queue" }));
    await waitFor(() => expect(attachments.discardAttachment).toHaveBeenCalledOnce());
    expect(attachments.discardAttachment).toHaveBeenCalledWith(
      threadId,
      command.payload.attachmentIds?.[0],
    );
  });

  it("keeps the draft recoverable and leaves pending approvals untouched when an older host lacks the queue route", async () => {
    const user = userEvent.setup();
    const sendFollowUp = vi.fn(async () => true);
    const declineProviderApproval = vi.fn(async () => "delivered" as const);
    const answerProviderRequest = vi.fn(
      async () => true,
    ) as CheckoutThreadController["answerProviderRequest"];
    const olderHost = {
      read: vi.fn(async () => {
        throw new Error("404");
      }),
      execute: vi.fn(),
    };
    render(
      <CheckoutWorkspace
        messageQueueClient={olderHost}
        controller={controller({
          turnStatus: "running",
          sendFollowUp,
          declineProviderApproval,
          answerProviderRequest,
          providerRequests: [
            {
              kind: "approval",
              approvalId: decodeCodeApprovalId("a1111111-1111-4111-8111-111111111111"),
              summary: "Run tests.",
            },
          ],
        })}
        threadId={threadId}
      />,
    );
    const composer = screen.getByLabelText("Follow-up message");
    await user.type(composer, "Do not fall back");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Send into the running turn" })).toBeDisabled();
    expect(composer).toHaveValue("Do not fall back");
    expect(sendFollowUp).not.toHaveBeenCalled();
    expect(olderHost.execute).not.toHaveBeenCalled();
    expect(declineProviderApproval).not.toHaveBeenCalled();
    expect(answerProviderRequest).not.toHaveBeenCalled();
  });

  it("keeps the queued message and pending approvals when Send now via shortcut is refused", async () => {
    writeTurnSendPreference("queue");
    try {
      const user = userEvent.setup();
      const host = queueTestHost();
      const declineProviderApproval = vi.fn(async () => "delivered" as const);
      const answerProviderRequest = vi.fn(
        async () => true,
      ) as CheckoutThreadController["answerProviderRequest"];
      render(
        <CheckoutWorkspace
          messageQueueClient={host}
          controller={controller({
            turnStatus: "running",
            declineProviderApproval,
            answerProviderRequest,
            providerRequests: [
              {
                kind: "approval",
                approvalId: decodeCodeApprovalId("a2222222-2222-4222-8222-222222222222"),
                summary: "Run tests.",
              },
            ],
          })}
          threadId={threadId}
        />,
      );
      const composer = screen.getByLabelText("Follow-up message");
      await user.type(composer, "Wait for next");
      await user.click(screen.getByRole("button", { name: "Queue for the next turn" }));
      await screen.findByRole("button", { name: "Show queued messages" });
      host.execute.mockImplementationOnce(async (command) => ({
        status: "refused",
        requestId: command.requestId,
        reason: "invalid-payload",
        message: "This computer's Octant does not offer Send now yet. Update it to use Send now.",
      }));
      await user.click(composer);
      await user.keyboard("{Meta>}{Shift>}{Enter}{/Shift}{/Meta}");
      await waitFor(() =>
        expect(document.querySelector(".thread-message-queue__pill")).toHaveTextContent(
          "does not offer Send now yet",
        ),
      );
      expect(host.snapshot({ mode: "code", threadId }).items).toHaveLength(1);
      expect(declineProviderApproval).not.toHaveBeenCalled();
      expect(answerProviderRequest).not.toHaveBeenCalled();
    } finally {
      writeTurnSendPreference("steer");
    }
  });
});

describe("CheckoutWorkspace", () => {
  it("keeps Office editing tied to a live checkout outside Plan, including the running turn", () => {
    const base = controller();
    const view = base.activeView;
    if (!view) throw new Error("Expected a Code view");
    const pane = (overrides: Partial<CheckoutThreadController> = {}) => (
      <DocumentComposerProvider scope="code">
        <DocumentPaneActive value={true}>
          <CheckoutWorkspace controller={{ ...base, ...overrides }} threadId={threadId} />
        </DocumentPaneActive>
        <DocumentComposerContext.Consumer>
          {(composer) => (
            <output aria-label="Office editing">
              {!composer
                ? "closed"
                : composer.reconnecting
                  ? "waiting"
                  : composer.canEditOffice
                    ? "enabled"
                    : "read only"}
            </output>
          )}
        </DocumentComposerContext.Consumer>
      </DocumentComposerProvider>
    );
    const { rerender } = render(pane());
    const editing = () => screen.getByLabelText("Office editing").textContent;
    expect(editing()).toBe("enabled");
    rerender(pane({ status: "disconnected" }));
    expect(editing()).toBe("waiting");
    rerender(
      pane({ activeView: { ...view, thread: { ...view.thread, executionPolicy: "plan" } } }),
    );
    expect(editing()).toBe("read only");
    rerender(
      pane({
        turnStatus: "running",
        conversation: [{ id: "question", role: "user", text: "Review", executionPolicy: "plan" }],
      }),
    );
    expect(editing()).toBe("read only");
    rerender(
      pane({
        activeView: { ...view, checkout: { ...view.checkout, availability: "unavailable" } },
      }),
    );
    expect(editing()).toBe("read only");
    rerender(pane());
    expect(editing()).toBe("enabled");
  });

  it("keeps the thread's guardrail level and its other facts in one info panel opened from the plus menu", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <CheckoutWorkspace controller={controller()} threadId={threadId} />,
    );
    const level = await screen.findByText(/Ask first|Auto|Accept edits|Plan|Full access/, {
      selector: ".guardrail-level__mode",
    });
    // A closed panel has no accessible name to find it by.
    const panel = container.querySelector<HTMLElement>(".thread-info__rows")!;
    // Nothing about the thread floats on the page: the level, the access
    // details and continuing elsewhere are rows of the one panel.
    expect(panel).toContainElement(level);
    expect(level).not.toBeVisible();
    // The panel is above the composer's box, not in its strip: the strip
    // restyles every control inside it, and the panel's fields keep their own.
    expect(container.querySelector(".thread-composer")).toContainElement(panel);
    expect(container.querySelector(".thread-composer__surface")).not.toContainElement(panel);
    expect(
      screen.getByRole("button", { name: /Continue elsewhere/, hidden: true }),
    ).not.toBeVisible();

    // The strip holds no button for it: the + menu offers it.
    expect(
      screen.queryByRole("button", { name: "Thread info", hidden: true }),
    ).not.toBeInTheDocument();
    await chooseFromPlus(user, "Thread info");

    expect(level).toBeVisible();
    expect(screen.getByRole("region", { name: "Thread info" })).toBe(panel);
    expect(within(panel).getByRole("button", { name: "Access details" })).toBeVisible();
    expect(within(panel).getByRole("button", { name: /Continue elsewhere/ })).toBeVisible();

    await user.keyboard("{Escape}");

    expect(level).not.toBeVisible();
  });

  it("counts a running checkout turn's time from its own start and names no clock when it has none", async () => {
    const startedAt = new Date(Date.now() - 65_000).toISOString();
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "running",
              role: "assistant",
              text: "",
              status: "incomplete",
              startedAt,
              at: startedAt,
            },
          ],
        })}
        threadId={threadId}
      />,
    );

    expect(await screen.findByText("Working")).toBeVisible();
    expect(screen.getByText(/^1m \d+s$/)).toBeVisible();
  });

  it("shows how long a completed checkout turn worked and leaves unsettled turns without a duration", async () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "completed",
              role: "assistant",
              text: "The fix is ready.",
              status: "completed",
              startedAt: "2026-09-30T08:00:00.000Z",
              at: "2026-09-30T08:01:12.000Z",
            },
            {
              id: "waiting",
              role: "assistant",
              text: "Waiting for approval.",
              status: "waiting",
              startedAt: "2026-09-30T08:02:00.000Z",
              at: "2026-09-30T08:03:00.000Z",
            },
          ],
        })}
        threadId={threadId}
      />,
    );

    expect(await screen.findByText("Worked for 1m 12s")).toBeVisible();
    expect(screen.getAllByText(/Worked for/)).toHaveLength(1);
  });

  it("re-reads the thread's Canvas cards once a running reply settles", async () => {
    const threadReferenceCards = vi.fn(async () => ({ cards: [] }));
    const reply = (status: "incomplete" | "completed") =>
      controller({
        conversation: [{ id: "reply", role: "assistant", text: "Drafting the plan.", status }],
      });
    const { rerender } = render(
      <CheckoutWorkspace
        canvasClient={{ threadReferenceCards } as never}
        controller={reply("incomplete")}
        threadId={threadId}
      />,
    );
    await waitFor(() => expect(threadReferenceCards).toHaveBeenCalledTimes(1));
    expect(threadReferenceCards).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "code", threadId: String(threadId) }),
    );

    rerender(
      <CheckoutWorkspace
        canvasClient={{ threadReferenceCards } as never}
        controller={reply("completed")}
        threadId={threadId}
      />,
    );
    await waitFor(() => expect(threadReferenceCards).toHaveBeenCalledTimes(2));
  });

  it("keeps the starting profile in the access menu, and stays quiet when it has none", async () => {
    const user = userEvent.setup();
    const profileId = "60000000-0000-4000-8000-000000000001";
    const withProfile = controller();
    const { rerender } = render(
      <AgentProfileNamesProvider profiles={[{ id: profileId, displayName: "Reviewer" } as never]}>
        <CheckoutWorkspace
          controller={
            {
              ...withProfile,
              activeView: {
                ...withProfile.activeView,
                thread: { ...withProfile.activeView!.thread, profileId },
              },
            } as never
          }
          providerGroups={[providerGroup()]}
          threadId={threadId}
        />
      </AgentProfileNamesProvider>,
    );
    expect(screen.queryByText("Reviewer")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Access:/ }));
    expect(await screen.findByText("Started under Reviewer")).toBeVisible();
    await user.keyboard("{Escape}");

    rerender(
      <AgentProfileNamesProvider profiles={[{ id: profileId, displayName: "Reviewer" } as never]}>
        <CheckoutWorkspace
          controller={controller()}
          providerGroups={[providerGroup()]}
          threadId={threadId}
        />
      </AgentProfileNamesProvider>,
    );
    expect(screen.queryByText("Reviewer")).toBeNull();
  });

  it("reads the model, then the approval control, then the context ring in the box's one row", () => {
    render(
      <CheckoutWorkspace
        controller={controller()}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );
    // One row under the prompt: add, the model's name, the approval control and
    // the context ring when it shows.
    const attach = screen.getByRole("button", { name: /^Add attachment/ });
    const access = screen.getByRole("button", { name: /^Access:/ });
    const model = screen.getByRole("button", { name: "Provider and model" });
    const follows = (before: Node, after: Node) =>
      (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(attach, model)).toBe(true);
    expect(follows(model, access)).toBe(true);
    const ring = screen.queryByRole("button", { name: /context usage/i });
    if (ring !== null) expect(follows(access, ring)).toBe(true);
  });

  it.each(["running", "waiting"])(
    "disables the model picker while a turn is busy: %s",
    (turnStatus) => {
      render(
        <CheckoutWorkspace
          controller={controller({ turnStatus: turnStatus as "running" | "waiting" })}
          providerGroups={[providerGroup()]}
          threadId={threadId}
        />,
      );
      expect(screen.getByRole("button", { name: "Provider and model" })).toBeDisabled();
    },
  );

  it("leaves the model picker enabled while idle", () => {
    render(
      <CheckoutWorkspace
        controller={controller()}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );
    expect(screen.getByRole("button", { name: "Provider and model" })).toBeEnabled();
  });

  it("renders the conversation center and sends follow-ups through the controller", async () => {
    const user = userEvent.setup();
    const sendFollowUp = vi.fn(async () => true);
    const setPendingDraft = vi.fn();
    render(
      <CheckoutWorkspace
        controller={controller({ sendFollowUp, setPendingDraft })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );

    expect(screen.getByRole("log")).toHaveTextContent("find bugs in this repo");
    expect(screen.getByRole("button", { name: "Provider and model" })).toBeVisible();
    // Opening a surface is the tab launcher's job, so no row of openers is
    // rendered above the conversation.
    expect(screen.queryByRole("button", { name: "Changes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Terminal" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Browser" })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Follow-up message"), "check tests too");
    await user.click(screen.getByRole("button", { name: "Send follow-up" }));
    expect(sendFollowUp).toHaveBeenCalledWith("check tests too", [], [], [], "approval-gated");
  });

  it("offers Set up a provider where no provider can run, as Chat and Work do", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    render(
      <CheckoutWorkspace
        controller={controller()}
        onOpenSettings={onOpenSettings}
        providerGroups={[]}
        serverUrl="http://127.0.0.1:4000"
        threadId={threadId}
        windowCapability="capability"
      />,
    );
    await user.click(screen.getByRole("button", { name: "Set up a provider" }));
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });

  it("keeps Thread actions in the pane header's place, or in a row of its own where none is drawn", async () => {
    const user = userEvent.setup();
    const props = {
      controller: controller(),
      providerGroups: [providerGroup()],
      serverUrl: "http://127.0.0.1:4000",
      threadId,
      windowCapability: "capability",
    };
    // A Zen card draws no pane header, so the button keeps its own row.
    const { unmount } = render(<CheckoutWorkspace {...props} />);
    const own = screen.getByRole("button", { name: "Thread actions" });
    expect(own.closest(".conversation-workspace__thread-actions")).not.toBeNull();
    await user.click(own);
    expect(await screen.findByRole("menuitem", { name: "Hand off…" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Export…" })).toBeVisible();
    unmount();

    const place = document.createElement("div");
    document.body.append(place);
    try {
      render(
        <ThreadHeaderActionsContext.Provider value={place}>
          <CheckoutWorkspace {...props} />
        </ThreadHeaderActionsContext.Provider>,
      );
      expect(within(place).getByRole("button", { name: "Thread actions" })).toBeVisible();
      expect(screen.getAllByRole("button", { name: "Thread actions" })).toHaveLength(1);
    } finally {
      place.remove();
    }
  });

  it("counts a spoken message as sent once the host takes it, however its turn ends", async () => {
    const call = callableThread(THREAD_ROUTE.checkout, String(threadId));
    const sendFollowUp = vi
      .fn<CheckoutThreadController["sendFollowUp"]>()
      .mockImplementationOnce(async (...sent) => {
        sent[13]?.onAccepted("turn");
        return false;
      })
      .mockImplementationOnce(async (...sent) => {
        sent[13]?.onRefused?.("The provider is signed out.");
        return false;
      });
    render(<CheckoutWorkspace controller={controller({ sendFollowUp })} threadId={threadId} />, {
      wrapper: call.Window,
    });
    expect(call.target().canSubmit).toBe(true);
    // Offered again, a message that ran would run twice.
    expect(await call.target().submitUtterance("spoken-1", "Check tests too.")).toEqual({
      ok: true,
      messageId: "turn",
    });
    expect(await call.target().submitUtterance("spoken-2", "Tidy up.")).toEqual({
      ok: false,
      message: "The provider is signed out.",
    });
  });

  it("tells a call how its turns ended, and which queued message a spoken one became", async () => {
    const scope = { mode: "code", threadId } as const;
    const earlier = crypto.randomUUID();
    const host = queueTestHost();
    host.publish(
      decodeThreadMessageQueueSnapshot({
        scope,
        version: 1,
        paused: false,
        items: [
          {
            messageId: earlier,
            status: "queued",
            revision: 0,
            createdAt: "2026-10-03T10:00:00.000Z",
            payload: { mode: "code", prompt: "Tidy up." },
          },
        ],
      }),
    );
    const conversation = [
      { id: "turn:user", role: "user", text: "Time the search", operationId: "turn" },
      {
        id: "turn:assistant",
        role: "assistant",
        text: "The first run took",
        status: "failed",
        operationId: "turn",
      },
    ] as never;
    const call = callableThread(THREAD_ROUTE.checkout, String(threadId));
    render(
      <CheckoutWorkspace
        controller={controller({ conversation })}
        messageQueueClient={host}
        threadId={threadId}
      />,
      { wrapper: call.Window },
    );
    await waitFor(() => expect(call.target().thread?.awaitedMessageIds).toEqual([earlier]));
    expect(call.target().thread?.turns).toEqual([
      { messageIds: ["turn"], ended: { key: "turn", failed: true } },
    ]);

    const sent = await act(() => call.target().submitUtterance("spoken-1", "Check tests too."));
    const spoken = host.snapshot(scope).items.at(-1);
    expect(spoken?.payload?.prompt).toBe("Check tests too.");
    expect(sent).toEqual({ ok: true, messageId: spoken?.messageId });
    expect(call.target().thread?.awaitedMessageIds).toEqual([earlier, spoken?.messageId]);
  });

  it("tells a call that a turn has failed once its saved session is refused", async () => {
    const conversation = [
      { id: "turn:user", role: "user", text: "Tidy up.", operationId: "turn" },
      {
        id: "turn:assistant",
        role: "assistant",
        text: "Opening the thread.",
        status: "waiting",
        operationId: "turn",
      },
    ] as never;
    const call = callableThread(THREAD_ROUTE.checkout, String(threadId));
    const workspace = (refused: Partial<CheckoutThreadController> = {}) => (
      <CheckoutWorkspace
        controller={controller({ conversation, turnStatus: "waiting", ...refused })}
        threadId={threadId}
      />
    );
    const { rerender } = render(workspace(), { wrapper: call.Window });
    expect(call.target().thread?.turns).toEqual([{ messageIds: ["turn"] }]);
    rerender(workspace({ turnErrorCategory: "stale" }));
    await waitFor(() =>
      expect(call.target().thread?.turns).toEqual([
        { messageIds: ["turn"], ended: { key: "turn", failed: true } },
      ]),
    );
  });

  describe("a thread whose endpoint waits for Octant Harness", () => {
    const off =
      "Octant Harness is off. Turn it on in Settings › Octant Harness, or choose another model.";
    const waiting = (workspace: ReactElement, computer?: string) => (
      <OctantHarnessOffContext value={{ accounts: new Set([providerId]), computer }}>
        {workspace}
      </OctantHarnessOffContext>
    );

    it("says so over the message box and holds Send, also while a turn runs, until it has another model", async () => {
      const user = userEvent.setup();
      const sendFollowUp = vi.fn(async () => true);
      const queue = queueTestHost();
      const base = controller({ sendFollowUp });
      const thread = base.activeView!.thread;
      const workspace = (overrides: Partial<CheckoutThreadController> = {}) =>
        waiting(
          <CheckoutWorkspace
            controller={{ ...base, ...overrides }}
            messageQueueClient={queue}
            providerGroups={[alternateProviderGroup()]}
            threadId={threadId}
          />,
        );
      const { rerender } = render(workspace());
      expect(noticePill()).toHaveTextContent(off);
      await user.type(screen.getByLabelText("Follow-up message"), "check tests too");
      expect(screen.getByRole("button", { name: "Send follow-up" })).toBeDisabled();
      await user.keyboard("{Enter}");
      expect(sendFollowUp).not.toHaveBeenCalled();

      // The turn that runs goes on and can be stopped. The next message waits.
      rerender(workspace({ turnStatus: "running" }));
      expect(noticePill()).toHaveTextContent(off);
      expect(screen.getByRole("button", { name: "Stop turn" })).toBeEnabled();
      await user.keyboard("{Enter}");
      expect(queue.execute).not.toHaveBeenCalled();
      expect(sendFollowUp).not.toHaveBeenCalled();

      rerender(
        workspace({
          activeView: {
            ...base.activeView!,
            thread: {
              ...thread,
              providerInstanceId: alternateProviderId,
              modelId: alternateModelId,
            },
          },
        }),
      );
      expect(screen.queryByText(off)).not.toBeInTheDocument();
      await user.keyboard("{Enter}");
      await waitFor(() => expect(sendFollowUp).toHaveBeenCalledOnce());
    });

    it("names the paired computer whose switch it is, and leaves an archived thread to its own notice", () => {
      const base = controller();
      const workspace = (lifecycle: "active" | "archived") =>
        waiting(
          <CheckoutWorkspace
            controller={{
              ...base,
              activeView: {
                ...base.activeView!,
                thread: { ...base.activeView!.thread, lifecycle },
              },
            }}
            providerGroups={[alternateProviderGroup()]}
            threadId={threadId}
          />,
          "Studio",
        );
      const { rerender } = render(workspace("active"));
      expect(noticePill()).toHaveTextContent(
        "Octant Harness is off on Studio. Turn it on there in Settings › Octant Harness, or choose another model.",
      );

      rerender(workspace("archived"));
      expect(noticePill()).toHaveTextContent("This thread is archived.");
      expect(screen.queryByText(/Octant Harness is off/)).not.toBeInTheDocument();
    });

    it("takes no spoken message either, and tells a call why, except on an archived thread", async () => {
      const call = callableThread(THREAD_ROUTE.checkout, String(threadId));
      const sendFollowUp = vi.fn(async () => true);
      const base = controller({ sendFollowUp });
      const view = base.activeView!;
      const workspace = (thread: Partial<typeof view.thread> = {}) =>
        waiting(
          <CheckoutWorkspace
            controller={{ ...base, activeView: { ...view, thread: { ...view.thread, ...thread } } }}
            threadId={threadId}
          />,
        );
      const { rerender } = render(workspace(), { wrapper: call.Window });
      expect(call.target()).toMatchObject({ canSubmit: false, heldReason: off });
      expect(await call.target().submitUtterance("spoken-1", "Check tests too.")).toEqual({
        ok: false,
        message: off,
      });
      expect(sendFollowUp).not.toHaveBeenCalled();

      rerender(workspace({ providerInstanceId: alternateProviderId, modelId: alternateModelId }));
      await waitFor(() => expect(call.target().canSubmit).toBe(true));
      await act(async () => {
        await call.target().submitUtterance("spoken-2", "Check tests too.");
      });
      expect(sendFollowUp).toHaveBeenCalledOnce();
      const sent = sendFollowUp.mock.calls[0] as ReadonlyArray<unknown> | undefined;
      expect(sent?.[0]).toBe("Check tests too.");
      // Sent from outside the composer, so the person's draft is left alone.
      expect(sent?.[13]).toMatchObject({ onAccepted: expect.any(Function) });

      rerender(workspace({ lifecycle: "archived" }));
      await waitFor(() => expect(call.target().canSubmit).toBe(false));
      expect(call.target().heldReason).toBeUndefined();
    });

    it("still takes a request to move the thread, which goes to no model", async () => {
      const move = movePromptFixture(threadId);
      const user = userEvent.setup();
      render(
        waiting(
          <CheckoutWorkspace
            controller={controller()}
            messageQueueClient={queueTestHost()}
            threadId={threadId}
          />,
        ),
        { wrapper: move.Scope },
      );
      expect(noticePill()).toHaveTextContent(off);
      await user.click(screen.getByLabelText("Follow-up message"));
      await user.paste('Please move this thread to @"Office Mac" and continue');
      expect(screen.queryByText(off)).not.toBeInTheDocument();
      await user.keyboard("{Enter}");
      expect(move.open).toHaveBeenCalledOnce();
    });
  });

  describe("a thread whose worktree was cleaned up", () => {
    const withCleanup = (overrides: Partial<CheckoutThreadController> = {}) => {
      const base = controller();
      return controller({
        activeView: { ...base.activeView!, worktreeCleanup: "cleaned-up" },
        ...overrides,
      });
    };

    it("says so in the composer's pill, holds sending, and restores the worktree from it", async () => {
      const user = userEvent.setup();
      const sendFollowUp = vi.fn(async () => true);
      const reloadThreadView = vi.fn(async () => undefined);
      const restores: unknown[] = [];
      const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        if (!String(input).endsWith("/api/code/cleaned-up-worktrees/restore")) {
          return new Response(null, { status: 404 });
        }
        restores.push({ method: init?.method, body: JSON.parse(String(init?.body)) });
        return Response.json({ kind: "cleaned-up-worktree-restored", threadId });
      });
      try {
        render(
          <CheckoutWorkspace
            controller={withCleanup({ sendFollowUp, reloadThreadView })}
            providerGroups={[providerGroup()]}
            serverUrl="http://127.0.0.1:4000"
            threadId={threadId}
            windowCapability="capability"
          />,
        );
        expect(screen.getByText(cleanedUpWorktreeSentence("cleaned-up"))).toBeVisible();
        await user.type(screen.getByLabelText("Follow-up message"), "check tests too");
        expect(screen.getByRole("button", { name: "Send follow-up" })).toBeDisabled();
        await user.keyboard("{Enter}");
        expect(sendFollowUp).not.toHaveBeenCalled();

        await user.click(screen.getByRole("button", { name: "Restore worktree" }));
        await waitFor(() => expect(reloadThreadView).toHaveBeenCalledWith(threadId));
        expect(restores).toEqual([{ method: "POST", body: { threadId, confirmed: true } }]);
      } finally {
        fetch.mockRestore();
      }
    });

    it("waits for an archived thread's Restore before it offers Restore worktree", async () => {
      const user = userEvent.setup();
      const sendFollowUp = vi.fn(async () => true);
      const restore = vi.fn(async () => true);
      const base = withCleanup({ sendFollowUp });
      render(
        <ArchivedThreadRestoreContext.Provider value={restore}>
          <CheckoutWorkspace
            controller={{
              ...base,
              activeView: {
                ...base.activeView!,
                thread: {
                  ...base.activeView!.thread,
                  lifecycle: "archived",
                  completedAt: "2026-08-01T10:00:00.000Z" as never,
                },
              },
            }}
            providerGroups={[providerGroup()]}
            serverUrl="http://127.0.0.1:4000"
            threadId={threadId}
            windowCapability="capability"
          />
        </ArchivedThreadRestoreContext.Provider>,
      );
      const pill = noticePill();
      expect(pill).toHaveTextContent("This thread is archived.");
      // One Restore at a time: the worktree's message and the Settled line follow it.
      expect(screen.queryByText(cleanedUpWorktreeSentence("cleaned-up"))).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Restore worktree" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Un-settle" })).not.toBeInTheDocument();

      await user.type(screen.getByLabelText("Follow-up message"), "check tests too");
      expect(screen.getByRole("button", { name: "Send follow-up" })).toBeDisabled();
      await user.keyboard("{Enter}");
      expect(sendFollowUp).not.toHaveBeenCalled();

      await user.click(within(pill).getByRole("button", { name: "Restore" }));
      expect(restore).toHaveBeenCalledWith({
        mode: "code",
        threadId: String(threadId),
        title: "find bugs in this repo",
      });
    });

    it("gives an unproved device the sentence without the button", () => {
      render(
        <CheckoutWorkspace
          controller={withCleanup()}
          pairedDevice
          providerGroups={[providerGroup()]}
          serverUrl="http://127.0.0.1:4000"
          threadId={threadId}
          windowCapability="capability"
        />,
      );
      expect(screen.getByText(cleanedUpWorktreeSentence("cleaned-up"))).toBeVisible();
      expect(screen.queryByRole("button", { name: "Restore worktree" })).not.toBeInTheDocument();
    });

    /** A session's port: what the host answers a restore sent over it. */
    const restorePort = (answer: () => Promise<unknown>) => ({
      baseUrl: "http://127.0.0.1",
      windowCapability: "",
      fetch: vi.fn(async (_input: unknown, _init?: unknown) => {
        const value = await answer();
        return value === undefined ? new Response(null, { status: 500 }) : Response.json(value);
      }) as unknown as typeof globalThis.fetch,
    });

    it("offers the button to a device the host's own person paired, over its session, and restores from it", async () => {
      const user = userEvent.setup();
      const worktreePort = restorePort(async () => ({
        kind: "cleaned-up-worktree-restored",
        threadId,
      }));
      // The session has neither a host URL nor a window capability.
      const reloadThreadView = vi.fn(async () => {
        throw new Error("the first view reload failed");
      });
      render(
        <CheckoutWorkspace
          actsAsHostPerson
          controller={withCleanup({ reloadThreadView })}
          pairedDevice
          providerGroups={[providerGroup()]}
          threadId={threadId}
          worktreePort={worktreePort}
        />,
      );
      await user.click(screen.getByRole("button", { name: "Restore worktree" }));
      expect(worktreePort.fetch).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(vi.mocked(worktreePort.fetch).mock.calls[0]?.[1]?.body))).toEqual({
        threadId,
        confirmed: true,
      });
      // The notice goes with the host's answer even though the view reload failed.
      await waitFor(() =>
        expect(screen.queryByText(cleanedUpWorktreeSentence("cleaned-up"))).not.toBeInTheDocument(),
      );
      expect(screen.queryByRole("button", { name: "Restore worktree" })).not.toBeInTheDocument();
    });

    it("keeps another thread's notice when the person moves on during a restore, and shows a later cleanup of the same thread again", async () => {
      const user = userEvent.setup();
      let answer: (value: unknown) => void = () => undefined;
      const worktreePort = restorePort(() => new Promise((resolve) => (answer = resolve)));
      const workspace = (controllerFor: CheckoutThreadController, id: unknown) => (
        <CheckoutWorkspace
          actsAsHostPerson
          controller={controllerFor}
          pairedDevice
          providerGroups={[providerGroup()]}
          threadId={id as never}
          worktreePort={worktreePort}
        />
      );
      const reloadThreadView = vi.fn(async () => undefined);
      const withReload = () => withCleanup({ reloadThreadView });
      const first = withReload();
      const view = render(workspace(first, threadId));
      await user.click(screen.getByRole("button", { name: "Restore worktree" }));
      // Another thread, with its own cleaned-up worktree, is open when the answer comes.
      const otherId = "00000000-0000-4000-8000-0000000000f1" as never;
      const otherBase = withReload();
      const otherView = controller({
        ...otherBase,
        activeView: {
          ...otherBase.activeView!,
          thread: { ...otherBase.activeView!.thread, id: otherId },
          worktreeCleanup: "cleaned-up",
        },
      });
      view.rerender(workspace(otherView, otherId));
      await act(async () => {
        answer({ kind: "cleaned-up-worktree-restored", threadId });
      });
      expect(screen.getByText(cleanedUpWorktreeSentence("cleaned-up"))).toBeVisible();

      // The first thread, restored, then cleaned up again: its notice comes back.
      view.rerender(workspace(withReload(), threadId));
      const again = screen.getByRole("button", { name: "Restore worktree" });
      await user.click(again);
      await act(async () => {
        answer({ kind: "cleaned-up-worktree-restored", threadId });
      });
      await waitFor(() =>
        expect(screen.queryByText(cleanedUpWorktreeSentence("cleaned-up"))).not.toBeInTheDocument(),
      );
      view.rerender(workspace(controller(), threadId));
      view.rerender(workspace(withReload(), threadId));
      expect(screen.getByText(cleanedUpWorktreeSentence("cleaned-up"))).toBeVisible();
    });

    it("keeps the host's warning after a restore that left some files missing, until it is dismissed", async () => {
      const user = userEvent.setup();
      const message = "Some files could not be put back. Check the folder before you go on.";
      const worktreePort = restorePort(async () => ({
        kind: "cleaned-up-worktree-refused",
        reason: "files-missing",
        message,
      }));
      const view = render(
        <CheckoutWorkspace
          controller={withCleanup({ reloadThreadView: vi.fn(async () => undefined) })}
          providerGroups={[providerGroup()]}
          threadId={threadId}
          worktreePort={worktreePort}
        />,
      );
      await user.click(screen.getByRole("button", { name: "Restore worktree" }));
      expect(await screen.findByText(message)).toBeVisible();
      // The host handed the folder back to the thread: no cleanup standing is left.
      view.rerender(
        <CheckoutWorkspace
          controller={controller({ reloadThreadView: vi.fn(async () => undefined) })}
          providerGroups={[providerGroup()]}
          threadId={threadId}
          worktreePort={worktreePort}
        />,
      );
      expect(screen.queryByRole("button", { name: "Restore worktree" })).not.toBeInTheDocument();
      expect(screen.getByText(message)).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Dismiss" }));
      expect(screen.queryByText(message)).not.toBeInTheDocument();
    });

    it("gives an unproved device no button even when a session client exists", () => {
      render(
        <CheckoutWorkspace
          controller={withCleanup()}
          pairedDevice
          providerGroups={[providerGroup()]}
          threadId={threadId}
          worktreePort={restorePort(async () => undefined)}
        />,
      );
      expect(screen.getByText(cleanedUpWorktreeSentence("cleaned-up"))).toBeVisible();
      expect(screen.queryByRole("button", { name: "Restore worktree" })).not.toBeInTheDocument();
    });

    it("treats a worktree another window already restored as back, not as a refusal", async () => {
      const user = userEvent.setup();
      const worktreePort = restorePort(async () => ({
        kind: "cleaned-up-worktree-refused",
        reason: "not-cleaned-up",
        message: "That thread's worktree was not cleaned up.",
      }));
      render(
        <CheckoutWorkspace
          controller={withCleanup({ reloadThreadView: vi.fn(async () => undefined) })}
          providerGroups={[providerGroup()]}
          threadId={threadId}
          worktreePort={worktreePort}
        />,
      );
      await user.click(screen.getByRole("button", { name: "Restore worktree" }));
      await waitFor(() =>
        expect(screen.queryByText(cleanedUpWorktreeSentence("cleaned-up"))).not.toBeInTheDocument(),
      );
      expect(
        screen.queryByText("That thread's worktree was not cleaned up."),
      ).not.toBeInTheDocument();
    });
  });

  it("holds a follow-up while a compaction the person asked for runs, from Enter and from the button", async () => {
    const user = userEvent.setup();
    const sendFollowUp = vi.fn(async () => true);
    render(
      <CheckoutWorkspace
        controller={controller({ sendFollowUp })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
      { wrapper: CompactingThread },
    );

    await user.type(screen.getByLabelText("Follow-up message"), "check tests too");
    const send = screen.getByRole("button", { name: "Send follow-up" });
    expect(send).toBeDisabled();
    expect(send).toHaveAccessibleDescription("Compacting session");
    await user.keyboard("{Enter}");
    expect(sendFollowUp).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Follow-up message")).toHaveValue("check tests too");
  });

  it("queues a follow-up sent while a rule compacts the session, for the host to send when it ends", async () => {
    const host = queueTestHost();
    const user = userEvent.setup();
    const sendFollowUp = vi.fn(async () => true);
    render(
      <CheckoutWorkspace
        messageQueueClient={host}
        controller={controller({ sendFollowUp })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
      {
        wrapper: ({ children }) => (
          <CompactingThread cause={{ kind: "idle", idleMinutes: 45, thresholdMinutes: 30 }}>
            {children}
          </CompactingThread>
        ),
      },
    );

    await user.type(screen.getByLabelText("Follow-up message"), "check tests too");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
    expect(host.execute.mock.calls[0]?.[0]).toMatchObject({ kind: "enqueue" });
    expect(sendFollowUp).not.toHaveBeenCalled();
  });

  it("does not offer a Browser chip even when the provider can carry the tool", async () => {
    const user = userEvent.setup();
    const capable = { ...providerGroup(), appManagedTools: "supported" } as never;
    render(
      <CheckoutWorkspace
        controller={controller()}
        providerGroups={[capable]}
        threadId={threadId}
      />,
    );

    await user.type(screen.getByLabelText("Follow-up message"), "@b");
    expect(screen.queryByRole("option", { name: /Browser/ })).not.toBeInTheDocument();
  });

  it("exposes Stop turn while the turn runs and hides it when idle", async () => {
    const user = userEvent.setup();
    const cancelTurn = vi.fn(async () => true);
    const { rerender } = render(
      <CheckoutWorkspace
        controller={controller({ cancelTurn, turnStatus: "running" })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );

    expect(screen.getByRole("button", { name: "Stop turn" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Stop turn" }));
    expect(cancelTurn).toHaveBeenCalledOnce();

    rerender(
      <CheckoutWorkspace
        controller={controller({ cancelTurn, turnStatus: "sending" })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );
    expect(screen.getByRole("button", { name: "Stop turn" })).toBeDisabled();

    rerender(
      <CheckoutWorkspace
        controller={controller({ cancelTurn, turnStatus: "idle" })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );
    expect(screen.queryByRole("button", { name: "Stop turn" })).not.toBeInTheDocument();
  });

  it("dictates the next message while a turn runs", async () => {
    installFakeMicrophone();
    try {
      const user = userEvent.setup();
      const { client } = fakeSpeechClient({ transcript: "then run the tests" });
      render(
        <SpeechCapabilityProvider
          client={client}
          instances={speechTestInstances()}
          settings={speechTestSettings()}
        >
          <CheckoutWorkspace
            controller={controller({ turnStatus: "running" })}
            providerGroups={[providerGroup()]}
            threadId={threadId}
          />
        </SpeechCapabilityProvider>,
      );
      await user.click(await screen.findByRole("button", { name: "Dictate message" }));
      await user.click(await screen.findByRole("button", { name: "Stop dictating" }));
      await waitFor(() =>
        expect(screen.getByLabelText("Follow-up message")).toHaveValue("then run the tests"),
      );
      expect(screen.getByRole("button", { name: "Stop turn" })).toBeEnabled();
    } finally {
      uninstallFakeMicrophone();
    }
  });

  it("keeps the line under the row empty while nothing is running", () => {
    const { container } = render(
      <CheckoutWorkspace
        controller={controller()}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );
    // Idle, the composer says nothing and the pill's slot takes no room.
    expect(container.querySelector(".composer-notices")).toBeEmptyDOMElement();
  });

  it("offers earlier messages above a transcript that opened on its newest turns", () => {
    const loadEarlierConversation = vi.fn();
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            { id: "turn-1:user", role: "user", text: "Newest prompt" },
            { id: "turn-1:assistant", role: "assistant", text: "Newest reply" },
          ],
          conversationHistory: "loaded",
          earlierConversation: "idle",
          loadEarlierConversation,
        })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Load earlier messages" }));
    expect(loadEarlierConversation).toHaveBeenCalledOnce();
  });

  it("keeps worktree progress visible while the first prompt is paged out", async () => {
    const newest = { id: "newest:user", role: "user", text: "Newest prompt" } as const;
    const first = { id: "first:user", role: "user", text: "First prompt" } as const;
    const view = (earlier: "idle" | "none-left") =>
      workspaceWithWorktreeLaunch({
        conversation: earlier === "idle" ? [newest] : [first, newest],
        earlierConversation: earlier,
      });
    const { rerender } = render(view("idle"));
    const ready = await screen.findByText("Worktree ready");
    expect(ready.closest("[data-transcript-trail]")).not.toBeNull();

    rerender(view("none-left"));
    const firstPrompt = screen.getByText("First prompt").closest("article");
    const readyAfterPaging = screen.getByText("Worktree ready");
    expect(firstPrompt?.nextElementSibling).toContainElement(readyAfterPaging);
    expect(screen.getAllByText("Worktree ready")).toHaveLength(1);
  });

  it("keeps the empty thread's workspace setup options after a worktree start is refused", async () => {
    const observedAt = "2026-11-23T10:00:00.000Z";
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/workspace-presets"))
        return Response.json({
          kind: "workspace-preset-catalog-listing",
          observedAt,
          presets: [
            {
              id: "design-studio",
              displayName: "Design studio",
              summary: "Open the workspace for design.",
              mode: "code",
              panes: ["thread"],
              defaultSkills: [],
            },
          ],
        });
      if (url.endsWith("/api/scaffolds"))
        return Response.json({
          kind: "scaffold-catalog-listing",
          observedAt,
          availableTools: ["swift"],
          entries: [
            {
              id: "native-apple-app",
              displayName: "Native Swift package",
              summary: "Create a Swift package.",
              target: "native-apple-app",
              generator: {
                kind: "toolchain",
                tool: "swift",
                presetArguments: ["package", "init", "--type", "executable"],
              },
              requiresTool: "swift",
              produces: ["Package.swift"],
            },
          ],
        });
      return new Response(null, { status: 404 });
    });
    try {
      render(workspaceWithWorktreeLaunch({ pendingDraft: "Try again" }, true));
      const log = screen.getByRole("log");
      expect(await within(log).findByText("Agent startup paused")).toBeVisible();
      expect(await within(log).findByRole("button", { name: "Apply Design studio" })).toBeVisible();
      expect(within(log).getByRole("button", { name: /^Start from a template/ })).toBeVisible();
      expect(screen.getByRole("textbox", { name: "Follow-up message" })).toHaveValue("Try again");
    } finally {
      fetch.mockRestore();
    }
  });

  it("loads earlier pages until a search hit's turn is loaded, then brings it into view", async () => {
    const newest = "33333333-3333-4333-8333-333333333333";
    const older = "44444444-4444-4444-8444-444444444444";
    const loadEarlierConversation = vi.fn();
    const onTurnRevealed = vi.fn();
    const newestRows = [
      { id: "newest:user", role: "user" as const, text: "Newest prompt", operationId: newest },
      {
        id: "newest:assistant",
        role: "assistant" as const,
        text: "Newest reply",
        operationId: newest,
      },
    ];
    const view = (conversation: typeof newestRows, earlier: "idle" | "none-left") => (
      <CheckoutWorkspace
        controller={controller({
          conversation: conversation as never,
          conversationHistory: "loaded",
          earlierConversation: earlier,
          loadEarlierConversation,
        })}
        onTurnRevealed={onTurnRevealed}
        providerGroups={[providerGroup()]}
        revealOperationId={older as never}
        threadId={threadId}
      />
    );
    const { rerender } = render(view(newestRows, "idle"));

    await waitFor(() => expect(loadEarlierConversation).toHaveBeenCalledOnce());
    expect(onTurnRevealed).not.toHaveBeenCalled();

    rerender(
      view(
        [
          { id: "older:user", role: "user", text: "The prompt that matched", operationId: older },
          ...newestRows,
        ],
        "none-left",
      ),
    );

    await waitFor(() => expect(onTurnRevealed).toHaveBeenCalledOnce());
    expect(screen.getByText("The prompt that matched")).toBeInTheDocument();
    expect(loadEarlierConversation).toHaveBeenCalledOnce();
  });

  it("names who sent a turn that was not the person's, and keeps the person's bubble round the same words", async () => {
    const framed = "Message from another thread:\n\nUse the rounded totals.";
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "turn-1:user",
              role: "user",
              text: framed,
              sender: {
                kind: "outside-agent",
                name: "Release bot",
                text: "Use the rounded totals.",
              },
            },
            { id: "turn-2:user", role: "user", text: framed },
          ],
          conversationHistory: "loaded",
          earlierConversation: "none-left",
        })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );
    const message = await screen.findByRole("article", {
      name: "Message from Release bot · outside agent",
    });
    expect(
      await within(message).findByRole("button", {
        name: "Message from Release bot · outside agent, written by an agent. Outside content. Use the rounded totals.",
      }),
    ).toBeVisible();
    expect(screen.getByRole("article", { name: "Your message" })).toHaveTextContent(
      "Message from another thread:",
    );
  });

  it("recalls the person's own prompts with ArrowUp, never another sender's", async () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            { id: "turn-1:user", role: "user", text: "Fix the header" },
            {
              id: "turn-2:user",
              role: "user",
              text: "Use the rounded totals.",
              sender: { kind: "outside-agent", name: "Release bot" },
            },
          ],
          conversationHistory: "loaded",
          earlierConversation: "none-left",
        })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );
    const input = screen.getByRole("textbox", { name: "Follow-up message" });
    input.focus();
    await userEvent.keyboard("{ArrowUp}");
    await waitFor(() => expect(input).toHaveValue("Fix the header"));
  });

  it("spends a search hit the thread no longer holds without loading anything", async () => {
    const loadEarlierConversation = vi.fn();
    const onTurnRevealed = vi.fn();
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [{ id: "turn-1:user", role: "user", text: "Only prompt" }],
          conversationHistory: "loaded",
          earlierConversation: "none-left",
          loadEarlierConversation,
        })}
        onTurnRevealed={onTurnRevealed}
        providerGroups={[providerGroup()]}
        revealOperationId={"55555555-5555-4555-8555-555555555555" as never}
        threadId={threadId}
      />,
    );

    await waitFor(() => expect(onTurnRevealed).toHaveBeenCalledOnce());
    expect(loadEarlierConversation).not.toHaveBeenCalled();
  });

  it("keeps new-thread setup hidden while an existing transcript is loading", () => {
    render(
      <CheckoutWorkspace
        controller={controller({ conversation: [], conversationHistory: "loading" })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );

    expect(screen.getByRole("heading", { name: "Loading conversation" })).toBeVisible();
    expect(screen.getByRole("log")).not.toHaveTextContent("Send a prompt to begin");
    expect(screen.queryByRole("region", { name: "Start from a template" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Set up this workspace" })).not.toBeInTheDocument();
  });

  it("shows the prompt a new thread is about to run instead of calling the thread empty", () => {
    const { rerender } = render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [],
          conversationHistory: "loaded",
          firstPromptInFlight: "Fix the failing test",
        })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );

    expect(screen.getByRole("article", { name: "Your message" })).toHaveTextContent(
      "Fix the failing test",
    );
    expect(screen.queryByText(/Send a prompt to begin/)).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Start from a template" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Set up this workspace" })).not.toBeInTheDocument();

    // Starting the turn re-reads the transcript. The prompt stays where it is
    // rather than giving way to a loading notice for a message already on screen.
    rerender(
      <CheckoutWorkspace
        controller={controller({
          conversation: [],
          conversationHistory: "loading",
          firstPromptInFlight: "Fix the failing test",
        })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );
    expect(screen.getByRole("article", { name: "Your message" })).toHaveTextContent(
      "Fix the failing test",
    );
    expect(screen.queryByRole("heading", { name: "Loading conversation" })).not.toBeInTheDocument();
  });

  /**
   * A thread whose history could not be fetched has an empty transcript for a
   * reason that has nothing to do with being new. Showing it the new-thread
   * copy and the project scaffolds invites a user to scaffold a project into a
   * checkout that already holds work, directly under a banner saying the
   * thread's own history is missing.
   */
  it("does not offer new-thread scaffolding to a thread whose history could not be loaded", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [],
          conversationHistory: "unavailable",
          turnError: "Conversation history could not be loaded.",
        })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );

    expect(screen.getByRole("log")).not.toHaveTextContent("Send a prompt to begin");
    expect(screen.queryByRole("region", { name: "Start from a template" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Set up this workspace" })).not.toBeInTheDocument();
  });

  it("offers a retry beside the unloadable-history notice and keeps the composer usable", async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [],
          conversationHistory: "unavailable",
          retry,
          turnError: "Conversation history could not be loaded.",
        })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );

    // The notice and the way out sit together; an ordinary turn error carries
    // no retry, so the control appears only while history is unreachable.
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Conversation history could not be loaded.",
    );
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledOnce();
    // The thread itself is live even without its history.
    expect(screen.getByLabelText("Follow-up message")).toBeEnabled();
  });

  it("keeps the transcript and a streaming reply under the notice when reading the thread again fails", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            { id: "a:user", role: "user", text: "Earlier prompt" },
            { id: "a:assistant", role: "assistant", text: "Earlier reply" },
            { id: "b:user", role: "user", text: "Add the index" },
            { id: "b:assistant", role: "assistant", text: "First half", status: "incomplete" },
          ] as never,
          conversationHistory: "loaded",
          turnStatus: "running",
          turnError: "Conversation history could not be refreshed.",
        })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );

    for (const text of ["Earlier prompt", "Earlier reply", "Add the index", "First half"]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    expect(screen.queryByText("Send a prompt to begin")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Conversation history could not be refreshed.",
    );
    // The view reads the thread again on its own; Retry is for a history
    // that never loaded.
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("keeps a failed turn's reason out of the composer once the transcript carries it", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "failed",
          turnError: "The provider turn failed.",
          turnErrorInTranscript: true,
        })}
        threadId={threadId}
      />,
    );

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps an interrupted turn's reason out of the composer once the transcript carries it", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "interrupted",
          turnError: "The provider turn was interrupted.",
          turnErrorInTranscript: true,
        })}
        threadId={threadId}
      />,
    );

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reads a stop as the person's own choice though the agent had begun to answer", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "interrupted",
          conversation: [
            { id: "turn:user", role: "user", text: "Time the search" },
            {
              id: "turn:assistant",
              role: "assistant",
              text: "The first run took",
              status: "interrupted",
              stoppedByPerson: true,
            },
          ],
        })}
        threadId={threadId}
      />,
    );

    expect(screen.getByText("You stopped this turn")).toBeVisible();
    expect(screen.getByText("The first run took")).toBeVisible();
    expect(screen.queryByText("Interrupted")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("never calls the turn failed while it is being stopped, only once it says it failed", async () => {
    const host = queueTestHost();
    // The host holds the queue as the turn ends, before the turn's own end arrives.
    host.publish(
      decodeThreadMessageQueueSnapshot({
        scope: { mode: "code", threadId },
        version: 2,
        paused: false,
        holdReason: "failed",
        items: [
          {
            messageId: crypto.randomUUID(),
            status: "queued",
            revision: 0,
            createdAt: "2026-10-03T10:00:00.000Z",
            payload: { mode: "code", prompt: "And the memory it uses" },
          },
        ],
      }),
    );
    const thread = (over: Parameters<typeof controller>[0]) => (
      <CheckoutWorkspace
        controller={controller(over)}
        messageQueueClient={host}
        threadId={threadId}
      />
    );
    const queue = () => screen.findByRole("region", { name: "Message queue" });
    const ended = (fields: object) =>
      [
        { id: "turn:user", role: "user", text: "Time the search" },
        { id: "turn:assistant", role: "assistant", text: "The first run took", ...fields },
      ] as never;
    const { rerender } = render(thread({ turnStatus: "running" }));
    expect(await queue()).toHaveTextContent("Nothing is sent until you resume.");
    expect(await queue()).not.toHaveTextContent("failed");
    rerender(
      thread({
        turnStatus: "interrupted",
        conversation: ended({ status: "interrupted", stoppedByPerson: true }),
      }),
    );
    expect(await queue()).toHaveTextContent("Nothing is sent until you resume.");
    rerender(thread({ turnStatus: "failed", conversation: ended({ status: "failed" }) }));
    expect(await queue()).toHaveTextContent("The last turn failed.");
  });

  it("shows a planning turn the person's approval ended without a failure mark", () => {
    const ended = (reason: string) => (
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "interrupted",
          conversation: [
            { id: "turn:user", role: "user", text: "Plan the move" },
            {
              id: "turn:assistant",
              role: "assistant",
              text: "First the store.",
              status: "interrupted",
              failureReason: reason,
            },
          ] as never,
        })}
        threadId={threadId}
      />
    );
    const { rerender } = render(ended("The provider went away."));
    expect(screen.getByText("Interrupted")).toBeVisible();

    rerender(ended(TURN_ENDED_FOR_LEVEL.leavePlan));
    const approved = screen.getByText(TURN_ENDED_FOR_LEVEL.leavePlan);
    expect(approved).toBeVisible();
    // Approved after it was written, so the sentence follows the plan.
    expect(
      screen.getByText("First the store.").compareDocumentPosition(approved) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByText("Interrupted")).not.toBeInTheDocument();
  });

  it("keeps a refused send's reason visible when no failed turn reached the transcript", () => {
    // A send the host refuses before any turn exists adds no transcript row,
    // so the composer's pill is the only place its reason is ever read.
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "failed",
          turnError: "The provider refused the turn.",
          turnErrorInTranscript: false,
        })}
        threadId={threadId}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("The provider refused the turn.");
  });

  it("shows a refused send's warning once when the host's failure sets both messages", () => {
    const refusal = "The provider refused the turn.";
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "failed",
          errorMessage: refusal,
          turnError: refusal,
          turnErrorInTranscript: false,
        })}
        threadId={threadId}
      />,
    );

    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getAllByText(refusal)).toHaveLength(1);
  });

  it("says a refused start in the composer's pill, with the warning only in its mark", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "failed",
          turnError:
            "This provider cannot carry Octant's Browser tool. Check the provider's connection in Settings, then retry without the Browser selection.",
          turnErrorInTranscript: false,
        })}
        threadId={threadId}
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("This provider cannot carry Octant's Browser tool.");
    // The mark says warning without reading the colour: an icon stands before
    // the sentence, which keeps the ordinary ink.
    expect(noticePill()).toContainElement(alert);
    expect(noticePill().firstElementChild).toHaveClass("octant-icon-state-failed");
    expect(alert.closest(".callout")).toBeNull();
  });

  it("records a failed limited stop without offering recovery that can only refuse", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "failed",
          turnUsageLimit: {
            kind: "temporary",
            resetsAt: new Date(Date.now() + 10 * 60_000).toISOString(),
          },
          latestProviderTurnOperationId: "op-1",
        } as never)}
        threadId={threadId}
      />,
    );

    expect(screen.getByTestId("usage-limit-record")).toHaveTextContent("temporary rate limit");
    expect(screen.queryByRole("button", { name: "Resume at reset" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Snooze until reset" })).not.toBeInTheDocument();
  });

  it("shows a waiting limited stop once in the transcript and once in the composer's pill", async () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "waiting",
          turnUsageLimit: {
            kind: "exhausted",
            resetsAt: new Date(Date.now() + 10 * 60_000).toISOString(),
          },
          latestProviderTurnOperationId: "op-1",
        } as never)}
        threadId={threadId}
      />,
    );

    await waitFor(() => expect(noticePill()).toHaveTextContent("Usage limit"));
    expect(screen.getAllByTestId("usage-limit-record")).toHaveLength(1);
    const messages = await openNotices(userEvent.setup());
    expect(await within(messages).findByRole("button", { name: "Resume at reset" })).toBeVisible();
    expect(within(messages).getByRole("button", { name: "Snooze until reset" })).toBeVisible();
  });

  it("sends the stopped turn's prompt again from the strip's Resume now", async () => {
    const user = userEvent.setup();
    const sendFollowUp = vi.fn(async () => true);
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "waiting",
          turnUsageLimit: { kind: "temporary" },
          latestProviderTurnOperationId: "op-1",
          conversation: [{ id: "m1", role: "user", text: "Fix the build", operationId: "op-1" }],
          sendFollowUp,
        } as never)}
        threadId={threadId}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Resume now" }));
    const call = sendFollowUp.mock.calls[0] as ReadonlyArray<unknown> | undefined;
    expect(call?.[0]).toBe("Fix the build");
    // Sent from outside the composer, so the person's draft is left alone.
    expect(call?.[13]).toMatchObject({ onAccepted: expect.any(Function) });
  });

  it("withholds Resume now when the stopped prompt could not be read", async () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "waiting",
          // A reset ahead gives the strip actions to wait for, so the absence
          // below is read after the lazily loaded buttons have rendered.
          turnUsageLimit: {
            kind: "temporary",
            resetsAt: new Date(Date.now() + 10 * 60_000).toISOString(),
          },
          latestProviderTurnOperationId: "op-1",
          conversation: [
            {
              id: "m1",
              role: "user",
              text: "Conversation prompt evidence is unavailable.",
              promptUnavailable: true,
              operationId: "op-1",
            },
          ],
          sendFollowUp: vi.fn(async () => true),
        } as never)}
        threadId={threadId}
      />,
    );
    await waitFor(() => expect(noticePill()).toHaveTextContent("Rate limit"));
    const messages = await openNotices(userEvent.setup());
    expect(await within(messages).findByRole("button", { name: "Resume at reset" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Resume now" })).toBeNull();
  });

  describe("a turn a workflow run owns", () => {
    const owned = {
      status: "owned" as const,
      runId: "run-1",
      workflow: "triage",
      projectId: "project-1",
    };
    const access = (read: Awaited<ReturnType<WorkflowRunsAccess["readTurnOwner"]>>) => ({
      readTurnOwner: vi.fn(async () => read),
      answerQuestion: vi.fn(),
      openRun: vi.fn(),
    });
    const renderOwned = (stopped: object, runs: WorkflowRunsAccess | undefined) => {
      const thread = (
        <CheckoutWorkspace
          controller={controller({
            latestProviderTurnOperationId: "op-1",
            conversation: [{ id: "m1", role: "user", text: "Fix the build", operationId: "op-1" }],
            sendFollowUp: vi.fn(async () => true),
            ...stopped,
          } as never)}
          threadId={threadId}
        />
      );
      render(
        runs === undefined ? (
          thread
        ) : (
          <WorkflowRunsContext.Provider value={runs}>{thread}</WorkflowRunsContext.Provider>
        ),
      );
    };
    const usageLimited = {
      turnStatus: "waiting",
      turnUsageLimit: {
        kind: "exhausted",
        resetsAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      },
    };

    it("a usage-limited workflow turn offers open run instead of resume now and resume at reset", async () => {
      const user = userEvent.setup();
      const runs = access(owned);
      renderOwned(usageLimited, runs);
      await user.click(await screen.findByRole("button", { name: "Open run" }));
      expect(runs.openRun).toHaveBeenCalledExactlyOnceWith({
        runId: "run-1",
        projectId: "project-1",
      });
      expect(screen.queryByRole("button", { name: "Resume now" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Resume at reset" })).not.toBeInTheDocument();
      expect(runs.readTurnOwner).toHaveBeenCalledWith(
        { mode: "code", threadId: String(threadId), operationId: "op-1" },
        expect.any(AbortSignal),
      );
    });

    it("a cut-off workflow turn offers open run", async () => {
      const user = userEvent.setup();
      const runs = access(owned);
      renderOwned({ turnStatus: "interrupted" }, runs);
      expect(
        await screen.findByText(
          "This turn belongs to the workflow run triage. Continue it from the run.",
        ),
      ).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Open run" }));
      expect(runs.openRun).toHaveBeenCalledOnce();
    });

    it("a reopened turn a restart cut off offers open run when a run owns it", async () => {
      const user = userEvent.setup();
      const runs = access(owned);
      renderOwned(
        { latestProviderTurnOperationId: undefined, restartCutOffTurnOperationId: "op-1" },
        runs,
      );
      expect(
        await screen.findByText(
          "This turn belongs to the workflow run triage. Continue it from the run.",
        ),
      ).toBeVisible();
      expect(runs.readTurnOwner).toHaveBeenCalledWith(
        { mode: "code", threadId: String(threadId), operationId: "op-1" },
        expect.any(AbortSignal),
      );
      await user.click(screen.getByRole("button", { name: "Open run" }));
      expect(runs.openRun).toHaveBeenCalledExactlyOnceWith({
        runId: "run-1",
        projectId: "project-1",
      });
    });

    it("a reopened turn a restart cut off and no run owns shows no run notice", async () => {
      const runs = access({ status: "not-owned" });
      renderOwned(
        { latestProviderTurnOperationId: undefined, restartCutOffTurnOperationId: "op-1" },
        runs,
      );
      await waitFor(() => expect(runs.readTurnOwner).toHaveBeenCalledOnce());
      expect(screen.queryByText(/This turn belongs to the workflow run/)).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Open run" })).not.toBeInTheDocument();
    });

    it("a stopped turn no run owns keeps resume now", async () => {
      renderOwned(usageLimited, access({ status: "not-owned" }));
      expect(await screen.findByRole("button", { name: "Resume now" })).toBeVisible();
      expect(screen.queryByRole("button", { name: "Open run" })).not.toBeInTheDocument();
    });
  });

  it("keeps the retry control off an ordinary turn error", () => {
    render(
      <CheckoutWorkspace
        controller={controller({ turnError: "The provider refused the turn." })}
        threadId={threadId}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("The provider refused the turn.");
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("shows a waiting turn as compact status that says what it waits on", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "waiting",
          turnError: "The provider is out of capacity.",
        })}
        threadId={threadId}
      />,
    );

    // No approval or question is open, so the host's own reason is the only
    // true thing to say; "waiting for approval" here sent people looking for
    // a button that did not exist.
    const status = screen
      .getByText("Waiting · The provider is out of capacity.")
      .closest('[role="status"]');
    expect(status).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says why a turn waits once, in the turn's own row, not again above the transcript", () => {
    const reason = "Mistral Vibe resume identity does not match this Project.";
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            { id: "ask", role: "user", text: "Open the page", at: "2026-09-30T08:00:00.000Z" },
            {
              id: "parked",
              role: "assistant",
              text: reason,
              status: "waiting",
              at: "2026-09-30T08:00:02.000Z",
            },
          ],
          turnStatus: "waiting",
          turnError: reason,
        })}
        threadId={threadId}
      />,
    );

    expect(screen.getAllByText(reason, { exact: false })).toHaveLength(1);
    expect(screen.queryByText(`Waiting · ${reason}`)).toBeNull();
    expect(screen.getAllByText("Waiting")).toHaveLength(1);
  });

  it("marks a failed turn and puts its message back in the composer to send again", async () => {
    const setPendingDraft = vi.fn();
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "ask",
              role: "user",
              text: "Update it",
              operationId: "op-failed" as never,
              at: "2026-09-30T08:00:00.000Z",
            },
            {
              id: "failed",
              operationId: "op-failed" as never,
              role: "assistant",
              text: "The provider stopped before it answered.",
              status: "failed",
              at: "2026-09-30T08:00:02.000Z",
            },
          ],
          turnStatus: "failed",
          setPendingDraft,
        })}
        threadId={threadId}
      />,
    );

    expect(screen.getByText("Failed")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Edit and resend" }));
    expect(setPendingDraft).toHaveBeenLastCalledWith("Update it", "Update it".length);
  });

  it("leads to the provider's settings when the account stopped the turn, also after a half reply", async () => {
    const onOpenSettings = vi.fn();
    const failed = (reason: string) => (
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "ask",
              role: "user",
              text: "Update it",
              operationId: "op-failed" as never,
              at: "2026-09-30T08:00:00.000Z",
            },
            {
              id: "failed",
              operationId: "op-failed" as never,
              role: "assistant",
              text: "I will read it first.",
              failureReason: reason,
              status: "failed",
              at: "2026-09-30T08:00:02.000Z",
            },
          ],
          turnStatus: "failed",
        })}
        onOpenSettings={onOpenSettings}
        threadId={threadId}
      />
    );
    const { rerender } = render(failed("Claude reported a billing problem on this account."));
    await userEvent.click(screen.getByRole("button", { name: "Provider settings" }));
    expect(onOpenSettings).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Edit and resend" })).toBeVisible();

    rerender(failed("Claude stopped before it finished."));
    expect(screen.queryByRole("button", { name: "Provider settings" })).toBeNull();
  });

  it("says why a turn failed over its half reply, and offers no message the person did not write", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "ask",
              role: "user",
              text: "A subagent you delegated has finished.",
              delivery: { kind: "agent-result", runId: "run-1", generation: 1 } as never,
              operationId: "op-failed" as never,
              at: "2026-09-30T08:00:00.000Z",
            },
            {
              id: "failed",
              operationId: "op-failed" as never,
              role: "assistant",
              text: "I will use the result",
              failureReason: "Claude Code stopped before it finished.",
              status: "failed",
              at: "2026-09-30T08:00:02.000Z",
            },
          ],
          turnStatus: "failed",
        })}
        threadId={threadId}
      />,
    );

    expect(screen.getByText("Claude Code stopped before it finished.")).toBeVisible();
    expect(screen.getByText("I will use the result")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Edit and resend" })).toBeNull();
  });

  it("offers a new task in the Project when the provider refused to resume its session", async () => {
    const onNewThreadInProject = vi.fn();
    const user = userEvent.setup();
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "waiting",
          turnError: "Mistral Vibe resume identity does not match this Project.",
          turnErrorCategory: "stale",
        })}
        onNewThreadInProject={onNewThreadInProject}
        threadId={threadId}
      />,
    );

    const status = screen
      .getByText("Failed · Mistral Vibe resume identity does not match this Project.")
      .closest('[role="status"]');
    expect(status).toBeVisible();
    await user.click(screen.getByRole("button", { name: "New thread in this Project" }));
    expect(onNewThreadInProject).toHaveBeenCalledWith(projectId);
    expect(screen.queryByRole("button", { name: "Stop turn" })).not.toBeInTheDocument();
  });

  it("leaves the composer ready to send on a turn parked by a refused resume", async () => {
    const user = userEvent.setup();
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "waiting",
          turnError: "Mistral Vibe resume identity does not match this Project.",
          turnErrorCategory: "stale",
        })}
        threadId={threadId}
      />,
    );

    await user.type(screen.getByLabelText("Follow-up message"), "Try a different approach");
    expect(screen.getByRole("button", { name: "Send follow-up" })).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Send into the running turn" }),
    ).not.toBeInTheDocument();
  });

  it("keeps a waiting turn busy when its failure is not a refused resume", async () => {
    const user = userEvent.setup();
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "waiting",
          turnError: "Mistral Vibe resume identity does not match this Project.",
          turnErrorCategory: "failed",
        })}
        threadId={threadId}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "New thread in this Project" }),
    ).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Follow-up message"), "Queue this instead");
    // A busy wait offers to queue the follow-up, where a parked one sends it.
    expect(screen.getByRole("button", { name: "Send into the running turn" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send follow-up" })).not.toBeInTheDocument();
  });

  it("says where and why the host moved a worker on to its fallback, even with no turn after the move", () => {
    const base = controller();
    const reason = "Opus 5.5 (Work) at usage limit; continued on Astra (Personal)";
    render(
      <CheckoutWorkspace
        controller={
          {
            ...base,
            conversation: [
              {
                id: "ask",
                role: "user",
                text: "Fix the test",
                operationId: "30000000-0000-4000-8000-0000000000f1",
                at: "2026-11-15T12:00:00.000Z",
              },
              {
                id: "stopped",
                role: "assistant",
                text: "Looking at it",
                status: "waiting",
                operationId: "30000000-0000-4000-8000-0000000000f1",
                // Its turn settled after the move; the marker still follows it.
                at: "2026-11-15T12:03:00.000Z",
              },
            ],
            activeView: {
              ...base.activeView!,
              thread: {
                ...base.activeView!.thread,
                coordinatorThreadId: "20000000-0000-4000-8000-0000000000c1",
                coordinatorChoice: { role: "default", rank: { fallback: 1 }, reason },
                providerHandoff: {
                  previousProviderInstanceId: providerId,
                  previousModelId: modelId,
                  nextProviderInstanceId: providerId,
                  nextModelId: modelId,
                  changedAt: "2026-11-15T12:02:00.000Z",
                  continuedOnFallback: reason,
                },
              },
            },
          } as never
        }
        threadId={threadId}
      />,
    );
    const marker = screen.getByLabelText("Continued on the fallback");
    expect(marker).toHaveTextContent(`Octant moved this thread: ${reason}`);
    // After the stopped turn's reply, not between its prompt and reply.
    expect(
      screen.getByText("Looking at it").compareDocumentPosition(marker) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("sends the next message on the new account, with no usage-limit strip, once a hand-off released the parked turn", async () => {
    const user = userEvent.setup();
    const stopId = "30000000-0000-4000-8000-0000000000e1";
    const base = controller();
    const parked = {
      ...base,
      turnStatus: "waiting" as const,
      turnError: "The provider's usage window is spent.",
      turnErrorCategory: "failed",
      turnUsageLimit: {
        kind: "exhausted" as const,
        resetsAt: new Date(Date.now() + 30 * 60_000).toISOString(),
      },
      latestProviderTurnOperationId: stopId,
    };
    const { rerender } = render(
      <CheckoutWorkspace controller={parked as never} threadId={threadId} />,
    );
    await waitFor(() => expect(noticePill()).toHaveTextContent("Usage limit"));
    await user.type(screen.getByLabelText("Follow-up message"), "Carry on");
    expect(screen.getByRole("button", { name: "Send into the running turn" })).toBeInTheDocument();

    rerender(
      <CheckoutWorkspace
        controller={
          {
            ...parked,
            activeView: {
              ...base.activeView!,
              thread: {
                ...base.activeView!.thread,
                version: 3,
                providerHandoff: {
                  previousProviderInstanceId: providerId,
                  previousModelId: modelId,
                  nextProviderInstanceId: providerId,
                  nextModelId: modelId,
                  changedAt: "2026-09-30T08:00:03.000Z",
                  releasedStopId: stopId,
                },
              },
            },
          } as never
        }
        threadId={threadId}
      />,
    );
    expect(screen.getByRole("button", { name: "Send follow-up" })).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Send into the running turn" }),
    ).not.toBeInTheDocument();
    // Recovery would resend the stopped prompt on the account it moved to.
    expect(document.querySelector(".composer-notices")).not.toHaveTextContent("Usage limit");
  });

  it("leaves the model picker enabled on a turn parked by a refused resume", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "waiting",
          turnError: "Mistral Vibe resume identity does not match this Project.",
          turnErrorCategory: "stale",
        })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );
    // A parked turn's operation has ended, so the next model choice is the
    // next turn's, never the dead one's.
    expect(screen.getByRole("button", { name: "Provider and model" })).toBeEnabled();
  });

  it("says why the host refused an answer while the request stays open", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "waiting",
          turnError: "Plan access cannot approve tools.",
          providerAnswerRefusal: "Plan access cannot approve tools.",
          providerRequests: [
            {
              kind: "approval",
              approvalId: "30000000-0000-4000-8000-000000000003" as never,
              summary: "terminal: run bun test",
            },
          ],
        })}
        threadId={threadId}
      />,
    );

    expect(
      screen.getByText("Needs you · Plan access cannot approve tools.").closest('[role="status"]'),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Allow once" })).toBeVisible();
  });

  it("says what a running turn is held on in its header, and draws no Working line", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "running",
          providerRequests: [
            {
              kind: "approval",
              approvalId: "30000000-0000-4000-8000-000000000003" as never,
              summary: "terminal: run bun test",
            },
          ],
          conversation: [
            {
              id: "reply",
              role: "assistant",
              text: "Checking the tests.",
              status: "incomplete",
              startedAt: "2026-07-22T10:00:00.000Z",
            },
          ],
        })}
        threadId={threadId}
      />,
    );
    expect(
      within(screen.getByRole("article", { name: "Assistant message" })).getByText("Needs you"),
    ).toBeVisible();
    expect(screen.queryByText("Working")).not.toBeInTheDocument();
    expect(document.querySelector(".turn-live-line")).toBeNull();
  });

  it("says an archived thread still waits for an answer instead of asking it", async () => {
    const asking = controller({
      turnStatus: "waiting",
      providerRequests: [
        { kind: "input", requestId: "req-1", prompt: "Which layout?", options: ["Grid"] },
      ],
    });
    const pane = (lifecycle: "active" | "archived") => (
      <CheckoutWorkspace
        controller={{
          ...asking,
          activeView: {
            ...asking.activeView!,
            thread: { ...asking.activeView!.thread, lifecycle },
          },
        }}
        threadId={threadId}
      />
    );
    const { rerender } = render(pane("archived"));
    expect(noticePill()).toHaveTextContent("Archived while waiting for your answer.");
    expect(screen.queryByText("Which layout?")).not.toBeInTheDocument();
    const message = screen.getByLabelText("Follow-up message");
    expect(message).toHaveAttribute("aria-disabled", "true");
    expect(message).toHaveAttribute("placeholder", "Restore this thread to send a message.");

    rerender(pane("active"));
    expect(await screen.findByText("Which layout?")).toBeVisible();
    expect(screen.getByLabelText("Follow-up message")).not.toHaveAttribute("aria-disabled", "true");
  });

  it("names the ask its card shows, not one that waits behind it", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "running",
          providerRequests: [
            {
              kind: "approval",
              approvalId: "30000000-0000-4000-8000-000000000003" as never,
              summary: "terminal: run bun test",
            },
            { kind: "input", requestId: "req-1", prompt: "Which layout?", options: ["Grid"] },
          ],
          conversation: [
            {
              id: "reply",
              operationId: "turn-1" as never,
              role: "assistant",
              text: "Checking the tests.",
              status: "incomplete",
              startedAt: "2026-07-22T10:00:00.000Z",
            },
          ],
          turnActivity: new Map([
            [
              "turn-1",
              {
                reasoning: "",
                rows: [{ kind: "tool", id: "call-7", toolName: "Bash", state: "running" }],
              },
            ],
          ]),
        })}
        threadId={threadId}
      />,
    );
    expect(screen.getByRole("group", { name: "Provider approval" })).toBeVisible();
    // The permission on the card, not the question behind it.
    expect(screen.getByRole("button", { name: "Bash, needs you: permission" })).toBeInTheDocument();
  });

  it("folds inline reasoning in Code history while leaving the answer readable", async () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "reply",
              role: "assistant",
              text: "<think>Check the two sources.</think>Here is the answer.",
              status: "completed",
            },
          ],
        })}
        threadId={threadId}
      />,
    );
    expect(screen.getByText("Here is the answer.")).toBeVisible();
    const thinking = screen.getByText("Thinking").closest("details");
    expect(thinking).not.toHaveAttribute("open");
    await userEvent.click(screen.getByText("Thinking"));
    expect(thinking).toHaveAttribute("open");
    expect(screen.getByText("Check the two sources.")).toBeVisible();
    await userEvent.click(screen.getByText("Thinking"));
    expect(thinking).not.toHaveAttribute("open");
  });

  it("ends a reply with the files that changed while its turn ran", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "reply",
              role: "assistant",
              text: "Added the helper.",
              status: "completed",
              changedFiles: {
                files: [
                  { path: decodeCodeRelativePath("src/helper.ts"), insertions: 12, deletions: 0 },
                ],
                total: 1,
                truncated: false,
              },
            },
            { id: "plain", role: "assistant", text: "Nothing to change.", status: "completed" },
          ],
        })}
        threadId={threadId}
      />,
    );

    // One card, on the turn that has a record; a turn without one shows none
    // rather than an empty card that would read as "nothing changed".
    const cards = screen.getAllByRole("region", { name: "Files changed while this ran" });
    expect(cards).toHaveLength(1);
    expect(cards[0]).toHaveTextContent("1 file changed while this ran");
    expect(cards[0]).toHaveTextContent("src/helper.ts");
    const reply = screen.getByText("Added the helper.");
    expect(
      reply.compareDocumentPosition(cards[0] as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
  });

  it("reads a plan the assistant wrote as a plan, not as one long line", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            { id: "turn-1:user", role: "user" as const, text: "## Not a heading, I typed this" },
            {
              id: "turn-1:assistant",
              role: "assistant" as const,
              text: "## Plan\n\n1. Reproduce the gap\n2. Fix the projection\n",
              status: "completed" as const,
            },
          ],
        })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );

    expect(screen.getByRole("heading", { name: "Plan" })).toBeVisible();
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toContain(
      "Reproduce the gap",
    );
    // What the user typed is what the user typed.
    expect(screen.getByText("## Not a heading, I typed this")).toBeVisible();
  });

  it("opens a cumulative review from my own message and keeps its checkout after a move", async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    const prompt = {
      id: "turn-1:user",
      role: "user",
      text: "review from here",
      operationId: "turn-1",
      checkoutId: "20000000-0000-4000-8000-0000000000aa",
    };
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            prompt,
            {
              ...prompt,
              id: "turn-2:user",
              text: "inherited",
              operationId: "turn-2",
              sourceThreadId: anotherThreadId,
            },
          ],
        } as never)}
        onOpenReview={open}
        threadId={threadId}
      />,
    );
    await chooseTurnAction(user, "Review changes since this message", prompt.text);
    expect(open).toHaveBeenCalledWith({
      checkoutId: prompt.checkoutId,
      sinceOperationId: prompt.operationId,
    });
    await user.click(
      within(turnArticle("inherited")).getByRole("button", { name: "More actions" }),
    );
    expect(await screen.findByRole("menuitem", { name: "Copy message" })).toBeVisible();
    expect(
      screen.queryByRole("menuitem", { name: "Review changes since this message" }),
    ).toBeNull();
  });

  it("restores the checkout to a message's checkpoint only after a confirmation and an approval", async () => {
    const user = userEvent.setup();
    const executeOperation = vi.fn(async () => ({
      kind: "git-mutation-state" as const,
      state: "completed" as const,
    }));
    const requestApproval = vi.fn(async () => undefined);
    const conversation = [
      {
        id: "turn-1:user",
        role: "user" as const,
        text: "rewrite the parser",
        checkpoint,
        checkoutId: viewCheckoutId,
      },
      { id: "turn-1:assistant", role: "assistant" as const, text: "done" },
    ];
    const { rerender } = render(
      <CheckoutWorkspace
        controller={controller({ conversation } as never)}
        nextUuid={() => "30000000-0000-4000-8000-000000000001"}
        operationClient={{ executeOperation } as never}
        requestApproval={requestApproval}
        threadId={threadId}
      />,
    );

    // The assistant reply carries no checkout snapshot, so only the message
    // that started the turn offers to put the files back.
    await chooseTurnAction(user, "Restore files to this point…", "rewrite the parser");
    // Restoring can be undone, so its button is not the red one of a deletion.
    const restore = screen.getByRole("button", { name: "Restore files" });
    expect(restore).not.toHaveAttribute("data-variant", "destructive");
    await user.click(restore);

    // This thread decides effects by approval, and the approval was declined:
    // nothing may reach the checkout.
    expect(requestApproval).toHaveBeenCalledOnce();
    expect(executeOperation).not.toHaveBeenCalled();
    expect(screen.getByText("The files were not restored. Nothing changed.")).toBeVisible();

    requestApproval.mockResolvedValue("40000000-0000-4000-8000-000000000001" as never);
    rerender(
      <CheckoutWorkspace
        controller={controller({ conversation } as never)}
        nextUuid={() => "30000000-0000-4000-8000-000000000001"}
        operationClient={{ executeOperation } as never}
        requestApproval={requestApproval}
        threadId={threadId}
      />,
    );
    await chooseTurnAction(user, "Restore files to this point…", "rewrite the parser");
    await user.click(screen.getByRole("button", { name: "Restore files" }));

    await waitFor(() =>
      expect(executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "restore-git-checkpoint", checkpoint }),
      ),
    );
    expect(screen.getByText("Files restored to this point.")).toBeVisible();
  });

  it("rewinds to a message after showing what changes, and returns that message to the composer", async () => {
    const user = userEvent.setup();
    const executeOperation = vi.fn(async (command: { readonly kind: string }) =>
      command.kind === "preview-code-rewind"
        ? {
            kind: "rewind-preview" as const,
            operationId: "30000000-0000-4000-8000-000000000001",
            fromOperationId: "20000000-0000-4000-8000-000000000002",
            removedTurns: 1,
            files: {
              kind: "changes" as const,
              selection: { threadPaths: ["src/parser.ts"], stateToken: "a".repeat(64) },
              changes: {
                files: [
                  { path: "src/parser.ts", insertions: 3, deletions: 1 },
                  { path: "notes.txt", insertions: 1, deletions: 0 },
                ],
                total: 2,
                truncated: false,
              },
            },
            rollback: "handoff" as const,
          }
        : {
            kind: "thread-rewound" as const,
            operationId: "30000000-0000-4000-8000-000000000001",
            fromOperationId: "20000000-0000-4000-8000-000000000002",
            scope: "both" as const,
            removedTurns: 1,
            files: "restored" as const,
            undo: checkpoint,
          },
    );
    const refreshConversation = vi.fn(() => true);
    const noteRestoreUndo = vi.fn();
    const requestApproval = vi.fn(async () => "40000000-0000-4000-8000-000000000001" as never);
    const operationId = "20000000-0000-4000-8000-000000000002";
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "turn-1:user",
              role: "user" as const,
              text: "rewrite the parser",
              operationId,
              checkpoint,
            },
            {
              id: "turn-1:assistant",
              role: "assistant" as const,
              text: "done",
              operationId,
              status: "completed" as const,
            },
          ],
          refreshConversation,
          noteRestoreUndo,
        } as never)}
        nextUuid={() => "30000000-0000-4000-8000-000000000001"}
        operationClient={{ executeOperation } as never}
        requestApproval={requestApproval}
        threadId={threadId}
      />,
    );

    await chooseTurnAction(user, "Rewind to here…", "rewrite the parser");
    const dialog = await screen.findByRole("dialog", { name: "Rewind to here" });
    expect(await within(dialog).findByText("src/parser.ts")).toBeVisible();
    expect(within(dialog).getByRole("list", { name: "Other edits" })).toHaveTextContent(
      "notes.txt",
    );
    expect(
      within(dialog).getByRole("checkbox", { name: "Restore the whole folder" }),
    ).not.toBeChecked();
    expect(within(dialog).getByText(/starts a fresh session with the kept turns/)).toBeVisible();
    // Nothing is rewound by opening the question.
    expect(executeOperation).toHaveBeenCalledTimes(1);

    await user.click(within(dialog).getByRole("button", { name: "Rewind and restore files" }));
    await waitFor(() =>
      expect(executeOperation).toHaveBeenLastCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.checkout.rewind,
          scope: "both",
          previewOperationId: "30000000-0000-4000-8000-000000000001",
          fileScope: "thread",
          fromOperationId: operationId,
        }),
      ),
    );
    // Putting files back goes through the thread's approval path.
    expect(requestApproval).toHaveBeenCalledOnce();
    expect(refreshConversation).toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: /message/i })).toHaveValue("rewrite the parser"),
    );
    // The way back from the file restore is kept where Undo restore reads it,
    // bound to the thread and checkout the rewind ran on.
    expect(noteRestoreUndo).toHaveBeenCalledWith(
      checkpoint,
      expect.objectContaining({ threadId, checkoutId: "20000000-0000-4000-8000-000000000002" }),
    );
  });

  it("says a rewind's files cannot come back when the point was recorded in another checkout", async () => {
    const user = userEvent.setup();
    const executeOperation = vi.fn(async () => ({
      kind: "rewind-preview" as const,
      operationId: "30000000-0000-4000-8000-000000000001",
      fromOperationId: "20000000-0000-4000-8000-000000000001",
      removedTurns: 1,
      files: {
        kind: "unavailable" as const,
        reason: "unreadable" as const,
        detail: "other-checkout" as const,
      },
      rollback: "handoff" as const,
    }));
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "turn-1:user",
              role: "user" as const,
              text: "before the move",
              operationId: "20000000-0000-4000-8000-000000000001",
            },
          ],
          refreshConversation: vi.fn(() => true),
        } as never)}
        nextUuid={() => "30000000-0000-4000-8000-000000000001"}
        operationClient={{ executeOperation } as never}
        requestApproval={vi.fn()}
        threadId={threadId}
      />,
    );

    await chooseTurnAction(user, "Rewind to here…", "before the move");
    const dialog = await screen.findByRole("dialog", { name: "Rewind to here" });
    expect(
      await within(dialog).findByText(
        "This point was recorded in another checkout, so only the conversation can be rewound.",
      ),
    ).toBeVisible();
    expect(within(dialog).queryByRole("button", { name: "Files only" })).not.toBeInTheDocument();
  });

  it("rewinds only the conversation without asking for an approval", async () => {
    const user = userEvent.setup();
    const executeOperation = vi.fn(async (command: { readonly kind: string }) =>
      command.kind === "preview-code-rewind"
        ? {
            kind: "rewind-preview" as const,
            operationId: "30000000-0000-4000-8000-000000000001",
            fromOperationId: "20000000-0000-4000-8000-000000000002",
            removedTurns: 2,
            files: { kind: "unavailable" as const, reason: "server-project" as const },
            rollback: "native" as const,
          }
        : {
            kind: "thread-rewound" as const,
            operationId: "30000000-0000-4000-8000-000000000001",
            fromOperationId: "20000000-0000-4000-8000-000000000002",
            scope: "conversation" as const,
            removedTurns: 2,
            files: "not-requested" as const,
          },
    );
    const requestApproval = vi.fn();
    const operationId = "20000000-0000-4000-8000-000000000002";
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "turn-1:user",
              role: "user" as const,
              text: "first",
              operationId: "20000000-0000-4000-8000-000000000001",
            },
            {
              id: "turn-1:assistant",
              role: "assistant" as const,
              text: "first reply",
              operationId: "20000000-0000-4000-8000-000000000001",
              status: "completed" as const,
            },
            { id: "turn-2:user", role: "user" as const, text: "second", operationId },
            {
              id: "turn-2:assistant",
              role: "assistant" as const,
              text: "second reply",
              operationId,
              status: "completed" as const,
            },
          ],
          refreshConversation: vi.fn(() => true),
        } as never)}
        nextUuid={() => "30000000-0000-4000-8000-000000000001"}
        operationClient={{ executeOperation } as never}
        requestApproval={requestApproval}
        threadId={threadId}
      />,
    );

    // From a reply, the rewind starts at the message after it.
    await chooseTurnAction(user, "Rewind to here…", "first reply");
    const dialog = await screen.findByRole("dialog", { name: "Rewind to here" });
    expect(await within(dialog).findByText(/takes no checkpoints/)).toBeVisible();
    expect(within(dialog).queryByRole("button", { name: "Files only" })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Rewind" }));
    await waitFor(() =>
      expect(executeOperation).toHaveBeenLastCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.checkout.rewind,
          scope: "conversation",
          fromOperationId: operationId,
        }),
      ),
    );
    expect(requestApproval).not.toHaveBeenCalled();
  });

  it("puts focus on keeping the files when the restore question opens, and hands it back to the turn's menu", async () => {
    const user = userEvent.setup();
    const executeOperation = vi.fn();
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "turn-1:user",
              role: "user" as const,
              text: "rewrite the parser",
              checkpoint,
              checkoutId: viewCheckoutId,
            },
            { id: "turn-1:assistant", role: "assistant" as const, text: "done" },
          ],
        } as never)}
        nextUuid={() => "30000000-0000-4000-8000-000000000001"}
        operationClient={{ executeOperation } as never}
        requestApproval={vi.fn()}
        threadId={threadId}
      />,
    );

    await chooseTurnAction(user, "Restore files to this point…", "rewrite the parser");
    const question = await screen.findByRole("dialog", { name: "Restore files to this point?" });
    expect(question).toHaveTextContent("yours and other threads’ too");
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());

    await user.keyboard("{Enter}");
    expect(screen.queryByRole("button", { name: "Restore files" })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(turnArticle("rewrite the parser")).getByRole("button", { name: "More actions" }),
      ).toHaveFocus(),
    );
    expect(executeOperation).not.toHaveBeenCalled();
  });

  it("keeps the checkpoint a restore replaced reachable after a tab switch unmounts this surface", async () => {
    const user = userEvent.setup();
    const undo = { worktree: "e".repeat(40), index: "f".repeat(40) };
    const executeOperation = vi.fn(async () => ({
      kind: "git-mutation-state" as const,
      state: "completed" as const,
      undo,
    }));
    const conversation = [
      {
        id: "turn-1:user",
        role: "user" as const,
        text: "rewrite the parser",
        checkpoint,
        checkoutId: viewCheckoutId,
      },
    ];
    // The undo point belongs to the controller, which outlives this surface;
    // opening another tab unmounts the surface exactly like this.
    const noted = vi.fn();
    function Harness(props: { readonly open: boolean }) {
      const [restoreUndo, setRestoreUndo] = useState<unknown>();
      const noteRestoreUndo = (point: unknown, ranOn?: unknown) => {
        noted(point, ranOn);
        setRestoreUndo(point);
      };
      if (!props.open) return <p>Another tab</p>;
      return (
        <CheckoutWorkspace
          controller={controller({ conversation, restoreUndo, noteRestoreUndo } as never)}
          nextUuid={() => "30000000-0000-4000-8000-000000000001"}
          operationClient={{ executeOperation } as never}
          requestApproval={vi.fn(async () => "40000000-0000-4000-8000-000000000001" as never)}
          threadId={threadId}
        />
      );
    }
    const { rerender } = render(<Harness open />);

    await chooseTurnAction(user, "Restore files to this point…", "rewrite the parser");
    await user.click(screen.getByRole("button", { name: "Restore files" }));
    await waitFor(() => expect(screen.getByText("Files restored to this point.")).toBeVisible());
    // The host returned what it replaced, so the destructive overwrite is
    // reachable rather than stranded, bound to the thread and checkout the
    // restore ran on.
    expect(await screen.findByRole("button", { name: "Undo restore" })).toBeVisible();
    expect(noted).toHaveBeenLastCalledWith(
      undo,
      expect.objectContaining({ threadId, checkoutId: "20000000-0000-4000-8000-000000000002" }),
    );

    rerender(<Harness open={false} />);
    expect(screen.queryByRole("button", { name: "Undo restore" })).toBeNull();
    rerender(<Harness open />);

    // The sentence the restore printed went with the surface that printed it.
    // The way back did not, so returning to the thread still finds it.
    await user.click(await screen.findByRole("button", { name: "Undo restore" }));
    await waitFor(() =>
      expect(executeOperation).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "restore-git-checkpoint", checkpoint: undo }),
      ),
    );
    expect(screen.getByText("The restore was undone.")).toBeVisible();
    // The message and its action are one pill at the box.
    expect(noticePill()).toHaveTextContent("The restore was undone.");
    expect(within(noticePill()).getByRole("button", { name: "Undo restore" })).toBeVisible();
  });

  it("keeps the Undo restore button when the host refuses an undo because another thread is writing", async () => {
    const user = userEvent.setup();
    const undo = { worktree: "e".repeat(40), index: "f".repeat(40) };
    const refusal =
      'Another thread is writing in this checkout: "Fix the parser". Wait for its turn to finish or stop it, then restore.';
    const executeOperation = vi.fn(async () => ({
      kind: "operation-failed" as const,
      operationId: "30000000-0000-4000-8000-000000000001",
      failure: { category: "conflict" as const, message: refusal },
    }));
    function Harness() {
      const [restoreUndo, noteRestoreUndo] = useState<unknown>(undo);
      return (
        <CheckoutWorkspace
          controller={controller({ conversation: [], restoreUndo, noteRestoreUndo } as never)}
          nextUuid={() => "30000000-0000-4000-8000-000000000001"}
          operationClient={{ executeOperation } as never}
          requestApproval={vi.fn(async () => "40000000-0000-4000-8000-000000000001" as never)}
          threadId={threadId}
        />
      );
    }
    render(<Harness />);

    await user.click(await screen.findByRole("button", { name: "Undo restore" }));

    await waitFor(() => expect(screen.getByText(refusal)).toBeVisible());
    expect(executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "restore-git-checkpoint", checkpoint: undo }),
    );
    expect(screen.getByRole("button", { name: "Undo restore" })).toBeVisible();
  });

  it("offers no Restore files to this point on a message from another checkout", async () => {
    const user = userEvent.setup();
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "turn-1:user",
              role: "user" as const,
              text: "before the move",
              checkpoint,
              checkoutId: "20000000-0000-4000-8000-0000000000aa",
            },
            // Recorded before turns named their checkout: it could be from anywhere.
            { id: "turn-2:user", role: "user" as const, text: "long ago", checkpoint },
            {
              id: "turn-3:user",
              role: "user" as const,
              text: "after the move",
              checkpoint,
              checkoutId: viewCheckoutId,
            },
          ],
        } as never)}
        nextUuid={() => "30000000-0000-4000-8000-000000000001"}
        operationClient={{ executeOperation: vi.fn() } as never}
        requestApproval={vi.fn()}
        threadId={threadId}
      />,
    );

    for (const text of ["before the move", "long ago"]) {
      await user.click(within(turnArticle(text)).getByRole("button", { name: "More actions" }));
      // The menu is open, and the restore is not in it.
      expect(await screen.findByRole("menuitem", { name: "Copy message" })).toBeVisible();
      expect(
        screen.queryByRole("menuitem", { name: "Restore files to this point…" }),
      ).not.toBeInTheDocument();
      await user.keyboard("{Escape}");
    }
    await user.click(
      within(turnArticle("after the move")).getByRole("button", { name: "More actions" }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Restore files to this point…" }),
    ).toBeVisible();
  });

  it("keeps the earlier Undo restore when a restore's approval is declined", async () => {
    const user = userEvent.setup();
    const undo = { worktree: "e".repeat(40), index: "f".repeat(40) };
    const executeOperation = vi.fn();
    function Harness() {
      const [restoreUndo, noteRestoreUndo] = useState<unknown>(undo);
      return (
        <CheckoutWorkspace
          controller={controller({ conversation: [], restoreUndo, noteRestoreUndo } as never)}
          nextUuid={() => "30000000-0000-4000-8000-000000000001"}
          operationClient={{ executeOperation } as never}
          requestApproval={vi.fn(async () => undefined)}
          threadId={threadId}
        />
      );
    }
    render(<Harness />);

    await user.click(await screen.findByRole("button", { name: "Undo restore" }));

    await waitFor(() =>
      expect(screen.getByText("The files were not restored. Nothing changed.")).toBeVisible(),
    );
    expect(executeOperation).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Undo restore" })).toBeVisible();
  });

  it("drops the Undo restore button when an undo fails in a way that may have moved files", async () => {
    const user = userEvent.setup();
    const undo = { worktree: "e".repeat(40), index: "f".repeat(40) };
    const executeOperation = vi.fn(async () => ({
      kind: "operation-failed" as const,
      operationId: "30000000-0000-4000-8000-000000000001",
      failure: { category: "failed" as const, message: "Code operation failed." },
    }));
    function Harness() {
      const [restoreUndo, noteRestoreUndo] = useState<unknown>(undo);
      return (
        <CheckoutWorkspace
          controller={controller({ conversation: [], restoreUndo, noteRestoreUndo } as never)}
          nextUuid={() => "30000000-0000-4000-8000-000000000001"}
          operationClient={{ executeOperation } as never}
          requestApproval={vi.fn(async () => "40000000-0000-4000-8000-000000000001" as never)}
          threadId={threadId}
        />
      );
    }
    render(<Harness />);

    await user.click(await screen.findByRole("button", { name: "Undo restore" }));

    await waitFor(() => expect(screen.getByText("Code operation failed.")).toBeVisible());
    expect(screen.queryByRole("button", { name: "Undo restore" })).toBeNull();
  });

  it("dates each turn from the moment the journal recorded it", async () => {
    const at = new Date();
    at.setHours(9, 14, 0, 0);
    const conversation = [
      {
        id: "turn-1:user",
        role: "user" as const,
        text: "rewrite the parser",
        at: at.toISOString(),
      },
      {
        id: "turn-1:assistant",
        role: "assistant" as const,
        text: "done",
        operationId: "50000000-0000-4000-8000-000000000001",
        status: "completed" as const,
        at: new Date(at.getTime() + 60_000).toISOString(),
      },
    ];
    render(
      <CheckoutWorkspace controller={controller({ conversation } as never)} threadId={threadId} />,
    );

    const expected = at.toLocaleTimeString(undefined, { timeStyle: "short" });
    const stamps = await screen.findAllByText(expected);
    expect(stamps.length).toBeGreaterThan(0);
    expect(stamps[0]).toHaveAttribute("datetime", at.toISOString());
  });

  it("forks a new thread from a finished answer and opens it, leaving this one alone", async () => {
    const user = userEvent.setup();
    const forkThread = vi.fn(async () => ({
      id: "10000000-0000-4000-8000-0000000000aa",
      title: "find bugs in this repo (fork)",
      projectId: "10000000-0000-4000-8000-0000000000bb",
    }));
    const onOpenCheckoutThread = vi.fn();
    const conversation = [
      { id: "turn-1:user", role: "user" as const, text: "rewrite the parser" },
      {
        id: "turn-1:assistant",
        role: "assistant" as const,
        text: "done",
        operationId: "50000000-0000-4000-8000-000000000001",
        status: "completed" as const,
      },
      // A turn still running has no answer to branch from yet.
      {
        id: "turn-2:assistant",
        role: "assistant" as const,
        text: "working",
        operationId: "50000000-0000-4000-8000-000000000002",
        status: "incomplete" as const,
      },
    ];
    render(
      <CheckoutWorkspace
        controller={controller({ conversation, forkThread } as never)}
        onOpenCheckoutThread={onOpenCheckoutThread}
        threadId={threadId}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Fork from here" }));

    await waitFor(() =>
      expect(forkThread).toHaveBeenCalledWith({
        threadId,
        throughOperationId: "50000000-0000-4000-8000-000000000001",
        title: "find bugs in this repo (fork)",
      }),
    );
    expect(onOpenCheckoutThread).toHaveBeenCalledWith(
      "10000000-0000-4000-8000-0000000000aa",
      "find bugs in this repo (fork)",
      "10000000-0000-4000-8000-0000000000bb",
    );
  });

  it("says why the host refused the fork instead of opening a thread that was never created", async () => {
    const user = userEvent.setup();
    const onOpenCheckoutThread = vi.fn();
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "turn-1:assistant",
              role: "assistant" as const,
              text: "done",
              operationId: "50000000-0000-4000-8000-000000000001",
              status: "completed" as const,
            },
          ],
          forkThread: vi.fn(async () => undefined),
          lastExecuteError: {
            current: { category: "conflict", message: "Fork from a reply that has finished." },
          },
        } as never)}
        onOpenCheckoutThread={onOpenCheckoutThread}
        threadId={threadId}
      />,
    );

    await chooseTurnAction(user, "Fork from here", "done");
    expect(
      await screen.findByText("Fork from a reply that has finished. This thread is unchanged."),
    ).toBeVisible();
    expect(onOpenCheckoutThread).not.toHaveBeenCalled();
  });

  it("shows the provider's own token, cost, and usage-window figures", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          threadUsage: {
            inputTokens: 12_400,
            outputTokens: 3_100,
            costUsd: 0.42,
            limits: [
              { window: "five_hour", status: "warning", utilization: 0.87 },
              { window: "seven_day", status: "allowed", utilization: 0.12 },
            ],
          },
        } as never)}
        threadId={threadId}
      />,
    );

    // Spend lives in the context meter's panel, not on the strip. A limit is
    // shown once it is worth acting on; a healthy one stays in the panel so
    // the strip does not list every window a provider has.
    expect(screen.queryByText(/12\.4k in/)).not.toBeInTheDocument();
    // The limit no longer spells itself out under the composer; the context
    // meter's ring carries the alert and its panel carries the figures.
    expect(screen.queryByText(/5-hour limit/)).not.toBeInTheDocument();
    expect(screen.queryByText(/7-day limit/)).not.toBeInTheDocument();
  });

  it("shows no spend for a provider that has reported nothing, and never a free thread", () => {
    render(<CheckoutWorkspace controller={controller()} threadId={threadId} />);

    // Zero tokens with no report is not the same as a thread that cost
    // nothing: the strip says nothing rather than "$0.00" or a sentence about it.
    expect(screen.queryByText(/\$0/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Enter to send/)).not.toBeInTheDocument();
  });

  it("offers the person's own words as a prompt and a finished reply as a note", async () => {
    const user = userEvent.setup();
    const sent = { id: "1", role: "user" as const, text: "my own words" };
    render(
      <SavedNotesContext value={savedNotesSource()}>
        <CheckoutWorkspace
          controller={controller({
            conversation: [
              sent,
              { id: "2", role: "assistant" as const, text: "all done", status: "completed" },
              {
                ...sent,
                id: "3",
                text: "from another",
                sender: { kind: "outside-agent", name: "Release bot" },
              },
              { id: "4", role: "assistant" as const, text: "still going", status: "incomplete" },
            ],
          } as never)}
          threadId={threadId}
        />
      </SavedNotesContext>,
    );
    const saves = async (text: string) => {
      await user.click(within(turnArticle(text)).getByRole("button", { name: "More actions" }));
      await screen.findByRole("menuitem", { name: "Copy message" });
      const names = screen
        .getAllByRole("menuitem")
        .map((row) => row.textContent)
        .filter((name) => name.startsWith("Save as"));
      await user.keyboard("{Escape}");
      return names;
    };
    expect(await saves("my own words")).toEqual(["Save as prompt"]);
    expect(await saves("all done")).toEqual(["Save as note"]);
    expect(await saves("from another")).toEqual([]);
    expect(await saves("still going")).toEqual([]);
  });

  it("keeps the restore control off a thread that cannot change the checkout", async () => {
    const conversation = [
      {
        id: "turn-1:user",
        role: "user" as const,
        text: "rewrite the parser",
        checkpoint,
        checkoutId: viewCheckoutId,
      },
    ];
    const plan = controller({ conversation } as never);
    render(
      <CheckoutWorkspace
        controller={
          {
            ...plan,
            activeView: {
              ...plan.activeView,
              thread: { ...plan.activeView!.thread, executionPolicy: "plan" },
            },
          } as never
        }
        nextUuid={() => "30000000-0000-4000-8000-000000000001"}
        operationClient={{ executeOperation: vi.fn() } as never}
        requestApproval={vi.fn()}
        threadId={threadId}
      />,
    );

    await userEvent.click(
      within(turnArticle("rewrite the parser")).getByRole("button", { name: "More actions" }),
    );
    expect(
      screen.queryByRole("menuitem", { name: "Restore files to this point…" }),
    ).not.toBeInTheDocument();
  });

  it("names putting files back separately from restoring a checkpoint", async () => {
    const user = userEvent.setup();
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "turn-1:user",
              role: "user" as const,
              text: "rewrite the parser",
              checkpoint,
              checkoutId: viewCheckoutId,
            },
          ],
        } as never)}
        nextUuid={() => "30000000-0000-4000-8000-000000000001"}
        operationClient={{ executeOperation: vi.fn() } as never}
        requestApproval={vi.fn()}
        threadId={threadId}
      />,
    );

    await user.click(
      within(turnArticle("rewrite the parser")).getByRole("button", { name: "More actions" }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Restore files to this point…" }),
    ).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Restore from here" })).not.toBeInTheDocument();
  });

  it("opens the `#` picker in the checkout composer and sends the chip as an id", async () => {
    const user = userEvent.setup();
    const sendFollowUp = vi.fn(async (_prompt: string) => true);
    const search = vi.fn(async () => [
      {
        threadId: mentionedThreadId,
        mode: "chat" as const,
        title: "Release notes",
        placement: { kind: "unfiled" as const },
        updatedAt: "2026-08-15T09:00:00.000Z" as never,
      },
    ]);
    const resolve = vi.fn(async () => ({
      mentions: [
        {
          threadId: mentionedThreadId,
          mode: "chat" as const,
          title: "Release notes",
          placement: { kind: "unfiled" as const },
          transcript: [
            {
              role: "user" as const,
              text: "ship on Friday",
              occurredAt: "2026-08-15T09:00:00.000Z" as never,
            },
          ],
          truncated: false,
        },
      ],
      unavailable: [],
    }));
    render(
      <CheckoutWorkspace
        controller={controller({ sendFollowUp })}
        threadMentionClient={{ search, resolve, openSideChat: vi.fn(), execute: vi.fn() } as never}
        threadId={threadId}
      />,
    );

    const composer = screen.getByLabelText("Follow-up message");
    await user.type(composer, "#Rel");
    const hit = await screen.findByRole("option", { name: /Release notes/ });
    await user.click(hit);
    expect(await screen.findByRole("button", { name: /^Thread: Release notes/ })).toBeVisible();

    await user.type(composer, "does this still hold?");
    await user.click(screen.getByRole("button", { name: "Send follow-up" }));

    // The preflight names this composer's own thread, so it judges the reach the send will.
    expect(resolve).toHaveBeenCalledWith(
      expect.anything(),
      [mentionedThreadId],
      undefined,
      threadId,
    );
    // The chip travels as an id. The message the host journals — and the
    // conversation and every later turn read back — is the user's own words,
    // so nothing the mention contributed can be replayed.
    expect(sendFollowUp).toHaveBeenCalledWith(
      "#[Release notes] does this still hold?",
      [mentionedThreadId],
      [],
      [],
      "approval-gated",
    );
  });

  it("keeps an unknown computer out of file completion and still allows a path", async () => {
    const move = movePromptFixture(threadId);
    const user = userEvent.setup();
    const list = vi.fn(async () => ({
      status: "listed" as const,
      listing: {
        kind: "code-file-listing",
        threadId,
        entries: [{ kind: "file", path: "devbox.md", availability: { status: "available" } }],
      },
    }));
    const code = controller();
    render(
      <CheckoutWorkspace
        controller={code}
        fileListingClient={{ list } as never}
        threadId={threadId}
      />,
      { wrapper: move.Scope },
    );
    const field = screen.getByLabelText("Follow-up message");
    await user.type(field, "Please continue on @devbox");
    expect(list).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(move.run).toHaveBeenCalledExactlyOnceWith({
      kind: "prompt",
      prompt: { target: { name: "devbox" }, continuing: true },
    });
    expect(code.sendFollowUp).not.toHaveBeenCalled();
    await user.type(field, "/notes");
    await waitFor(() => expect(list).toHaveBeenCalled());
  });

  it("completes an `@` path from the checkout listing the host returned", async () => {
    const user = userEvent.setup();
    const sendFollowUp = vi.fn(async () => true);
    const list = vi.fn(async () => ({
      status: "listed" as const,
      listing: {
        kind: "code-file-listing" as const,
        threadId,
        checkoutId: "20000000-0000-4000-8000-000000000002" as never,
        entries: [
          { kind: "directory" as const, path: "src" as never },
          {
            kind: "file" as const,
            fileId: "file_" + "a".repeat(59),
            path: "src/index.ts" as never,
            byteLength: 12,
            availability: { status: "available" as const },
          },
        ],
        truncated: false,
        observedAt: "2026-08-16T09:00:00.000Z" as never,
      },
    }));
    render(
      <CheckoutWorkspace
        controller={controller({ sendFollowUp })}
        fileListingClient={{ list } as never}
        threadId={threadId}
      />,
    );

    const composer = screen.getByLabelText("Follow-up message");
    // Nothing is listed until a mention is actually opened.
    expect(list).not.toHaveBeenCalled();
    await user.type(composer, "explain @ind");

    const hit = await screen.findByRole("option", { name: /src\/index\.ts/ });
    await user.click(hit);
    expect(composer).toHaveValue("explain @src/index.ts ");

    await user.type(composer, "please");
    await user.click(screen.getByRole("button", { name: "Send follow-up" }));
    expect(sendFollowUp).toHaveBeenCalledWith(
      "explain @src/index.ts please",
      [],
      [],
      ["src/index.ts"],
      "approval-gated",
    );
  });

  it("uploads a pasted image before the turn and sends it by the host's own reference", async () => {
    const user = userEvent.setup();
    const sendFollowUp = vi.fn(async () => true);
    const reference = {
      attachmentId: "40000000-0000-4000-8000-000000000001",
      // The host decides the name it kept; the composer shows that one back.
      displayName: "pasted.png",
      mediaType: "image/png" as const,
      byteLength: 3,
      digest: "b".repeat(64),
    };
    const putAttachment = vi.fn(async () => reference);
    const discardAttachment = vi.fn(async () => undefined);
    render(
      <CheckoutWorkspace
        attachmentClient={{ putAttachment, discardAttachment, attachment: vi.fn() } as never}
        controller={controller({ sendFollowUp })}
        threadId={threadId}
      />,
    );

    const composer = screen.getByLabelText("Follow-up message");
    await user.type(composer, "match this mockup");
    pasteImage(composer);

    expect(await screen.findByAltText("pasted.png")).toBeInTheDocument();
    expect(putAttachment).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "Send follow-up" }));
    // The turn names what the host answered with, never bytes the composer held.
    expect(sendFollowUp).toHaveBeenCalledWith(
      "match this mockup",
      [],
      [reference],
      [],
      "approval-gated",
    );
    // Sending is not a discard: the image belongs to the turn that carried it.
    expect(discardAttachment).not.toHaveBeenCalled();
  });

  it("attaches a picture marked up in this thread's Browser through the composer's own upload", async () => {
    const reference = {
      attachmentId: "40000000-0000-4000-8000-000000000002",
      displayName: "browser-markup.png",
      mediaType: "image/png" as const,
      byteLength: 3,
      digest: "c".repeat(64),
    };
    const putAttachment = vi.fn(async () => reference);
    // Offered before the composer is open: it waits for the thread's composer.
    threadImageOffers.offer(
      threadImageOfferKey("code", String(threadId)),
      new File(["png"], "browser-markup.png", { type: "image/png" }),
    );
    render(
      <CheckoutWorkspace
        attachmentClient={
          { putAttachment, discardAttachment: vi.fn(), attachment: vi.fn() } as never
        }
        controller={controller({})}
        threadId={threadId}
      />,
    );
    expect(await screen.findByAltText("browser-markup.png")).toBeInTheDocument();
    expect(putAttachment).toHaveBeenCalledOnce();
    // A later offer to the open composer is taken at once and focuses its prompt.
    const live = await threadImageOffers.offer(
      threadImageOfferKey("code", String(threadId)),
      new File(["png"], "browser-markup.png", { type: "image/png" }),
    );
    expect(live).toEqual({ status: "added" });
    expect(putAttachment).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText("Follow-up message")).toHaveFocus();
  });

  it("keeps a file dropped on the row waiting until the thread is read, so its image check applies", async () => {
    const putAttachment = vi.fn();
    const key = threadImageOfferKey("code", String(anotherThreadId));
    render(
      <CheckoutWorkspace
        attachmentClient={
          { putAttachment, discardAttachment: vi.fn(), attachment: vi.fn() } as never
        }
        controller={controller({})}
        threadId={anotherThreadId}
      />,
    );
    // The open thread is another one, so this thread's model is not known yet.
    await expect(
      threadImageOffers.offer(key, new File(["png"], "early.png", { type: "image/png" })),
    ).resolves.toEqual({ status: "waiting" });
    expect(putAttachment).not.toHaveBeenCalled();
  });

  it("answers an offered picture with the composer's refusal when the host takes no attachments", async () => {
    render(<CheckoutWorkspace controller={controller({})} threadId={threadId} />);
    const result = await threadImageOffers.offer(
      threadImageOfferKey("code", String(threadId)),
      new File(["png"], "browser-markup.png", { type: "image/png" }),
    );
    expect(result).toEqual({
      status: "refused",
      reason: "Image attachments are unavailable on this computer.",
    });
  });

  it("uploads an image chosen from the composer before the turn and sends it by the host's own reference", async () => {
    const user = userEvent.setup();
    const sendFollowUp = vi.fn(async () => true);
    const reference = {
      attachmentId: decodeCheckoutAttachmentId("40000000-0000-4000-8000-000000000001"),
      // The host decides the name it kept; the composer shows that one back.
      displayName: "pasted.png",
      mediaType: "image/png" as const,
      byteLength: 3,
      digest: "b".repeat(64),
    };
    const putAttachment = vi.fn(async () => reference);
    const discardAttachment = vi.fn(async () => undefined);
    render(
      <CheckoutWorkspace
        attachmentClient={{ putAttachment, discardAttachment, attachment: vi.fn() }}
        controller={controller({ sendFollowUp })}
        threadId={threadId}
      />,
    );

    const composer = screen.getByLabelText("Follow-up message");
    await user.type(composer, "match this mockup");
    expect(screen.getByRole("button", { name: /^Add attachment/ })).toBeEnabled();
    await user.upload(
      screen.getByLabelText("Choose attachment file"),
      new File(["png"], "pasted.png", { type: "image/png" }),
    );

    expect(await screen.findByAltText("pasted.png")).toBeInTheDocument();
    expect(putAttachment).toHaveBeenCalledOnce();
    // The staged picture is a button with a name, and it opens the viewer.
    await user.click(screen.getByRole("button", { name: "Open pasted.png" }));
    expect(await screen.findByRole("dialog", { name: "Preview pasted.png" })).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Send follow-up" }));
    // The turn names what the host answered with, never bytes the composer held.
    expect(sendFollowUp).toHaveBeenCalledWith(
      "match this mockup",
      [],
      [reference],
      [],
      "approval-gated",
    );
    // Sending is not a discard: the image belongs to the turn that carried it.
    expect(discardAttachment).not.toHaveBeenCalled();
  });

  it("keeps the image chips when the host refuses the send so the turn can be retried", async () => {
    const user = userEvent.setup();
    const sendFollowUp = vi.fn(async () => false);
    const reference = {
      attachmentId: "40000000-0000-4000-8000-000000000003",
      displayName: "pasted.png",
      mediaType: "image/png" as const,
      byteLength: 3,
      digest: "c".repeat(64),
    };
    render(
      <CheckoutWorkspace
        attachmentClient={
          {
            putAttachment: vi.fn(async () => reference),
            discardAttachment: vi.fn(),
            attachment: vi.fn(),
          } as never
        }
        controller={controller({ sendFollowUp })}
        threadId={threadId}
      />,
    );

    const composer = screen.getByLabelText("Follow-up message");
    await user.type(composer, "match this mockup");
    pasteImage(composer);
    expect(await screen.findByAltText("pasted.png")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Send follow-up" }));
    expect(sendFollowUp).toHaveBeenCalledWith(
      "match this mockup",
      [],
      [reference],
      [],
      "approval-gated",
    );
    // The refused turn leaves both the text and its image in the composer.
    expect(screen.getByAltText("pasted.png")).toBeInTheDocument();
    expect(composer).toHaveValue("match this mockup");
  });

  it("says a text-only model cannot take the image instead of uploading it", async () => {
    const putAttachment = vi.fn();
    render(
      <CheckoutWorkspace
        attachmentClient={
          { putAttachment, discardAttachment: vi.fn(), attachment: vi.fn() } as never
        }
        controller={controller({ sendFollowUp: vi.fn(async () => true) })}
        providerGroups={[textOnlyProviderGroup()]}
        threadId={threadId}
      />,
    );

    pasteImage(screen.getByLabelText("Follow-up message"));

    const refusal = await screen.findByText(
      "Local OpenCode — Model One does not support images. Choose a vision model to attach one.",
    );
    expect(refusal.closest(".composer-notices")).not.toBeNull();
    // Nothing is uploaded for a turn the host would refuse anyway.
    expect(putAttachment).not.toHaveBeenCalled();
  });

  it("takes back a removed image on the host as well as in the composer", async () => {
    const user = userEvent.setup();
    const sendFollowUp = vi.fn(async () => true);
    const reference = {
      attachmentId: "40000000-0000-4000-8000-000000000002",
      displayName: "pasted.png",
      mediaType: "image/png" as const,
      byteLength: 3,
      digest: "c".repeat(64),
    };
    const discardAttachment = vi.fn(async () => undefined);
    render(
      <CheckoutWorkspace
        attachmentClient={
          {
            putAttachment: vi.fn(async () => reference),
            discardAttachment,
            attachment: vi.fn(),
          } as never
        }
        controller={controller({ sendFollowUp })}
        threadId={threadId}
      />,
    );

    const composer = screen.getByLabelText("Follow-up message");
    await user.type(composer, "never mind the picture");
    pasteImage(composer);
    await user.click(await screen.findByRole("button", { name: "Remove pasted.png" }));

    expect(screen.queryByAltText("pasted.png")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(discardAttachment).toHaveBeenCalledWith(threadId, reference.attachmentId),
    );
    await user.click(screen.getByRole("button", { name: "Send follow-up" }));
    expect(sendFollowUp).toHaveBeenCalledWith(
      "never mind the picture",
      [],
      [],
      [],
      "approval-gated",
    );
  });

  it("leaves an `@` that matches no file in this checkout as ordinary text", async () => {
    const user = userEvent.setup();
    const list = vi.fn(async () => ({
      status: "listed" as const,
      listing: {
        kind: "code-file-listing" as const,
        threadId,
        checkoutId: "20000000-0000-4000-8000-000000000002" as never,
        entries: [],
        truncated: false,
        observedAt: "2026-08-16T09:00:00.000Z" as never,
      },
    }));
    render(
      <CheckoutWorkspace
        controller={controller()}
        fileListingClient={{ list } as never}
        threadId={threadId}
      />,
    );

    await user.type(screen.getByLabelText("Follow-up message"), "mail henrik@ogard.no");
    expect(
      screen.queryByRole("listbox", { name: "Files you can mention" }),
    ).not.toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();
  });

  it("keeps a failed follow-up in the composer so it can be retried", async () => {
    const user = userEvent.setup();
    const sendFollowUp = vi.fn(async () => false);
    render(<CheckoutWorkspace controller={controller({ sendFollowUp })} threadId={threadId} />);

    const composer = screen.getByLabelText("Follow-up message");
    await user.type(composer, "keep this prompt");
    await user.click(screen.getByRole("button", { name: "Send follow-up" }));

    expect(sendFollowUp).toHaveBeenCalledWith("keep this prompt", [], [], [], "approval-gated");
    expect(composer).toHaveValue("keep this prompt");
  });

  it("keeps post-preview Canvas tools out of the live thread toolbar", () => {
    render(
      <CheckoutWorkspace
        canvasClient={{ threadReferenceCards: async () => ({ cards: [] }) } as never}
        controller={controller()}
        threadId={threadId}
      />,
    );

    expect(screen.queryByRole("button", { name: "Artifact" })).not.toBeInTheDocument();
  });

  it("leaves Agents and Export to the dock and the thread's own row menu", () => {
    render(
      <CheckoutWorkspace
        controller={controller()}
        serverUrl="http://127.0.0.1:4317"
        threadId={threadId}
      />,
    );

    expect(screen.queryByRole("button", { name: "Agents" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Export thread" })).not.toBeInTheDocument();
  });

  it("keeps the transcript top-aligned like a conversation instead of bottom-anchoring it", () => {
    const styles = readFileSync(
      resolve(process.cwd(), "src/styles/checkout-workspace.css"),
      "utf8",
    );
    expect(styles).toMatch(/\.checkout-workspace__transcript\s*\{[^}]*margin:\s*0 auto;/);
    expect(styles).not.toMatch(/\.checkout-workspace__transcript\s*\{[^}]*margin:\s*auto auto 0;/);
  });

  it("saves reasoning for an existing checkout thread through the authoritative command", async () => {
    const user = userEvent.setup();
    const execute = vi.fn(async () => undefined);
    const group = providerGroup();
    const reasoningGroup = {
      ...group,
      sections: group.sections.map((section) => ({
        ...section,
        models: section.models.map((entry) => ({
          ...entry,
          model: {
            ...entry.model,
            options: [
              {
                id: "effort",
                displayName: "Effort",
                kind: "selection" as const,
                values: ["low", "high"] as const,
              },
            ],
          },
        })),
      })),
    };
    const { rerender } = render(
      <CheckoutWorkspace
        controller={controller({ execute })}
        providerGroups={[reasoningGroup]}
        threadId={threadId}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const effort = await screen.findByRole("group", { name: "Effort" });
    await user.click(within(effort).getByRole("button", { name: "High" }));
    expect(execute).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.checkout.changeProvider,
      threadId,
      expectedVersion: 1,
      providerInstanceId: providerId,
      modelId,
      modelOptionValues: { effort: "high" },
    });
    const refreshed = controller({ execute });
    if (refreshed.activeView === undefined) throw new Error("Expected active thread");
    rerender(
      <CheckoutWorkspace
        controller={{
          ...refreshed,
          activeView: {
            ...refreshed.activeView,
            thread: { ...refreshed.activeView.thread, modelOptionValues: { effort: "high" } },
          },
        }}
        providerGroups={[reasoningGroup]}
        threadId={threadId}
      />,
    );
    // Default asks for no level, so the saved value is cleared.
    await user.click(
      within(screen.getByRole("group", { name: "Effort" })).getByRole("button", {
        name: "Default",
      }),
    );
    await waitFor(() =>
      expect(execute).toHaveBeenLastCalledWith(expect.objectContaining({ modelOptionValues: {} })),
    );
  });

  it("offers a started thread only the models its next turn will accept, plus every other provider", async () => {
    const user = userEvent.setup();
    const execute = vi.fn(async () => undefined) as CheckoutThreadController["execute"];
    const switching = providerGroup();
    const firstSection = switching.sections[0];
    if (firstSection === undefined) throw new Error("Expected a section.");
    const canSwitch = {
      ...switching,
      modelSwitch: "supported",
      sections: [
        {
          ...firstSection,
          models: [
            ...firstSection.models,
            { model: { id: "model-three", displayName: "Model Three", options: [] } },
          ],
        },
      ],
    } as never as PickerGroup;
    const answered = [
      { id: "reply", role: "assistant" as const, text: "Done.", status: "completed" as const },
    ];
    const { rerender } = render(
      <CheckoutWorkspace
        controller={controller({ execute, conversation: answered })}
        providerGroups={[canSwitch, alternateProviderGroup()]}
        threadId={threadId}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    // Another of this provider's models carries the session over. Another
    // provider is offered too: it starts a new session with the conversation
    // handed over as text.
    expect(screen.getByRole("option", { name: "Remote Provider" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Model Two" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "Model Three" }));
    expect(execute).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.checkout.changeProvider,
      threadId,
      expectedVersion: 1,
      providerInstanceId: providerId,
      modelId: "model-three",
    });

    await user.keyboard("{Escape}");
    rerender(
      <CheckoutWorkspace
        controller={controller({ execute, conversation: answered })}
        providerGroups={[{ ...canSwitch, modelSwitch: "unsupported" }, alternateProviderGroup()]}
        threadId={threadId}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    expect(screen.queryByRole("option", { name: "Model Three" })).not.toBeInTheDocument();
  });

  it("keeps every provider for a thread whose first turn never reached its provider", async () => {
    const user = userEvent.setup();
    render(
      <CheckoutWorkspace
        controller={controller()}
        providerGroups={[providerGroup(), alternateProviderGroup()]}
        threadId={threadId}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    expect(screen.getByRole("option", { name: "Remote Provider" })).toBeInTheDocument();
  });

  it("changes the thread's mode in one click from the composer", async () => {
    const user = userEvent.setup();
    const execute = vi.fn(async () => undefined) as CheckoutThreadController["execute"];
    render(
      <CheckoutWorkspace
        controller={controller({ execute })}
        harnessAutoReviewSupported
        threadId={threadId}
      />,
    );

    const mode = screen.getByRole("button", { name: /^Access:/ });
    expect(mode).toHaveAccessibleName("Access: Ask first");
    await user.click(mode);
    expect(await screen.findAllByRole("menuitemradio")).toHaveLength(5);
    await user.click(await screen.findByRole("menuitemradio", { name: "Auto Recommended" }));
    expect(execute).toHaveBeenLastCalledWith({
      kind: THREAD_COMMAND.checkout.changeAccess,
      threadId,
      expectedVersion: 1,
      executionPolicy: "approval-gated",
      permissionPersistence: "current-session",
      autoApprove: true,
    });

    // The first Full access pick in a Project waits for the warning.
    await user.click(screen.getByRole("button", { name: /^Access:/ }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Full access" }));
    expect(execute).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole("dialog", { name: "Use Full access?" })).toHaveTextContent(
      /SSH and cloud keys/,
    );
    await user.click(screen.getByRole("button", { name: "Use Full access" }));
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({ executionPolicy: "full-access", autoApprove: false }),
    );
  });

  it("shows Auto disabled with the reason where the provider has no reviewer", async () => {
    const user = userEvent.setup();
    render(<CheckoutWorkspace controller={controller()} threadId={threadId} />);

    await user.click(screen.getByRole("button", { name: /^Access:/ }));
    const auto = await screen.findByRole("menuitemradio", { name: "Auto" });
    expect(auto).toHaveAttribute("aria-disabled", "true");
    expect(auto).toHaveAccessibleDescription(
      "Auto needs a reviewer, and this provider has none. You are asked instead.",
    );
  });

  it("says a Full access thread runs with no sandbox and no prompts", () => {
    const base = controller();
    const view = base.activeView!;
    render(
      <CheckoutWorkspace
        controller={controller({
          activeView: { ...view, thread: { ...view.thread, executionPolicy: "full-access" } },
        })}
        threadId={threadId}
      />,
    );
    const mode = screen.getByRole("button", { name: /^Access:/ });
    expect(mode).toHaveAccessibleName("Access: Full access");
    expect(mode).toHaveAccessibleDescription("Nothing is asked. No sandbox, still recorded");
  });

  it("keeps sent messages free of access captions", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "turn-1:user",
              role: "user",
              text: "rewrite the loader",
              executionPolicy: "auto-accept-edits",
            },
            { id: "turn-1:assistant", role: "assistant", text: "Done." },
          ],
        })}
        threadId={threadId}
      />,
    );

    expect(screen.queryByText("Access · Accept edits")).not.toBeInTheDocument();
  });

  it("keeps policy changes in the access control rather than repeating them in the transcript", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "turn-1:user",
              role: "user",
              text: "look around",
              executionPolicy: "approval-gated",
            },
            { id: "turn-1:assistant", role: "assistant", text: "Looked." },
            {
              id: "turn-2:user",
              role: "user",
              text: "keep looking",
              executionPolicy: "approval-gated",
            },
            { id: "turn-2:assistant", role: "assistant", text: "Still looking." },
            {
              id: "turn-3:user",
              role: "user",
              text: "now edit",
              executionPolicy: "auto-accept-edits",
            },
            { id: "turn-3:assistant", role: "assistant", text: "Edited." },
          ],
        })}
        threadId={threadId}
      />,
    );

    expect(screen.queryByText("Access · Ask first")).not.toBeInTheDocument();
    expect(screen.queryByText("Access · Accept edits")).not.toBeInTheDocument();
  });

  it("answers agent-initiated approvals and questions through the controller", async () => {
    const user = userEvent.setup();
    const answerProviderRequest = vi.fn(
      async () => true,
    ) as CheckoutThreadController["answerProviderRequest"];
    render(
      <CheckoutWorkspace
        controller={controller({
          answerProviderRequest,
          providerRequests: [
            {
              kind: "approval",
              approvalId: "30000000-0000-4000-8000-000000000003" as never,
              summary: "terminal: run bun test",
            },
            {
              kind: "input",
              requestId: "req-1",
              prompt: "Which package manager?",
              options: ["bun", "npm"],
            },
          ],
        })}
        threadId={threadId}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Allow once" }));
    expect(answerProviderRequest).toHaveBeenCalledWith({
      kind: "approval",
      approvalId: "30000000-0000-4000-8000-000000000003",
      decision: "approved",
    });

    const next = await screen.findByRole("button", { name: "Next request" }, { timeout: 5_000 });
    expect(screen.queryByRole("radio", { name: /npm/ })).toBeNull();
    await user.click(next);
    await user.click(await screen.findByRole("radio", { name: /npm/ }));
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(answerProviderRequest).toHaveBeenCalledWith({
      kind: "input",
      requestId: "req-1",
      response: "npm",
    });

    await user.click(screen.getByRole("radio", { name: "Type your own answer" }));
    await user.type(screen.getByRole("textbox", { name: "Your answer" }), "pnpm");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(answerProviderRequest).toHaveBeenLastCalledWith({
      kind: "input",
      requestId: "req-1",
      response: "pnpm",
    });
  });

  it("sends an undelivered reason as the next message", async () => {
    const user = userEvent.setup();
    const host = queueTestHost();
    const declineProviderApproval = vi.fn(async () => "not-delivered" as const);
    const approvalId = "30000000-0000-4000-8000-000000000004" as never;
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "running",
          declineProviderApproval,
          providerRequests: [
            {
              kind: "approval",
              approvalId,
              summary: "terminal: run bun test",
              answers: { reason: true },
            },
          ],
        })}
        messageQueueClient={host}
        threadId={threadId}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Deny…" }));
    await user.type(
      screen.getByLabelText("Reason for the agent (optional)"),
      "Run only the web tests.",
    );
    await user.click(screen.getByRole("button", { name: "Deny" }));
    expect(declineProviderApproval).toHaveBeenCalledExactlyOnceWith(
      approvalId,
      "Run only the web tests.",
    );
    await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
    // The person's message, sent as one, but not a typed draft's claim.
    expect(host.execute.mock.calls[0]?.[0]).toMatchObject({
      kind: "enqueue",
      payload: { mode: "code", prompt: "Run only the web tests." },
    });
    expect(host.execute.mock.calls[0]?.[0]).not.toHaveProperty("timing");
    expect(host.execute.mock.calls[0]?.[0]).not.toHaveProperty("payload.typedByPerson");
  });

  it("sends nothing more when the agent took the reason with the denial", async () => {
    const user = userEvent.setup();
    const host = queueTestHost();
    const declineProviderApproval = vi.fn(async () => "delivered" as const);
    render(
      <CheckoutWorkspace
        controller={controller({
          turnStatus: "running",
          declineProviderApproval,
          providerRequests: [
            {
              kind: "approval",
              approvalId: "30000000-0000-4000-8000-000000000005" as never,
              summary: "terminal: run bun test",
              answers: { reason: true },
            },
          ],
        })}
        messageQueueClient={host}
        threadId={threadId}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Deny…" }));
    await user.type(screen.getByLabelText("Reason for the agent (optional)"), "Not this one.");
    await user.click(screen.getByRole("button", { name: "Deny" }));
    await waitFor(() => expect(declineProviderApproval).toHaveBeenCalledOnce());
    expect(host.execute).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "enqueue" }));
  });

  describe("a message sent now while approvals wait", () => {
    const withReason = {
      kind: "approval" as const,
      approvalId: "30000000-0000-4000-8000-000000000011" as never,
      summary: "terminal: run bun test",
      answers: { reason: true as const },
    };
    const plain = {
      kind: "approval" as const,
      approvalId: "30000000-0000-4000-8000-000000000012" as never,
      summary: "Use the browser",
    };
    const enqueued = (host: ReturnType<typeof queueTestHost>) =>
      host.execute.mock.calls.filter(([command]) => command.kind === "enqueue");

    it("sends the follow-up once and leaves each approval for an explicit answer", async () => {
      const user = userEvent.setup();
      const host = queueTestHost();
      const declineProviderApproval = vi.fn(async () => "delivered" as const);
      const code = controller({
        turnStatus: "waiting",
        declineProviderApproval,
        providerRequests: [plain, withReason],
      });
      render(<CheckoutWorkspace controller={code} messageQueueClient={host} threadId={threadId} />);
      const composer = screen.getByLabelText("Follow-up message");
      await user.type(composer, "Run only the web tests.");
      await user.click(screen.getByRole("button", { name: "Send into the running turn" }));
      await waitFor(() => expect(composer).toHaveValue(""));
      expect(code.answerProviderRequest).not.toHaveBeenCalled();
      expect(declineProviderApproval).not.toHaveBeenCalled();
      expect(host.execute).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          kind: "enqueue",
          payload: expect.objectContaining({ mode: "code", prompt: "Run only the web tests." }),
        }),
      );
      expect(host.execute.mock.calls[0]?.[0]).not.toHaveProperty("timing");

      await user.click(screen.getByRole("button", { name: "Deny" }));
      expect(code.answerProviderRequest).toHaveBeenCalledExactlyOnceWith({
        kind: "approval",
        approvalId: plain.approvalId,
        decision: "denied",
      });
      expect(declineProviderApproval).not.toHaveBeenCalled();
    });

    it("leaves approvals pending when queueing and using the Send now shortcut", async () => {
      writeTurnSendPreference("queue");
      try {
        const user = userEvent.setup();
        const host = queueTestHost();
        const declineProviderApproval = vi.fn(async () => "delivered" as const);
        const answerProviderRequest = vi.fn(
          async () => true,
        ) as CheckoutThreadController["answerProviderRequest"];
        render(
          <CheckoutWorkspace
            controller={controller({
              turnStatus: "running",
              declineProviderApproval,
              answerProviderRequest,
              providerRequests: [withReason, plain],
            })}
            messageQueueClient={host}
            threadId={threadId}
          />,
        );
        await user.type(screen.getByLabelText("Follow-up message"), "Later.");
        await user.click(screen.getByRole("button", { name: "Queue for the next turn" }));
        await screen.findByRole("button", { name: "Show queued messages" });
        expect(enqueued(host)[0]?.[0]).toMatchObject({ timing: "next-turn" });
        const messageId = host.snapshot({ mode: "code", threadId }).items[0]?.messageId;
        await user.click(screen.getByLabelText("Follow-up message"));
        await user.keyboard("{Meta>}{Shift>}{Enter}{/Shift}{/Meta}");
        await waitFor(() => expect(host.execute).toHaveBeenCalledTimes(2));
        expect(host.execute.mock.calls[1]?.[0]).toMatchObject({
          kind: "send-now",
          messageId,
          expectedVersion: 1,
        });
        expect(declineProviderApproval).not.toHaveBeenCalled();
        expect(answerProviderRequest).not.toHaveBeenCalled();
      } finally {
        writeTurnSendPreference("steer");
      }
    });

    it("declines nothing for a message that goes into a paused queue", async () => {
      // The paused queue keeps the message, so it is not sent now.
      const user = userEvent.setup();
      const host = queueTestHost();
      host.publish(
        decodeThreadMessageQueueSnapshot({
          scope: { mode: "code", threadId },
          version: 1,
          paused: true,
          items: [],
        }),
      );
      const declineProviderApproval = vi.fn(async () => "delivered" as const);
      render(
        <CheckoutWorkspace
          controller={controller({
            turnStatus: "running",
            declineProviderApproval,
            providerRequests: [withReason],
          })}
          messageQueueClient={host}
          threadId={threadId}
        />,
      );
      await user.type(screen.getByLabelText("Follow-up message"), "After Resume.");
      await user.keyboard("{Enter}");
      await waitFor(() => expect(enqueued(host)).toHaveLength(1));
      expect(declineProviderApproval).not.toHaveBeenCalled();
    });
  });

  it("answers a provider's several questions in one card with one send", async () => {
    const user = userEvent.setup();
    const answerProviderRequest = vi.fn(
      async () => true,
    ) as CheckoutThreadController["answerProviderRequest"];
    render(
      <CheckoutWorkspace
        controller={controller({
          answerProviderRequest,
          providerRequests: [
            {
              kind: "input",
              requestId: "req-2",
              prompt: "Layout · Checks",
              options: [],
              questionnaire: {
                allowComment: false,
                questions: [
                  {
                    id: "q0",
                    header: "Layout",
                    prompt: "Which layout?",
                    selection: "single",
                    options: [
                      { id: "o0", label: "Grid", recommended: true },
                      { id: "o1", label: "List" },
                    ],
                  },
                  {
                    id: "q1",
                    header: "Checks",
                    prompt: "Which checks?",
                    selection: "multiple",
                    options: [
                      { id: "o0", label: "Lint" },
                      { id: "o1", label: "Types" },
                    ],
                  },
                ],
              },
            },
          ],
        })}
        threadId={threadId}
      />,
    );
    expect(await screen.findAllByRole("form", { name: "Questionnaire" })).toHaveLength(1);
    await user.click(screen.getByRole("radio", { name: /List/ }));
    await user.click(screen.getByRole("checkbox", { name: /Types/ }));
    await user.click(screen.getByRole("button", { name: "Send answers" }));
    expect(answerProviderRequest).toHaveBeenCalledExactlyOnceWith({
      kind: "input",
      requestId: "req-2",
      response: JSON.stringify({
        version: 1,
        answers: [
          { questionId: "q0", selectedOptionIds: ["o1"] },
          { questionId: "q1", selectedOptionIds: ["o1"] },
        ],
      }),
    });
  });

  it("offers a paired device the answer controls a window on the host has for a provider approval", () => {
    const providerRequests = [
      {
        kind: "approval" as const,
        approvalId: "30000000-0000-4000-8000-000000000003" as never,
        summary: "Let this thread use Henrik's iPhone?",
      },
    ];
    render(
      <CheckoutWorkspace
        controller={controller({ providerRequests })}
        pairedDevice
        threadId={threadId}
      />,
    );
    const card = screen.getByRole("group", { name: "Provider approval" });
    expect(card).toHaveTextContent("Let this thread use Henrik's iPhone?");
    expect(within(card).getByRole("button", { name: "Allow once" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Deny" })).toBeInTheDocument();
    expect(card).not.toHaveTextContent(/on the computer/);
  });

  it("lets a paired device answer an approval the host accepts from it", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          providerRequests: [
            {
              kind: "approval",
              approvalId: "30000000-0000-4000-8000-000000000003" as never,
              summary: "terminal: run bun test",
            },
          ],
        })}
        pairedDevice
        threadId={threadId}
      />,
    );
    const card = screen.getByRole("group", { name: "Provider approval" });
    expect(within(card).getByRole("button", { name: "Allow once" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Deny" })).toBeInTheDocument();
  });

  it("says why the thread asks and shows the gated command above the answers", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          providerRequests: [
            {
              kind: "approval",
              approvalId: "30000000-0000-4000-8000-000000000003" as never,
              summary: "Run the composer tests?",
              toolCallId: "call-7",
              canRememberForProject: true,
            },
          ],
          turnActivity: new Map([
            [
              "turn-1",
              {
                reasoning: "",
                rows: [
                  {
                    kind: "tool",
                    id: "call-7",
                    toolName: "Bash",
                    state: "running",
                    // The progress line a Codex call carries; the well shows
                    // the command the call's start named instead.
                    summary: "Tool is running.",
                    argument: "bun test apps/web/src/composer",
                  },
                ],
              },
            ],
          ]),
        })}
        threadId={threadId}
      />,
    );
    const card = screen.getByRole("group", { name: "Provider approval" });
    expect(
      within(card).getByText("This thread asks before it runs commands or changes files."),
    ).toBeInTheDocument();
    expect(within(card).getByRole("group", { name: "The call it asks about" })).toHaveTextContent(
      "bun test apps/web/src/composer",
    );
    expect(within(card).getByRole("button", { name: "Allow once" })).toBeInTheDocument();
    expect(
      within(card).getByRole("button", { name: "Remember for this Project" }),
    ).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Deny" })).toBeInTheDocument();
  });

  it("keeps provider requests immediately above the composer", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          providerRequests: [
            {
              kind: "approval",
              approvalId: "30000000-0000-4000-8000-000000000003" as never,
              summary: "skill: Approval is required for this action.",
            },
          ],
        })}
        threadId={threadId}
      />,
    );

    const approval = screen.getByRole("group", { name: "Provider approval" });
    const composer = screen
      .getByRole("textbox", { name: "Follow-up message" })
      .closest(".thread-composer");
    const requests = approval.closest(".thread-pending-requests");

    expect(approval).toHaveClass("ask-card");
    expect(requests).not.toBeNull();
    expect(requests?.nextElementSibling).toBe(composer);
  });

  it("marks a provider handoff between replayed assistant turns", () => {
    const base = controller();
    const view = base.activeView!;
    render(
      <CheckoutWorkspace
        controller={{
          ...base,
          // The thread stays on the provider of its last reply, so the only
          // boundary is the recorded one in the transcript.
          activeView: {
            ...view,
            thread: {
              ...view.thread,
              providerInstanceId: alternateProviderId,
              modelId: alternateModelId,
            },
          },
          conversation: [
            {
              id: "turn:assistant-one",
              role: "assistant",
              text: "The first pass is complete.",
              providerInstanceId: providerId,
              modelId,
              status: "completed",
            },
            {
              id: "turn:assistant-two",
              role: "assistant",
              text: "The second pass is complete.",
              providerInstanceId: alternateProviderId,
              modelId: alternateModelId,
              status: "completed",
            },
          ],
        }}
        providerGroups={[providerGroup(), alternateProviderGroup()]}
        threadId={threadId}
      />,
    );

    const separator = screen.getByRole("separator", { name: /context handoff/i });
    expect(separator).toHaveTextContent("Context handoff");
    expect(separator).toHaveTextContent("Model One");
    expect(separator).toHaveTextContent("Model Two");
  });

  it("places a context handoff divider between the previous reply and the prompt sent to the new provider", () => {
    const firstOperationId = "90000000-0000-4000-8000-000000000011";
    const secondOperationId = "90000000-0000-4000-8000-000000000012";
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: `${firstOperationId}:user`,
              role: "user",
              text: "Start on provider one.",
              operationId: firstOperationId as never,
            },
            {
              id: `${firstOperationId}:assistant`,
              role: "assistant",
              text: "First pass done.",
              operationId: firstOperationId as never,
              providerInstanceId: providerId,
              modelId,
              status: "completed",
            },
            {
              id: `${secondOperationId}:user`,
              role: "user",
              text: "Take over on provider two.",
              operationId: secondOperationId as never,
            },
            {
              id: `${secondOperationId}:assistant`,
              role: "assistant",
              text: "Second pass done.",
              operationId: secondOperationId as never,
              providerInstanceId: alternateProviderId,
              modelId: alternateModelId,
              status: "completed",
            },
          ],
        })}
        providerGroups={[providerGroup(), alternateProviderGroup()]}
        threadId={threadId}
      />,
    );

    const transcript = screen.getByRole("region", { name: "Thread conversation" });
    expect(transcript.textContent).toMatch(
      /First pass done\.[\s\S]*Context handoff[\s\S]*Model One[\s\S]*Model Two[\s\S]*Take over on provider two\.[\s\S]*Second pass done\./,
    );
  });

  it("says what a provider switch handed over and that hidden reasoning stayed behind", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "turn:assistant-one",
              role: "assistant",
              text: "The first pass is complete.",
              providerInstanceId: providerId,
              modelId,
              status: "completed",
            },
            {
              id: "turn:assistant-two",
              role: "assistant",
              text: "The second pass is complete.",
              providerInstanceId: alternateProviderId,
              modelId: alternateModelId,
              status: "completed",
              handoff: {
                reason: "provider-switch",
                previousProviderInstanceId: providerId,
                previousModelId: modelId,
                messages: 3,
                omissions: {
                  earlierMessages: 4,
                  unfinishedReplies: 0,
                  missingBodies: 1,
                  oversizedBodies: 0,
                  emptyBodies: 0,
                  attachments: 0,
                  truncatedMessages: 0,
                  truncatedCharacters: 0,
                  sourceTruncatedMessages: 0,
                },
                externalContentIngested: false,
              },
            },
          ],
        })}
        providerGroups={[providerGroup(), alternateProviderGroup()]}
        threadId={threadId}
      />,
    );

    const note = screen.getByRole("note");
    expect(note).toHaveTextContent("Handed over 3 recent messages from");
    expect(note).toHaveTextContent("Left out: 4 earlier messages, 1 message no longer stored.");
    expect(note).toHaveTextContent(
      "Hidden reasoning, tool activity and the previous session did not transfer.",
    );
  });

  it.each([
    {
      transfer: "as text",
      handoff: {
        reason: "fork" as const,
        forkedFrom: {
          threadId: anotherThreadId,
          throughOperationId: "c0000000-0000-4000-8000-0000000000f1",
        },
        messages: 2,
        omissions: {
          earlierMessages: 0,
          unfinishedReplies: 0,
          missingBodies: 0,
          oversizedBodies: 1,
          emptyBodies: 0,
          attachments: 0,
          truncatedMessages: 0,
          truncatedCharacters: 0,
          sourceTruncatedMessages: 0,
        },
        externalContentIngested: false,
      },
      says: [
        "Forked with 2 recent messages of the source conversation as text",
        "Left out: 1 message too large to read.",
        "Hidden reasoning, tool activity, the source's session and its later replies did not transfer.",
      ],
    },
    {
      transfer: "by continuing the source's session",
      handoff: {
        reason: "fork-native-session" as const,
        forkedFrom: {
          threadId: anotherThreadId,
          throughOperationId: "c0000000-0000-4000-8000-0000000000f1",
        },
      },
      says: [
        "Forked by continuing the source's own session up to the reply it was forked from",
        "The source's later replies did not transfer.",
      ],
    },
  ])(
    "says on a fork's first reply what carried over $transfer and what did not",
    ({ handoff, says }) => {
      render(
        <CheckoutWorkspace
          controller={controller({
            conversation: [
              {
                id: "source:assistant",
                role: "assistant",
                text: "The source's reply.",
                providerInstanceId: providerId,
                modelId,
                status: "completed",
                sourceThreadId: anotherThreadId,
              },
              {
                id: "fork:assistant",
                role: "assistant",
                text: "The fork's first reply.",
                providerInstanceId: alternateProviderId,
                modelId: alternateModelId,
                status: "completed",
                handoff,
              },
            ],
          })}
          providerGroups={[providerGroup(), alternateProviderGroup()]}
          threadId={threadId}
        />,
      );

      const note = screen.getByRole("note");
      for (const text of says) expect(note).toHaveTextContent(text);
    },
  );

  it("shows another thread's message as that thread's and does not recall it as a prompt", async () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "sent:user",
              role: "user",
              text: agentThreadMessageText("I take over the release."),
              operationId: "c0000000-0000-4000-8000-0000000000f2",
            },
          ],
        } as never)}
        threadId={threadId}
      />,
    );

    const entry = screen.getByRole("article", { name: "Message from another thread" });
    expect(
      await within(entry).findByRole("button", {
        name: /Outside content\. I take over the release\.$/,
      }),
    ).toBeVisible();
    expect(entry).not.toHaveTextContent("grants no authority");
    expect(screen.queryByRole("article", { name: "Your message" })).not.toBeInTheDocument();
    const composer = screen.getByLabelText("Follow-up message");
    fireEvent.keyDown(composer, { key: "ArrowUp" });
    expect(composer).toHaveValue("");
  });

  it("reads every step of an inherited turn through the thread it came from", async () => {
    const operationId = "c0000000-0000-4000-8000-0000000000f1";
    const turnSteps = vi.fn(async () => ({ steps: [], truncated: false }));
    render(
      <CheckoutWorkspace
        controller={controller({
          client: { turnSteps },
          conversation: [
            {
              id: "source:assistant",
              role: "assistant",
              text: "The source's reply.",
              operationId,
              status: "completed",
              sourceThreadId: anotherThreadId,
            },
          ],
          turnActivity: new Map([
            [
              operationId,
              {
                reasoning: "",
                truncated: true,
                rows: [
                  {
                    kind: "tool",
                    id: "call-1",
                    toolName: "Bash",
                    state: "completed",
                    summary: "Ran a command.",
                  },
                ],
              },
            ],
          ]),
        } as never)}
        threadId={threadId}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Show all steps" }));
    await waitFor(() => expect(turnSteps).toHaveBeenCalled());
    expect(turnSteps).toHaveBeenCalledWith(
      anotherThreadId,
      operationId,
      expect.anything(),
      undefined,
    );
  });

  it("merges a fork's own finished reply back into its source on request and says what happens next", async () => {
    const user = userEvent.setup();
    const mergeForkContext = vi.fn(async () => ({
      status: "merged" as const,
      sourceThreadId: anotherThreadId,
      messages: 2,
    }));
    const base = controller({
      mergeForkContext,
      conversation: [
        {
          id: "source:assistant",
          role: "assistant",
          text: "The source's reply.",
          operationId: "c0000000-0000-4000-8000-0000000000f1",
          status: "completed",
          sourceThreadId: anotherThreadId,
        },
        {
          id: "fork:assistant",
          role: "assistant",
          text: "The fork's reply.",
          operationId: "c0000000-0000-4000-8000-0000000000f2",
          status: "completed",
        },
      ],
    } as never);
    const view = base.activeView!;
    render(
      <CheckoutWorkspace
        controller={{
          ...base,
          activeView: {
            ...view,
            thread: {
              ...view.thread,
              forkedFrom: {
                threadId: anotherThreadId,
                throughOperationId: "c0000000-0000-4000-8000-0000000000f1",
              },
            },
          },
        }}
        threadId={threadId}
      />,
    );

    // The inherited reply is the source's own; it offers no merge back.
    await user.click(
      within(turnArticle("The source's reply.")).getByRole("button", { name: "More actions" }),
    );
    expect(screen.queryByRole("menuitem", { name: "Merge back to source" })).toBeNull();
    await user.keyboard("{Escape}");

    await chooseTurnAction(user, "Merge back to source", "The fork's reply.");
    await waitFor(() =>
      expect(mergeForkContext).toHaveBeenCalledWith({
        threadId,
        throughOperationId: "c0000000-0000-4000-8000-0000000000f2",
      }),
    );
    expect(
      await screen.findByText(
        "Merged 2 messages back into the thread this was forked from. Its next message carries them; nothing runs until then.",
      ),
    ).toBeVisible();
  });

  it("offers no merge back on a thread that is not a fork", async () => {
    const user = userEvent.setup();
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "turn-1:assistant",
              role: "assistant",
              text: "done",
              operationId: "50000000-0000-4000-8000-000000000001",
              status: "completed",
            },
          ],
        } as never)}
        threadId={threadId}
      />,
    );
    await user.click(within(turnArticle("done")).getByRole("button", { name: "More actions" }));
    expect(screen.queryByRole("menuitem", { name: "Merge back to source" })).toBeNull();
  });

  it("says on the source's reply what a merged fork carried, what it left out, and that code did not move", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "turn-2:assistant",
              role: "assistant",
              text: "Picked up the fork's idea.",
              status: "completed",
              forkMergeBacks: [
                {
                  forkThreadId: anotherThreadId,
                  throughOperationId: "c0000000-0000-4000-8000-0000000000f2",
                  messages: 2,
                  omissions: {
                    earlierMessages: 0,
                    unfinishedReplies: 0,
                    missingBodies: 0,
                    oversizedBodies: 0,
                    emptyBodies: 0,
                    attachments: 0,
                    truncatedMessages: 1,
                    truncatedCharacters: 5_072,
                    sourceTruncatedMessages: 0,
                  },
                  externalContentIngested: true,
                },
              ],
            },
          ],
        } as never)}
        threadId={threadId}
      />,
    );

    const note = screen.getByRole("note");
    expect(note).toHaveTextContent("Merged back 2 messages as text from a fork of this thread.");
    expect(note).toHaveTextContent("1 message was shortened by 5072 characters.");
    expect(note).toHaveTextContent("The fork has taken in outside content.");
    expect(note).toHaveTextContent(
      "Hidden reasoning, tool activity and the fork's file changes did not transfer; code reaches this thread only through Git review.",
    );
  });

  it("warns before sending that a thread moved to another provider starts a new session", () => {
    const base = controller();
    const view = base.activeView!;
    render(
      <CheckoutWorkspace
        controller={{
          ...base,
          activeView: {
            ...view,
            thread: {
              ...view.thread,
              providerInstanceId: alternateProviderId,
              modelId: alternateModelId,
            },
          },
          conversation: [
            {
              id: "turn:assistant-one",
              role: "assistant",
              text: "The first pass is complete.",
              providerInstanceId: providerId,
              modelId,
              status: "completed",
            },
          ],
        }}
        providerGroups={[providerGroup(), alternateProviderGroup()]}
        threadId={threadId}
      />,
    );

    const note = within(document.querySelector(".composer-handoff") as HTMLElement).getByText(
      /Your next message starts a new session/,
    );
    expect(note).toHaveTextContent("hidden reasoning and the previous session do not carry over");
    // It is the transcript's own boundary above the box, not the pill and
    // not the one-line passing message, which cut it in a narrow pane.
    const boundary = note.closest(".transcript-handoff");
    expect(boundary).toHaveAttribute("data-handoff-pending", "true");
    expect(boundary?.closest(".composer-handoff")).not.toBeNull();
    expect(note.closest(".composer-notice")).toBeNull();
    expect(note.closest(".composer-progress")).toBeNull();
    expect(
      within(boundary as HTMLElement).getByRole("separator", {
        hidden: true,
        name: /^Context handoff from /,
      }),
    ).toBeInTheDocument();
    // Said once, by the status region that describes the prompt.
    expect(document.querySelector(".composer-input")).toHaveAccessibleDescription(
      /Context handoff from .*\. Your next message starts a new session\./,
    );
  });

  it("does not draw the boundary under a message that is already crossing it", () => {
    // The switching turn is running and its handoff is not journaled yet, so
    // the last finished reply still names the old provider. The message above
    // is the one crossing the boundary, not the next one.
    const base = controller({ turnStatus: "running" });
    const view = base.activeView!;
    render(
      <CheckoutWorkspace
        controller={{
          ...base,
          activeView: {
            ...view,
            thread: {
              ...view.thread,
              providerInstanceId: alternateProviderId,
              modelId: alternateModelId,
            },
          },
          conversation: [
            {
              id: "turn:assistant-one",
              role: "assistant",
              text: "The first pass is complete.",
              providerInstanceId: providerId,
              modelId,
              status: "completed",
            },
            { id: "turn:user-two", role: "user", text: "Take over on provider two." },
          ],
        }}
        providerGroups={[providerGroup(), alternateProviderGroup()]}
        threadId={threadId}
      />,
    );

    expect(document.querySelector(".composer-handoff")).toBeNull();
    expect(screen.queryByText(/Your next message starts a new session/)).not.toBeInTheDocument();
  });

  it("says before sending that a thread moved to another account of its provider may keep its session", () => {
    const base = controller();
    const view = base.activeView!;
    const account = (group: PickerGroup, displayName: string): PickerGroup =>
      ({ ...group, instance: { ...group.instance, driverKind: "claude", displayName } }) as never;
    render(
      <CheckoutWorkspace
        controller={{
          ...base,
          activeView: {
            ...view,
            thread: {
              ...view.thread,
              providerInstanceId: alternateProviderId,
              modelId: alternateModelId,
            },
          },
          conversation: [
            {
              id: "turn:assistant-one",
              role: "assistant",
              text: "The first pass is complete.",
              providerInstanceId: providerId,
              modelId,
              status: "completed",
            },
          ],
        }}
        providerGroups={[
          account(providerGroup(), "Claude Personal"),
          account(alternateProviderGroup(), "Claude Work"),
        ]}
        threadId={threadId}
      />,
    );

    const boundary = document.querySelector<HTMLElement>(".composer-handoff");
    expect(boundary).not.toBeNull();
    const note = within(boundary as HTMLElement).getByText(
      /Your next message continues on the new account/,
    );
    expect(note).toHaveTextContent("The provider's own session is copied there when it can be");
    const separator = within(boundary as HTMLElement).getByRole("separator", {
      hidden: true,
      name: "Context handoff from Claude Personal — Model One to Claude Work — Model Two",
    });
    expect(separator).toHaveTextContent("Claude Personal · Model One");
    expect(separator).toHaveTextContent("Claude Work · Model Two");
    expect(screen.queryByText(/starts a new session/)).not.toBeInTheDocument();
  });

  it("promises a copied session on another account only to a thread that holds one here: not to a fork that has run no turn of its own, one rewound since its last session, or one moved into its own worktree", async () => {
    const user = userEvent.setup();
    const base = controller();
    const view = base.activeView!;
    // Both accounts list both models, as two accounts of one provider do.
    const models = [providerGroup(), alternateProviderGroup()].flatMap(
      (group) => group.sections[0]?.models ?? [],
    );
    const account = (group: PickerGroup, displayName: string): PickerGroup =>
      ({
        ...group,
        instance: { ...group.instance, driverKind: "claude", displayName, enabled: true },
        sections: [{ ...group.sections[0], models }],
      }) as never;
    const workspace = (
      reply: Partial<CheckoutThreadController["conversation"][number]>,
      state: Partial<CheckoutThreadController>,
    ) => (
      <CheckoutWorkspace
        controller={{
          ...base,
          ...state,
          activeView: {
            ...view,
            thread: {
              ...view.thread,
              providerInstanceId: alternateProviderId,
              modelId: alternateModelId,
            },
          },
          conversation: [
            {
              id: "turn:assistant-one",
              role: "assistant",
              text: "The first pass is complete.",
              providerInstanceId: providerId,
              modelId,
              status: "completed",
              ...reply,
            },
          ],
        }}
        providerGroups={[
          account(providerGroup(), "Claude Personal"),
          account(alternateProviderGroup(), "Claude Work"),
        ]}
        threadId={threadId}
      />
    );
    const dialogSentence = async () => {
      await chooseFromPlus(user, "Thread info");
      await user.click(await screen.findByRole("button", { name: "This thread's account" }));
      await user.click(await screen.findByRole("menuitem", { name: "Move to account…" }));
      return screen.findByText(/handed over as text/);
    };

    // The reply shown is the source's: its session stays with the source, and
    // the host starts the fork's first session from text, as Forked context.
    const fork = render(workspace({ sourceThreadId: "source-thread" as never }, {}));
    const forked = document.querySelector<HTMLElement>(".composer-handoff");
    expect(
      within(forked as HTMLElement).getByRole("separator", {
        hidden: true,
        name: "Forked context from Claude Personal — Model One to Claude Work — Model Two",
      }),
    ).toBeInTheDocument();
    expect(forked).toHaveTextContent("The forked conversation goes as text");
    expect(forked).not.toHaveTextContent("copied");
    expect(await dialogSentence()).not.toHaveTextContent("copied");
    fork.unmount();

    // The thread's own reply, on the checkout it is still on, left a session
    // the host can copy.
    const own = render(workspace({ checkoutId: view.thread.checkoutId }, {}));
    expect(document.querySelector(".composer-handoff")).toHaveTextContent(
      "The provider's own session is copied there when it can be",
    );
    own.unmount();

    // A rewound thread's session still holds the removed turns, so the host
    // neither resumes nor copies it.
    const rewind = render(workspace({}, { rewoundAfterSession: true }));
    const rewound = document.querySelector<HTMLElement>(".composer-handoff");
    expect(rewound).toHaveTextContent("Your next message starts a new session");
    expect(rewound).not.toHaveTextContent("copied");
    expect(await dialogSentence()).not.toHaveTextContent("copied");
    rewind.unmount();

    // Moved into its own worktree, the thread left its session with the
    // folder it ran in: the host starts a new one from text on any account,
    // also on the one that reply ran on.
    render(workspace({ checkoutId: "another-checkout" as never }, {}));
    const moved = document.querySelector<HTMLElement>(".composer-handoff");
    expect(moved).toHaveTextContent("Your next message starts a new session");
    expect(moved).not.toHaveTextContent("copied");
    const text = await dialogSentence();
    expect(text).toHaveTextContent(
      "Your next message starts a new session on the account you pick",
    );
    expect(text).not.toHaveTextContent("copied");
  });

  it("warns before sending that a thread switched to a model its provider cannot carry the session onto starts a new session", () => {
    const base = controller();
    const view = base.activeView!;
    render(
      <CheckoutWorkspace
        controller={{
          ...base,
          activeView: {
            ...view,
            thread: {
              ...view.thread,
              modelId: alternateModelId,
            },
          },
          conversation: [
            {
              id: "turn:assistant-one",
              role: "assistant",
              text: "The first pass is complete.",
              providerInstanceId: providerId,
              modelId,
              status: "completed",
            },
          ],
        }}
        providerGroups={[providerGroup(), alternateProviderGroup()]}
        threadId={threadId}
      />,
    );

    expect(document.querySelector(".composer-handoff")).toHaveTextContent(
      /Your next message starts a new session/,
    );
  });

  it("does not warn of a new session when the provider can carry its session on to the new model", () => {
    const base = controller();
    const view = base.activeView!;
    render(
      <CheckoutWorkspace
        controller={{
          ...base,
          activeView: {
            ...view,
            thread: {
              ...view.thread,
              modelId: alternateModelId,
            },
          },
          conversation: [
            {
              id: "turn:assistant-one",
              role: "assistant",
              text: "The first pass is complete.",
              providerInstanceId: providerId,
              modelId,
              status: "completed",
            },
          ],
        }}
        providerGroups={[
          { ...providerGroup(), modelSwitch: "supported" },
          alternateProviderGroup(),
        ]}
        threadId={threadId}
      />,
    );

    expect(screen.queryByText(/Your next message starts a new session/)).not.toBeInTheDocument();
  });

  it("does not promise another new session after a switching turn opened one and then stopped", () => {
    const base = controller();
    const view = base.activeView!;
    render(
      <CheckoutWorkspace
        controller={{
          ...base,
          activeView: {
            ...view,
            thread: {
              ...view.thread,
              providerInstanceId: alternateProviderId,
              modelId: alternateModelId,
            },
          },
          conversation: [
            {
              id: "turn:assistant-one",
              role: "assistant",
              text: "The first pass is complete.",
              providerInstanceId: providerId,
              modelId,
              status: "completed",
            },
            {
              id: "turn:assistant-two",
              role: "assistant",
              text: "Provider turn interrupted.",
              providerInstanceId: alternateProviderId,
              modelId: alternateModelId,
              status: "interrupted",
              handoff: {
                reason: "provider-switch",
                previousProviderInstanceId: providerId,
                previousModelId: modelId,
                messages: 1,
                omissions: {
                  earlierMessages: 0,
                  unfinishedReplies: 0,
                  missingBodies: 0,
                  oversizedBodies: 0,
                  emptyBodies: 0,
                  attachments: 0,
                  truncatedMessages: 0,
                  truncatedCharacters: 0,
                  sourceTruncatedMessages: 0,
                },
                externalContentIngested: false,
              },
            },
          ],
        }}
        providerGroups={[providerGroup(), alternateProviderGroup()]}
        threadId={threadId}
      />,
    );

    expect(screen.queryByText(/Your next message starts a new session/)).not.toBeInTheDocument();
  });

  it("labels a model-only switch as a model switch rather than a provider handoff", () => {
    const base = controller();
    const view = base.activeView!;
    render(
      <CheckoutWorkspace
        controller={{
          ...base,
          // The thread stays on the model of its last reply, so nothing is
          // pending above the composer.
          activeView: { ...view, thread: { ...view.thread, modelId: alternateModelId } },
          conversation: [
            {
              id: "turn:assistant-one",
              role: "assistant",
              text: "The first pass is complete.",
              providerInstanceId: providerId,
              modelId,
              status: "completed",
            },
            {
              id: "turn:assistant-two",
              role: "assistant",
              text: "The second pass is complete.",
              providerInstanceId: providerId,
              modelId: alternateModelId,
              status: "completed",
            },
          ],
        }}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );

    const separator = screen.getByRole("separator", { name: /model switch/i });
    expect(separator).toHaveTextContent("Model switch");
    expect(separator).toHaveTextContent("Model One");
    expect(separator).toHaveTextContent("Model Two");
    expect(screen.queryByText(/context handoff/i)).not.toBeInTheDocument();
  });

  it("does not invent a provider handoff for an app-authored assistant message", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "turn:assistant-provider",
              role: "assistant",
              text: "The provider pass is complete.",
              providerInstanceId: providerId,
              modelId,
              status: "completed",
            },
            {
              id: "turn:assistant-app",
              role: "assistant",
              text: "Local app status.",
              status: "completed",
            },
          ],
        })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );

    expect(
      screen.queryByRole("separator", { name: /context handoff|model switch/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/undefined/)).not.toBeInTheDocument();
  });

  it("keeps a pending draft editable without auto-sending it under Strict Mode", async () => {
    const sendFollowUp = vi.fn(async () => true);

    const { rerender } = render(
      <StrictMode>
        <CheckoutWorkspace
          controller={controller({ pendingDraft: "Reply exactly: FOLLOWUP_OK.", sendFollowUp })}
          threadId={threadId}
        />
      </StrictMode>,
    );

    expect(screen.getByLabelText("Follow-up message")).toHaveValue("Reply exactly: FOLLOWUP_OK.");
    expect(sendFollowUp).not.toHaveBeenCalled();

    rerender(
      <StrictMode>
        <CheckoutWorkspace
          controller={controller({ pendingDraft: "Do not auto-send this edit", sendFollowUp })}
          threadId={threadId}
        />
      </StrictMode>,
    );

    expect(screen.getByLabelText("Follow-up message")).toHaveValue("Do not auto-send this edit");
    expect(sendFollowUp).not.toHaveBeenCalled();
  });

  it("does not send pending drafts while navigating between threads", async () => {
    const sendFollowUp = vi.fn(async () => true);
    const { rerender } = render(
      <CheckoutWorkspace
        controller={controller({ pendingDraft: "Opening A", sendFollowUp })}
        threadId={threadId}
      />,
    );
    expect(screen.getByLabelText("Follow-up message")).toHaveValue("Opening A");

    rerender(
      <CheckoutWorkspace
        controller={controller({ pendingDraft: "Opening B", sendFollowUp }, anotherThreadId)}
        threadId={anotherThreadId}
      />,
    );
    expect(screen.getByLabelText("Follow-up message")).toHaveValue("Opening B");

    rerender(
      <CheckoutWorkspace
        controller={controller({ pendingDraft: "Opening A", sendFollowUp })}
        threadId={threadId}
      />,
    );
    expect(screen.getByLabelText("Follow-up message")).toHaveValue("Opening A");
    expect(sendFollowUp).not.toHaveBeenCalled();
  });

  it("restores the caret once the checkout composer mounts", () => {
    const { rerender } = render(
      <CheckoutWorkspace
        controller={controller({
          activeView: undefined,
          pendingDraft: "half-written",
          pendingDraftCaret: 4,
          status: "loading",
        })}
        threadId={threadId}
      />,
    );
    expect(screen.queryByLabelText("Follow-up message")).not.toBeInTheDocument();

    rerender(
      <CheckoutWorkspace
        controller={controller({ pendingDraft: "half-written", pendingDraftCaret: 4 })}
        threadId={threadId}
      />,
    );
    const message = screen.getByLabelText("Follow-up message") as HTMLTextAreaElement;
    expect(message).toHaveValue("half-written");
    expect(message.selectionStart).toBe(4);
    expect(message.selectionEnd).toBe(4);
  });

  it("says so when a replayed turn kept only its earliest steps", () => {
    const operationId = "70000000-0000-4000-8000-000000000052";
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: `${operationId}:assistant`,
              role: "assistant",
              text: "Done.",
              operationId: operationId as never,
              status: "completed",
            },
          ],
          turnActivity: new Map([
            [
              operationId,
              {
                reasoning: "",
                truncated: true,
                rows: [{ kind: "tool", id: "call-1", toolName: "Read", state: "completed" }],
              },
            ],
          ]),
        })}
        threadId={threadId}
      />,
    );

    // The transcript never implies it is showing the whole turn when it is not.
    expect(screen.getByText("Earliest steps kept")).toBeVisible();
  });

  it("folds a settled turn's toolchain behind one summary until the user opens it", async () => {
    const user = userEvent.setup();
    const operationId = "70000000-0000-4000-8000-000000000051";
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: `${operationId}:assistant`,
              role: "assistant",
              text: "Verified the change.",
              operationId: operationId as never,
              status: "completed",
            },
          ],
          turnActivity: new Map([
            [
              operationId,
              {
                reasoning: "Check the failing suite first.",
                rows: [
                  {
                    kind: "tool",
                    id: "call-1",
                    toolName: "Bash",
                    state: "completed",
                    summary: "bun run verify",
                  },
                  { kind: "task", id: "task-1", state: "completed", summary: "Rewrite the pane" },
                ],
              },
            ],
          ]),
        })}
        threadId={threadId}
      />,
    );

    // Settled turns fold the toolchain behind one quiet line.
    expect(screen.getByRole("button", { name: "Ran 1 command" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Bash, done" })).not.toBeVisible();
    expect(screen.queryByText("bun run verify")).not.toBeVisible();
    expect(screen.queryByText("Check the failing suite first.")).not.toBeVisible();

    await user.click(screen.getByRole("button", { name: "Ran 1 command" }));
    expect(screen.getByRole("button", { name: "Bash, done" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Bash, done" }));
    expect(screen.getByText("bun run verify")).toBeVisible();
    expect(screen.getByText("Bash")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Thinking" }));
    expect(screen.getByText("Check the failing suite first.")).toBeVisible();
  });

  it("shows the task list inside the turn that is working through it", () => {
    const operationId = "70000000-0000-4000-8000-000000000053";
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: `${operationId}:assistant`,
              role: "assistant",
              text: "",
              operationId: operationId as never,
              status: "incomplete",
            },
          ],
          turnActivity: new Map([
            [
              operationId,
              {
                reasoning: "",
                rows: [
                  {
                    kind: "task",
                    id: "task-1",
                    state: "completed",
                    summary: "Watch CI on PR #1112 head c65201e8",
                  },
                  {
                    kind: "task",
                    id: "task-2",
                    state: "running",
                    summary: "Triage review-bot findings",
                  },
                ],
              },
            ],
          ]),
        })}
        threadId={threadId}
      />,
    );

    const tasks = screen.getByRole("region", { name: "Agent tasks" });
    expect(tasks).toBeVisible();
    expect(tasks.closest(".checkout-workspace__row")).not.toBeNull();
    expect(screen.getByText("1 of 2 tasks completed")).toBeVisible();
    expect(screen.getByRole("list", { name: "Task list" })).toBeVisible();
  });

  it("keeps a settled turn's finished task list in that turn, folded to its header", () => {
    const operationId = "70000000-0000-4000-8000-000000000054";
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: `${operationId}:assistant`,
              role: "assistant",
              text: "Done.",
              operationId: operationId as never,
              status: "completed",
            },
          ],
          turnActivity: new Map([
            [
              operationId,
              {
                reasoning: "",
                rows: [
                  { kind: "task", id: "task-1", state: "completed", summary: "Rewrite the pane" },
                ],
              },
            ],
          ]),
        })}
        threadId={threadId}
      />,
    );

    expect(screen.getByRole("region", { name: "Agent tasks" })).toBeVisible();
    expect(screen.getByRole("button", { name: /1 of 1 tasks completed/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByRole("list", { name: "Task list" })).not.toBeInTheDocument();
  });

  it("renders no activity disclosure for a turn that reported none", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "assistant-plain",
              role: "assistant",
              text: "Done.",
              operationId: "70000000-0000-4000-8000-000000000052" as never,
              status: "completed",
            },
          ],
        })}
        threadId={threadId}
      />,
    );

    expect(screen.queryByText("Thinking")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /done$/ })).not.toBeInTheDocument();
  });

  it("windows a long transcript so only a bounded number of rows mount", () => {
    const conversation = Array.from({ length: 1000 }, (_, index) => ({
      id: `message-${String(index)}`,
      role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
      text: `Code turn ${String(index)}`,
    }));
    render(<CheckoutWorkspace controller={controller({ conversation })} threadId={threadId} />);

    expect(document.querySelectorAll("[data-transcript-row]").length).toBeLessThan(80);
    expect(screen.getByText("Code turn 0")).toBeVisible();
    expect(screen.queryByText("Code turn 999")).not.toBeInTheDocument();
  });

  it("keeps loading and disconnected states honest", () => {
    const { rerender } = render(
      <CheckoutWorkspace
        controller={{
          ...controller(),
          activeView: undefined,
          status: "loading",
        }}
        threadId={threadId}
      />,
    );
    expect(screen.getByRole("heading", { name: "Loading thread" })).toBeVisible();
    // A loading state is its title alone: no sentence repeats it underneath.
    expect(document.querySelector('[data-slot="empty-description"]')).toBeNull();

    rerender(
      <CheckoutWorkspace
        controller={{
          ...controller(),
          activeView: undefined,
          status: "conflict-reload",
        }}
        threadId={threadId}
      />,
    );
    expect(screen.getByRole("heading", { name: "Reloading thread" })).toBeVisible();
    expect(document.querySelector('[data-slot="empty-description"]')).toBeNull();

    rerender(
      <CheckoutWorkspace
        controller={{
          ...controller(),
          activeView: undefined,
          errorMessage: "Code transport disconnected.",
          retry: vi.fn(),
          status: "disconnected",
        }}
        threadId={threadId}
      />,
    );
    expect(screen.getByRole("heading", { name: "Connection lost" })).toBeVisible();
  });

  it("leaves a paired computer's lost connection to the thread's own notice, not the window's", () => {
    const report = vi.fn(() => () => undefined);
    render(
      <WindowConnectionContext value={{ report, recovered: vi.fn() }}>
        <CheckoutWorkspace
          controller={{ ...controller(), status: "disconnected", retry: vi.fn() }}
          pairedDevice
          threadId={threadId}
        />
      </WindowConnectionContext>,
    );

    expect(report).not.toHaveBeenCalled();
    expect(noticePill()).toHaveTextContent("Can't reach this computer");
    expect(screen.getByRole("region", { name: "Thread conversation" })).not.toHaveAttribute(
      "data-connection-lost",
    );
  });

  it("shows the historical provider binding and terminal state for replayed turns", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "turn:assistant",
              role: "assistant",
              text: "The checks did not pass.",
              providerInstanceId: providerId,
              modelId,
              status: "failed",
            },
          ],
        })}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );

    // Provenance moved into the header's hover details; the row itself keeps
    // only the outcome.
    expect(screen.getByTitle(/Local OpenCode — Model One/)).toBeInTheDocument();
    expect(screen.queryByText("Local OpenCode — Model One")).not.toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeVisible();
  });

  it("states the thread's identity nowhere, leaving the title to the pane and follow-up to the row", () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          followUps: new Map([
            [
              String(threadId),
              {
                threadId,
                followUpVersion: 3,
                followUp: {
                  threadId,
                  state: "open",
                  origin: "automatic",
                  reason: "Approval requested: run tests",
                  triggerSequence: 6,
                  acknowledgedThroughSequence: 0,
                  createdAt: "2026-07-27T09:00:00.000Z",
                },
              },
            ],
          ]) as never,
        })}
        threadId={threadId}
      />,
    );

    // The title is the empty thread's own start heading and nowhere else.
    const titled = screen.getAllByRole("heading", { name: "find bugs in this repo" });
    expect(titled).toHaveLength(1);
    expect(titled[0]).toHaveClass("empty-start__title");
    expect(screen.queryByText("Active")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark for follow-up" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Complete follow-up" })).not.toBeInTheDocument();
  });

  it("ends the last reply with what a pull request came to, on the card of an offer in a reply", () => {
    const base = controller({
      conversation: [
        { id: "turn:user", role: "user", text: "Open the pull request." },
        {
          id: "turn:assistant",
          role: "assistant",
          text: "It is open.",
          providerInstanceId: providerId,
          modelId,
          status: "completed",
        },
      ],
      followUps: new Map([
        [
          String(threadId),
          {
            threadId,
            followUpVersion: 3,
            followUp: {
              threadId,
              state: "open",
              origin: "automatic",
              reason: "Pull request updates\nacme/store #42 merged.",
              triggerSequence: 6,
              acknowledgedThroughSequence: 0,
              createdAt: "2026-07-27T09:00:00.000Z",
            },
          },
        ],
      ]) as never,
    });
    render(
      <CheckoutWorkspace
        controller={
          {
            ...base,
            client: {
              ...base.client,
              queryProjectPullRequestSwitches: vi.fn(async () => ({ switches: [] })),
              setProjectPullRequestAutoFix: vi.fn(),
            },
          } as never
        }
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );

    // Inside the transcript and after the reply it follows, never a loose
    // block between the conversation and the cards that ask.
    const offers = screen.getByRole("region", { name: "Pull request updates" });
    expect(offers).toHaveTextContent("acme/store #42 merged.");
    expect(offers.closest(".transcript-scroll")).not.toBeNull();
    expect(
      screen.getByText("It is open.").compareDocumentPosition(offers) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(offers).toHaveClass("reply-card");
    const styles = readFileSync(resolve(process.cwd(), "src/styles/components.css"), "utf8");
    expect(styles).toMatch(
      /\n\.reply-card \{[^}]*background: var\(--octant-card\);[^}]*border-radius: var\(--oct-radius-lg\);/,
    );
    expect(styles).not.toMatch(/\n\.reply-card \{[^}]*border:/);
  });

  it("folds the workers one turn started into one line under that turn, and leaves a lone one its card", async () => {
    const reply = (turn: string, text: string) => ({
      id: `${turn}:assistant`,
      role: "assistant",
      text,
      providerInstanceId: providerId,
      modelId,
      status: "completed",
    });
    const worker = (id: string, title: string, createdAt: string) => ({
      threadId: id,
      title,
      projectId,
      state: "working" as const,
      modelLabel: "Sonnet 5.5",
      createdAt,
    });
    const workspace = (...later: ReadonlyArray<ReturnType<typeof reply>>) => (
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "one:user",
              role: "user",
              text: "Hand out the backlog.",
              at: "2026-07-27T09:00:00.000Z",
            },
            reply("one", "Two workers have it."),
            ...later,
            {
              id: "two:user",
              role: "user",
              text: "And the docs.",
              at: "2026-07-27T10:00:00.000Z",
            },
            reply("two", "One more is on it."),
          ],
        } as never)}
        coordinatorWorkers={{
          rows: [
            worker("w1", "Fix the parser", "2026-07-27T09:01:00.000Z"),
            worker("w2", "Fix the lexer", "2026-07-27T09:02:00.000Z"),
            worker("w3", "Write the docs", "2026-07-27T10:01:00.000Z"),
          ],
          onOpenWorker: vi.fn(),
        }}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />
    );
    const { rerender } = render(workspace());
    const line = screen.getByRole("button", { name: "2 workers, Working" });
    const card = screen.getByRole("button", { name: "Worker Write the docs, Working" });
    const after = (first: HTMLElement, second: HTMLElement) =>
      first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING;
    expect(after(screen.getByText("Two workers have it."), line)).not.toBe(0);
    expect(after(line, screen.getByText("And the docs."))).not.toBe(0);
    expect(after(screen.getByText("One more is on it."), card)).not.toBe(0);
    expect(screen.queryByRole("button", { name: "Worker Fix the lexer, Working" })).toBeNull();
    await userEvent.click(line);
    expect(screen.getByRole("button", { name: "Worker Fix the lexer, Working" })).toBeVisible();

    // The line moves below what the turn says next, and stays open there.
    rerender(workspace(reply("one:more", "Both are under way.")));
    expect(
      after(
        await screen.findByText("Both are under way."),
        screen.getByRole("button", { name: "Worker Fix the lexer, Working" }),
      ),
    ).not.toBe(0);
  });

  it("ends a coordinator's transcript with its workers' Auto-fix offers, and only where it may be answered", async () => {
    const workerThreadId = "10000000-0000-4000-8000-0000000000b1";
    const line =
      "acme/store#42 was opened by this thread. Start Auto-fix to watch it and fix failing checks.";
    const setProjectPullRequestAutoFix = vi.fn(async () => ({ status: "applied" }));
    const dismissPullRequestOffer = vi.fn(async () => true);
    const base = controller({
      conversation: [
        { id: "turn:user", role: "user", text: "Hand out the backlog." },
        {
          id: "turn:assistant",
          role: "assistant",
          text: "The worker opened a pull request.",
          providerInstanceId: providerId,
          modelId,
          status: "completed",
        },
      ],
      dismissPullRequestOffer,
    } as never);
    const workspace = (over: Partial<CheckoutWorkspaceProps> = {}) => (
      <CheckoutWorkspace
        controller={
          {
            ...base,
            client: {
              ...base.client,
              queryProjectPullRequestSwitches: vi.fn(async () => ({ autoFix: { status: "off" } })),
              setProjectPullRequestAutoFix,
              readFollowUp: vi.fn(async () => ({
                threadId: workerThreadId,
                followUpVersion: 1,
                followUp: {
                  state: "open",
                  origin: "automatic",
                  reason: `Pull request updates\n${line}`,
                },
              })),
            },
          } as never
        }
        coordinatorWorkers={{
          rows: [
            {
              threadId: workerThreadId,
              title: "Fix the parser",
              projectId,
              state: "in-review",
              modelLabel: "Sonnet 5.5",
              openPullRequests: [
                { projectId, repositoryOwner: "acme", repositoryName: "store", number: 42 },
              ] as never,
            },
          ],
          onOpenWorker: vi.fn(),
        }}
        providerGroups={[providerGroup()]}
        threadId={threadId}
        {...over}
      />
    );
    const { rerender } = render(workspace());
    const offers = await screen.findByRole("region", { name: "Workers' pull requests" });
    expect(offers.closest(".transcript-scroll")).not.toBeNull();
    // Nothing the person must answer, so it never stands among the cards above the composer.
    expect(offers.closest(".ask-stack")).toBeNull();
    expect(
      screen.getByText("The worker opened a pull request.").compareDocumentPosition(offers) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);

    rerender(workspace({ pairedDevice: true, actsAsHostPerson: false }));
    expect(within(offers).queryByRole("button", { name: /^Start Auto-fix/ })).toBeNull();
    rerender(workspace({ readOnly: true }));
    expect(screen.queryByRole("region", { name: "Workers' pull requests" })).toBeNull();

    rerender(workspace());
    await userEvent.click(
      await screen.findByRole("button", { name: "Start Auto-fix for acme/store#42" }),
    );
    expect(setProjectPullRequestAutoFix).toHaveBeenCalledExactlyOnceWith({
      kind: "enable",
      target: { projectId, repositoryOwner: "acme", repositoryName: "store", number: 42 },
      threadId: workerThreadId,
    });
    expect(dismissPullRequestOffer).toHaveBeenCalledExactlyOnceWith(workerThreadId, line);
  });

  it("shows the host's observed changed-file evidence on the thread plan", async () => {
    const user = userEvent.setup();
    const queryBoard = vi.fn(async () =>
      boardView([
        boardCard({
          changedFiles: {
            kind: "observed",
            freshness: "fresh",
            changedPathCount: 4,
            stagedCount: 1,
            committedAhead: 0,
            workingTreeClean: false,
            insertions: 173,
            deletions: 0,
          },
        }),
      ]),
    );

    render(
      withPlan(
        <CheckoutWorkspace controller={controllerWithBoard(queryBoard)} threadId={threadId} />,
      ),
    );

    const trigger = await screen.findByRole("button", { name: /4 files changed \+173 −0/ });
    expect(trigger).not.toHaveTextContent("stale");
    await user.click(trigger);
    expect(screen.getByRole("dialog", { name: "Task progress" })).toHaveTextContent(
      "4 files changed +173 −0",
    );
    expect(queryBoard).toHaveBeenCalledWith({
      version: 1,
      projectIds: [projectId],
    });
  });

  it("draws an image after the turn that made it rather than in the list below the thread", async () => {
    render(
      <CheckoutWorkspace
        controller={controller({
          conversation: [
            {
              id: "turn-1:user",
              role: "user",
              text: "Draw a lighthouse",
              at: "2026-07-27T08:59:00.000Z",
            },
            {
              id: "turn-1:assistant",
              role: "assistant",
              text: "Here it is.",
              status: "completed",
              at: "2026-07-27T09:01:00.000Z",
            },
          ],
        })}
        imageGenerationClient={
          {
            list: async () => ({ jobs: [completedGeneratedJob()] }),
            artifact: async () => new Blob([Uint8Array.from([1])], { type: "image/png" }),
          } as never
        }
        imageGenerationProfiles={[imageProfile()]}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );
    const inline = await screen.findByRole("region", { name: "Images from this turn" });
    // Inside the transcript, after the reply, not in the list below it.
    expect(inline.closest(".checkout-workspace__transcript")).not.toBeNull();
    expect(screen.queryByRole("region", { name: "Generated images" })).toBeNull();
  });

  it("confirms where Save to Project put the image", async () => {
    const user = userEvent.setup();
    const save = vi.fn(async () => ({
      status: "saved" as const,
      relativePath: "generated/ab12.png",
    }));
    render(
      <CheckoutWorkspace
        controller={controller()}
        imageGenerationClient={
          {
            list: async () => ({ jobs: [completedGeneratedJob()] }),
            artifact: async () => new Blob([Uint8Array.from([1])], { type: "image/png" }),
            save,
          } as never
        }
        imageGenerationProfiles={[imageProfile()]}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Save to Project" }));
    expect(await screen.findByText("Saved generated/ab12.png.")).toBeVisible();
  });

  it("says why Save to Project was refused", async () => {
    const user = userEvent.setup();
    const save = vi.fn(async () => ({
      status: "refused" as const,
      reason: "That path is outside the project.",
    }));
    render(
      <CheckoutWorkspace
        controller={controller()}
        imageGenerationClient={
          {
            list: async () => ({ jobs: [completedGeneratedJob()] }),
            artifact: async () => new Blob([Uint8Array.from([1])], { type: "image/png" }),
            save,
          } as never
        }
        imageGenerationProfiles={[imageProfile()]}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Save to Project" }));
    expect(await screen.findByText("That path is outside the project.")).toBeVisible();
  });

  it("does not show a finished save from the thread it was started on after switching threads", async () => {
    const user = userEvent.setup();
    let finishSave: ((value: unknown) => void) | undefined;
    const save = vi.fn(
      () =>
        new Promise((resolve) => {
          finishSave = resolve;
        }),
    );
    const client = {
      list: async () => ({ jobs: [completedGeneratedJob()] }),
      artifact: async () => new Blob([Uint8Array.from([1])], { type: "image/png" }),
      save,
    } as never;
    const tree = (id: never) => (
      <CheckoutWorkspace
        controller={controller({}, id)}
        imageGenerationClient={client}
        imageGenerationProfiles={[imageProfile()]}
        providerGroups={[providerGroup()]}
        threadId={id}
      />
    );
    const view = render(tree(threadId));
    await user.click(await screen.findByRole("button", { name: "Save to Project" }));
    view.rerender(tree(anotherThreadId));
    await act(async () => finishSave?.({ status: "saved", relativePath: "generated/ab12.png" }));

    expect(screen.queryByText("Saved generated/ab12.png.")).not.toBeInTheDocument();
  });

  it("shows why Save to Project failed instead of leaving an unhandled rejection", async () => {
    const user = userEvent.setup();
    const save = vi.fn(async () => {
      throw new Error("disk full");
    });
    render(
      <CheckoutWorkspace
        controller={controller()}
        imageGenerationClient={
          {
            list: async () => ({ jobs: [completedGeneratedJob()] }),
            artifact: async () => new Blob([Uint8Array.from([1])], { type: "image/png" }),
            save,
          } as never
        }
        imageGenerationProfiles={[imageProfile()]}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Save to Project" }));
    expect(await screen.findByText("The image could not be saved.")).toBeVisible();
  });

  it("offers Create image in the composer and starts the job in this thread", async () => {
    const user = userEvent.setup();
    const enqueue = vi.fn(async () => ({ ...completedGeneratedJob(), artifacts: [] }));
    render(
      <CheckoutWorkspace
        controller={controller()}
        imageGenerationClient={
          { list: async () => ({ jobs: [] }), enqueue, get: vi.fn(), cancel: vi.fn() } as never
        }
        imageGenerationProfiles={[imageProfile()]}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );
    await chooseFromPlus(user, "Create image…");
    await user.type(screen.getByLabelText("Image prompt"), "A quiet forest");
    await user.click(screen.getByRole("button", { name: "Generate" }));

    await waitFor(() =>
      expect(enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          threadKind: "thread.checkout",
          scopeId: String(threadId),
          prompt: "A quiet forest",
        }),
      ),
    );
  });

  it("offers no Create image in the checkout composer until an image profile is ready", async () => {
    const user = userEvent.setup();
    const onOpenImageSettings = vi.fn();
    render(
      <CheckoutWorkspace
        controller={controller()}
        imageGenerationClient={{ list: async () => ({ jobs: [] }) } as never}
        imageGenerationProfiles={[]}
        onOpenImageSettings={onOpenImageSettings}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );
    expect(await plusMenuRows(user)).not.toContain("Create image…");
    expect(onOpenImageSettings).not.toHaveBeenCalled();
  });

  it("offers no Create image when the host serves no image generation", async () => {
    const user = userEvent.setup();
    render(
      <CheckoutWorkspace
        controller={controller()}
        imageGenerationProfiles={[imageProfile()]}
        providerGroups={[providerGroup()]}
        threadId={threadId}
      />,
    );
    expect(await plusMenuRows(user)).not.toContain("Create image…");
  });

  it("marks a stale changed-file observation rather than treating it as current", async () => {
    const queryBoard = vi.fn(async () =>
      boardView([
        boardCard({
          changedFiles: {
            kind: "observed",
            freshness: "stale",
            changedPathCount: 1,
            stagedCount: 0,
            committedAhead: 0,
            workingTreeClean: false,
            insertions: 4,
            deletions: 2,
          },
        }),
      ]),
    );

    render(
      withPlan(
        <CheckoutWorkspace controller={controllerWithBoard(queryBoard)} threadId={threadId} />,
      ),
    );

    expect(
      await screen.findByRole("button", { name: /1 file changed \+4 −2 · stale/ }),
    ).toBeVisible();
  });

  it("shows no changed-file count when the worktree could not be observed", async () => {
    const queryBoard = vi.fn(async () =>
      boardView([boardCard({ changedFiles: { kind: "unavailable" } })]),
    );

    render(
      withPlan(
        <CheckoutWorkspace controller={controllerWithBoard(queryBoard)} threadId={threadId} />,
      ),
    );

    const trigger = await screen.findByRole("button", { name: /^Show task progress/ });
    await waitFor(() => expect(queryBoard).toHaveBeenCalled());
    expect(trigger).toHaveTextContent("Step 2 / 2");
    expect(trigger).not.toHaveTextContent("0");
    expect(trigger).not.toHaveTextContent("file");
    expect(trigger).not.toHaveTextContent("changed");
  });
});

function imageProfile() {
  return {
    instanceId: providerId,
    displayName: "OpenAI Image",
    driverKind: "openai-image" as const,
    modelAllowlist: ["gpt-image-2" as never],
    defaultModel: "gpt-image-2" as never,
  };
}

function completedGeneratedJob() {
  const jobId = "a3000000-0000-4000-8000-000000000003";
  return {
    id: jobId,
    status: "completed",
    threadKind: "thread.checkout",
    scopeId: String(threadId),
    profileInstanceId: providerId,
    modelId: "gpt-image-2",
    promptHash: "a".repeat(64),
    artifacts: [
      {
        attachmentId: "a3000000-0000-4000-8000-000000000010",
        hash: "b".repeat(64),
        size: 1,
        mime: "image/png",
        evidence: {
          profileInstanceId: providerId,
          modelId: "gpt-image-2",
          promptHash: "a".repeat(64),
          jobId,
        },
      },
    ],
    version: 3,
    createdAt: "2026-07-27T09:00:00.000Z",
    updatedAt: "2026-07-27T09:00:00.000Z",
  };
}

function providerGroup(): PickerGroup {
  return {
    driverLabel: "OpenCode",
    endpointHost: "local",
    executionHost: "local",
    instance: {
      id: providerId,
      displayName: "Local OpenCode",
    },
    readiness: "ready",
    sections: [
      {
        label: "Models",
        models: [
          {
            model: {
              id: modelId,
              displayName: "Model One",
              options: [],
            },
          },
        ],
      },
    ],
  } as never;
}

function alternateProviderGroup(): PickerGroup {
  return {
    driverLabel: "Remote",
    endpointHost: "remote.example",
    executionHost: "remote",
    instance: {
      id: alternateProviderId,
      displayName: "Remote Provider",
    },
    readiness: "ready",
    sections: [
      {
        label: "Models",
        models: [
          {
            model: {
              id: alternateModelId,
              displayName: "Model Two",
              options: [],
            },
          },
        ],
      },
    ],
  } as never;
}

const checkpoint = { worktree: "c".repeat(40), index: "d".repeat(40) } as never;
/** The checkout the test controller's view is on. */
const viewCheckoutId = "20000000-0000-4000-8000-000000000002";

function workspaceWithWorktreeLaunch(
  overrides: Partial<CheckoutThreadController>,
  blocked = false,
) {
  const checkoutId = decodeCodeCheckoutId("20000000-0000-4000-8000-000000000002");
  const launch: WorktreeLaunch = {
    threadId,
    projectId,
    composerId: "draft",
    startFromOrigin: false,
    phase: "ready",
    target: { projectId, thread: { threadId, checkoutId } },
    blocked,
  };
  return (
    <WorktreeLaunchContext.Provider
      value={{
        launches: new Map([[threadId, launch]]),
        client: { execute: vi.fn().mockResolvedValue({ kind: "worktree-preparation" }) },
        onDetails: vi.fn(),
        detailsThreadId: undefined,
      }}
    >
      <CheckoutWorkspace
        controller={controller(overrides)}
        providerGroups={[providerGroup()]}
        threadId={threadId}
        {...(blocked ? { serverUrl: "http://127.0.0.1:13773", windowCapability: "test" } : {})}
      />
    </WorktreeLaunchContext.Provider>
  );
}

function controller(
  overrides: Partial<CheckoutThreadController> = {},
  activeThreadId = threadId,
): CheckoutThreadController {
  return {
    activeView: {
      checkout: {
        id: "20000000-0000-4000-8000-000000000002",
        repositoryId: "repo_" + "a".repeat(64),
        kind: "existing-worktree",
        availability: "available",
        head: { kind: "branch", name: "main", oid: "b".repeat(40) },
        observedAt: "2026-07-27T09:00:00.000Z",
      },
      lastSequence: 1,
      thread: {
        id: activeThreadId,
        title: "find bugs in this repo",
        lifecycle: "active",
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
        checkoutId: "20000000-0000-4000-8000-000000000002",
        projectId,
        providerInstanceId: providerId,
        modelId,
        version: 1,
      },
    },
    accessNotice: undefined,
    setAccessNotice: vi.fn(),
    conversation: [],
    conversationHistory: "loaded",
    followUps: new Map(),
    markFollowUp: vi.fn(async () => true),
    completeFollowUp: vi.fn(async () => true),
    refreshFollowUp: vi.fn(async () => undefined),
    pendingDraft: "",
    providerRequests: [],
    providerAnswerRefusal: undefined,
    answerProviderRequest: vi.fn(async () => true),
    cancelTurn: vi.fn(async () => true),

    threadUsage: { inputTokens: 0, outputTokens: 0, limits: [] },
    noteRestoreUndo: vi.fn(),
    turnActivity: new Map(),
    turnErrorInTranscript: false,
    sendFollowUp: vi.fn(async () => true),
    setPendingDraft: vi.fn(),
    status: "ready",
    turnStatus: "idle",
    retry: vi.fn(),
    ...overrides,
  } as never;
}

function withPlan(ui: ReactElement): ReactElement {
  const client: PlanClient = {
    read: vi.fn(async () => ({ plan: approvedPlan(), history: [] })),
    execute: vi.fn(),
  };
  return (
    <ThreadPlanProvider client={client} threadId={String(threadId)}>
      {ui}
    </ThreadPlanProvider>
  );
}

function controllerWithBoard(
  queryBoard: CheckoutThreadController["client"]["queryBoard"],
): CheckoutThreadController {
  const base = controller();
  return {
    ...base,
    activeView: {
      ...base.activeView!,
      thread: { ...base.activeView!.thread, projectId },
    },
    client: { queryBoard },
  } as never;
}

function approvedPlan(): ThreadPlan {
  return {
    id: "20000000-0000-4000-8000-000000000001",
    threadId,
    revisionId: "30000000-0000-4000-8000-000000000002",
    title: "Ship the context controls",
    status: "approved",
    approvedRevisionId: "30000000-0000-4000-8000-000000000002",
    steps: [
      {
        stepId: "40000000-0000-4000-8000-000000000001",
        position: 0,
        title: "Map the context",
        status: "done",
      },
      {
        stepId: "40000000-0000-4000-8000-000000000002",
        position: 1,
        title: "Build the viewer",
        status: "in-progress",
      },
    ],
    proposedAt: "2026-08-21T12:00:00.000Z",
    updatedAt: "2026-08-21T12:00:00.000Z",
    version: 5,
  } as never;
}

function boardView(cards: ReadonlyArray<CodeBoardCard>): CodeBoardView {
  return {
    version: 1,
    query: { version: 1 },
    cards,
    generatedAt: "2026-07-27T09:00:00.000Z",
  } as CodeBoardView;
}

function boardCard(overrides: Partial<CodeBoardCard> = {}): CodeBoardCard {
  return {
    threadId,
    projectId,
    checkoutId: "20000000-0000-4000-8000-000000000002",
    checkoutKind: "existing-worktree",
    title: "find bugs in this repo",
    status: "in-progress",
    statusReason: "executing",
    outcomeKind: "opened-pr",
    deliverySatisfaction: "pending",
    providerInstanceId: providerId,
    modelId,
    executing: true,
    worktree: { kind: "unavailable", checkoutId: "20000000-0000-4000-8000-000000000002" },
    changedFiles: { kind: "unavailable" },
    linkedPullRequest: { kind: "none", freshness: "fresh" },
    pullRequestSummaries: { items: [], hiddenCount: 0 },
    checks: { freshness: "fresh", state: "unknown" },
    reviewState: { freshness: "fresh", state: "unknown" },
    childAgents: { active: 0, completed: 0, failed: 0, unacknowledgedResults: 0 },
    recovery: { kind: "ok" },
    githubFreshness: "fresh",
    followUp: false,
    lastMeaningfulActivityAt: null,
    ...overrides,
  } as unknown as CodeBoardCard;
}

/**
 * Paste one PNG into the composer. jsdom has no real clipboard files, so the
 * event carries the same shape a browser hands React.
 */
function pasteImage(composer: HTMLElement, name = "pasted.png"): void {
  const file = new File([new Uint8Array([137, 80, 78])], name, { type: "image/png" });
  fireEvent.paste(composer, { clipboardData: { files: [file], items: [] } });
}

/** The bound provider group, with a model that reads text and nothing else. */
function textOnlyProviderGroup(): PickerGroup {
  const group = providerGroup();
  return {
    ...group,
    sections: [
      {
        ...group.sections[0]!,
        models: [
          {
            ...group.sections[0]!.models[0]!,
            model: { ...group.sections[0]!.models[0]!.model, inputModalities: ["text"] },
          },
        ],
      },
    ],
  } as never;
}

function turnArticle(text: string): HTMLElement {
  const turn = screen.getByText(text).closest("article");
  expect(turn).toBeInstanceOf(HTMLElement);
  if (!(turn instanceof HTMLElement)) {
    throw new Error("the turn is not in the document");
  }
  return turn;
}

async function chooseTurnAction(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  turnText: string,
) {
  await user.click(within(turnArticle(turnText)).getByRole("button", { name: "More actions" }));
  await user.click(await screen.findByRole("menuitem", { name }));
}

it.each(["legacy", "rebound", "source-thread"] as const)(
  "does not retarget a %s changed-file receipt to the active checkout",
  (kind) => {
    const open = vi.fn();
    const code = controller();
    const current = code.activeView!;
    const message = {
      id: "receipt",
      role: "assistant" as const,
      text: "Finished",
      status: "completed" as const,
      operationId: "70000000-0000-4000-8000-000000000001" as never,
      changedFiles: {
        files: [{ path: "src/old.ts" as never, insertions: 1, deletions: 0 }],
        total: 1,
        truncated: false,
      },
      ...(kind === "legacy"
        ? {}
        : {
            checkoutId:
              kind === "rebound"
                ? ("20000000-0000-4000-8000-000000000099" as never)
                : current.checkout.id,
          }),
      ...(kind === "source-thread" ? { sourceThreadId: anotherThreadId } : {}),
    };
    render(
      <CheckoutWorkspace
        controller={controller({ conversation: [message] })}
        threadId={threadId}
        onOpenReview={open}
      />,
    );
    expect(screen.queryByRole("button", { name: "Review src/old.ts" })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        kind === "legacy"
          ? /older receipt did not record its checkout/
          : kind === "rebound"
            ? /belongs to an earlier checkout/
            : /original source thread/,
      ),
    ).toBeVisible();
    expect(open).not.toHaveBeenCalled();
  },
);

it("refuses a native folder as an attachment when the desktop extraction bridge is unavailable", async () => {
  render(
    <CheckoutWorkspace
      controller={controller({ pendingDraft: "keep text" })}
      threadId={threadId}
    />,
  );
  const input = screen.getByRole("textbox", { name: "Follow-up message" });
  fireEvent.drop(input, { dataTransfer: nativeFolderTransfer() });
  expect(await screen.findByText(/Folder drops need the desktop app/)).toBeVisible();
});

it("sends the selected disposable desktop lease as computerUseDestination from the checkout composer", async () => {
  const user = userEvent.setup();
  const leaseA = "90000000-0000-4000-8000-0000000000a1";
  const leaseB = "90000000-0000-4000-8000-0000000000b2";
  const sendFollowUp = vi.fn<(...args: ReadonlyArray<unknown>) => Promise<boolean>>(
    async () => true,
  );
  const desktopPaneClient = {
    request: vi.fn(async () => ({
      status: "overview" as const,
      hostScreen: true as const,
      leases: [
        {
          leaseId: leaseA as never,
          owner: { mode: "code" as const, threadId: String(threadId) },
          providerId: "e2b" as never,
          locality: "cloud" as const,
          billed: true,
          state: "ready" as const,
          requestedAt: "2026-12-11T14:00:00.000Z" as never,
          updatedAt: "2026-12-11T14:00:00.000Z" as never,
          expiresAt: "2026-12-11T15:00:00.000Z" as never,
          maximumExpiresAt: "2026-12-11T18:00:00.000Z" as never,
          idleMinutes: 15,
        },
        {
          leaseId: leaseB as never,
          owner: { mode: "code" as const, threadId: String(threadId) },
          providerId: "host-local" as never,
          locality: "host-local" as const,
          billed: false,
          state: "ready" as const,
          requestedAt: "2026-12-11T14:05:00.000Z" as never,
          updatedAt: "2026-12-11T14:05:00.000Z" as never,
          expiresAt: "2026-12-11T15:05:00.000Z" as never,
          maximumExpiresAt: "2026-12-11T18:05:00.000Z" as never,
          idleMinutes: 15,
        },
      ],
      providers: [
        {
          providerId: "e2b" as never,
          displayName: "E2B",
          locality: "cloud" as const,
          billed: true,
        },
        {
          providerId: "host-local" as never,
          displayName: "This host",
          locality: "host-local" as const,
          billed: false,
        },
      ],
      start: { status: "refused" as const, reason: "lease-limit" as const },
    })),
  };

  render(
    <CheckoutWorkspace
      controller={controller({ sendFollowUp })}
      desktopPaneClient={desktopPaneClient}
      threadId={threadId}
    />,
  );

  await waitFor(() => expect(desktopPaneClient.request).toHaveBeenCalled());
  await chooseFromPlus(user, "Computer destination", "Desktop 2 · This host");
  expect(await screen.findByText("Desktop 2 · This host")).toBeVisible();

  const composer = screen.getByLabelText("Follow-up message");
  await user.type(composer, "click the second desktop");
  await user.click(screen.getByRole("button", { name: "Send follow-up" }));

  expect(sendFollowUp).toHaveBeenCalledTimes(1);
  expect(sendFollowUp.mock.calls[0]?.[15]).toEqual({
    kind: "desktop-lease",
    leaseId: leaseB,
  });
});

describe("the Agents row in a checkout thread's model picker", () => {
  const switchOn = {
    perThread: true,
    settings: "thread-model",
    rolesSetUp: true,
    builderSetUp: true,
  } as const;

  /** The workspace over the test thread with these fields on its record. */
  function workspace(
    thread: Record<string, unknown>,
    overrides: Partial<CheckoutThreadController> = {},
    settings: typeof switchOn | { readonly perThread: false } = switchOn,
  ) {
    const base = controller(overrides);
    const view = base.activeView as unknown as { readonly thread: Record<string, unknown> };
    return (
      <AgentsModelSettingsContext
        value={{ settings: "thread-model", rolesSetUp: true, builderSetUp: true, ...settings }}
      >
        <CheckoutWorkspace
          controller={
            { ...base, activeView: { ...view, thread: { ...view.thread, ...thread } } } as never
          }
          providerGroups={[providerGroup()]}
          threadId={threadId}
        />
      </AgentsModelSettingsContext>
    );
  }

  async function openPicker(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    await screen.findByRole("listbox", { name: "Models" });
  }

  it("shows what the thread chose and saves a new choice under the thread's version", async () => {
    const user = userEvent.setup();
    const execute = vi.fn(async () => ({ kind: "thread-updated" }));
    render(workspace({ helperModel: { kind: "model-roles" }, version: 7 }, { execute } as never));
    await openPicker(user);

    await user.click(screen.getByRole("button", { name: "Agents: Model roles" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "The thread's model" }));
    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith({
        kind: THREAD_COMMAND.checkout.setHelperModel,
        threadId,
        expectedVersion: 7,
        helperModel: { kind: "thread-model" },
      }),
    );

    // Use Settings clears the thread's choice: the command names none.
    execute.mockClear();
    await user.click(screen.getByRole("button", { name: /^Agents: / }));
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Use Settings (the thread's model)" }),
    );
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    const cleared = (execute.mock.calls as ReadonlyArray<ReadonlyArray<unknown>>)[0]?.[0];
    expect(cleared).toMatchObject({ kind: THREAD_COMMAND.checkout.setHelperModel, threadId });
    expect(cleared).not.toHaveProperty("helperModel");
  });

  it("is left out of a coordinator's picker, a worker's picker and every picker while the switch is off", async () => {
    const user = userEvent.setup();
    const cases: ReadonlyArray<readonly [Record<string, unknown>, boolean]> = [
      [{ coordinator: true }, true],
      [{ coordinatorThreadId: "10000000-0000-4000-8000-0000000000c0" }, true],
      [{}, false],
    ];
    for (const [thread, on] of cases) {
      const view = render(workspace(thread, {}, on ? switchOn : { perThread: false }));
      await openPicker(user);
      expect(screen.queryByRole("button", { name: /^Agents: / })).toBeNull();
      view.unmount();
    }

    // A thread a coordinator's navigation names as a designated planner reads as a coordinator.
    const planner = render(
      workspace({}, { navigation: [{ threadId, coordinator: true }] } as never),
    );
    await openPicker(user);
    expect(screen.queryByRole("button", { name: /^Agents: / })).toBeNull();
    planner.unmount();

    render(workspace({}));
    await openPicker(user);
    expect(
      screen.getByRole("button", { name: "Agents: Use Settings (the thread's model)" }),
    ).toBeVisible();
  });
});

describe("CheckoutWorkspace quiet coordinator reveal and image results", () => {
  it("maps a turn reveal targeting a grouped routine exchange to its containing group and expands it", async () => {
    const routineOp = "66666666-6666-4666-8666-666666666666";
    const onTurnRevealed = vi.fn();
    const base = controller();
    render(
      <ReplyDetailContext.Provider value="answers">
        <CheckoutWorkspace
          controller={controller({
            activeView: {
              ...base.activeView!,
              thread: { ...base.activeView!.thread, coordinator: true },
            },
            conversation: [
              {
                id: "turn-1:user",
                role: "user",
                text: "Start release checks",
                operationId: "55555555-5555-4555-8555-555555555555" as never,
                at: "2026-07-27T08:50:00.000Z",
              },
              {
                id: "turn-1:assistant",
                role: "assistant",
                text: "Kickoff reply",
                status: "completed",
                operationId: "55555555-5555-4555-8555-555555555555" as never,
                at: "2026-07-27T08:51:00.000Z",
              },
              {
                id: "turn-2:user",
                role: "user",
                text: "Worker finished build check",
                operationId: routineOp as never,
                sender: {
                  kind: "wake",
                  worker: { threadId: "w-1", change: "finished" },
                },
                at: "2026-07-27T08:55:00.000Z",
              },
              {
                id: "turn-2:assistant",
                role: "assistant",
                text: "Routine worker acknowledgement text",
                status: "completed",
                operationId: routineOp as never,
                at: "2026-07-27T08:56:00.000Z",
              },
            ],
            conversationHistory: "loaded",
          })}
          onTurnRevealed={onTurnRevealed}
          providerGroups={[providerGroup()]}
          revealOperationId={routineOp as never}
          threadId={threadId}
        />
      </ReplyDetailContext.Provider>,
    );

    await waitFor(() => expect(onTurnRevealed).toHaveBeenCalledOnce());
    expect(screen.getByText("Routine worker acknowledgement text")).toBeVisible();
  });

  it("keeps a routine coordinator exchange visible when an image job is placed on it", async () => {
    const routineOp = "77777777-7777-4777-8777-777777777777";
    const base = controller();
    render(
      <ReplyDetailContext.Provider value="answers">
        <CheckoutWorkspace
          controller={controller({
            activeView: {
              ...base.activeView!,
              thread: { ...base.activeView!.thread, coordinator: true },
            },
            conversation: [
              {
                id: "turn-img:user",
                role: "user",
                text: "Worker finished screenshot render",
                operationId: routineOp as never,
                sender: {
                  kind: "wake",
                  worker: { threadId: "w-2", change: "finished" },
                },
                at: "2026-07-27T08:59:00.000Z",
              },
              {
                id: "turn-img:assistant",
                role: "assistant",
                text: "Rendered image ready.",
                status: "completed",
                operationId: routineOp as never,
                at: "2026-07-27T09:01:00.000Z",
              },
            ],
            conversationHistory: "loaded",
          })}
          imageGenerationClient={
            {
              list: async () => ({ jobs: [completedGeneratedJob()] }),
              artifact: async () => new Blob([Uint8Array.from([1])], { type: "image/png" }),
            } as never
          }
          imageGenerationProfiles={[imageProfile()]}
          providerGroups={[providerGroup()]}
          threadId={threadId}
        />
      </ReplyDetailContext.Provider>,
    );

    const inline = await screen.findByRole("region", { name: "Images from this turn" });
    expect(inline.closest(".checkout-workspace__transcript")).not.toBeNull();
    expect(screen.getByText("Rendered image ready.")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Generated images" })).toBeNull();
  });

  it("keeps Code routine worker turns with plan changes, credentials, or failed tasks visible in quiet mode", async () => {
    const planOp = "77777777-7777-4777-8777-777777777781";
    const credOp = "77777777-7777-4777-8777-777777777782";
    const taskOp = "77777777-7777-4777-8777-777777777783";
    const routineSender = {
      kind: "wake" as const,
      worker: { threadId: "w-3", change: "finished" as const },
    };
    const base = controller();
    render(
      <ReplyDetailContext.Provider value="answers">
        <CheckoutWorkspace
          controller={controller({
            activeView: {
              ...base.activeView!,
              thread: { ...base.activeView!.thread, coordinator: true },
            },
            turnActivity: new Map([
              [
                planOp,
                {
                  reasoning: "",
                  rows: [
                    {
                      kind: "tool",
                      id: "c-plan",
                      toolName: "octant_propose_plan",
                      state: "completed",
                    },
                  ],
                },
              ],
              [
                credOp,
                {
                  reasoning: "",
                  rows: [
                    {
                      kind: "tool",
                      id: "c-cred",
                      toolName: "octant_request_secret",
                      state: "completed",
                    },
                  ],
                },
              ],
              [
                taskOp,
                {
                  reasoning: "",
                  rows: [
                    {
                      kind: "task",
                      id: "c-task",
                      state: "failed",
                      summary: "Smoke test failed",
                    },
                  ],
                },
              ],
            ]),
            conversation: [
              {
                id: "plan:user",
                role: "user",
                text: "Worker finished plan update",
                operationId: planOp as never,
                sender: routineSender,
                at: "2026-07-27T09:00:00.000Z",
              },
              {
                id: "plan:assistant",
                role: "assistant",
                text: "Proposed updated plan",
                status: "completed",
                operationId: planOp as never,
                at: "2026-07-27T09:01:00.000Z",
              },
              {
                id: "cred:user",
                role: "user",
                text: "Worker needed credential",
                operationId: credOp as never,
                sender: routineSender,
                at: "2026-07-27T09:02:00.000Z",
              },
              {
                id: "cred:assistant",
                role: "assistant",
                text: "Requested signing credential",
                status: "completed",
                operationId: credOp as never,
                at: "2026-07-27T09:03:00.000Z",
              },
              {
                id: "task:user",
                role: "user",
                text: "Worker task failed",
                operationId: taskOp as never,
                sender: routineSender,
                at: "2026-07-27T09:04:00.000Z",
              },
              {
                id: "task:assistant",
                role: "assistant",
                text: "Failed task needs attention",
                status: "completed",
                operationId: taskOp as never,
                at: "2026-07-27T09:05:00.000Z",
              },
            ],
            conversationHistory: "loaded",
          })}
          providerGroups={[providerGroup()]}
          threadId={threadId}
        />
      </ReplyDetailContext.Provider>,
    );

    expect(await screen.findByText("Proposed updated plan")).toBeVisible();
    expect(screen.getByText("Requested signing credential")).toBeVisible();
    expect(screen.getByText("Failed task needs attention")).toBeVisible();
    expect(screen.queryByText(/routine worker update/i)).toBeNull();
  });

  it("keeps a routine worker turn with mixed sent and refused delivery receipts visible under answers detail", async () => {
    const mixedOp = "30000000-0000-4000-8000-000000000399";
    const routineSender = {
      kind: "wake" as const,
      worker: { threadId: "20000000-0000-4000-8000-000000000299", change: "finished" as const },
    };
    const base = controller();

    render(
      <ReplyDetailContext.Provider value="answers">
        <CheckoutWorkspace
          controller={controller({
            activeView: {
              ...base.activeView!,
              thread: { ...base.activeView!.thread, coordinator: true },
            },
            turnActivity: new Map([
              [
                mixedOp,
                {
                  reasoning: "",
                  rows: [
                    {
                      kind: "tool",
                      id: "c-send",
                      toolName: "octant_threads",
                      state: "completed",
                      sentMessages: [
                        { threadId: "20000000-0000-4000-8000-000000000291", state: "sent" },
                        {
                          threadId: "20000000-0000-4000-8000-000000000292",
                          state: "refused",
                          reason: "Thread is closed",
                        },
                      ],
                    },
                  ],
                },
              ],
            ]),
            conversation: [
              {
                id: "mixed:user",
                role: "user",
                text: "Worker finished",
                operationId: mixedOp as never,
                sender: routineSender,
                at: "2026-07-27T09:10:00.000Z",
              },
              {
                id: "mixed:assistant",
                role: "assistant",
                text: "Partial delivery report with one refused target",
                status: "completed",
                operationId: mixedOp as never,
                at: "2026-07-27T09:11:00.000Z",
              },
            ],
            conversationHistory: "loaded",
          })}
          providerGroups={[providerGroup()]}
          threadId={threadId}
        />
      </ReplyDetailContext.Provider>,
    );

    expect(
      await screen.findByText("Partial delivery report with one refused target"),
    ).toBeVisible();
    expect(screen.queryByText(/routine worker update/i)).toBeNull();
  });
});
