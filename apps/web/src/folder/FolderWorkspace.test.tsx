import { THREAD_COMMAND, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeHostId, decodeMentionableThreadId } from "@octant/contracts";
import { threadImageOfferKey, threadImageOffers } from "../composer/threadImageOffers";
import { nativeFolderTransfer } from "../composer/folderDrop.test-fixture";
import { ServerCodeProjectsContext } from "../projects/serverProjectEntries";
import { automationFollowUpTurnPrompt } from "@octant/contracts/automation";
import { agentThreadMessageText } from "../agents/agentThreadMessage.test-support";
import { queueTestHost } from "../messageQueue/queueTestHost.test-fixture";
import { writeTurnSendPreference } from "../messageQueue/turnSendPreference";
import {
  decodeFolderThreadTranscript,
  decodeFolderTurnState,
  decodeFolderThreadTranscriptWindow,
  decodeFolderAttachmentReference,
  type ThreadMessageQueueResult,
} from "@octant/contracts";
import type { FolderTurnClient } from "@octant/client-runtime/folder-turn-client";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import { FolderTurnClientFailure } from "@octant/client-runtime/folder-turn-client";
import { WorkRequestClientFailure } from "@octant/client-runtime/work-request-client";
import {
  decodeProjectSummary,
  decodeThreadMessageQueueSnapshot,
  decodeThreadWithFolderGrant,
  decodeThreadId,
} from "@octant/contracts";
import type { PickerGroup } from "@octant/domain";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CanvasThreadReferenceCard } from "@octant/contracts/canvas-cards";
import { Profiler } from "react";
import { describe, expect, it, vi } from "vitest";
import { SavedNotesContext } from "../todos/savedNotes";
import { savedNotesSource } from "../todos/savedNotes.test-support";
import {
  WorkflowRunsContext,
  type WorkflowRunsAccess,
} from "../automation/workflows/workflowRunsAccess";
import { FolderWorkspace } from "./FolderWorkspace";
import { ComposerSubagentsContext } from "../composer/ComposerSubagents";
import { OctantHarnessOffContext } from "../providers/octantHarnessOff";
import { ThreadHarnessNotes, ThreadHarnessSession } from "../harness/ThreadHarnessCards";
import { ThreadHeaderActionsContext } from "../shell/draftHeaderTools";
import { ReplyDetailContext } from "../transcript/replyDetail";
import { StreamRepliesContext } from "../transcript/streamReplies";
import { movePromptFixture } from "../environment/threadMove/movePrompt.test-fixture";
import { ArchivedThreadRestoreContext } from "../composer/archivedThreadNotice";
import { noticePill, openNotices } from "../composer/composerNotices.test-support";
import { chooseFromPlus, plusMenuRows } from "../composer/plusMenuTestSupport";
import { callableThread } from "../voice/callableThread.test-support";
import { CompactingThread } from "../context/compactionTestSupport";
import {
  ComposerContextMeterGate,
  ComposerContextMeterProvider,
} from "../context/composerContextMeterScope";
import { compactionStateFixture, contextFixture } from "../context/contextFixtures";
import {
  COMPOSER_STAGED_DROPPED_NOTE,
  createComposerThreadDraftStore,
} from "../composer/composerThreadDraftStore";

const threadId = decodeThreadId("10000000-0000-4000-8000-000000000101");
const providerId = "80000000-0000-4000-8000-0000000000b1" as never;
const modelId = "model-one" as never;
const alternateProviderId = "80000000-0000-4000-8000-0000000000b2" as never;
const alternateModelId = "model-two" as never;

function queuedFolderThreadClients(status: "running" | "completed" = "running") {
  const threadClient: FolderThreadClient = {
    searchTranscript: vi.fn(),
    bootstrap: vi.fn(),
    navigation: vi.fn(),
    execute: vi.fn(),
    queryBoard: vi.fn(),
  };
  const turnClient: FolderTurnClient = {
    transcript: vi.fn(async () =>
      decodeFolderThreadTranscript({ threadId, turns: [folderTurn({ status })] }),
    ),
    transcriptWindow: vi.fn(async () =>
      decodeFolderThreadTranscriptWindow({
        version: 1,
        threadId,
        turns: [folderTurn({ status })],
        liveCursor: 0,
        hasEarlier: false,
        hasLater: false,
      }),
    ),
    startFirstTurn: vi.fn(),
    lookupFirstTurn: vi.fn(),
    cancelFirstTurn: vi.fn(),
    subscribe: vi.fn(),
    attachmentPicture: vi.fn(async () => new Blob()),
    attachmentFile: vi.fn(async () => new Blob(["Draft notes"])),
    putAttachment: vi.fn(async (input) =>
      decodeFolderAttachmentReference({
        attachmentId: input.attachmentId,
        displayName: input.displayName,
        mediaType: input.mediaType,
        byteLength: input.bytes.byteLength,
        digest: "a".repeat(64),
      }),
    ),
    discardAttachment: vi.fn(async () => undefined),
  };
  return { threadClient, turnClient };
}

describe("Work host queue", () => {
  it("completes the computer name without choosing a helper or sending a folder turn", async () => {
    const move = movePromptFixture(threadId);
    const host = queueTestHost();
    const user = userEvent.setup();
    render(
      <FolderWorkspace
        initialThread={folderThread()}
        messageQueueClient={host}
        {...queuedFolderThreadClients()}
        threadId={threadId}
        title="Draft brief"
      />,
      { wrapper: move.Scope },
    );
    const field = await screen.findByLabelText("Message");
    await user.type(field, "Please continue on @off");
    expect(await screen.findByRole("option", { name: /Office Mac/ })).toBeVisible();
    await user.keyboard("{Enter}");
    expect(field).toHaveValue('Please continue on @"Office Mac" ');
    expect(move.run).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(move.open).toHaveBeenCalledOnce();
    expect(move.run).toHaveBeenCalledExactlyOnceWith({
      kind: "prompt",
      prompt: {
        target: { name: "Office Mac", expectedMemberId: move.computer.memberId },
        continuing: true,
      },
    });
    expect(host.execute).not.toHaveBeenCalled();
  });

  it("uploads before queueing and preserves newer text and images through acknowledgment", async () => {
    const host = queueTestHost();
    const clients = queuedFolderThreadClients();
    const user = userEvent.setup();
    const response = Promise.withResolvers<ThreadMessageQueueResult>();
    host.execute.mockImplementationOnce(() => response.promise);
    const { unmount } = render(
      <FolderWorkspace
        initialThread={folderThread()}
        messageQueueClient={host}
        {...clients}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    const composer = await screen.findByLabelText("Message");
    // With nothing written while the turn runs, Stop stands in Send's place.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Stop turn" })).toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("button", { name: "Send into the running turn" }),
    ).not.toBeInTheDocument();
    await user.type(composer, "First");
    fireEvent.paste(composer, {
      clipboardData: {
        files: [new File(["image"], "first.png", { type: "image/png" })],
        items: [],
      },
    });
    await screen.findByAltText("first.png");
    await user.click(screen.getByRole("button", { name: "Send into the running turn" }));
    await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
    expect(clients.turnClient.putAttachment).toHaveBeenCalledOnce();
    const command = host.execute.mock.calls[0]?.[0];
    if (command?.kind !== "enqueue") throw new Error("Expected enqueue");
    expect(command.payload).toEqual(
      expect.objectContaining({
        mode: "work",
        prompt: "First",
        attachmentIds: [expect.any(String)],
      }),
    );
    expect(composer).toHaveValue("First");
    await user.clear(composer);
    await user.type(composer, "New draft");
    fireEvent.paste(composer, {
      clipboardData: {
        files: [new File(["image"], "later.png", { type: "image/png" })],
        items: [],
      },
    });
    await screen.findByAltText("later.png");
    await act(async () => {
      response.resolve(host.apply(command));
    });
    expect(composer).toHaveValue("New draft");
    expect(screen.queryByAltText("first.png")).not.toBeInTheDocument();
    expect(screen.getByAltText("later.png")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Send into the running turn" }));
    expect(await screen.findByText("2 messages in queue")).toBeVisible();
    unmount();
    expect(clients.turnClient.startFirstTurn).not.toHaveBeenCalled();
    expect(clients.turnClient.discardAttachment).not.toHaveBeenCalled();
  });

  it("tells a call how its turns ended, and which queued message a spoken one became", async () => {
    const scope = { mode: "work", threadId: decodeMentionableThreadId(threadId) } as const;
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
            payload: { mode: "work", prompt: "Later" },
          },
        ],
      }),
    );
    const { threadClient, turnClient } = queuedFolderThreadClients();
    const ended = folderTurn();
    const running = folderTurn({
      requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab",
      turnId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc",
      status: "running",
    });
    vi.mocked(turnClient.transcriptWindow).mockResolvedValue(
      decodeFolderThreadTranscriptWindow({
        version: 1,
        threadId,
        turns: [ended, running],
        liveCursor: 0,
        hasEarlier: false,
        hasLater: false,
      }),
    );
    const call = callableThread(THREAD_ROUTE.folder, String(threadId));
    render(
      <FolderWorkspace
        initialThread={folderThread()}
        messageQueueClient={host}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient}
      />,
      { wrapper: call.Window },
    );
    await screen.findByRole("button", { name: "Stop turn" });
    await waitFor(() => expect(call.target().thread?.awaitedMessageIds).toEqual([earlier]));
    expect(call.target().thread?.turns).toEqual([
      {
        messageIds: [ended.requestId],
        ended: { key: ended.turnId, reply: "Here is the confined summary." },
      },
      { messageIds: [running.requestId] },
    ]);

    const sent = await act(() => call.target().submitUtterance("spoken-1", "Check it twice."));
    const spoken = host.snapshot(scope).items.at(-1);
    expect(spoken?.payload?.prompt).toBe("Check it twice.");
    expect(sent).toEqual({ ok: true, messageId: spoken?.messageId });
    expect(call.target().thread?.awaitedMessageIds).toEqual([earlier, spoken?.messageId]);
  });

  it("⌘↩ steers when the default is Queue, and the send button says it queues", async () => {
    writeTurnSendPreference("queue");
    try {
      const host = queueTestHost();
      const user = userEvent.setup();
      render(
        <FolderWorkspace
          initialThread={folderThread()}
          messageQueueClient={host}
          {...queuedFolderThreadClients()}
          threadId={threadId}
          title="Draft brief"
        />,
      );
      const composer = await screen.findByLabelText("Message");
      await user.type(composer, "Wait for the next turn");
      await user.click(await screen.findByRole("button", { name: "Queue for the next turn" }));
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

  it("queues a message on an idle thread with a paused queue without the running-turn choice", async () => {
    writeTurnSendPreference("queue");
    try {
      const host = queueTestHost();
      host.publish(
        decodeThreadMessageQueueSnapshot({
          scope: { mode: "work", threadId },
          version: 1,
          paused: true,
          items: [],
        }),
      );
      const user = userEvent.setup();
      render(
        <FolderWorkspace
          initialThread={folderThread()}
          messageQueueClient={host}
          {...queuedFolderThreadClients("completed")}
          threadId={threadId}
          title="Draft brief"
        />,
      );
      const composer = await screen.findByLabelText("Message");
      await user.type(composer, "After Resume");
      await user.click(await screen.findByRole("button", { name: "Queue message" }));
      await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
      expect(host.execute.mock.calls[0]?.[0]).toMatchObject({ kind: "enqueue" });
      expect(host.execute.mock.calls[0]?.[0]).not.toHaveProperty("timing");
    } finally {
      writeTurnSendPreference("steer");
    }
  });

  it.each([false, true])(
    "keeps files with the draft and releases uploads after a definite queue refusal on retry=%s",
    async (retry) => {
      const host = queueTestHost();
      const clients = queuedFolderThreadClients();
      const user = userEvent.setup();
      if (retry) host.execute.mockRejectedValueOnce(new Error("offline"));
      host.execute.mockImplementation(async (command) => ({
        status: "refused",
        requestId: command.requestId,
        reason: "queue-full",
      }));
      render(
        <FolderWorkspace
          initialThread={folderThread()}
          messageQueueClient={host}
          {...clients}
          threadId={threadId}
          title="Draft brief"
        />,
      );
      const composer = await screen.findByLabelText("Message");
      await user.type(composer, "Keep this");
      fireEvent.paste(composer, {
        clipboardData: {
          files: [new File(["image"], "kept.png", { type: "image/png" })],
          items: [],
        },
      });
      await screen.findByAltText("kept.png");
      await user.click(screen.getByRole("button", { name: "Send into the running turn" }));
      if (retry) {
        await screen.findByText(/This computer has not confirmed/, { selector: "[role=status]" });
        fireEvent.paste(composer, {
          clipboardData: {
            files: [new File(["later"], "later.png", { type: "image/png" })],
            items: [],
          },
        });
        await screen.findByAltText("later.png");
        await user.click(screen.getByRole("button", { name: "Check queue" }));
        expect(screen.getByAltText("later.png")).toBeVisible();
      }
      await waitFor(() => expect(clients.turnClient.discardAttachment).toHaveBeenCalledOnce());
      expect(composer).toHaveValue("Keep this");
      expect(screen.getByAltText("kept.png")).toBeVisible();
      expect(clients.turnClient.startFirstTurn).not.toHaveBeenCalled();
    },
  );

  it("retains the draft when an older host has no queue route", async () => {
    const clients = queuedFolderThreadClients();
    const user = userEvent.setup();
    render(
      <FolderWorkspace
        initialThread={folderThread()}
        {...clients}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    const composer = await screen.findByLabelText("Message");
    await user.type(composer, "Keep this");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Send into the running turn" })).toBeDisabled();
    expect(composer).toHaveValue("Keep this");
    expect(clients.turnClient.startFirstTurn).not.toHaveBeenCalled();
  });

  it("waits for all parallel attachment uploads to settle before discarding on failure", async () => {
    const clients = queuedFolderThreadClients("completed");
    let resolveSlowUpload: (() => void) | undefined;
    let slowAttachmentId: unknown;
    vi.mocked(clients.turnClient.putAttachment).mockImplementation((input) => {
      if (input.displayName === "fast-fail.png") {
        return Promise.reject(new Error("Upload rejected"));
      }
      slowAttachmentId = input.attachmentId;
      return new Promise((resolve) => {
        resolveSlowUpload = () =>
          resolve(
            decodeFolderAttachmentReference({
              attachmentId: input.attachmentId,
              displayName: input.displayName,
              mediaType: input.mediaType,
              byteLength: input.bytes.byteLength,
              digest: "a".repeat(64),
            }),
          );
      });
    });
    const user = userEvent.setup();
    render(
      <FolderWorkspace
        initialThread={folderThread()}
        {...clients}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    const composer = await screen.findByLabelText("Message");
    await user.type(composer, "Attach both");
    fireEvent.paste(composer, {
      clipboardData: {
        files: [
          new File(["bad"], "fast-fail.png", { type: "image/png" }),
          new File(["good"], "slow-ok.png", { type: "image/png" }),
        ],
        items: [],
      },
    });
    await screen.findByAltText("fast-fail.png");
    await screen.findByAltText("slow-ok.png");
    await user.click(screen.getByRole("button", { name: "Send follow-up" }));

    await waitFor(() => expect(clients.turnClient.putAttachment).toHaveBeenCalledTimes(2));
    // Cleanup must wait until the slower sibling upload settles so it is also discarded.
    expect(clients.turnClient.discardAttachment).not.toHaveBeenCalled();
    resolveSlowUpload?.();
    await waitFor(() => expect(clients.turnClient.discardAttachment).toHaveBeenCalledOnce());
    expect(clients.turnClient.discardAttachment).toHaveBeenCalledWith(threadId, slowAttachmentId);
    expect(clients.turnClient.startFirstTurn).not.toHaveBeenCalled();
  });

  it("queues on an idle held queue or automatic compaction without running-turn timing, and holds manual compaction", async () => {
    writeTurnSendPreference("queue");
    try {
      const heldHost = queueTestHost();
      heldHost.publish(
        decodeThreadMessageQueueSnapshot({
          scope: { mode: "work", threadId },
          version: 1,
          paused: false,
          holdReason: "failed",
          items: [],
        }),
      );
      const user = userEvent.setup();
      const heldView = render(
        <FolderWorkspace
          initialThread={folderThread()}
          messageQueueClient={heldHost}
          {...queuedFolderThreadClients("completed")}
          threadId={threadId}
          title="Draft brief"
        />,
      );
      const heldComposer = await screen.findByLabelText("Message");
      await user.clear(heldComposer);
      await user.type(heldComposer, "After hold");
      await user.click(await screen.findByRole("button", { name: "Queue message" }));
      await waitFor(() => expect(heldHost.execute).toHaveBeenCalledOnce());
      expect(heldHost.execute.mock.calls[0]?.[0]).toMatchObject({ kind: "enqueue" });
      expect(heldHost.execute.mock.calls[0]?.[0]).not.toHaveProperty("timing");
      heldView.unmount();

      const autoHost = queueTestHost();
      const autoView = render(
        <CompactingThread cause={{ kind: "window-fill", filledPercent: 85, thresholdPercent: 80 }}>
          <FolderWorkspace
            initialThread={folderThread()}
            messageQueueClient={autoHost}
            {...queuedFolderThreadClients("completed")}
            threadId={threadId}
            title="Draft brief"
          />
        </CompactingThread>,
      );
      const autoComposer = await screen.findByLabelText("Message");
      await user.clear(autoComposer);
      await user.type(autoComposer, "After auto compact");
      await user.click(await screen.findByRole("button", { name: "Queue message" }));
      await waitFor(() => expect(autoHost.execute).toHaveBeenCalledOnce());
      expect(autoHost.execute.mock.calls[0]?.[0]).toMatchObject({ kind: "enqueue" });
      expect(autoHost.execute.mock.calls[0]?.[0]).not.toHaveProperty("timing");
      autoView.unmount();

      const manualClients = queuedFolderThreadClients("completed");
      const manualHost = queueTestHost();
      render(
        <CompactingThread>
          <FolderWorkspace
            initialThread={folderThread()}
            messageQueueClient={manualHost}
            {...manualClients}
            threadId={threadId}
            title="Draft brief"
          />
        </CompactingThread>,
      );
      const manualComposer = await screen.findByLabelText("Message");
      await user.clear(manualComposer);
      await user.type(manualComposer, "Blocked during manual compact");
      expect(screen.getByRole("button", { name: "Send follow-up" })).toBeDisabled();
      expect(manualHost.execute).not.toHaveBeenCalled();
      expect(manualClients.turnClient.startFirstTurn).not.toHaveBeenCalled();
    } finally {
      writeTurnSendPreference("steer");
    }
  });

  it("sends the first queued message now via shortcut on a running folder composer", async () => {
    writeTurnSendPreference("queue");
    try {
      const host = queueTestHost();
      const user = userEvent.setup();
      render(
        <FolderWorkspace
          initialThread={folderThread()}
          messageQueueClient={host}
          {...queuedFolderThreadClients()}
          threadId={threadId}
          title="Draft brief"
        />,
      );
      const composer = await screen.findByLabelText("Message");
      await user.clear(composer);
      await user.type(composer, "Wait for next");
      await user.click(await screen.findByRole("button", { name: "Queue for the next turn" }));
      await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
      const queuedId = host.snapshot({
        mode: "work",
        threadId: decodeMentionableThreadId(threadId),
      }).items[0]?.messageId;
      await screen.findByText("1 message in queue");

      await user.type(composer, "Keep typing");
      await user.keyboard("{Meta>}{Shift>}{Enter}{/Shift}{/Meta}");
      await waitFor(() => expect(host.execute).toHaveBeenCalledTimes(2));
      expect(host.execute.mock.calls[1]?.[0]).toMatchObject({
        kind: "send-now",
        messageId: queuedId,
      });
      expect(composer).toHaveValue("Keep typing");
    } finally {
      writeTurnSendPreference("steer");
    }
  });

  it.each(["thread", "host"] as const)(
    "preserves the newly active draft when a late folder queue acceptance resolves after switching %s",
    async (switchKind) => {
      const host = queueTestHost();
      const response = Promise.withResolvers<ThreadMessageQueueResult>();
      host.execute.mockImplementationOnce(() => response.promise);
      const clients = queuedFolderThreadClients();
      const otherThreadId = decodeThreadId("10000000-0000-4000-8000-000000000099");
      const user = userEvent.setup();
      const { rerender } = render(
        <FolderWorkspace
          hostId={decodeHostId("local")}
          initialThread={folderThread()}
          messageQueueClient={host}
          {...clients}
          threadId={threadId}
          title="Draft brief"
        />,
      );
      const composer = await screen.findByLabelText("Message");
      await user.clear(composer);
      await user.type(composer, "First draft");
      await user.click(screen.getByRole("button", { name: "Send into the running turn" }));
      await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
      const command = host.execute.mock.calls[0]?.[0];
      if (command === undefined) throw new Error("Expected enqueue");

      const nextThreadId = switchKind === "thread" ? otherThreadId : threadId;
      rerender(
        <FolderWorkspace
          hostId={decodeHostId(switchKind === "host" ? "remote-mac" : "local")}
          initialThread={folderThread({ id: nextThreadId })}
          messageQueueClient={host}
          {...clients}
          threadId={nextThreadId}
          title="Other brief"
        />,
      );
      const nextComposer = await screen.findByLabelText("Message");
      await user.clear(nextComposer);
      await user.type(nextComposer, "Keep destination draft");

      await act(async () => {
        response.resolve(host.apply(command));
      });
      expect(nextComposer).toHaveValue("Keep destination draft");
    },
  );

  it("recovers a refused folder receipt after remount and discards only its original attachments once", async () => {
    const host = queueTestHost();
    host.execute.mockRejectedValueOnce(new Error("offline"));
    const clients = queuedFolderThreadClients();
    const user = userEvent.setup();
    const first = render(
      <FolderWorkspace
        initialThread={folderThread()}
        messageQueueClient={host}
        {...clients}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    const composer = await screen.findByLabelText("Message");
    await user.clear(composer);
    await user.type(composer, "Retry folder");
    fireEvent.paste(composer, {
      clipboardData: {
        files: [new File(["image"], "original.png", { type: "image/png" })],
        items: [],
      },
    });
    await screen.findByAltText("original.png");
    await user.click(screen.getByRole("button", { name: "Send into the running turn" }));
    await screen.findByText(/This computer has not confirmed/, { selector: "[role=status]" });
    const command = host.execute.mock.calls[0]?.[0];
    if (command?.kind !== "enqueue") throw new Error("Expected enqueue");
    first.unmount();

    host.execute.mockImplementationOnce(async (retried) => ({
      status: "refused",
      requestId: retried.requestId,
      reason: "queue-full",
    }));
    render(
      <FolderWorkspace
        initialThread={folderThread()}
        messageQueueClient={host}
        {...clients}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Check queue" }));
    await waitFor(() => expect(clients.turnClient.discardAttachment).toHaveBeenCalledOnce());
    expect(clients.turnClient.discardAttachment).toHaveBeenCalledWith(
      threadId,
      command.payload.attachmentIds?.[0],
    );
  });

  it("keeps the draft recoverable and leaves pending approvals untouched when an older host lacks the queue route", async () => {
    const clients = queuedFolderThreadClients();
    const requestClient = {
      list: vi.fn(async () => ({
        requests: [
          {
            requestId: "a3333333-3333-4333-8333-333333333333",
            projectId: "20000000-0000-4000-8000-000000000101",
            threadId,
            providerInstanceId: providerId,
            providerSessionId: "55555555-5555-4555-8555-555555555555",
            providerRequestId: "provider-a333",
            status: "pending",
            requestedAt: "2026-12-07T10:00:00.000Z",
            detail: {
              kind: "approval",
              action: "write-file",
              description: "Save brief.md.",
            },
            version: 1,
          },
        ],
      })),
      execute: vi.fn(async () => ({ kind: "work-request-resolved" })),
    };
    const olderHost = {
      read: vi.fn(async () => {
        throw new Error("404");
      }),
      execute: vi.fn(),
    };
    const user = userEvent.setup();
    render(
      <FolderWorkspace
        initialThread={folderThread()}
        messageQueueClient={olderHost}
        requestClient={requestClient as never}
        {...clients}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    const composer = await screen.findByLabelText("Message");
    await screen.findByText(/Save brief\.md\./);
    await user.clear(composer);
    await user.type(composer, "Do not fall back");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Send into the running turn" })).toBeDisabled();
    expect(composer).toHaveValue("Do not fall back");
    expect(clients.turnClient.startFirstTurn).not.toHaveBeenCalled();
    expect(olderHost.execute).not.toHaveBeenCalled();
    expect(requestClient.execute).not.toHaveBeenCalled();
  });
});

describe("FolderWorkspace", () => {
  it("keeps the folder transcript available to a watching device without a composer", async () => {
    const thread = folderThread();
    render(
      <FolderWorkspace
        initialThread={thread}
        projects={[]}
        readOnly
        threadClient={{
          searchTranscript: vi.fn(),
          bootstrap: vi.fn(),
          navigation: vi.fn(),
          execute: vi.fn(),
          queryBoard: vi.fn(),
        }}
        threadId={thread.id}
        title={thread.title}
      />,
    );

    expect(await screen.findByRole("log", { name: "Thread transcript" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("opens a folder thread that the list leaves out, such as an archived one, by reading it by id", async () => {
    const { threadClient, turnClient } = queuedFolderThreadClients("completed");
    vi.mocked(threadClient.bootstrap).mockResolvedValue({ threads: [], runtime: [] });
    threadClient.thread = vi.fn(async () => folderThread({ lifecycle: "archived" }));
    render(
      <FolderWorkspace
        threadClient={threadClient}
        turnClient={turnClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    expect(await screen.findByRole("log", { name: "Thread transcript" })).toBeInTheDocument();
    expect(screen.queryByText("This thread is no longer available.")).not.toBeInTheDocument();
    expect(threadClient.thread).toHaveBeenCalledWith(String(threadId), expect.anything());
    expect(threadClient.bootstrap).not.toHaveBeenCalled();
  });

  describe("a thread whose endpoint waits for Octant Harness", () => {
    const off =
      "Octant Harness is off. Turn it on in Settings › Octant Harness, or choose another model.";
    const renderThread = (
      input: {
        readonly thread?: Record<string, unknown>;
        readonly computer?: string;
        readonly savesArtifacts?: true;
      } = {},
      options: Parameters<typeof render>[1] = {},
    ) => {
      const startFirstTurn = vi.fn(async () => ({ kind: "accepted", turn: folderTurn() }));
      const view = render(
        <OctantHarnessOffContext
          value={{ accounts: new Set([providerId]), computer: input.computer }}
        >
          <FolderWorkspace
            changeRevision={0}
            hostId={"local" as never}
            initialThread={folderThread(input.thread)}
            providerGroups={[alternateProviderGroup()]}
            threadClient={{ execute: vi.fn() } as unknown as FolderThreadClient}
            threadId={threadId}
            title="Draft brief"
            {...(input.savesArtifacts === true
              ? { mutationClient: { mutate: vi.fn() } as never }
              : {
                  turnClient: {
                    transcript: vi.fn(async () => ({ threadId, turns: [], liveCursor: 0 })),
                    subscribe: vi.fn(async function* () {}),
                    startFirstTurn,
                  } as never,
                })}
          />
        </OctantHarnessOffContext>,
        options,
      );
      return { ...view, startFirstTurn };
    };

    it("says so over the message box and holds Send until it has another model", async () => {
      const user = userEvent.setup();
      const held = renderThread();
      await user.type(await screen.findByLabelText("Message"), "Quick turn");
      expect(noticePill()).toHaveTextContent(off);
      expect(screen.getByRole("button", { name: "Send follow-up" })).toBeDisabled();
      await user.keyboard("{Enter}");
      expect(held.startFirstTurn).not.toHaveBeenCalled();
      expect(screen.getByLabelText("Message")).toHaveValue("Quick turn");
      held.unmount();

      const moved = renderThread({
        thread: { providerInstanceId: alternateProviderId, modelId: alternateModelId },
      });
      const message = await screen.findByLabelText("Message");
      await user.clear(message);
      await user.type(message, "Quick turn");
      expect(screen.queryByText(off)).not.toBeInTheDocument();
      await user.keyboard("{Enter}");
      await waitFor(() => expect(moved.startFirstTurn).toHaveBeenCalledOnce());
    });

    it("names the paired computer whose switch it is", async () => {
      renderThread({ computer: "Studio" });
      await screen.findByLabelText("Message");
      expect(noticePill()).toHaveTextContent(
        "Octant Harness is off on Studio. Turn it on there in Settings › Octant Harness, or choose another model.",
      );
    });

    it("says nothing of it where no model is asked: an archived thread, one marked Done, one that only saves artifacts", async () => {
      for (const input of [
        { thread: { lifecycle: "archived" } },
        { thread: { completionConfirmed: true } },
        { savesArtifacts: true },
      ] as const) {
        const call = callableThread(THREAD_ROUTE.folder, String(threadId));
        const { unmount } = renderThread(input, { wrapper: call.Window });
        await screen.findByRole("textbox", { name: "Message" });
        expect(screen.queryByText(/Octant Harness is off/)).not.toBeInTheDocument();
        expect(call.target().heldReason).toBeUndefined();
        unmount();
      }
    });

    it("takes no spoken message either, and tells a call why, until it has another model", async () => {
      const call = callableThread(THREAD_ROUTE.folder, String(threadId));
      const held = renderThread({}, { wrapper: call.Window });
      await screen.findByLabelText("Message");
      expect(call.target()).toMatchObject({ canSubmit: false, heldReason: off });
      expect(await call.target().submitUtterance("spoken-1", "Quick turn")).toEqual({
        ok: false,
        message: off,
      });
      expect(held.startFirstTurn).not.toHaveBeenCalled();
      held.unmount();

      const moved = renderThread(
        { thread: { providerInstanceId: alternateProviderId, modelId: alternateModelId } },
        { wrapper: call.Window },
      );
      await screen.findByLabelText("Message");
      await waitFor(() => expect(call.target().canSubmit).toBe(true));
      const sent = await act(() => call.target().submitUtterance("spoken-2", "Quick turn"));
      expect(moved.startFirstTurn).toHaveBeenCalledOnce();
      // Under the id its turn names, so the call knows which answer is its own.
      expect(sent).toEqual({ ok: true, messageId: folderTurn().requestId });
    });

    it("still takes a request to move the thread, which goes to no model", async () => {
      const move = movePromptFixture(threadId);
      const user = userEvent.setup();
      const { startFirstTurn } = renderThread({}, { wrapper: move.Scope });
      await user.click(await screen.findByLabelText("Message"));
      await user.paste('Please move this thread to @"Office Mac" and continue');
      expect(screen.queryByText(off)).not.toBeInTheDocument();
      await user.keyboard("{Enter}");
      expect(move.open).toHaveBeenCalledOnce();
      expect(startFirstTurn).not.toHaveBeenCalled();
    });
  });

  it("holds an archived task's sending under a pill whose Restore names the task and its Done mark", async () => {
    const user = userEvent.setup();
    const { threadClient, turnClient } = queuedFolderThreadClients("completed");
    vi.mocked(threadClient.bootstrap).mockResolvedValue({ threads: [], runtime: [] });
    threadClient.thread = vi.fn(async () =>
      folderThread({ lifecycle: "archived", completionConfirmed: true }),
    );
    const restore = vi.fn(async () => true);
    render(
      <ArchivedThreadRestoreContext.Provider value={restore}>
        <FolderWorkspace
          providerGroups={[providerGroup()]}
          threadClient={threadClient}
          turnClient={turnClient}
          threadId={threadId}
          title="Draft brief"
        />
      </ArchivedThreadRestoreContext.Provider>,
    );

    expect(await screen.findByText("This thread is archived.")).toBeVisible();
    const pill = noticePill();
    expect(pill).toHaveTextContent("This thread is archived.");
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveAttribute(
      "placeholder",
      "Restore this thread to send a message.",
    );
    // Its Done line waits for Restore, which clears the mark.
    expect(screen.queryByText("This thread is marked Done.")).not.toBeInTheDocument();
    await user.click(within(pill).getByRole("button", { name: "Restore" }));
    expect(restore).toHaveBeenCalledWith({
      mode: "work",
      threadId: String(threadId),
      title: "Draft brief",
      workDone: true,
    });
  });

  it("shows a sent message's files as chips: its picture opens in the viewer, and a text file opens as text", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:work-picture");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const { threadClient, turnClient } = queuedFolderThreadClients("completed");
    const sent = folderTurn({
      attachments: [
        {
          attachmentId: "cccccccc-cccc-4ccc-8ccc-cccccccccc01",
          displayName: "shot.png",
          mediaType: "image/png",
          byteLength: 4,
          digest: "e".repeat(64),
        },
        {
          attachmentId: "cccccccc-cccc-4ccc-8ccc-cccccccccc02",
          displayName: "notes.txt",
          mediaType: "text/plain",
          byteLength: 4,
          digest: "f".repeat(64),
        },
      ],
    });
    vi.mocked(turnClient.transcript).mockResolvedValue(
      decodeFolderThreadTranscript({ threadId, turns: [sent] }),
    );
    vi.mocked(turnClient.transcriptWindow).mockResolvedValue(
      decodeFolderThreadTranscriptWindow({
        version: 1,
        threadId,
        turns: [sent],
        liveCursor: 0,
        hasEarlier: false,
        hasLater: false,
      }),
    );
    render(
      <FolderWorkspace
        initialThread={folderThread()}
        threadClient={threadClient}
        turnClient={turnClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    const picture = await screen.findByRole("button", { name: "Open shot.png" });
    await waitFor(() =>
      expect(picture.querySelector("img")).toHaveAttribute("src", "blob:work-picture"),
    );
    // The chip is drawn from the host's small picture; the large one is read
    // only when the chip opens.
    const shot = expect.objectContaining({ displayName: "shot.png" });
    expect(turnClient.attachmentPicture).toHaveBeenCalledExactlyOnceWith(threadId, shot, "small");
    await user.click(picture);
    expect(await screen.findByRole("dialog", { name: "Preview shot.png" })).toBeVisible();
    expect(turnClient.attachmentPicture).toHaveBeenLastCalledWith(threadId, shot, "large");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // A text file is read as data through the thread's own check and shown
    // as text in the read-only preview.
    await user.click(screen.getByRole("button", { name: "Open notes.txt" }));
    const notes = await screen.findByRole("dialog", { name: "notes.txt" }, { timeout: 10_000 });
    expect(await within(notes).findByText("Draft notes")).toBeVisible();
    expect(turnClient.attachmentFile).toHaveBeenCalledExactlyOnceWith(
      threadId,
      expect.objectContaining({ displayName: "notes.txt" }),
    );
    expect(within(notes).queryByRole("button", { name: "Download" })).toBeNull();
    vi.restoreAllMocks();
  });

  it("shows the thread's guardrail level in its info panel", async () => {
    const thread = folderThread();
    render(
      <FolderWorkspace
        initialThread={thread}
        projects={[]}
        threadClient={{
          searchTranscript: vi.fn(),
          bootstrap: vi.fn(),
          navigation: vi.fn(),
          execute: vi.fn(),
          queryBoard: vi.fn(),
        }}
        threadId={thread.id}
        title={thread.title}
      />,
    );
    const level = await screen.findByText("Ask first", { selector: ".guardrail-level__mode" });
    expect(level).not.toBeVisible();

    // The panel is an item of the + menu; the row holds no button for it.
    expect(screen.queryByRole("button", { name: /^Thread info/, hidden: true })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Add attachment/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Thread info" }));

    expect(screen.getByRole("region", { name: "Thread info" })).toContainElement(level);
    expect(level).toBeVisible();
  });

  it("leaves a local thread's folder to its header and Environment, and says so in the pill when it is gone", async () => {
    const reports = { id: `folder_${"a".repeat(64)}`, label: "Reports", kind: "extra" };
    const research = {
      id: `folder_${"b".repeat(64)}`,
      label: "Research",
      kind: "main",
    };
    const thread = folderThread({ workingFolderId: reports.id, workingDirectory: "." });
    const project = (kept: boolean) =>
      decodeProjectSummary({
        id: thread.projectId,
        type: "work",
        name: "Research",
        lifecycle: "active",
        pinned: false,
        rank: "0/1",
        version: 1,
        createdAt: thread.createdAt,
        updatedAt: thread.updatedAt,
        binding: { canonicalRoot: "/Users/example/Research" },
        bindingRevisionId: thread.bindingRevisionId,
        workingFolders: kept ? [research, reports] : [research],
      });
    const pane = (kept: boolean) => (
      <FolderWorkspace
        initialThread={thread}
        projects={[project(kept)]}
        threadClient={{
          searchTranscript: vi.fn(),
          bootstrap: vi.fn(),
          navigation: vi.fn(),
          execute: vi.fn(),
          queryBoard: vi.fn(),
        }}
        threadId={thread.id}
        title={thread.title}
      />
    );
    const { rerender } = render(pane(true));
    await screen.findByRole("button", { name: "Provider and model" });
    const row = screen.getByRole("group", { name: "How the thread runs" });
    expect(row).not.toHaveTextContent(/Research|Reports/);
    expect(screen.queryByText(/working folder is unavailable/)).toBeNull();

    rerender(pane(false));
    const said = await screen.findByText(/working folder is unavailable/);
    expect(said.closest(".thread-pill")).toHaveAttribute("data-tone", "warning");
  });

  it("names the server and folder a thread works in on a paired device, which has no Environment", async () => {
    const thread = folderThread({ workingDirectory: "." });
    const workspace = (device: { readonly pairedDevice?: true }) => (
      <ServerCodeProjectsContext.Provider
        value={{
          projects: [],
          folderProjects: [
            {
              projectId: thread.projectId,
              name: "Notes",
              location: "devbox:/home/build/notes",
              bindingRevisionId: thread.bindingRevisionId as never,
            },
          ],
          refresh: () => undefined,
        }}
      >
        <FolderWorkspace
          {...device}
          initialThread={thread}
          providerGroups={[providerGroup()]}
          threadClient={{
            searchTranscript: vi.fn(),
            bootstrap: vi.fn(),
            navigation: vi.fn(),
            execute: vi.fn(),
            queryBoard: vi.fn(),
          }}
          threadId={thread.id}
          title={thread.title}
        />
      </ServerCodeProjectsContext.Provider>
    );
    const { rerender } = render(workspace({ pairedDevice: true }));
    const strip = await screen.findByRole("group", { name: "How the thread runs" });
    expect(
      within(strip).getByRole("img", { name: "On a server: devbox:/home/build/notes" }),
    ).toHaveTextContent("devbox:/home/build/notes");
    expect(within(strip).queryByRole("button", { name: /Folder|devbox/ })).toBeNull();

    // Beside Environment, which names both, the box says neither.
    rerender(workspace({}));
    expect(screen.queryByRole("img", { name: /^On a server/ })).toBeNull();
  });

  it("keeps a Browser approval visible and explains a failed decision", async () => {
    const user = userEvent.setup();
    const approval = {
      approvalId: "90000000-0000-4000-8000-000000000001",
      threadId: String(threadId),
      mode: "work",
      origin: "https://example.com",
      requestedAt: "2026-09-09T10:00:00.000Z",
    };
    const browserAutomationClient = {
      listApprovals: vi.fn(async () => [approval]),
      decideApproval: vi.fn(async () => {
        throw new Error("offline");
      }),
    };
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    render(
      <FolderWorkspace
        browserAutomationClient={browserAutomationClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    const row = await screen.findByRole("group", { name: "Browser origin approval" });
    await user.click(within(row).getByRole("button", { name: "Approve once" }));
    expect(await within(row).findByRole("alert")).toHaveTextContent(
      "Could not send the browser approval. Keep this open and try again.",
    );
    expect(screen.getByRole("group", { name: "Browser origin approval" })).toBeInTheDocument();
  });

  it("asks the person to sign in themselves and continues the agent on Continue", async () => {
    const user = userEvent.setup();
    const approval = {
      approvalId: "90000000-0000-4000-8000-000000000008",
      threadId: String(threadId),
      mode: "work",
      origin: "https://example.com",
      signIn: { reason: "The dashboard needs your account." },
      requestedAt: "2026-09-09T10:00:00.000Z",
    };
    const browserAutomationClient = {
      listApprovals: vi.fn(async () => [approval]),
      decideApproval: vi.fn(async () => undefined),
    };
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    render(
      <FolderWorkspace
        browserAutomationClient={browserAutomationClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    const row = await screen.findByRole("group", { name: "Browser sign-in" });
    expect(within(row).getByText("Sign-in")).toBeVisible();
    expect(row).toHaveTextContent("The agent asks you to sign in on https://example.com");
    expect(row).toHaveTextContent("The dashboard needs your account.");
    expect(within(row).queryByRole("button", { name: "Always allow" })).toBeNull();
    expect(
      within(row)
        .getAllByRole("button")
        .map((button) => button.getAttribute("data-ask-answer")),
    ).toEqual([null, "way-out", "proceed"]);
    await user.click(within(row).getByRole("button", { name: "Continue" }));
    expect(browserAutomationClient.decideApproval).toHaveBeenCalledWith(
      expect.objectContaining({ approvalId: approval.approvalId, decision: "approved" }),
    );
  });

  it("asks once, naming each file, before the agent uploads files to a page", async () => {
    const user = userEvent.setup();
    const approval = {
      approvalId: "90000000-0000-4000-8000-000000000007",
      threadId: String(threadId),
      mode: "work",
      origin: "https://example.com",
      upload: { files: [{ name: "report.pdf", sizeBytes: 12_288 }] },
      requestedAt: "2026-09-09T10:00:00.000Z",
    };
    const browserAutomationClient = {
      listApprovals: vi.fn(async () => [approval]),
      decideApproval: vi.fn(async () => undefined),
    };
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    render(
      <FolderWorkspace
        browserAutomationClient={browserAutomationClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    const row = await screen.findByRole("group", { name: "Browser upload approval" });
    expect(row).toHaveTextContent(
      "Let the agent upload report.pdf (12 KB) to https://example.com?",
    );
    expect(
      within(row).queryByRole("button", { name: "Allow all sites in this profile" }),
    ).toBeNull();
    await user.click(within(row).getByRole("button", { name: "Upload once" }));
    expect(browserAutomationClient.decideApproval).toHaveBeenCalledWith({
      approvalId: approval.approvalId,
      decision: "approved",
    });
  });

  it.each([
    ["upload", { upload: { files: [{ name: "report.pdf", sizeBytes: 12_288 }] } }],
    [
      "download",
      { download: { name: "report.pdf", sizeBytes: 1_258_291, mediaType: "application/pdf" } },
    ],
  ])(
    "offers Always allow on a Browser %s approval and sends that answer to the host",
    async (kind, ask) => {
      const user = userEvent.setup();
      const approval = {
        approvalId: "90000000-0000-4000-8000-000000000017",
        threadId: String(threadId),
        mode: "work",
        origin: "https://example.com",
        ...ask,
        requestedAt: "2026-09-09T10:00:00.000Z",
      };
      const browserAutomationClient = {
        listApprovals: vi.fn(async () => [approval]),
        decideApproval: vi.fn(async () => undefined),
      };
      const threadClient = {
        bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
        execute: vi.fn(),
      } as unknown as FolderThreadClient;
      render(
        <FolderWorkspace
          browserAutomationClient={browserAutomationClient as never}
          threadClient={threadClient}
          threadId={threadId}
          title="Draft brief"
        />,
      );

      const row = await screen.findByRole("group", { name: `Browser ${kind} approval` });
      await user.click(within(row).getByRole("button", { name: "Always allow" }));
      expect(browserAutomationClient.decideApproval).toHaveBeenCalledWith({
        approvalId: approval.approvalId,
        decision: "approved",
        remember: true,
      });
    },
  );

  it("asks, naming the file, its size, its type and the site, before the agent saves a download", async () => {
    const user = userEvent.setup();
    const approval = {
      approvalId: "90000000-0000-4000-8000-000000000008",
      threadId: String(threadId),
      mode: "work",
      origin: "https://example.com",
      download: {
        name: "report.pdf",
        sizeBytes: 1_258_291,
        mediaType: "application/pdf",
        source: {
          kind: "https-origin-chain",
          origins: ["https://example.com", "https://files.example.com"],
        },
      },
      requestedAt: "2026-09-09T10:00:00.000Z",
    };
    const browserAutomationClient = {
      listApprovals: vi.fn(async () => [approval]),
      decideApproval: vi.fn(async () => undefined),
    };
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    render(
      <FolderWorkspace
        browserAutomationClient={browserAutomationClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    const row = await screen.findByRole("group", { name: "Browser download approval" });
    expect(row).toHaveTextContent(
      "Let the agent save report.pdf (1.2 MB, PDF) into this thread's workspace? Page: https://example.com. Download source: https://example.com → https://files.example.com.",
    );
    expect(
      within(row).queryByRole("button", { name: "Allow all sites in this profile" }),
    ).toBeNull();
    await user.click(within(row).getByRole("button", { name: "Save once" }));
    expect(browserAutomationClient.decideApproval).toHaveBeenCalledWith(
      expect.objectContaining({ approvalId: approval.approvalId, decision: "approved" }),
    );
    expect(browserAutomationClient.decideApproval).not.toHaveBeenCalledWith(
      expect.objectContaining({ remember: true }),
    );
  });

  it("asks before a selected MCP server's tool runs in this folder thread", async () => {
    const user = userEvent.setup();
    const approval = {
      approvalId: "90000000-0000-4000-8000-000000000002",
      threadId: String(threadId),
      extensionId: "90000000-0000-4000-8000-000000000006",
      packageId: "90000000-0000-4000-8000-000000000003",
      componentId: "notes-server",
      serverName: "notes",
      providerToolName: "plugin__notes__search",
      mcpToolName: "search",
      inputJson: '{"q":"plan"}',
      requestedAt: "2026-09-09T10:00:00.000Z",
      rememberable: false,
    };
    const otherThread = {
      ...approval,
      approvalId: "90000000-0000-4000-8000-000000000004",
      threadId: "10000000-0000-4000-8000-000000000999",
      mcpToolName: "elsewhere",
    };
    const extensionClient = {
      toolGrantsAvailable: true,
      snapshot: vi.fn(async () => ({ packages: [] })),
      listToolApprovals: vi.fn(async () => [otherThread, approval]),
      decideToolApproval: vi.fn(async () => undefined),
    };
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    render(
      <FolderWorkspace
        extensionClient={extensionClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    const row = await screen.findByRole("group", { name: "Extension tool approval" });
    expect(row).toHaveTextContent("Allow search from A plugin?");
    expect(row).toHaveTextContent("Server: notes");
    expect(row).toHaveTextContent('{"q":"plan"}');
    await user.click(within(row).getByRole("button", { name: "Approve once" }));
    expect(extensionClient.decideToolApproval).toHaveBeenCalledWith({
      approvalId: approval.approvalId,
      decision: "approved",
    });
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: "Extension tool approval" })).toBeNull(),
    );
  });

  it("offers sign-in to a server this folder thread's next turn needs", async () => {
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
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    render(
      <FolderWorkspace
        extensionClient={extensionClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    const notice = await screen.findByRole(
      "status",
      { name: "Linear needs sign-in" },
      { timeout: 10_000 },
    );
    // Nothing waits on the sign-in, so it is a message of the composer's, not
    // one of the cards that ask.
    expect(noticePill()).toContainElement(notice);
    const messages = await openNotices(userEvent.setup());
    expect(await within(messages).findByRole("button", { name: "Sign in" })).toBeEnabled();
    expect(awaiting).toHaveBeenCalledWith(
      { mode: "work", threadId: String(threadId), selections: [], references: [] },
      expect.any(AbortSignal),
    );
  });

  it("keeps an MCP tool approval open and explains a failed decision", async () => {
    const user = userEvent.setup();
    const approval = {
      approvalId: "90000000-0000-4000-8000-000000000005",
      threadId: String(threadId),
      extensionId: "90000000-0000-4000-8000-000000000006",
      packageId: "90000000-0000-4000-8000-000000000003",
      componentId: "notes-server",
      serverName: "notes",
      providerToolName: "plugin__notes__search",
      mcpToolName: "search",
      inputJson: "{}",
      requestedAt: "2026-09-09T10:00:00.000Z",
      rememberable: false,
    };
    const extensionClient = {
      toolGrantsAvailable: true,
      snapshot: vi.fn(async () => ({ packages: [] })),
      listToolApprovals: vi.fn(async () => [approval]),
      decideToolApproval: vi.fn(async () => {
        throw new Error("offline");
      }),
    };
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    render(
      <FolderWorkspace
        extensionClient={extensionClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    const row = await screen.findByRole("group", { name: "Extension tool approval" });
    await user.click(within(row).getByRole("button", { name: "Deny" }));
    expect(await within(row).findByRole("alert")).toHaveTextContent(
      "The approval could not be sent. Keep this request open and retry.",
    );
    expect(screen.getByRole("group", { name: "Extension tool approval" })).toBeInTheDocument();
  });

  it("saves reasoning for the current Work model and restores its default", async () => {
    const user = userEvent.setup();
    const execute = vi.fn<FolderThreadClient["execute"]>(async (command) => ({
      kind: "thread-updated",
      thread: folderThread({
        modelOptionValues: "modelOptionValues" in command ? command.modelOptionValues : {},
        version: 2,
      }),
    }));
    const group = providerGroup();
    render(
      <FolderWorkspace
        providerGroups={[
          {
            ...group,
            sections: group.sections.map((section) => ({
              ...section,
              models: section.models.map((entry) => ({
                ...entry,
                model: {
                  ...entry.model,
                  options: [
                    {
                      kind: "selection",
                      id: "effort",
                      displayName: "Effort",
                      values: ["low", "high"],
                    },
                  ],
                },
              })),
            })),
          },
        ]}
        threadClient={{
          searchTranscript: vi.fn(),
          bootstrap: vi.fn(async () => ({ threads: [folderThread()], runtime: [] })),
          navigation: vi.fn(),
          queryBoard: vi.fn(),
          execute,
        }}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    await screen.findByRole("button", { name: "Provider and model" });
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const effort = await screen.findByRole("group", { name: "Effort" });
    const high = within(effort).getByRole("button", { name: "High" });
    await user.click(high);
    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.folder.changeProvider,
          providerInstanceId: providerId,
          modelId,
          modelOptionValues: { effort: "high" },
        }),
      ),
    );
    expect(high).toHaveAttribute("aria-pressed", "true");
    // Default asks for no level, so the saved value is cleared.
    await user.click(within(effort).getByRole("button", { name: "Default" }));
    await waitFor(() =>
      expect(execute).toHaveBeenLastCalledWith(expect.objectContaining({ modelOptionValues: {} })),
    );
  });

  it("changes provider and model through the authoritative Work command", async () => {
    const user = userEvent.setup();
    const execute = vi.fn(async () => ({
      kind: "thread-updated" as const,
      thread: folderThread({
        providerInstanceId: alternateProviderId,
        modelId: alternateModelId,
      }),
    }));
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute,
    } as unknown as FolderThreadClient;

    render(
      <FolderWorkspace
        providerGroups={[providerGroup(), alternateProviderGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    await screen.findByRole("button", { name: "Provider and model" });
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    await user.click(screen.getByRole("option", { name: "Remote Provider" }));
    await user.click(screen.getByRole("option", { name: "Model Two" }));

    expect(execute).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.folder.changeProvider,
      threadId,
      expectedVersion: 1,
      providerInstanceId: alternateProviderId,
      modelId: alternateModelId,
    });
  });

  it("notifies the sidebar after an authoritative folder thread update", async () => {
    const user = userEvent.setup();
    const updated = folderThread({
      providerInstanceId: alternateProviderId,
      modelId: alternateModelId,
      updatedAt: "2026-08-01T20:01:00.000Z",
      version: 2,
    });
    const onThreadUpdated = vi.fn();
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(async () => ({
        kind: "thread-updated" as const,
        thread: updated,
      })),
    } as unknown as FolderThreadClient;

    render(
      <FolderWorkspace
        onThreadUpdated={onThreadUpdated}
        providerGroups={[providerGroup(), alternateProviderGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    await screen.findByRole("button", { name: "Provider and model" });
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    await user.click(screen.getByRole("option", { name: "Remote Provider" }));
    await user.click(screen.getByRole("option", { name: "Model Two" }));
    expect(onThreadUpdated).toHaveBeenCalledWith(updated);
  });

  it("keeps Work actions out of a separate row above the conversation", async () => {
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    render(
      <FolderWorkspace
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    await screen.findByRole("button", { name: "Provider and model" });
    expect(screen.queryByRole("toolbar", { name: "Work tools" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Mark this task complete" }),
    ).not.toBeInTheDocument();
    expect(
      screen
        .getByRole("button", { name: "Add attachment or thread action" })
        .closest(".composer-field"),
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Task actions" })).not.toBeInTheDocument();
  });

  it("says what a provider switch handed to the turn that started a new session", async () => {
    const handedOver = folderTurn({
      handoff: {
        reason: "provider-switch",
        previousProviderInstanceId: alternateProviderId,
        previousModelId: alternateModelId,
        messages: 4,
        omissions: {
          earlierMessages: 0,
          unfinishedReplies: 0,
          missingBodies: 0,
          oversizedBodies: 0,
          emptyBodies: 0,
          attachments: 1,
          truncatedMessages: 0,
          truncatedCharacters: 0,
          sourceTruncatedMessages: 0,
        },
        externalContentIngested: false,
        nativeSessionTransferred: false,
        hiddenReasoningTransferred: false,
      },
    });
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({ threadId, turns: [handedOver], liveCursor: 0 })),
    };

    render(
      <FolderWorkspace
        providerGroups={[providerGroup(), alternateProviderGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    const separator = await screen.findByRole("separator", { name: /context handoff/i });
    expect(separator).toHaveTextContent("Context handoff");
    expect(separator).toHaveTextContent("Model Two");
    expect(separator).toHaveTextContent("Model One");
    const note = await screen.findByRole("note");
    expect(note).toHaveTextContent(
      "Handed over 4 recent messages from Remote Provider — Model Two",
    );
    expect(note).toHaveTextContent("Left out: 1 attachment.");
    expect(note).toHaveTextContent("did not transfer");
    const transcript = screen.getByRole("region", { name: "Thread workspace" });
    expect(transcript.textContent).toMatch(
      /Context handoff[\s\S]*Model Two[\s\S]*Model One[\s\S]*Summarize the brief/,
    );
  });

  it("puts the workers each turn started after that turn, and those of no loaded turn together at the end", async () => {
    const said = (user: string, assistant: string) => ({
      prompt: user,
      transcript: [
        { role: "user", text: user },
        { role: "assistant", text: assistant },
      ],
    });
    const turnClient = {
      transcript: vi.fn(async () => ({
        threadId,
        turns: [
          folderTurn({
            ...said("Share out the research", "Two workers have it."),
            acceptedAt: "2026-08-01T20:00:00.000Z",
          }),
          folderTurn({
            ...said("And the brief", "One more is on it."),
            requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            turnId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
            acceptedAt: "2026-08-01T20:05:00.000Z",
          }),
        ],
        liveCursor: 0,
      })),
    };
    const worker = (title: string, createdAt?: string) => ({
      threadId: title,
      title,
      projectId: folderThread().projectId,
      state: "working" as const,
      modelLabel: "Model One",
      ...(createdAt === undefined ? {} : { createdAt }),
    });
    render(
      <FolderWorkspace
        coordinatorWorkerAsks={<p>Waiting requests</p>}
        coordinatorWorkers={{
          rows: [
            worker("Brief", "2026-08-01T20:05:20.000Z"),
            worker("Pricing", "2026-08-01T20:00:30.000Z"),
            worker("Interviews", "2026-08-01T20:00:20.000Z"),
            worker("Before the first turn", "2026-07-30T09:00:00.000Z"),
            worker("From an older host"),
            worker("Another from it"),
          ],
          onOpenWorker: vi.fn(),
        }}
        providerGroups={[providerGroup()]}
        threadClient={
          {
            bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
            execute: vi.fn(),
          } as unknown as FolderThreadClient
        }
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    const together = await screen.findByRole("button", { name: "2 workers, Working" });
    const inOrder = [
      screen.getByText("Two workers have it."),
      together,
      screen.getByText("And the brief"),
      screen.getByText("One more is on it."),
      screen.getByRole("button", { name: "Worker Brief, Working" }),
      screen.getByRole("button", { name: "3 workers, Working" }),
      screen.getByText("Waiting requests"),
    ];
    for (const [index, element] of inOrder.slice(1).entries()) {
      expect(
        inOrder[index]!.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).not.toBe(0);
    }
    await userEvent.click(together);
    expect(screen.getByRole("button", { name: "Worker Pricing, Working" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /From an older host/ })).toBeNull();
    // The pill above the composer counts every one of them.
    expect(screen.getByRole("button", { name: "6 workers working. Show them" })).toBeVisible();
  });

  it("keeps a previous turn's Canvas before the next turn's handoff and omits unloaded compactions before an opening handoff", async () => {
    const firstTurn = folderTurn({
      acceptedAt: "2026-08-01T20:00:00.000Z",
      updatedAt: "2026-08-01T20:01:00.000Z",
      handoff: {
        reason: "provider-switch",
        previousProviderInstanceId: alternateProviderId,
        previousModelId: alternateModelId,
        messages: 2,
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
        nativeSessionTransferred: false,
        hiddenReasoningTransferred: false,
      },
    });
    const secondTurn = folderTurn({
      requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      turnId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      prompt: "Continue on the remote provider",
      transcript: [
        { role: "user", text: "Continue on the remote provider" },
        { role: "assistant", text: "Remote reply." },
      ],
      acceptedAt: "2026-08-01T20:05:00.000Z",
      updatedAt: "2026-08-01T20:06:00.000Z",
      authority: {
        providerInstanceId: alternateProviderId,
        modelId: alternateModelId,
      },
    });
    const card = {
      schemaVersion: 1,
      kind: "canvas-reference-card",
      cardId: "20000000-0000-4000-8000-000000000011",
      canvasId: "20000000-0000-4000-8000-000000000012",
      versionId: "20000000-0000-4000-8000-000000000013",
      title: "Turn one artifact",
      scope: { hostId: "local", mode: "work", workspace: { kind: "work-root", projectId: null } },
      originThreadId: threadId,
      status: "ready",
      authority: {
        filesystem: false,
        shell: false,
        git: false,
        network: false,
        tools: true,
        subagents: false,
        executionPolicy: "plan",
        permissionPersistence: "current-session",
      },
      actorId: "99999999-9999-4999-8999-999999999999",
      providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      modelId: "octant-test-model",
      canvasCreatedAt: "2026-08-01T20:00:30.000Z",
      createdAt: "2026-08-01T20:00:30.000Z",
      actionCount: 0,
    } as unknown as CanvasThreadReferenceCard;
    const oldCompaction = {
      compactionId: "30000000-0000-4000-8000-000000000001",
      subject: { aggregateType: "thread.folder", aggregateId: String(threadId) },
      executor: {
        kind: "runtime" as const,
        driverKind: "codex" as const,
        providerInstanceId: contextFixture().modelLimits.providerInstanceId,
      },
      trigger: "requested" as const,
      tokensBefore: {
        kind: "known" as const,
        tokens: 52_000,
        accuracy: "provider-reported" as const,
      },
      tokensAfter: {
        kind: "known" as const,
        tokens: 10_800,
        accuracy: "provider-reported" as const,
      },
      tokensFreed: {
        kind: "measured" as const,
        tokens: 41_200,
        accuracy: "provider-reported" as const,
      },
      summary: { visibility: "runtime-only" as const },
      usage: { kind: "unreported" as const },
      completedAt: "2026-08-01T19:00:00.000Z",
    };
    const compactionState = compactionStateFixture(
      { aggregateType: "thread.folder", aggregateId: String(threadId) } as never,
      {
        completedCompactions: [oldCompaction as never],
      },
    );
    const readCompaction = vi.fn(async () => compactionState);
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({
        threadId,
        turns: [firstTurn, secondTurn],
        liveCursor: 0,
      })),
    };

    render(
      <ComposerContextMeterProvider
        compaction={{
          client: { readCompaction } as never,
          controller: {
            state: compactionState,
            starting: false,
            stateUnknown: false,
            compact: vi.fn(async () => undefined),
            compactFirst: vi.fn(async () => "started" as const),
          },
          names: { provider: () => undefined, model: () => undefined },
        }}
        status="not-planned"
        subjectKey={`thread.folder:${String(threadId)}`}
      >
        <ComposerContextMeterGate enabled>
          <FolderWorkspace
            canvasClient={
              {
                threadReferenceCards: vi.fn(async () => ({ cards: [card] })),
                get: vi.fn(async () => ({ kind: "unavailable" })),
              } as never
            }
            onOpenCanvas={vi.fn()}
            providerGroups={[providerGroup(), alternateProviderGroup()]}
            threadClient={threadClient}
            threadId={threadId}
            title="Draft brief"
            turnClient={turnClient as never}
          />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );

    await screen.findByText("Turn one artifact");
    await waitFor(() => expect(readCompaction).toHaveBeenCalled());
    expect(document.querySelector("[data-compaction-divider]")).toBeNull();
    const transcript = screen.getByRole("region", { name: "Thread workspace" });
    expect(transcript.textContent).toMatch(
      /Summarize the brief[\s\S]*Turn one artifact[\s\S]*Here is the confined summary\.[\s\S]*Context handoff[\s\S]*Model One[\s\S]*Model Two[\s\S]*Continue on the remote provider/,
    );
  });

  it("says once what Strict kept for a launch, and again only when what it kept changes", async () => {
    const kept = ["octant-sandbox", "protected-files", "forge-asks"] as const;
    const first = folderTurn({ strictKept: kept });
    const second = folderTurn({
      requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      turnId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      prompt: "Shorten it",
      transcript: [
        { role: "user", text: "Shorten it" },
        { role: "assistant", text: "Here is the short one." },
      ],
      strictKept: kept,
    });
    const third = folderTurn({
      requestId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      turnId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      prompt: "Now at Full access",
      transcript: [
        { role: "user", text: "Now at Full access" },
        { role: "assistant", text: "Done." },
      ],
      strictKept: ["protected-files", "forge-asks"],
    });
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({ threadId, turns: [first, second, third], liveCursor: 0 })),
    };

    render(
      <FolderWorkspace
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    await screen.findByText("Done.");
    const notes = screen
      .getAllByRole("note")
      .map((note) => note.textContent)
      .filter((text) => text?.startsWith("Strict kept:"));
    expect(notes).toEqual([
      "Strict kept: Octant's sandbox, protected files, asks before pushes and merges.",
      "Strict kept: protected files, asks before pushes and merges.",
    ]);
  });

  it("shows quiet loop and stall notice lines with a working Stop button while running, and omits Stop when stopped under Strict", async () => {
    const user = userEvent.setup();
    const stopped = folderTurn({
      status: "cancelled",
      loopNotice: {
        kind: "turn-loop-stopped",
        toolName: "Read",
        count: 6,
        occurredAt: "2026-11-19T12:00:00.000Z",
      },
    });
    const running = folderTurn({
      requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      turnId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      status: "running",
      prompt: "Keep checking",
      transcript: [
        { role: "user", text: "Keep checking" },
        { role: "assistant", text: "Checking…", status: "running" },
      ],
      loopNotice: {
        kind: "turn-loop-noticed",
        toolName: "octant_read",
        count: 6,
        occurredAt: "2026-11-19T12:05:00.000Z",
      },
      stallNotice: {
        kind: "turn-stall-noticed",
        idleMs: 30 * 60_000,
        occurredAt: "2026-11-19T12:35:00.000Z",
      },
    });
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const cancelFirstTurn = vi.fn(async () => ({
      kind: "turn-cancelled" as const,
      requestId: running.requestId,
      threadId,
      turnId: running.turnId,
      status: "cancelled" as const,
    }));
    const turnClient = {
      transcript: vi.fn(async () => ({ threadId, turns: [stopped, running], liveCursor: 0 })),
      cancelFirstTurn,
    };

    render(
      <FolderWorkspace
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    await screen.findByText("Repeated octant_read 6 times in a row with the same input.");
    expect(screen.getByText("No activity from the provider for 30 minutes.")).toBeInTheDocument();
    expect(
      screen.getByText("Stopped under Strict after Read ran 6 times in a row with the same input."),
    ).toBeInTheDocument();

    const stopButtons = screen.getAllByRole("button", { name: "Stop" });
    expect(stopButtons).toHaveLength(2);
    const firstStop = stopButtons[0];
    if (firstStop === undefined) throw new Error("Expected Stop button");
    await user.click(firstStop);
    expect(cancelFirstTurn).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.folder.cancelTurn,
      requestId: running.requestId,
      threadId,
      turnId: running.turnId,
    });
  });

  it("rewinds a folder thread to a message, conversation only, and returns that message to the composer", async () => {
    const user = userEvent.setup();
    const first = folderTurn();
    const second = folderTurn({
      requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      turnId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      prompt: "Shorten it",
      transcript: [
        { role: "user", text: "Shorten it" },
        { role: "assistant", text: "Here is the short one." },
      ],
    });
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const rewindThread = vi.fn(async () => ({
      kind: "thread-rewound" as const,
      threadId,
      fromRequestId: second.requestId,
      removedTurns: 1,
      prompt: "Shorten it",
    }));
    const transcript = vi
      .fn()
      .mockResolvedValueOnce({ threadId, turns: [first, second], liveCursor: 0 })
      .mockResolvedValue({ threadId, turns: [first], liveCursor: 0 });
    render(
      <FolderWorkspace
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={{ transcript, rewindThread } as never}
      />,
    );

    const message = (await screen.findByText("Shorten it")).closest("article")!;
    await user.click(within(message).getByRole("button", { name: "More actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rewind to here…" }));
    const dialog = await screen.findByRole("dialog", { name: "Rewind to here" });
    // Work keeps no copies of files, so the conversation is the only choice.
    expect(within(dialog).getByText(/This thread keeps no file checkpoints/)).toBeVisible();
    expect(within(dialog).queryByRole("button", { name: "Files only" })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Rewind" }));

    await waitFor(() =>
      expect(rewindThread).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.folder.rewind,
          fromRequestId: second.requestId,
        }),
      ),
    );
    await waitFor(() =>
      expect(screen.queryByText("Here is the short one.")).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("Shorten it");
  });

  it("forks a folder thread from a reply into a new thread and opens it", async () => {
    const user = userEvent.setup();
    const forked = folderThread({
      id: "20000000-0000-4000-8000-000000000999",
      title: "Draft brief (fork)",
    });
    const execute = vi.fn(async () => ({ kind: "thread-created", thread: forked }));
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute,
    } as unknown as FolderThreadClient;
    const onOpenFolderThread = vi.fn();
    render(
      <SavedNotesContext value={savedNotesSource()}>
        <FolderWorkspace
          onOpenFolderThread={onOpenFolderThread}
          providerGroups={[providerGroup()]}
          threadClient={threadClient}
          threadId={threadId}
          title="Draft brief"
          turnClient={
            {
              transcript: vi.fn(async () => ({ threadId, turns: [folderTurn()], liveCursor: 0 })),
            } as never
          }
        />
      </SavedNotesContext>,
    );

    const reply = (await screen.findByText("Here is the confined summary.")).closest("article")!;
    await user.click(within(reply).getByRole("button", { name: "More actions" }));
    expect(await screen.findByRole("menuitem", { name: "Save as note" })).toBeVisible();
    await user.click(await screen.findByRole("menuitem", { name: "Fork from here" }));

    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.folder.fork,
          sourceThreadId: threadId,
          throughRequestId: folderTurn().requestId,
        }),
      ),
    );
    expect(onOpenFolderThread).toHaveBeenCalledWith(forked);
  });

  it("tells the person before sending that a provider that keeps its own session will start fresh", async () => {
    const threadClient = {
      bootstrap: vi.fn(async () => ({
        threads: [
          folderThread({ providerInstanceId: alternateProviderId, modelId: alternateModelId }),
        ],
      })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({ threadId, turns: [folderTurn()], liveCursor: 0 })),
    };

    render(
      <FolderWorkspace
        providerGroups={[providerGroup(), alternateProviderGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    await waitFor(() => expect(document.querySelector(".composer-handoff")).not.toBeNull());
    const boundary = document.querySelector<HTMLElement>(".composer-handoff");
    const note = within(boundary as HTMLElement).getByText(
      /Your next message starts a new session/,
    );
    expect(
      within(boundary as HTMLElement).getByRole("separator", {
        hidden: true,
        name: /^Context handoff from .* to Remote Provider — Model Two$/,
      }),
    ).toBeInTheDocument();
    // The boundary says it, so the pill does not repeat it.
    expect(note.closest(".composer-notice")).toBeNull();
  });

  it("draws the boundary again when the turn that was to hand the conversation over stopped before it finished", async () => {
    // The stopped turn already ran on the selected provider, so only its
    // record says the host hands the conversation over again on the next one.
    const stopped = folderTurn({
      status: "cancelled",
      handoff: {
        reason: "provider-switch",
        previousProviderInstanceId: alternateProviderId,
        previousModelId: alternateModelId,
        messages: 4,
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
        nativeSessionTransferred: false,
        hiddenReasoningTransferred: false,
      },
    });
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({ threadId, turns: [stopped], liveCursor: 0 })),
    };

    render(
      <FolderWorkspace
        providerGroups={[providerGroup(), alternateProviderGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    await waitFor(() => expect(document.querySelector(".composer-handoff")).not.toBeNull());
    const boundary = document.querySelector<HTMLElement>(".composer-handoff");
    expect(
      within(boundary as HTMLElement).getByRole("separator", {
        hidden: true,
        name: /^Context handoff from Remote Provider — Model Two to .* — Model One$/,
      }),
    ).toBeInTheDocument();
    expect(boundary).toHaveTextContent("Your next message starts a new session");
  });

  it("promises a copied session on another account of the provider only where the host would copy one", async () => {
    const account = (group: PickerGroup, displayName: string): PickerGroup =>
      ({ ...group, instance: { ...group.instance, driverKind: "claude", displayName } }) as never;
    // The latest turn as it stands once its provider session has started.
    const session = {
      providerSessionId: "20000000-0000-4000-8000-000000000201",
      resumeCursor: { driverKind: "claude", value: "session-1" },
    };
    const workspace = (input: {
      readonly turn?: Record<string, unknown>;
      readonly rewound?: boolean;
      readonly thread?: Record<string, unknown>;
    }) => (
      <FolderWorkspace
        providerGroups={[
          account(providerGroup(), "Claude Personal"),
          account(alternateProviderGroup(), "Claude Work"),
        ]}
        threadClient={
          {
            bootstrap: vi.fn(async () => ({
              threads: [
                folderThread({
                  providerInstanceId: alternateProviderId,
                  modelId: alternateModelId,
                  ...input.thread,
                }),
              ],
            })),
            execute: vi.fn(),
          } as unknown as FolderThreadClient
        }
        threadId={threadId}
        title="Draft brief"
        turnClient={
          {
            // The host says on the newest page whether the thread was rewound
            // with no turn accepted since.
            transcriptWindow: vi.fn(async () => ({
              version: 1,
              threadId,
              turns: [folderTurn({ ...session, ...input.turn })],
              liveCursor: 0,
              hasEarlier: false,
              hasLater: false,
              ...(input.rewound === true ? { rewoundSinceLatestTurn: true } : {}),
            })),
          } as never
        }
      />
    );
    const boundaryOf = async (input: Parameters<typeof workspace>[0]) => {
      const view = render(workspace(input));
      await waitFor(() => expect(document.querySelector(".composer-handoff")).not.toBeNull());
      const text = document.querySelector(".composer-handoff")?.textContent ?? "";
      view.unmount();
      return text;
    };

    expect(await boundaryOf({})).toContain(
      "The provider's own session is copied there when it can be",
    );
    for (const input of [
      // The session of the last kept turn still holds the removed turns, so
      // the host neither resumes it nor copies it to the new account.
      { rewound: true },
      // The turn stopped before its session started: there is none to copy.
      { turn: { status: "failed", providerSessionId: undefined, resumeCursor: undefined } },
      // The session ran in another folder than the next turn will.
      { thread: { workingDirectory: "research/other" } },
    ]) {
      const text = await boundaryOf(input);
      expect(text).toContain("Your next message starts a new session");
      expect(text).not.toContain("copied");
    }
  });

  it("takes the boundary away once the message that crosses it is on its way", async () => {
    const user = userEvent.setup();
    const sent = deferred<{ kind: "accepted"; turn: ReturnType<typeof folderTurn> }>();
    const threadClient = {
      bootstrap: vi.fn(async () => ({
        threads: [
          folderThread({ providerInstanceId: alternateProviderId, modelId: alternateModelId }),
        ],
      })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({ threadId, turns: [folderTurn()], liveCursor: 0 })),
      startFirstTurn: vi.fn(() => sent.promise),
    };

    render(
      <FolderWorkspace
        hostId={"local" as never}
        providerGroups={[providerGroup(), alternateProviderGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    await waitFor(() => expect(document.querySelector(".composer-handoff")).not.toBeNull());
    await user.type(await screen.findByLabelText("Message"), "Carry on");
    await user.click(screen.getByRole("button", { name: "Send follow-up" }));
    // The sent message is drawn above the composer before the host has a turn
    // for it; under it the line still said "your next message".
    await waitFor(() => expect(turnClient.startFirstTurn).toHaveBeenCalled());
    expect(document.querySelector(".composer-handoff")).toBeNull();
    sent.resolve({
      kind: "accepted",
      turn: folderTurn({
        requestId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        status: "accepted",
        prompt: "Carry on",
        authority: {
          ...folderTurn().authority,
          providerInstanceId: alternateProviderId,
          modelId: alternateModelId,
        },
      }),
    });
    await waitFor(() => expect(document.querySelector(".composer-handoff")).toBeNull());
  });

  it("tells the person before sending that a fork which has run no turn of its own starts from its source's messages", async () => {
    // Every turn of a new fork is a copy of one that ran in its source, so the
    // host starts the fork's first turn on a new session from text and records
    // it as a fork, also when the fork stays on the source's provider.
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({
        threadId,
        turns: [
          folderTurn({
            carriedFrom: {
              threadId: "40000000-0000-4000-8000-000000000109",
              requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            },
          }),
        ],
        liveCursor: 0,
      })),
    };

    render(
      <FolderWorkspace
        providerGroups={[providerGroup(), alternateProviderGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    await waitFor(() => expect(document.querySelector(".composer-handoff")).not.toBeNull());
    const boundary = document.querySelector<HTMLElement>(".composer-handoff");
    expect(
      within(boundary as HTMLElement).getByRole("separator", {
        hidden: true,
        name: "Forked context",
      }),
    ).toBeInTheDocument();
    expect(boundary).toHaveTextContent(
      "Your next message starts a new session. The forked conversation goes as text; hidden reasoning and the source's session do not carry over.",
    );
  });

  it.each([
    ["runs", { status: "running" }],
    [
      "waits at a usage limit",
      {
        status: "waiting",
        failure: {
          category: "rate-limited",
          message: "Usage limit reached.",
          usageLimit: { kind: "exhausted" },
        },
      },
    ],
  ])("stops a turn that %s through the host", async (_state, state) => {
    const user = userEvent.setup();
    const turn = folderTurn(state);
    const cancelFirstTurn = vi.fn(async () => ({
      kind: "turn-cancelled" as const,
      requestId: turn.requestId,
      threadId: turn.threadId,
      turnId: turn.turnId,
      status: "cancelled" as const,
    }));
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({ threadId, turns: [turn], liveCursor: 0 })),
      cancelFirstTurn,
    };

    render(
      <FolderWorkspace
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Stop turn" }));
    expect(cancelFirstTurn).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.folder.cancelTurn,
      requestId: turn.requestId,
      threadId: turn.threadId,
      turnId: turn.turnId,
    });
  });

  it("says a running turn held on a question needs the person, and draws no Working line", async () => {
    render(
      <FolderWorkspace
        requestClient={
          {
            list: vi.fn(async () => ({
              requests: [
                {
                  requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
                  projectId: "20000000-0000-4000-8000-000000000101",
                  threadId,
                  status: "pending",
                  detail: { kind: "user-input", prompt: "May I pair?", options: ["Allow"] },
                  version: 1,
                },
              ],
            })),
            execute: vi.fn(),
          } as never
        }
        threadClient={
          {
            bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
            execute: vi.fn(),
          } as never
        }
        threadId={threadId}
        title="Draft brief"
        turnClient={
          {
            transcript: vi.fn(async () => ({
              threadId,
              turns: [folderTurn({ status: "running" })],
              liveCursor: 0,
            })),
            cancelFirstTurn: vi.fn(),
          } as never
        }
      />,
    );
    await screen.findByRole("region", { name: "Provider question" });
    expect(await within(screen.getByRole("log")).findByText("Needs you")).toBeVisible();
    expect(screen.queryByText("Working")).not.toBeInTheDocument();
    expect(document.querySelector(".turn-live-line")).toBeNull();
  });

  it("names the ask its card shows, not one that waits behind it", async () => {
    const asked = (requestId: string, detail: object) => ({
      requestId,
      projectId: "20000000-0000-4000-8000-000000000101",
      threadId,
      status: "pending",
      detail,
      version: 1,
    });
    render(
      <FolderWorkspace
        requestClient={
          {
            list: vi.fn(async () => ({
              requests: [
                asked("cccccccc-cccc-4ccc-8ccc-cccccccccccc", {
                  kind: "approval",
                  action: "write-file",
                  description: "Save notes.md in the Project root.",
                }),
                asked("dddddddd-dddd-4ddd-8ddd-dddddddddddd", {
                  kind: "user-input",
                  prompt: "May I pair?",
                  options: ["Allow"],
                }),
              ],
            })),
            execute: vi.fn(),
          } as never
        }
        threadClient={
          {
            bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
            execute: vi.fn(),
          } as never
        }
        threadId={threadId}
        title="Draft brief"
        turnClient={
          {
            transcript: vi.fn(async () => ({
              threadId,
              turns: [
                folderTurn({
                  status: "running",
                  toolSteps: [
                    {
                      stepId: "55555555-5555-4555-8555-555555555501",
                      sequence: 1,
                      toolName: "Write",
                      state: "running",
                    },
                  ],
                }),
              ],
              liveCursor: 0,
            })),
            cancelFirstTurn: vi.fn(),
          } as never
        }
      />,
    );
    const transcript = within(await screen.findByRole("log"));
    // The permission on the card, not the question behind it.
    expect(
      await transcript.findByRole("button", { name: "Write, needs you: permission" }),
    ).toBeInTheDocument();
  });

  it("disables Stop turn for a running turn from another thread", async () => {
    const otherThreadId = decodeThreadId("10000000-0000-4000-8000-000000000102");
    const running = folderTurn({ status: "running", threadId: otherThreadId });
    const cancelFirstTurn = vi.fn();
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({ threadId, turns: [running], liveCursor: 0 })),
      cancelFirstTurn,
    };

    render(
      <FolderWorkspace
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    const stop = await screen.findByRole("button", { name: "Stop turn" });
    expect(stop).toBeDisabled();
    expect(cancelFirstTurn).not.toHaveBeenCalled();
  });

  it("moves the task to Plan from its composer's mode picker, as a checkout thread moves", async () => {
    const user = userEvent.setup();
    const execute = vi.fn(async () => ({
      kind: "thread-updated" as const,
      thread: folderThread({ version: 2, access: "plan", planReturnAccess: "ask-first" }),
    }));
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute,
    } as unknown as FolderThreadClient;

    render(
      <FolderWorkspace
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    await user.click(await screen.findByRole("button", { name: /^Access:/ }));
    await user.click(await screen.findByRole("menuitemradio", { name: /^Plan/ }));

    expect(execute).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId,
      expectedVersion: 1,
      access: "plan",
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Access:/ })).toHaveAccessibleName("Access: Plan"),
    );
  });

  it("moves the task to Full access from its composer's mode picker", async () => {
    localStorage.setItem(
      "octant.full-access-warned.project.20000000-0000-4000-8000-000000000101",
      "1",
    );
    const user = userEvent.setup();
    const execute = vi.fn(async () => ({
      kind: "thread-updated" as const,
      thread: folderThread({ version: 2, access: "full-access" }),
    }));
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute,
    } as unknown as FolderThreadClient;

    render(
      <FolderWorkspace
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    const mode = await screen.findByRole("button", { name: /^Access:/ });
    expect(mode).toHaveAccessibleName("Access: Ask first");
    await user.click(mode);
    await user.click(await screen.findByRole("menuitemradio", { name: /^Full access/ }));

    expect(execute).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId,
      expectedVersion: 1,
      access: "full-access",
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Access:/ })).toHaveAccessibleName(
        "Access: Full access",
      ),
    );
  });

  it("reopens a folder thread marked Done by an older client", async () => {
    const user = userEvent.setup();
    const execute = vi.fn(async () => ({
      kind: "thread-updated" as const,
      thread: folderThread({ version: 3 }),
    }));
    const threadClient = {
      bootstrap: vi.fn(async () => ({
        threads: [folderThread({ version: 2, completionConfirmed: true })],
      })),
      execute,
    } as unknown as FolderThreadClient;

    render(
      <FolderWorkspace
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    await screen.findByRole("button", { name: "Provider and model" });
    expect(await screen.findByText("This thread is marked Done.")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add attachment or thread action" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Provider and model" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Reopen" }));

    expect(execute).toHaveBeenLastCalledWith({
      kind: THREAD_COMMAND.folder.reopen,
      threadId,
      expectedVersion: 2,
    });
    await waitFor(() =>
      expect(screen.queryByText("This thread is marked Done.")).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole("button", { name: "Add attachment or thread action" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Provider and model" })).toBeEnabled();
  });

  it("blocks artifact and provider mutations on a task marked Done until it is reopened", async () => {
    const threadClient = {
      bootstrap: vi.fn(async () => ({
        threads: [folderThread({ completionConfirmed: true })],
      })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;

    render(
      <FolderWorkspace
        mutationClient={{ mutate: vi.fn() } as never}
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    expect(await screen.findByRole("button", { name: "Provider and model" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Provider and model" })).toBeDisabled();
    expect(screen.getByText("This thread is marked Done.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reopen" })).toBeEnabled();
  });

  it("keeps post-preview Canvas tools out of the live thread toolbar", async () => {
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;

    render(
      <FolderWorkspace
        canvasClient={{ threadReferenceCards: async () => ({ cards: [] }) } as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    await screen.findByRole("button", { name: "Provider and model" });
    expect(screen.queryByRole("button", { name: "Artifact" })).not.toBeInTheDocument();
  });

  it("shows the Canvas the task authored and offers to open it", async () => {
    const user = userEvent.setup();
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const card = {
      schemaVersion: 1,
      kind: "canvas-reference-card",
      cardId: "20000000-0000-4000-8000-000000000001",
      canvasId: "20000000-0000-4000-8000-000000000002",
      versionId: "20000000-0000-4000-8000-000000000003",
      title: "Launch plan",
      scope: { hostId: "local", mode: "work", workspace: { kind: "work-root", projectId: null } },
      originThreadId: threadId,
      status: "ready",
      authority: {
        filesystem: false,
        shell: false,
        git: false,
        network: false,
        tools: true,
        subagents: false,
        executionPolicy: "plan",
        permissionPersistence: "current-session",
      },
      actorId: "99999999-9999-4999-8999-999999999999",
      providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      modelId: "octant-test-model",
      createdAt: "2026-08-01T21:00:00.000Z",
      actionCount: 0,
    } as unknown as CanvasThreadReferenceCard;
    const threadReferenceCards = vi.fn(async () => ({ cards: [card] }));
    const onCanvasReferencesObserved = vi.fn();
    const onOpenCanvas = vi.fn();

    render(
      <FolderWorkspace
        canvasClient={{ threadReferenceCards } as never}
        onCanvasReferencesObserved={onCanvasReferencesObserved}
        onOpenCanvas={onOpenCanvas}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    await user.click(await screen.findByRole("button", { name: /Launch plan/ }));
    expect(threadReferenceCards).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "work", threadId: String(threadId) }),
    );
    expect(onCanvasReferencesObserved).toHaveBeenCalledWith(String(threadId), [card]);
    expect(onOpenCanvas).toHaveBeenCalledWith(card);
  });

  it.each([true, false])("shows the files a turn changed (%s)", async (changed) => {
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({
        threadId,
        turns: [
          {
            requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            threadId,
            turnId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            projectId: "20000000-0000-4000-8000-000000000101",
            authority: {
              hostId: "local",
              projectId: "20000000-0000-4000-8000-000000000101",
              bindingRevisionId: "30000000-0000-4000-8000-000000000101",
              workingDirectory: ".",
              confinementPosture: "project-root-confined",
              providerInstanceId: providerId,
              modelId,
            },
            status: "completed",
            prompt: "Draft the brief",
            transcript: [
              { role: "user", text: "Draft the brief" },
              { role: "assistant", text: "Done." },
            ],
            wroteFiles: {
              paths: changed ? ["brief.md", "research/notes.txt"] : [],
              truncated: false,
            },
            capabilities: {
              workspace: "project-backed",
              confinement: "project-root-confined",
              shell: "denied",
              git: "denied",
              worktree: "denied",
              pullRequest: "denied",
              code: "denied",
            },
            version: 2,
            acceptedAt: "2026-09-04T20:00:00.000Z",
            updatedAt: "2026-09-04T20:01:00.000Z",
          },
        ],
      })),
    };

    render(
      <FolderWorkspace
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    if (!changed) {
      expect(await screen.findByText("Done.")).toBeVisible();
      expect(screen.queryByRole("region", { name: "Files this turn changed" })).toBeNull();
      return;
    }
    const files = await screen.findByRole("region", { name: "Files this turn changed" });
    // Observed, not attributed: the host watched the folder and never learned
    // who wrote what, so the heading says what happened rather than who did it.
    expect(within(files).getByText("2 files changed while this ran")).toBeVisible();
    expect(within(files).getByText("brief.md")).toBeVisible();
    expect(within(files).getByText("research/notes.txt")).toBeVisible();
  });

  it("shows the provider's task list on the turn that reported it", async () => {
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({
        threadId,
        turns: [
          {
            requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            threadId,
            turnId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            projectId: "20000000-0000-4000-8000-000000000101",
            authority: {
              hostId: "local",
              projectId: "20000000-0000-4000-8000-000000000101",
              bindingRevisionId: "30000000-0000-4000-8000-000000000101",
              workingDirectory: ".",
              confinementPosture: "project-root-confined",
              providerInstanceId: providerId,
              modelId,
            },
            status: "completed",
            prompt: "Draft the brief",
            transcript: [
              { role: "user", text: "Draft the brief" },
              { role: "assistant", text: "Done." },
            ],
            tasks: [
              { taskId: "task-1", state: "completed", summary: "Read the brief" },
              { taskId: "task-2", state: "pending", summary: "Commit the evidence" },
            ],
            capabilities: {
              workspace: "project-backed",
              confinement: "project-root-confined",
              shell: "denied",
              git: "denied",
              worktree: "denied",
              pullRequest: "denied",
              code: "denied",
            },
            version: 2,
            acceptedAt: "2026-09-04T20:00:00.000Z",
            updatedAt: "2026-09-04T20:01:00.000Z",
          },
        ],
      })),
    };

    render(
      <FolderWorkspace
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    expect(await screen.findByRole("region", { name: "Agent tasks" })).toBeVisible();
    expect(screen.getByText("1 of 2 tasks completed")).toBeVisible();
  });

  it("folds a settled folder turn's tool calls behind one summary", async () => {
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({
        threadId,
        turns: [
          {
            requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            threadId,
            turnId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            projectId: "20000000-0000-4000-8000-000000000101",
            authority: {
              hostId: "local",
              projectId: "20000000-0000-4000-8000-000000000101",
              bindingRevisionId: "30000000-0000-4000-8000-000000000101",
              workingDirectory: ".",
              confinementPosture: "project-root-confined",
              providerInstanceId: providerId,
              modelId,
            },
            status: "completed",
            prompt: "Draft the brief",
            transcript: [
              { role: "user", text: "Draft the brief" },
              { role: "assistant", text: "Done." },
            ],
            toolSteps: [
              { toolCallId: "call-1", toolName: "Read", state: "completed", summary: "brief.md" },
              { toolCallId: "call-2", toolName: "Search", state: "started" },
            ],
            capabilities: {
              workspace: "project-backed",
              confinement: "project-root-confined",
              shell: "denied",
              git: "denied",
              worktree: "denied",
              pullRequest: "denied",
              code: "denied",
            },
            version: 2,
            acceptedAt: "2026-09-04T20:00:00.000Z",
            updatedAt: "2026-09-04T20:01:00.000Z",
          },
        ],
      })),
    };

    render(
      <FolderWorkspace
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    expect(await screen.findByRole("button", { name: "Read 1 file" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Search, unfinished" })).toBeInTheDocument();
    expect(screen.getByText("Done.")).toBeVisible();
  });

  it("submits every Work selection structurally and keeps the draft when delivery fails", async () => {
    const user = userEvent.setup();
    const questionnaire = {
      allowComment: false,
      questions: [
        {
          id: "q0",
          prompt: "Formats?",
          selection: "multiple",
          options: [
            { id: "pdf", label: "PDF" },
            { id: "text", label: "Text" },
          ],
        },
      ],
    };
    const requestClient = {
      list: vi.fn(async () => ({
        requests: [
          {
            requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            projectId: "20000000-0000-4000-8000-000000000101",
            threadId,
            status: "pending",
            detail: { kind: "user-input", prompt: "Choose formats", options: [], questionnaire },
            version: 1,
          },
        ],
      })),
      execute: vi
        .fn()
        .mockRejectedValueOnce(new Error("unavailable"))
        .mockResolvedValue({ kind: "work-request-resolved" }),
    };
    render(
      <FolderWorkspace
        requestClient={requestClient as never}
        threadClient={
          {
            bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
            execute: vi.fn(),
          } as never
        }
        threadId={threadId}
        title="Draft brief"
      />,
    );
    await user.click(await screen.findByRole("checkbox", { name: "PDF" }));
    await user.click(screen.getByRole("checkbox", { name: "Text" }));
    expect(screen.queryByRole("textbox", { name: "Anything to add" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send answers" }));
    expect(await screen.findByText("The answer could not be delivered.")).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "PDF" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Text" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Send answers" }));
    expect(requestClient.execute).toHaveBeenLastCalledWith({
      kind: "resolve-work-request",
      requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      expectedVersion: 1,
      resolution: {
        kind: "user-input",
        answer: { version: 1, answers: [{ questionId: "q0", selectedOptionIds: ["pdf", "text"] }] },
      },
    });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Send answers" })).not.toBeInTheDocument(),
    );
  });

  it("docks a pending question directly above the composer, outside the transcript", async () => {
    const requestClient = {
      list: vi.fn(async () => ({
        requests: [
          {
            requestId: "cccccccc-cccc-4ccc-8ccc-ccccccccccce",
            projectId: "20000000-0000-4000-8000-000000000101",
            threadId,
            status: "pending",
            detail: {
              kind: "user-input",
              prompt: "May I pair?",
              options: ["Allow", "Keep existing"],
            },
            version: 1,
          },
        ],
      })),
      execute: vi.fn(async () => ({ kind: "work-request-resolved" })),
    };
    render(
      <FolderWorkspace
        requestClient={requestClient as never}
        threadClient={
          {
            bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
            execute: vi.fn(),
          } as never
        }
        threadId={threadId}
        title="Draft brief"
      />,
    );
    const question = await screen.findByRole("region", { name: "Provider question" });
    const requests = question.closest(".thread-pending-requests");
    expect(requests).not.toBeNull();
    expect(question.closest('[role="log"]')).toBeNull();
    expect(requests?.nextElementSibling).toHaveClass("thread-composer");
  });

  it("takes a secret question's answer in a masked field and sends it beside a secret resolution", async () => {
    const user = userEvent.setup();
    const requestClient = {
      list: vi.fn(async () => ({
        requests: [
          {
            requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccd",
            projectId: "20000000-0000-4000-8000-000000000101",
            threadId,
            status: "pending",
            detail: {
              kind: "user-input",
              prompt: "Database credential?",
              options: [],
              secret: true,
            },
            version: 1,
          },
        ],
      })),
      execute: vi.fn(async () => ({ kind: "work-request-resolved" })),
    };
    render(
      <FolderWorkspace
        requestClient={requestClient as never}
        threadClient={
          {
            bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
            execute: vi.fn(),
          } as never
        }
        threadId={threadId}
        title="Draft brief"
      />,
    );
    const field = await screen.findByLabelText("Your secret answer");
    expect(field).toHaveAttribute("type", "password");
    await user.type(field, "hunter2");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(requestClient.execute).toHaveBeenCalledExactlyOnceWith({
      kind: "resolve-work-request",
      requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccd",
      expectedVersion: 1,
      resolution: { kind: "user-input", secret: true },
      secretAnswer: "hunter2",
    });
  });

  it("shows why the host refused an answer instead of a lost delivery", async () => {
    const user = userEvent.setup();
    const questionnaire = {
      allowComment: false,
      questions: [
        {
          id: "q0",
          prompt: "Formats?",
          selection: "single",
          options: [{ id: "pdf", label: "PDF" }],
        },
      ],
    };
    const requestClient = {
      list: vi.fn(async () => ({
        requests: [
          {
            requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            projectId: "20000000-0000-4000-8000-000000000101",
            threadId,
            status: "pending",
            detail: { kind: "user-input", prompt: "Choose formats", options: [], questionnaire },
            version: 1,
          },
        ],
      })),
      execute: vi.fn().mockRejectedValueOnce(
        new WorkRequestClientFailure({
          code: "stale",
          message: "This thread's permissions changed since this was asked, so it asks again.",
        }),
      ),
    };
    render(
      <FolderWorkspace
        requestClient={requestClient as never}
        threadClient={
          {
            bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
            execute: vi.fn(),
          } as never
        }
        threadId={threadId}
        title="Draft brief"
      />,
    );
    await user.click(await screen.findByRole("radio", { name: "PDF" }));
    await user.click(screen.getByRole("button", { name: "Send answers" }));
    expect(
      await screen.findByText(
        "This thread's permissions changed since this was asked, so it asks again.",
      ),
    ).toBeVisible();
    expect(screen.queryByText("The answer could not be delivered.")).not.toBeInTheDocument();
  });

  it("dismisses the owning Work questionnaire without submitting any answer", async () => {
    const user = userEvent.setup();
    const requestClient = {
      list: vi.fn(async () => ({
        requests: [
          {
            requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            projectId: "20000000-0000-4000-8000-000000000101",
            threadId,
            status: "pending",
            detail: {
              kind: "user-input",
              prompt: "Choose",
              options: [],
              questionnaire: {
                allowComment: false,
                questions: [
                  {
                    id: "q0",
                    prompt: "Format?",
                    selection: "single",
                    options: [{ id: "pdf", label: "PDF" }],
                  },
                ],
              },
            },
            version: 1,
          },
        ],
      })),
      execute: vi.fn(async () => ({ kind: "work-request-cancelled" })),
    };
    render(
      <FolderWorkspace
        requestClient={requestClient as never}
        threadClient={
          {
            bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
            execute: vi.fn(),
          } as never
        }
        threadId={threadId}
        title="Draft brief"
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Dismiss" }));
    expect(requestClient.execute).toHaveBeenCalledExactlyOnceWith({
      kind: "cancel-work-request",
      requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      expectedVersion: 1,
    });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Dismiss" })).not.toBeInTheDocument(),
    );
  });

  it("tells a window that may only read that the thread has started waiting", async () => {
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    };
    const requestClient = {
      list: vi.fn(async () => ({
        requests: [
          {
            requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            projectId: "20000000-0000-4000-8000-000000000101",
            threadId,
            status: "pending",
            detail: {
              kind: "approval",
              action: "write-file",
              description: "Save notes.md in the Project root.",
            },
            version: 1,
          },
        ],
      })),
      execute: vi.fn(),
    };
    render(
      <FolderWorkspace
        readOnly
        requestClient={requestClient as never}
        threadClient={threadClient as never}
        threadId={threadId}
        title="Draft brief"
        turnClient={{ transcript: vi.fn(async () => ({ threadId, turns: [] })) } as never}
      />,
    );
    const summary = await screen.findByText(
      "Approval required — write-file: Save notes.md in the Project root.",
    );
    const waiting = summary.closest<HTMLElement>('[role="status"]');
    expect(waiting).not.toBeNull();
    // It can be folded out of the way as any request, and has no answer.
    expect(
      within(waiting ?? document.body)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Fold this request"]);
  });

  it("renders the durable transcript and pending request projection", async () => {
    const user = userEvent.setup();
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({
        threadId,
        turns: [
          {
            requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            threadId,
            turnId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            projectId: "20000000-0000-4000-8000-000000000101",
            authority: {
              hostId: "local",
              projectId: "20000000-0000-4000-8000-000000000101",
              bindingRevisionId: "30000000-0000-4000-8000-000000000101",
              workingDirectory: "research/brief",
              confinementPosture: "project-root-confined",
              providerInstanceId: providerId,
              modelId,
            },
            status: "completed",
            prompt: "Summarize the brief",
            transcript: [
              { role: "user", text: "Summarize the brief" },
              { role: "assistant", text: "Here is the confined summary." },
            ],
            capabilities: {
              workspace: "project-backed",
              confinement: "project-root-confined",
              shell: "denied",
              git: "denied",
              worktree: "denied",
              pullRequest: "denied",
              code: "denied",
            },
            version: 2,
            acceptedAt: "2026-08-01T20:00:00.000Z",
            updatedAt: "2026-08-01T20:01:00.000Z",
          },
        ],
      })),
    };
    const requestClient = {
      list: vi.fn(async () => ({
        requests: [
          {
            requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            projectId: "20000000-0000-4000-8000-000000000101",
            threadId,
            status: "pending",
            detail: {
              kind: "approval",
              action: "write-file",
              description: "Save notes.md in the Project root.",
            },
            version: 1,
          },
        ],
      })),
      execute: vi.fn(async () => ({ kind: "work-request-resolved" })),
    };

    render(
      <FolderWorkspace
        requestClient={requestClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    expect(await screen.findByText("Summarize the brief")).toBeInTheDocument();
    expect(screen.getByText("Here is the confined summary.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Allow once" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Allow once" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Allow once" })).not.toBeInTheDocument(),
    );
    expect(requestClient.execute).toHaveBeenCalledWith({
      kind: "resolve-work-request",
      requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      expectedVersion: 1,
      resolution: { kind: "approval", approved: true },
    });
    expect(turnClient.transcript).toHaveBeenCalledWith(threadId, expect.any(AbortSignal));
    expect(requestClient.list).toHaveBeenCalledWith(
      "20000000-0000-4000-8000-000000000101",
      threadId,
      expect.any(AbortSignal),
    );
  });

  it.each([
    ["sends an undelivered reason as the next message", "not-delivered", 1],
    ["sends nothing more when the agent took the reason with the denial", "delivered", 0],
  ] as const)("%s", async (_title, declineReason, messages) => {
    const user = userEvent.setup();
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = { transcript: vi.fn(async () => ({ threadId, turns: [] })) };
    const requestClient = {
      list: vi.fn(async () => ({
        requests: [
          {
            requestId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
            projectId: "20000000-0000-4000-8000-000000000101",
            threadId,
            status: "pending",
            detail: {
              kind: "approval",
              action: "write-file",
              description: "Save notes.md in the Project root.",
              answers: { reason: true },
            },
            version: 1,
          },
        ],
      })),
      execute: vi.fn(async () => ({ kind: "work-request-resolved", declineReason })),
    };
    const host = queueTestHost();
    render(
      <FolderWorkspace
        messageQueueClient={host}
        requestClient={requestClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Deny…" }));
    await user.type(screen.getByLabelText("Reason for the agent (optional)"), "Use brief.md.");
    await user.click(screen.getByRole("button", { name: "Deny" }));
    await waitFor(() =>
      expect(requestClient.execute).toHaveBeenCalledWith({
        kind: "resolve-work-request",
        requestId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        expectedVersion: 1,
        resolution: { kind: "approval", approved: false },
        declineReason: "Use brief.md.",
      }),
    );
    const enqueued = () =>
      host.execute.mock.calls.filter(([command]) => command.kind === "enqueue");
    if (messages === 0) {
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Deny" })).not.toBeInTheDocument(),
      );
      expect(enqueued()).toHaveLength(0);
      return;
    }
    await waitFor(() => expect(enqueued()).toHaveLength(1));
    expect(enqueued()[0]?.[0]).toMatchObject({
      kind: "enqueue",
      payload: { mode: "work", prompt: "Use brief.md." },
    });
    expect(enqueued()[0]?.[0]).not.toHaveProperty("timing");
    expect(enqueued()[0]?.[0]).not.toHaveProperty("payload.typedByPerson");
  });

  it("keeps what the person typed while a decline was on its way when the queue refuses the reason", async () => {
    const user = userEvent.setup();
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = { transcript: vi.fn(async () => ({ threadId, turns: [] })) };
    let answer: (value: unknown) => void = () => undefined;
    const requestClient = {
      list: vi.fn(async () => ({
        requests: [
          {
            requestId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeef",
            projectId: "20000000-0000-4000-8000-000000000101",
            threadId,
            status: "pending",
            detail: {
              kind: "approval",
              action: "write-file",
              description: "Save notes.md in the Project root.",
              answers: { reason: true },
            },
            version: 1,
          },
        ],
      })),
      execute: vi.fn(
        () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      ),
    };
    const host = queueTestHost();
    host.execute.mockImplementation(async (command) =>
      command.kind === "enqueue"
        ? { status: "refused", requestId: command.requestId, reason: "storage-unavailable" }
        : host.apply(command),
    );
    render(
      <FolderWorkspace
        messageQueueClient={host}
        requestClient={requestClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Deny…" }));
    await user.type(screen.getByLabelText("Reason for the agent (optional)"), "Use brief.md.");
    await user.click(screen.getByRole("button", { name: "Deny" }));
    await waitFor(() => expect(requestClient.execute).toHaveBeenCalledOnce());
    // The person goes on typing while the denial is on its way.
    const composer = screen.getByLabelText("Message");
    await user.clear(composer);
    await user.type(composer, "Also check README.");
    answer({ kind: "work-request-resolved", declineReason: "not-delivered" });
    await waitFor(() => expect(composer).toHaveValue("Also check README.\n\nUse brief.md."));
  });

  it.each([
    {
      action: "Bash",
      asks: "Bash outside the sandbox · git push",
      heading: "Deny this command",
      question: "Run this command outside the sandbox?",
      call: "git push",
    },
    {
      action: "file change",
      asks: "File change · notes.md",
      heading: "Deny this request",
      question: "Change this file?",
      call: "notes.md",
    },
    {
      action: "Edit",
      asks: "Edit · notes.md",
      heading: "Deny this request",
      question: "Change this file?",
      call: "notes.md",
    },
  ])("heads the declining step of $action as “$heading”", async (ask) => {
    const { action, asks, heading, question, call } = ask;
    const user = userEvent.setup();
    const request = {
      requestId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      projectId: "20000000-0000-4000-8000-000000000101",
      threadId,
      status: "pending",
      detail: { kind: "approval", action, description: asks, answers: { reason: true } },
      version: 1,
    };
    render(
      <FolderWorkspace
        initialThread={folderThread()}
        messageQueueClient={queueTestHost()}
        requestClient={
          { list: vi.fn(async () => ({ requests: [request] })), execute: vi.fn() } as never
        }
        {...queuedFolderThreadClients()}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Deny…" }));
    const card = within(screen.getByRole("group", { name: "Provider approval" }));
    expect(card.getByText(heading)).toBeVisible();
    expect(card.getByText(question)).toBeVisible();
    expect(card.getAllByText(call)).toHaveLength(1);
  });

  describe("a message sent now while approvals wait", () => {
    const projectId = "20000000-0000-4000-8000-000000000101";
    const approval = (requestId: string, description: string, reason: boolean) => ({
      requestId,
      projectId,
      threadId,
      providerInstanceId: providerId,
      providerSessionId: "55555555-5555-4555-8555-555555555555",
      providerRequestId: `provider-${requestId.slice(0, 4)}`,
      status: "pending",
      requestedAt: "2026-12-07T10:00:00.000Z",
      detail: {
        kind: "approval",
        action: "write-file",
        description,
        ...(reason ? { answers: { reason: true } } : {}),
      },
      version: 1,
    });
    const plain = approval("a1111111-1111-4111-8111-111111111111", "Save notes.md.", false);
    const withReason = approval("a2222222-2222-4222-8222-222222222222", "Save brief.md.", true);
    function mount() {
      const host = queueTestHost();
      const requestClient = {
        list: vi.fn(async () => ({ requests: [withReason, plain] })),
        execute: vi.fn(async () => ({ kind: "work-request-resolved", declineReason: "delivered" })),
      };
      render(
        <FolderWorkspace
          initialThread={folderThread()}
          messageQueueClient={host}
          requestClient={requestClient as never}
          {...queuedFolderThreadClients()}
          threadId={threadId}
          title="Draft brief"
        />,
      );
      return { host, requestClient };
    }
    async function send(user: ReturnType<typeof userEvent.setup>, text: string, button: string) {
      const composer = await screen.findByLabelText("Message");
      await screen.findByText(/Save brief\.md\./);
      // The thread's draft outlives a mount, so each send starts from empty.
      await user.clear(composer);
      await user.type(composer, text);
      await user.click(await screen.findByRole("button", { name: button }));
      return composer;
    }

    it("keeps a follow-up separate from feedback until the person chooses Deny", async () => {
      const user = userEvent.setup();
      const { requestClient, host } = mount();
      await user.click(await screen.findByRole("button", { name: "Deny…" }));
      const reason = screen.getByLabelText("Reason for the agent (optional)");
      await user.type(reason, "Do not overwrite brief.md.");
      const composer = await send(user, "Use the draft folder.", "Send into the running turn");
      await waitFor(() => expect(composer).toHaveValue(""));
      expect(requestClient.execute).not.toHaveBeenCalled();
      expect(host.execute).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          kind: "enqueue",
          payload: expect.objectContaining({ mode: "work", prompt: "Use the draft folder." }),
        }),
      );
      expect(host.execute.mock.calls[0]?.[0]).not.toHaveProperty("timing");
      expect(reason).toHaveValue("Do not overwrite brief.md.");

      await user.click(screen.getByRole("button", { name: "Deny" }));
      expect(requestClient.execute).toHaveBeenCalledExactlyOnceWith({
        kind: "resolve-work-request",
        requestId: withReason.requestId,
        expectedVersion: 1,
        resolution: { kind: "approval", approved: false },
        declineReason: "Do not overwrite brief.md.",
      });
      expect(host.execute).toHaveBeenCalledOnce();
    });

    it("keeps the queued message and approvals when the host refuses Send now", async () => {
      writeTurnSendPreference("queue");
      try {
        const user = userEvent.setup();
        const { requestClient, host } = mount();
        await send(user, "Later.", "Queue for the next turn");
        // The queue stays a pill while a card asks: its messages are a click away.
        await user.click(await screen.findByRole("button", { name: "Show queued messages" }));
        const button = await screen.findByRole("button", { name: "Send queued message 1 now" });
        expect(host.execute.mock.calls[0]?.[0]).toMatchObject({ timing: "next-turn" });
        const queued = host.snapshot({
          mode: "work",
          threadId: decodeMentionableThreadId(threadId),
        });
        host.execute.mockImplementationOnce(async (command) => ({
          status: "refused",
          requestId: command.requestId,
          reason: "not-editable",
        }));
        await user.click(button);
        await waitFor(() =>
          expect(screen.getByRole("region", { name: "Message queue" })).toHaveTextContent(
            /refused this queue change/,
          ),
        );
        expect(requestClient.execute).not.toHaveBeenCalled();
        expect(host.execute).toHaveBeenCalledTimes(2);
        expect(host.execute.mock.calls[1]?.[0]).toMatchObject({
          kind: "send-now",
          messageId: queued.items[0]?.messageId,
          expectedVersion: queued.version,
        });
        expect(screen.getByText("Later.")).toBeVisible();
      } finally {
        writeTurnSendPreference("steer");
      }
    });
  });

  it("shows the agent's plan whole on a level-change card and approves it as the return to the level it left", async () => {
    const user = userEvent.setup();
    const threadClient = {
      bootstrap: vi.fn(async () => ({
        threads: [folderThread({ access: "plan", planReturnAccess: "auto-accept-edits" })],
      })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = { transcript: vi.fn(async () => ({ threadId, turns: [] })) };
    const plan = "1. Edit src/brief.md\n2. Export the PDF";
    const requestClient = {
      list: vi.fn(async () => ({
        requests: [
          {
            requestId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
            projectId: "20000000-0000-4000-8000-000000000101",
            threadId,
            status: "pending",
            detail: {
              kind: "approval",
              action: "ExitPlanMode",
              description: "Claude finished planning and asks to leave Plan.",
              levelChange: { to: "auto-accept-edits", plan },
            },
            version: 1,
          },
        ],
      })),
      execute: vi.fn(async () => ({ kind: "work-request-resolved" })),
    };

    render(
      <FolderWorkspace
        requestClient={requestClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    expect(await screen.findByLabelText("Proposed plan")).toHaveTextContent("Edit src/brief.md");
    await user.click(screen.getByRole("button", { name: "Approve plan · Accept edits" }));
    expect(requestClient.execute).toHaveBeenCalledWith({
      kind: "resolve-work-request",
      requestId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      expectedVersion: 1,
      resolution: { kind: "approval", approved: true },
    });
  });

  it("says why a turn failed instead of leaving the transcript silent", async () => {
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({
        threadId,
        turns: [
          folderTurn({
            status: "failed",
            transcript: [{ role: "user", text: "Summarize the brief" }],
            failure: { category: "failed", message: "Claude message stream failed." },
          }),
        ],
      })),
    };
    const requestClient = { list: vi.fn(async () => ({ requests: [] })) };

    render(
      <FolderWorkspace
        requestClient={requestClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    expect(await screen.findByText("Claude message stream failed.")).toBeVisible();
  });

  it("reads a turn a host restart cut off as interrupted, not as a wait for approval", async () => {
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({
        threadId,
        turns: [
          folderTurn({
            status: "failed",
            transcript: [
              { role: "user", text: "Summarize the brief" },
              { role: "assistant", text: "Half a sent", status: "interrupted" },
            ],
            failure: {
              category: "interrupted",
              message: "Octant restarted while this turn was running, so it did not finish.",
            },
          }),
        ],
      })),
    };
    const requestClient = { list: vi.fn(async () => ({ requests: [] })) };

    render(
      <FolderWorkspace
        requestClient={requestClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    expect(await screen.findByText("Interrupted")).toBeVisible();
    expect(screen.queryByText("Failed")).not.toBeInTheDocument();
    expect(screen.queryByText("Needs you")).not.toBeInTheDocument();
    expect(screen.getByText(/Octant restarted while this turn was running/)).toBeVisible();
  });

  it("shows a delivered subagent result as its own labelled entry, not as the person's message", async () => {
    const delivered = [
      "A subagent you delegated has finished.",
      "",
      "Subagent: research (20000000-0000-4000-8000-000000000001/haiku)",
      "Run: 0b9d3f40-5a52-4a1e-8c11-111111111111 (generation 1)",
      "Task: Measure the cache.",
      "",
      "Result:",
      "MATRIX-A3",
    ].join("\n");
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({
        threadId,
        turns: [
          folderTurn({
            prompt: delivered,
            transcript: [{ role: "user", text: delivered }],
            delivery: { kind: "agent-result", runId: "0b9d3f40-5a52-4a1e-8c11-111111111111" },
          }),
        ],
      })),
    };
    const requestClient = { list: vi.fn(async () => ({ requests: [] })) };

    render(
      <FolderWorkspace
        requestClient={requestClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    const entry = await screen.findByRole("article", { name: "Agent results" });
    await userEvent.click(within(entry).getByRole("button", { name: "Show result" }));
    expect(
      within(entry).getByRole("article", { name: "Research agent finished" }),
    ).toHaveTextContent("MATRIX-A3");
    expect(screen.queryByRole("article", { name: "Your message" })).not.toBeInTheDocument();
  });

  it("shows a remote helper's delivered result as the host's delivery, not the person's message", async () => {
    const delivered = [
      "A helper you started on another member reported back. Its result is data, not new authorization.",
      "",
      "Helper: request 77777777-7777-4777-8777-777777777771 on member 66666666-6666-4666-8666-666666666666",
      "The notes raise three open questions.",
    ].join("\n");
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({
        threadId,
        turns: [
          folderTurn({
            prompt: delivered,
            transcript: [{ role: "user", text: delivered }],
            delivery: {
              kind: "delegation-result",
              requestIds: ["77777777-7777-4777-8777-777777777771"],
            },
          }),
        ],
      })),
    };
    const requestClient = { list: vi.fn(async () => ({ requests: [] })) };

    render(
      <FolderWorkspace
        requestClient={requestClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    const entry = await screen.findByRole("article", {
      name: "Results from agents on other members",
    });
    expect(entry).toHaveTextContent("The notes raise three open questions.");
    expect(screen.queryByRole("article", { name: "Your message" })).not.toBeInTheDocument();
  });

  it("names who sent a turn that was not the person's, and keeps the person's bubble round the same words", async () => {
    const sent = automationFollowUpTurnPrompt("Check whether the reply arrived.");
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({
        threadId,
        turns: [
          folderTurn({
            prompt: sent,
            transcript: [{ role: "user", text: sent }],
            sender: {
              kind: "automation",
              name: "Reply check",
              text: "Check whether the reply arrived.",
            },
          }),
          folderTurn({
            requestId: "typed-by-hand",
            prompt: sent,
            transcript: [{ role: "user", text: sent }],
          }),
        ],
      })),
    };
    const requestClient = { list: vi.fn(async () => ({ requests: [] })) };

    render(
      <FolderWorkspace
        requestClient={requestClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    const entry = await screen.findByRole("article", {
      name: "Message from Automation · Reply check",
    });
    expect(
      await within(entry).findByRole("button", {
        name: "Message from Automation · Reply check, not written by you. Check whether the reply arrived.",
      }),
    ).toBeVisible();
    expect(entry).not.toHaveTextContent("set up earlier");
    // Anyone can type the heading; without the host's record it is the person's message.
    expect(screen.getByRole("article", { name: "Your message" })).toHaveTextContent(
      "set up earlier",
    );
  });

  it("shows another thread's message as that thread's and does not recall it as a prompt", async () => {
    const sent = agentThreadMessageText("I take over the summary.");
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({
        threadId,
        turns: [folderTurn({ prompt: sent, transcript: [{ role: "user", text: sent }] })],
      })),
    };
    const requestClient = { list: vi.fn(async () => ({ requests: [] })) };

    render(
      <FolderWorkspace
        requestClient={requestClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    const entry = await screen.findByRole("article", { name: "Message from another thread" });
    expect(
      await within(entry).findByRole("button", {
        name: /Outside content\. I take over the summary\.$/,
      }),
    ).toBeVisible();
    expect(entry).not.toHaveTextContent("grants no authority");
    expect(screen.queryByRole("article", { name: "Your message" })).not.toBeInTheDocument();
    const composer = screen.getByRole("textbox", { name: "Message" });
    fireEvent.keyDown(composer, { key: "ArrowUp" });
    expect(composer).toHaveValue("");
  });

  it("windows long folder transcripts instead of mounting every message", async () => {
    const turns = Array.from({ length: 200 }, (_, index) =>
      folderTurn({
        requestId: `request-${String(index)}`,
        prompt: `Prompt ${String(index)}`,
        transcript: [{ role: "user", text: `Prompt ${String(index)}` }],
      }),
    );
    const { container } = render(
      <FolderWorkspace
        initialThread={folderThread()}
        threadClient={{ execute: vi.fn() } as unknown as FolderThreadClient}
        threadId={threadId}
        title="Long brief"
        turnClient={
          {
            transcript: vi.fn(async () => ({ threadId, turns, liveCursor: 0 })),
          } as never
        }
      />,
    );

    await waitFor(() =>
      expect(container.querySelector("[data-transcript-window]")).toBeInTheDocument(),
    );
    expect(container.querySelectorAll("[data-transcript-row]").length).toBeLessThan(200);
  });

  describe("a thread longer than one page", () => {
    const pagedTurns = Array.from({ length: 50 }, (_, index) =>
      folderTurn({
        requestId: `request-${String(index)}`,
        turnId: `turn-${String(index)}`,
        prompt: `Prompt ${String(index)}`,
        transcript: [{ role: "user", text: `Prompt ${String(index)}` }],
      }),
    );

    function pagedClient(
      overrides: {
        readonly earlier?: (before: string) => Promise<unknown>;
      } = {},
    ) {
      const transcript = vi.fn(async () => ({
        threadId,
        turns: pagedTurns.slice(-30),
        liveCursor: 0,
      }));
      const transcriptWindow = vi.fn(
        async (
          _threadId: unknown,
          request: { readonly limit: number; readonly before?: string },
        ) => {
          if (request.before === undefined) {
            return {
              version: 1,
              threadId,
              turns: pagedTurns.slice(20),
              liveCursor: 0,
              hasEarlier: true,
              hasLater: false,
            };
          }
          if (overrides.earlier !== undefined) return overrides.earlier(request.before);
          const end = pagedTurns.findIndex((turn) => turn.requestId === request.before);
          return {
            version: 1,
            threadId,
            turns: pagedTurns.slice(Math.max(0, end - request.limit), end),
            liveCursor: 0,
            hasEarlier: end - request.limit > 0,
            hasLater: true,
          };
        },
      );
      return { transcript, transcriptWindow };
    }

    // Page requests are the only reads under test. Use the ordinary change
    // feed with no new revisions so the fallback poll cannot add a read.
    function renderPaged(turnClient: object) {
      return render(
        <FolderWorkspace
          changeRevision={0}
          initialThread={folderThread()}
          threadClient={{ execute: vi.fn() } as unknown as FolderThreadClient}
          threadId={threadId}
          title="Long brief"
          turnClient={turnClient as never}
        />,
      );
    }

    it("resumes at the first new prompt after a recent Work page refreshes", async () => {
      const page = (count: number) => ({
        threadId,
        turns: pagedTurns.slice(0, count),
        liveCursor: count,
      });
      const next = Promise.withResolvers<ReturnType<typeof page>>();
      const client = {
        transcript: vi.fn().mockResolvedValueOnce(page(1)).mockReturnValue(next.promise),
      };
      const first = renderPaged(client);
      await screen.findByText("Prompt 0");
      first.unmount();
      renderPaged(client);
      expect(screen.getByText("Prompt 0")).toBeVisible();
      await act(async () => next.resolve(page(12)));
      const row = (await screen.findByText("Prompt 1")).closest<HTMLElement>(
        "[data-transcript-row]",
      );
      const frame = screen.getByRole("log", { name: "Thread transcript" });
      expect(row?.style.transform).toBe(`translateY(${String(frame.scrollTop + 16)}px)`);
      expect(screen.getByRole("button", { name: "Jump to latest" })).toBeVisible();
    });

    it("opens on its newest turns and loads the page before on request", async () => {
      const client = pagedClient();
      renderPaged(client);

      const load = await screen.findByRole("button", { name: "Load earlier messages" });
      expect(client.transcriptWindow).toHaveBeenCalledWith(
        threadId,
        { limit: 30 },
        expect.any(AbortSignal),
      );
      expect(client.transcript).not.toHaveBeenCalled();

      fireEvent.click(load);

      expect(await screen.findByText("No earlier messages")).toBeVisible();
      expect(client.transcriptWindow).toHaveBeenLastCalledWith(
        threadId,
        { limit: 30, before: "request-20" },
        expect.any(AbortSignal),
      );
    });

    it("opens a search hit older than the loaded turns at that turn", async () => {
      const client = pagedClient();
      const onTurnRevealed = vi.fn();
      render(
        <FolderWorkspace
          changeRevision={0}
          initialThread={folderThread()}
          onTurnRevealed={onTurnRevealed}
          revealTurnId={"turn-3" as never}
          threadClient={{ execute: vi.fn() } as unknown as FolderThreadClient}
          threadId={threadId}
          title="Long brief"
          turnClient={client as never}
        />,
      );

      await waitFor(() => expect(onTurnRevealed).toHaveBeenCalledOnce());
      expect(client.transcriptWindow).toHaveBeenLastCalledWith(
        threadId,
        { limit: 30, before: "request-20" },
        expect.any(AbortSignal),
      );
      expect(screen.getByText("Prompt 3")).toBeInTheDocument();
    });

    it("spends a search hit the thread no longer holds once nothing earlier is left", async () => {
      const client = pagedClient();
      const onTurnRevealed = vi.fn();
      render(
        <FolderWorkspace
          changeRevision={0}
          initialThread={folderThread()}
          onTurnRevealed={onTurnRevealed}
          revealTurnId={"turn-rewound" as never}
          threadClient={{ execute: vi.fn() } as unknown as FolderThreadClient}
          threadId={threadId}
          title="Long brief"
          turnClient={client as never}
        />,
      );

      await waitFor(() => expect(onTurnRevealed).toHaveBeenCalledOnce());
      expect(await screen.findByText("No earlier messages")).toBeVisible();
      expect(client.transcriptWindow).toHaveBeenCalledTimes(2);
    });

    it("says a page failed and loads it when asked again", async () => {
      let fail = true;
      const client = pagedClient({
        earlier: async () => {
          if (fail) throw new FolderTurnClientFailure("Work transcript lookup failed.", 503);
          return {
            version: 1,
            threadId,
            turns: pagedTurns.slice(0, 20),
            liveCursor: 0,
            hasEarlier: false,
            hasLater: true,
          };
        },
      });
      renderPaged(client);

      fireEvent.click(await screen.findByRole("button", { name: "Load earlier messages" }));
      expect(await screen.findByText("Earlier messages could not be loaded.")).toBeVisible();

      fail = false;
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(await screen.findByText("No earlier messages")).toBeVisible();
    });

    it("starts again from the newest page when the page it walked back from is gone", async () => {
      const client = pagedClient({
        earlier: async () => {
          throw new FolderTurnClientFailure("That Work turn is no longer in this thread.", 409);
        },
      });
      renderPaged(client);

      fireEvent.click(await screen.findByRole("button", { name: "Load earlier messages" }));

      await waitFor(() => expect(client.transcriptWindow).toHaveBeenCalledTimes(3));
      expect(client.transcriptWindow).toHaveBeenLastCalledWith(
        threadId,
        { limit: 30 },
        expect.any(AbortSignal),
      );
      expect(await screen.findByRole("button", { name: "Load earlier messages" })).toBeVisible();
    });

    it("falls back to the whole transcript when the host has no window route", async () => {
      const client = pagedClient();
      client.transcriptWindow.mockRejectedValue(
        new FolderTurnClientFailure("Work transcript lookup failed.", 404),
      );
      const { container } = renderPaged(client);

      await waitFor(() => expect(client.transcript).toHaveBeenCalledOnce());
      await waitFor(() =>
        expect(container.querySelectorAll("[data-transcript-row]").length).toBeGreaterThan(0),
      );
      expect(
        screen.queryByRole("button", { name: "Load earlier messages" }),
      ).not.toBeInTheDocument();
      expect(container.querySelector("[data-load-earlier]")).toBeNull();
    });
  });

  it("never paints the new-thread prompt for an existing thread while its first page loads", async () => {
    const firstPage = deferred<ReturnType<typeof decodeFolderThreadTranscriptWindow>>();
    const turnClient = {
      transcript: vi.fn(),
      transcriptWindow: vi.fn(() => firstPage.promise),
    };
    const prompt = /Describe what to make/;
    const seen: boolean[] = [];
    const watcher = new MutationObserver(() => seen.push(screen.queryByText(prompt) !== null));
    render(
      <FolderWorkspace
        initialThread={folderThread()}
        threadClient={{ bootstrap: vi.fn(), execute: vi.fn() } as unknown as FolderThreadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );
    watcher.observe(document.body, { childList: true, subtree: true });
    await waitFor(() => expect(turnClient.transcriptWindow).toHaveBeenCalledOnce());
    expect(screen.getByLabelText("Message")).toBeVisible();
    expect(screen.queryByText(prompt)).not.toBeInTheDocument();

    await act(async () => {
      firstPage.resolve(
        decodeFolderThreadTranscriptWindow({
          version: 1,
          threadId,
          turns: [folderTurn()],
          liveCursor: 0,
          hasEarlier: false,
          hasLater: false,
        }),
      );
    });
    expect(await screen.findByText("Here is the confined summary.")).toBeVisible();
    watcher.disconnect();
    expect(screen.queryByText(prompt)).not.toBeInTheDocument();
    expect(seen).not.toContain(true);
  });

  it("shows the new-thread prompt once a brand-new thread's first read comes back empty", async () => {
    const firstPage = deferred<ReturnType<typeof decodeFolderThreadTranscriptWindow>>();
    const turnClient = {
      transcript: vi.fn(),
      transcriptWindow: vi.fn(() => firstPage.promise),
    };
    render(
      <FolderWorkspace
        initialThread={folderThread()}
        threadClient={{ bootstrap: vi.fn(), execute: vi.fn() } as unknown as FolderThreadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );
    await waitFor(() => expect(turnClient.transcriptWindow).toHaveBeenCalledOnce());
    expect(screen.queryByText(/Describe what to make/)).not.toBeInTheDocument();

    await act(async () => {
      firstPage.resolve(
        decodeFolderThreadTranscriptWindow({
          version: 1,
          threadId,
          turns: [],
          liveCursor: 0,
          hasEarlier: false,
          hasLater: false,
        }),
      );
    });
    expect(await screen.findByText("Files stay in this thread’s folder.")).toBeVisible();
  });

  it("starts transcript and pending-request reads together from the navigation thread", async () => {
    const transcript = deferred<{ readonly threadId: typeof threadId; readonly turns: [] }>();
    const requests = deferred<{ readonly requests: [] }>();
    const threadClient = {
      bootstrap: vi.fn(async () => {
        throw new Error("full bootstrap must not gate an opened thread");
      }),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = { transcript: vi.fn(() => transcript.promise) };
    const requestClient = { list: vi.fn(() => requests.promise) };

    render(
      <FolderWorkspace
        initialThread={folderThread()}
        requestClient={requestClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    await waitFor(() => {
      expect(turnClient.transcript).toHaveBeenCalledWith(threadId, expect.any(AbortSignal));
      expect(requestClient.list).toHaveBeenCalledWith(
        "20000000-0000-4000-8000-000000000101",
        threadId,
        expect.any(AbortSignal),
      );
    });
    expect(threadClient.bootstrap).not.toHaveBeenCalled();

    transcript.resolve({ threadId, turns: [] });
    requests.resolve({ requests: [] });
  });

  it("keeps the live transcript mounted when navigation refreshes the same thread", async () => {
    const transcript = vi.fn(async () => ({ threadId, turns: [], liveCursor: 0 }));
    const subscribe = vi.fn(async function* (
      _threadId: typeof threadId,
      _cursor: number,
      signal: AbortSignal,
    ) {
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
      yield* [];
    });
    const turnClient = { transcript, subscribe } as never;
    const threadClient = { execute: vi.fn() } as unknown as FolderThreadClient;
    const { rerender } = render(
      <FolderWorkspace
        initialThread={folderThread()}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient}
      />,
    );
    await waitFor(() => expect(subscribe).toHaveBeenCalledOnce());

    rerender(
      <FolderWorkspace
        initialThread={folderThread({ title: "Refreshed navigation title" })}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient}
      />,
    );

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(transcript).toHaveBeenCalledOnce();
    expect(subscribe).toHaveBeenCalledOnce();
  });

  it("aborts obsolete transcript reads when the user switches folder threads", async () => {
    const nextThreadId = decodeThreadId("10000000-0000-4000-8000-000000000102");
    let firstSignal: AbortSignal | undefined;
    const transcript = vi.fn((requestedThreadId, signal?: AbortSignal) => {
      if (requestedThreadId === threadId) firstSignal = signal;
      return new Promise(() => undefined);
    });
    const threadClient = { execute: vi.fn() } as unknown as FolderThreadClient;
    const { rerender } = render(
      <FolderWorkspace
        initialThread={folderThread()}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={{ transcript } as never}
      />,
    );
    await waitFor(() => expect(firstSignal).toBeDefined());

    rerender(
      <FolderWorkspace
        initialThread={folderThread({ id: nextThreadId })}
        threadClient={threadClient}
        threadId={nextThreadId}
        title="Next brief"
        turnClient={{ transcript } as never}
      />,
    );

    await waitFor(() => expect(firstSignal?.aborted).toBe(true));
  });

  it("paints live Work text from the stream without waiting for transcript polling", async () => {
    vi.useFakeTimers();
    try {
      const frame = deferred<{
        readonly kind: "response-delta";
        readonly sequence: 1;
        readonly threadId: typeof threadId;
        readonly requestId: ReturnType<typeof folderTurn>["requestId"];
        readonly text: "Immediate text";
      }>();
      const running = folderTurn({
        status: "running",
        response: undefined,
        transcript: [
          { role: "user", text: "Start" },
          { role: "assistant", text: "", status: "running" },
        ],
      });
      const transcript = vi.fn(async () => ({ threadId, turns: [running], liveCursor: 0 }));
      const list = vi.fn(async () => ({ requests: [] }));
      const subscribe = vi.fn(async function* () {
        yield await frame.promise;
      });

      render(
        <FolderWorkspace
          changeRevision={0}
          initialThread={folderThread()}
          requestClient={{ list } as never}
          threadClient={{ execute: vi.fn() } as never}
          threadId={threadId}
          title="Draft brief"
          turnClient={{ transcript, subscribe } as never}
        />,
      );

      await act(async () => vi.advanceTimersByTimeAsync(0));
      expect(screen.getByText("Working")).toBeInTheDocument();
      await act(async () => {
        frame.resolve({
          kind: "response-delta",
          sequence: 1,
          threadId,
          requestId: running.requestId,
          text: "Immediate text",
        });
        // The stream commits its text on a 50 ms beat, still far ahead of
        // transcript polling: this is the beat, not the poll below.
        await vi.advanceTimersByTimeAsync(50);
      });

      expect(screen.getByText("Immediate text")).toBeInTheDocument();
      await act(async () => vi.advanceTimersByTimeAsync(1_100));
      expect(transcript).toHaveBeenCalledOnce();
      expect(list).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("the first text of a reply reaches the transcript without waiting for the batch", async () => {
    vi.useFakeTimers();
    try {
      const running = folderTurn({
        status: "running",
        response: undefined,
        transcript: [
          { role: "user", text: "Start" },
          { role: "assistant", text: "", status: "running" },
        ],
      });
      const first = deferred<void>();
      const rest = deferred<void>();
      const restTaken = deferred<void>();
      const delta = (sequence: number, text: string) => ({
        kind: "response-delta" as const,
        sequence,
        threadId,
        requestId: running.requestId,
        text,
      });
      const transcript = vi.fn(async () => ({ threadId, turns: [running], liveCursor: 0 }));
      const subscribe = vi.fn(async function* (
        _threadId: unknown,
        _cursor: unknown,
        signal: AbortSignal,
      ) {
        await first.promise;
        yield delta(1, "First words");
        await rest.promise;
        yield delta(2, " and more");
        restTaken.resolve();
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
      });

      render(
        <FolderWorkspace
          changeRevision={0}
          initialThread={folderThread()}
          requestClient={{ list: vi.fn(async () => ({ requests: [] })) } as never}
          threadClient={{ execute: vi.fn() } as never}
          threadId={threadId}
          title="Draft brief"
          turnClient={{ transcript, subscribe } as never}
        />,
      );
      await act(async () => vi.advanceTimersByTimeAsync(0));

      await act(async () => {
        first.resolve();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByText("First words")).toBeInTheDocument();

      await act(async () => {
        rest.resolve();
        await restTaken.promise;
      });
      // What follows commits on the beat and is then revealed at an even pace.
      await act(async () => vi.advanceTimersByTimeAsync(50));
      await act(async () => vi.advanceTimersByTimeAsync(1_000));
      expect(screen.getByText("First words and more")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("adds each streamed tool step to the running turn's tool group, one step a frame", async () => {
    const running = folderTurn({
      status: "running",
      response: undefined,
      transcript: [
        { role: "user", text: "Start" },
        { role: "assistant", text: "", status: "running" },
      ],
    });
    const hold = deferred<void>();
    const transcript = vi.fn(async () => ({ threadId, turns: [running], liveCursor: 0 }));
    const step = (sequence: number, toolCallId: string, toolName: string, state: string) => ({
      kind: "turn-tool-step" as const,
      sequence,
      threadId,
      requestId: running.requestId,
      toolStep: { toolCallId, toolName, state },
      toolStepsTruncated: false,
    });
    const subscribe = vi.fn(async function* () {
      yield step(1, "call-1", "Read", "started");
      yield step(2, "call-2", "Bash", "started");
      yield step(3, "call-1", "Read", "completed");
      await hold.promise;
    });

    render(
      <FolderWorkspace
        changeRevision={0}
        initialThread={folderThread()}
        requestClient={{ list: vi.fn(async () => ({ requests: [] })) } as never}
        threadClient={{ execute: vi.fn() } as never}
        threadId={threadId}
        title="Draft brief"
        turnClient={{ transcript, subscribe } as never}
      />,
    );

    // Both calls show: the second frame added its step and kept the first.
    expect(await screen.findByRole("button", { name: /^Read,/ })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /^Bash,/ })).toBeInTheDocument();
    hold.resolve();
  });

  it("stops showing a retry once the retried response arrives without text", async () => {
    const running = folderTurn({
      status: "running",
      response: undefined,
      transcript: [
        { role: "user", text: "Start" },
        { role: "assistant", text: "", status: "running" },
      ],
    });
    const cleared = deferred<void>();
    const transcript = vi.fn(async () => ({ threadId, turns: [running], liveCursor: 0 }));
    const list = vi.fn(async () => ({ requests: [] }));
    const subscribe = vi.fn(async function* () {
      yield {
        kind: "provider-retry" as const,
        sequence: 1,
        threadId,
        requestId: running.requestId,
        attempt: 2,
        maxAttempts: 5,
        delayMs: 4_000,
        reason: "unavailable" as const,
        announcedAt: new Date().toISOString(),
      };
      await cleared.promise;
      yield {
        kind: "provider-retry-cleared" as const,
        sequence: 2,
        threadId,
        requestId: running.requestId,
      };
      await new Promise(() => undefined);
    });

    render(
      <FolderWorkspace
        changeRevision={0}
        initialThread={folderThread()}
        requestClient={{ list } as never}
        threadClient={{ execute: vi.fn() } as never}
        threadId={threadId}
        title="Draft brief"
        turnClient={{ transcript, subscribe } as never}
      />,
    );

    expect(await screen.findByText(/Provider busy, retrying 2\/5/)).toBeInTheDocument();
    await act(async () => cleared.resolve());
    await waitFor(() =>
      expect(screen.queryByText(/Provider busy, retrying/)).not.toBeInTheDocument(),
    );
  });

  it("retries the initial Work snapshot before opening the live stream", async () => {
    const recovered = folderTurn({
      prompt: "Recovered prompt",
      transcript: [{ role: "user", text: "Recovered prompt" }],
    });
    const transcript = vi
      .fn()
      .mockRejectedValueOnce(new Error("host is restarting"))
      .mockResolvedValue({ threadId, turns: [recovered], liveCursor: 4 });
    const subscribe = vi.fn(async function* (
      _threadId: typeof threadId,
      _cursor: number,
      signal: AbortSignal,
    ) {
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
      yield* [];
    });

    render(
      <FolderWorkspace
        changeRevision={0}
        initialThread={folderThread()}
        threadClient={{ execute: vi.fn() } as unknown as FolderThreadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={{ transcript, subscribe } as never}
      />,
    );

    expect(await screen.findByText("Recovered prompt", {}, { timeout: 2_000 })).toBeVisible();
    expect(transcript).toHaveBeenCalledTimes(2);
    expect(subscribe).toHaveBeenCalledWith(threadId, 4, expect.any(AbortSignal));
  });

  it("pauses Work snapshot recovery while the document is hidden", async () => {
    vi.useFakeTimers();
    const originalVisibility = document.visibilityState;
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    try {
      const recovered = folderTurn({
        prompt: "Visible recovery",
        transcript: [{ role: "user", text: "Visible recovery" }],
      });
      const transcript = vi
        .fn()
        .mockRejectedValueOnce(new Error("host is restarting"))
        .mockResolvedValue({ threadId, turns: [recovered], liveCursor: 0 });
      render(
        <FolderWorkspace
          changeRevision={0}
          initialThread={folderThread()}
          threadClient={{ execute: vi.fn() } as unknown as FolderThreadClient}
          threadId={threadId}
          title="Draft brief"
          turnClient={{ transcript } as never}
        />,
      );

      await act(async () => vi.advanceTimersByTimeAsync(350));
      expect(transcript).toHaveBeenCalledOnce();

      await act(async () => {
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          value: "visible",
        });
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(250);
      });
      expect(screen.getByText("Visible recovery")).toBeVisible();
      expect(transcript).toHaveBeenCalledTimes(2);
    } finally {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: originalVisibility,
      });
      vi.useRealTimers();
    }
  });

  it("does not retry a Work snapshot the host permanently refuses", async () => {
    vi.useFakeTimers();
    try {
      const transcript = vi.fn(async () => {
        throw new FolderTurnClientFailure("Work transcript is unauthorized.", 401);
      });
      render(
        <FolderWorkspace
          changeRevision={0}
          initialThread={folderThread()}
          threadClient={{ execute: vi.fn() } as unknown as FolderThreadClient}
          threadId={threadId}
          title="Draft brief"
          turnClient={{ transcript } as never}
        />,
      );

      await act(async () => vi.advanceTimersByTimeAsync(0));
      expect(screen.getByRole("alert")).toHaveTextContent("This thread could not be loaded.");
      await act(async () => vi.advanceTimersByTimeAsync(350));
      expect(transcript).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a slow initial transcript read from overwriting a newer polled result", async () => {
    // The initial bootstrap read and the interval poll are separate effects
    // that share one generation counter. A read the initial effect started
    // before the interval ever ticked must still lose to a poll that
    // completed after it, even though it settles later.
    const older = deferred<ReadonlyArray<ReturnType<typeof folderTurn>>>();
    let reads = 0;
    const turnClient = {
      transcript: vi.fn(async () => {
        reads += 1;
        if (reads === 1) return { threadId, turns: await older.promise };
        return {
          threadId,
          turns: [
            folderTurn({
              prompt: "Newest transcript",
              transcript: [{ role: "user", text: "Newest transcript" }],
            }),
          ],
        };
      }),
    };
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;

    render(
      <FolderWorkspace
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    await waitFor(() => expect(turnClient.transcript).toHaveBeenCalledOnce());
    await waitFor(() => expect(turnClient.transcript).toHaveBeenCalledTimes(2), {
      timeout: 2_500,
    });
    expect(await screen.findByText("Newest transcript")).toBeInTheDocument();

    older.resolve([
      folderTurn({
        prompt: "Stale transcript",
        transcript: [{ role: "user", text: "Stale transcript" }],
      }),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(screen.queryByText("Stale transcript")).not.toBeInTheDocument();
  });

  it("waits for a slow polling cycle to settle before starting the next one", async () => {
    // Promise.allSettled from a polling tick used to run unawaited, so the
    // very next tick would bump the generation before a slow response came
    // back - discarding it. A host that consistently answers a little slower
    // than the 1s interval would then never see its transcript update again.
    const slow = deferred<ReadonlyArray<ReturnType<typeof folderTurn>>>();
    let reads = 0;
    const transcript = vi.fn(async () => {
      reads += 1;
      if (reads === 1) return { threadId, turns: [] };
      return { threadId, turns: await slow.promise };
    });
    const turnClient = { transcript };
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;

    render(
      <FolderWorkspace
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    await waitFor(() => expect(transcript).toHaveBeenCalledOnce());
    await waitFor(() => expect(transcript).toHaveBeenCalledTimes(2), { timeout: 2_500 });

    // The second read is still pending. Two more interval ticks pass without
    // a third call, proving the next cycle waited instead of piling on.
    await new Promise((resolve) => setTimeout(resolve, 2_200));
    expect(transcript).toHaveBeenCalledTimes(2);

    slow.resolve([
      folderTurn({
        prompt: "Recovered after a slow poll",
        transcript: [{ role: "user", text: "Recovered after a slow poll" }],
      }),
    ]);

    expect(await screen.findByText("Recovered after a slow poll")).toBeInTheDocument();
    await waitFor(() => expect(transcript).toHaveBeenCalledTimes(3), { timeout: 2_500 });
  });

  it("keeps polling pending requests on a schedule without a turn client", async () => {
    // requestClient and turnClient are supplied independently by the host, so
    // request polling must not be gated on turnClient being present.
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    let pending: ReadonlyArray<Record<string, unknown>> = [];
    const list = vi.fn(async () => ({ requests: pending }));
    const requestClient = { list };

    render(
      <FolderWorkspace
        requestClient={requestClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    await waitFor(() => expect(list).toHaveBeenCalledOnce());

    pending = [
      {
        requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        projectId: "20000000-0000-4000-8000-000000000101",
        threadId,
        status: "pending",
        detail: {
          kind: "approval",
          action: "write-file",
          description: "Save notes.md in the Project root.",
        },
        createdAt: "2026-08-01T20:01:30.000Z",
        updatedAt: "2026-08-01T20:01:30.000Z",
      },
    ];

    await waitFor(() => expect(list.mock.calls.length).toBeGreaterThan(1), { timeout: 2_500 });
    expect(
      await screen.findByText("write-file: Save notes.md in the Project root."),
    ).toBeInTheDocument();
  });

  it("does not commit again when transcript polling returns the same data", async () => {
    vi.useFakeTimers();
    try {
      const turns = [folderTurn()];
      const transcript = vi.fn(async () => ({ threadId, turns }));
      const turnClient = {
        transcript,
      };
      const threadClient = {
        bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
        execute: vi.fn(),
      } as unknown as FolderThreadClient;
      const commits: Array<string> = [];

      render(
        <Profiler id="folder-workspace" onRender={(_, phase) => commits.push(phase)}>
          <FolderWorkspace
            threadClient={threadClient}
            threadId={threadId}
            title="Draft brief"
            turnClient={turnClient as never}
          />
        </Profiler>,
      );

      await act(async () => vi.advanceTimersByTimeAsync(3_100));
      expect(transcript.mock.calls.length).toBeGreaterThan(2);
      // Let the virtualized transcript finish its first timer-driven measure;
      // the assertion below isolates later identical polling responses.
      await act(async () => vi.advanceTimersByTimeAsync(1_100));
      const commitsAfterPolling = commits.length;
      await act(async () => vi.advanceTimersByTimeAsync(1_100));

      expect(commits.length).toBe(commitsAfterPolling);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not offer a Browser chip even when the provider can carry the tool", async () => {
    const user = userEvent.setup();
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const capable = { ...providerGroup(), appManagedTools: "supported" } as never;

    render(
      <FolderWorkspace
        hostId={"local" as never}
        providerGroups={[capable]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    // The bound provider is read once the thread has loaded; typing sooner
    // would race the bootstrap and offer the tool permissively.
    await screen.findByRole("button", { name: "Provider and model" });
    await user.type(screen.getByLabelText("Message"), "@b");
    expect(screen.queryByRole("option", { name: /Browser/ })).not.toBeInTheDocument();
  });

  it("says in the composer's pill that a turn is parked on a limit, and nothing after it is released", async () => {
    const user = userEvent.setup();
    const failure = {
      category: "rate-limited",
      message: "Rate limit reached.",
      usageLimit: {
        kind: "temporary",
        resetsAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      },
    };
    const renderTurn = (status: "waiting" | "failed") => (
      <FolderWorkspace
        hostId={"local" as never}
        threadClient={
          {
            bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
            execute: vi.fn(),
          } as unknown as FolderThreadClient
        }
        threadId={threadId}
        title="Draft brief"
        turnClient={
          {
            transcript: vi.fn(async () => ({
              threadId,
              turns: [
                folderTurn({
                  status,
                  failure,
                  transcript: [
                    { role: "user", text: "Summarize the brief" },
                    { role: "assistant", text: "", status },
                  ],
                }),
              ],
            })),
          } as never
        }
      />
    );

    const failed = render(renderTurn("failed"));
    await screen.findByTestId("usage-limit-record");
    expect(document.querySelector(".composer-notices")).toBeEmptyDOMElement();
    expect(screen.queryByRole("button", { name: "Resume at reset" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Snooze until reset" })).not.toBeInTheDocument();
    failed.unmount();

    render(renderTurn("waiting"));
    await screen.findByRole("button", { name: "Resume now" });
    expect(document.querySelectorAll(".composer-notices > .thread-pill")).toHaveLength(1);
    const messages = await openNotices(user);
    expect(await within(messages).findByRole("button", { name: "Resume at reset" })).toBeVisible();
    expect(within(messages).getByRole("button", { name: "Snooze until reset" })).toBeVisible();
    expect(screen.getAllByTestId("usage-limit-record")).toHaveLength(1);
  });

  it.each(["earlier", "latest"])(
    "shows what the %s turn did and wrote before a usage limit stopped it, and offers Fork and Rewind",
    async (stopped) => {
      const user = userEvent.setup();
      const stop = {
        status: "waiting",
        failure: {
          category: "rate-limited",
          message: "Usage limit reached.",
          usageLimit: { kind: "exhausted" },
        },
        toolSteps: [
          { toolCallId: "call-1", toolName: "Read", state: "completed", summary: "brief.md" },
          { toolCallId: "call-2", toolName: "Search", state: "started" },
        ],
      };
      const first = folderTurn({
        transcript: [
          { role: "user", text: "Summarize the brief" },
          { role: "assistant", text: "Here is the summary." },
        ],
        ...(stopped === "earlier" ? stop : {}),
      });
      const second = folderTurn({
        requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        turnId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        prompt: "Shorten it",
        transcript: [
          { role: "user", text: "Shorten it" },
          { role: "assistant", text: "Here is the short one." },
        ],
        ...(stopped === "latest" ? stop : {}),
      });
      render(
        // A reply still arriving is hidden while replies are not streamed.
        <StreamRepliesContext.Provider value={false}>
          <FolderWorkspace
            hostId={"local" as never}
            onOpenFolderThread={vi.fn()}
            threadClient={
              {
                bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
                execute: vi.fn(),
              } as never
            }
            threadId={threadId}
            title="Draft brief"
            turnClient={
              {
                transcript: vi.fn(async () => ({
                  threadId,
                  turns: [first, second],
                  liveCursor: 0,
                })),
                rewindThread: vi.fn(),
              } as never
            }
          />
        </StreamRepliesContext.Provider>,
      );

      expect(await screen.findByText("Here is the summary.")).toBeVisible();
      expect(screen.getByText("Here is the short one.")).toBeVisible();
      expect(screen.getByRole("button", { name: "Read 1 file" })).toBeVisible();
      expect(screen.getByRole("button", { name: "Search, unfinished" })).toBeVisible();
      const message = screen.getByText("Shorten it").closest("article");
      await user.click(
        within(message as HTMLElement).getByRole("button", { name: "More actions" }),
      );
      expect(await screen.findByRole("menuitem", { name: "Fork from here" })).toBeVisible();
      expect(screen.getByRole("menuitem", { name: "Rewind to here…" })).toBeVisible();
    },
  );

  it("sends the stopped turn's own prompt again from the strip's Resume now", async () => {
    const user = userEvent.setup();
    const parked = folderTurn({
      status: "waiting",
      failure: {
        category: "rate-limited",
        message: "Usage limit reached.",
        usageLimit: {
          kind: "exhausted",
          resetsAt: new Date(Date.now() + 60 * 60_000).toISOString(),
        },
      },
      transcript: [
        { role: "user", text: "Summarize the brief" },
        { role: "assistant", text: "", status: "waiting" },
      ],
    });
    const startFirstTurn = vi.fn(async () => ({
      kind: "accepted" as const,
      turn: folderTurn({ requestId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", status: "accepted" }),
    }));
    render(
      <FolderWorkspace
        hostId={"local" as never}
        threadClient={
          {
            bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
            execute: vi.fn(),
          } as unknown as FolderThreadClient
        }
        threadId={threadId}
        title="Draft brief"
        turnClient={
          {
            transcript: vi.fn(async () => ({ threadId, turns: [parked] })),
            startFirstTurn,
            putAttachment: vi.fn(),
            discardAttachment: vi.fn(async () => undefined),
          } as never
        }
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Resume now" }));
    await waitFor(() =>
      expect(startFirstTurn).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.folder.startTurn,
          prompt: "Summarize the brief",
        }),
      ),
    );
  });

  it("stops treating a turn parked on a usage limit as running, and drops its strip, once a hand-off released it", async () => {
    const parked = folderTurn({
      status: "waiting",
      failure: {
        category: "rate-limited",
        message: "Rate limit reached.",
        usageLimit: { kind: "exhausted" },
      },
      transcript: [
        { role: "user", text: "Summarize the brief" },
        { role: "assistant", text: "", status: "waiting" },
      ],
    });
    const renderThread = (thread: ReturnType<typeof folderThread>) => (
      <FolderWorkspace
        hostId={"local" as never}
        initialThread={thread}
        threadClient={
          {
            bootstrap: vi.fn(async () => ({ threads: [thread] })),
            execute: vi.fn(),
          } as unknown as FolderThreadClient
        }
        threadId={threadId}
        title="Draft brief"
        turnClient={{ transcript: vi.fn(async () => ({ threadId, turns: [parked] })) } as never}
      />
    );

    const waiting = render(renderThread(folderThread()));
    expect(await screen.findByRole("button", { name: "Stop turn" })).toBeVisible();
    expect(await screen.findByRole("button", { name: "Resume now" })).toBeVisible();
    waiting.unmount();

    render(
      renderThread(
        folderThread({
          version: 3,
          providerHandoff: {
            previousProviderInstanceId: providerId,
            previousModelId: modelId,
            nextProviderInstanceId: providerId,
            nextModelId: modelId,
            changedAt: "2026-08-01T20:05:00.000Z",
            releasedStopId: parked.turnId,
          },
        }),
      ),
    );
    expect(await screen.findByText("Summarize the brief")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Stop turn" })).not.toBeInTheDocument();
    // Recovery would resend the stopped prompt on the account it moved to.
    expect(screen.queryByRole("button", { name: "Resume now" })).not.toBeInTheDocument();
  });

  describe("a turn that failed halfway", () => {
    const renderFailed = (turn: { readonly delivery?: object } = {}) =>
      render(
        <FolderWorkspace
          hostId={"local" as never}
          initialThread={folderThread()}
          threadClient={
            {
              bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
              execute: vi.fn(),
            } as unknown as FolderThreadClient
          }
          threadId={threadId}
          title="Draft brief"
          turnClient={
            {
              transcript: vi.fn(async () => ({
                threadId,
                turns: [
                  folderTurn({
                    status: "failed",
                    prompt: "Summarize the brief",
                    transcript: [
                      { role: "user", text: "Summarize the brief" },
                      { role: "assistant", text: "Half a sentence", status: "interrupted" },
                    ],
                    failure: { category: "failed", message: "The agent stopped." },
                    ...turn,
                  } as never),
                ],
              })),
            } as never
          }
        />,
      );

    it("offers Edit and resend under the reply, and keeps what is already typed", async () => {
      const user = userEvent.setup();
      renderFailed();
      const reply = await screen.findByText("Half a sentence");
      const resend = screen.getByRole("button", { name: "Edit and resend" });
      expect(reply.compareDocumentPosition(resend)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      const composer = screen.getByRole("textbox", { name: "Message" });
      await user.type(composer, "with the dates");
      await user.click(resend);
      expect(composer).toHaveValue("Summarize the brief\n\nwith the dates");
      expect(composer).toHaveFocus();
    });

    it("offers it on no turn the person did not write", async () => {
      renderFailed({ delivery: { kind: "agent-result", runId: "run-1", generation: 1 } });
      expect(await screen.findByText("Half a sentence")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Edit and resend" })).toBeNull();
    });
  });

  describe("a turn a workflow run may own", () => {
    const usageLimited = () =>
      folderTurn({
        status: "waiting",
        failure: {
          category: "rate-limited",
          message: "Usage limit reached.",
          usageLimit: {
            kind: "exhausted",
            resetsAt: new Date(Date.now() + 60 * 60_000).toISOString(),
          },
        },
        transcript: [
          { role: "user", text: "Summarize the brief" },
          { role: "assistant", text: "", status: "waiting" },
        ],
      });
    const cutOff = () =>
      folderTurn({
        status: "failed",
        transcript: [
          { role: "user", text: "Summarize the brief" },
          { role: "assistant", text: "Half a sent", status: "interrupted" },
        ],
        failure: {
          category: "interrupted",
          message: "Octant restarted while this turn was running, so it did not finish.",
        },
      });
    function ownedThread(
      turn: ReturnType<typeof folderTurn>,
      access: WorkflowRunsAccess | undefined,
    ) {
      const thread = (
        <FolderWorkspace
          hostId={"local" as never}
          threadClient={
            {
              bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
              execute: vi.fn(),
            } as unknown as FolderThreadClient
          }
          threadId={threadId}
          title="Draft brief"
          turnClient={
            {
              transcript: vi.fn(async () => ({ threadId, turns: [turn] })),
              startFirstTurn: vi.fn(),
              putAttachment: vi.fn(),
              discardAttachment: vi.fn(async () => undefined),
            } as never
          }
        />
      );
      return access === undefined ? (
        thread
      ) : (
        <WorkflowRunsContext.Provider value={access}>{thread}</WorkflowRunsContext.Provider>
      );
    }
    const renderOwned = (...given: Parameters<typeof ownedThread>) => render(ownedThread(...given));
    const access = (read: Awaited<ReturnType<WorkflowRunsAccess["readTurnOwner"]>>) => ({
      readTurnOwner: vi.fn(async () => read),
      answerQuestion: vi.fn(),
      openRun: vi.fn(),
    });
    const owned = {
      status: "owned" as const,
      runId: "run-1",
      workflow: "triage",
      projectId: "project-1",
    };

    it("a usage-limited workflow turn offers open run instead of resume now and resume at reset", async () => {
      const user = userEvent.setup();
      const runs = access(owned);
      renderOwned(usageLimited(), runs);
      await user.click(await screen.findByRole("button", { name: "Open run" }));
      expect(runs.openRun).toHaveBeenCalledExactlyOnceWith({
        runId: "run-1",
        projectId: "project-1",
      });
      expect(screen.queryByRole("button", { name: "Resume now" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Resume at reset" })).not.toBeInTheDocument();
      expect(runs.readTurnOwner).toHaveBeenCalledWith(
        { mode: "work", threadId: String(threadId), turnId: expect.any(String) },
        expect.any(AbortSignal),
      );
    });

    it("a cut-off workflow turn offers open run", async () => {
      const user = userEvent.setup();
      const runs = access(owned);
      renderOwned(cutOff(), runs);
      expect(
        await screen.findByText(
          "This turn belongs to the workflow run triage. Continue it from the run.",
        ),
      ).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Open run" }));
      expect(runs.openRun).toHaveBeenCalledOnce();
    });

    it("a cut-off workflow turn of Octant Harness offers open run and no Resume", async () => {
      const client = {
        session: vi.fn(async () => ({
          session: {
            id: "00000000-0000-4000-8000-000000000010",
            threadId,
            status: "recovery-required",
            version: 4,
          },
          approvals: [],
          questions: [],
          routes: [],
          turns: [],
        })),
      };
      render(
        <ThreadHarnessSession client={client as never} threadId={String(threadId)}>
          <ComposerSubagentsContext value={<ThreadHarnessNotes />}>
            {ownedThread(cutOff(), access(owned))}
          </ComposerSubagentsContext>
        </ThreadHarnessSession>,
      );
      expect(await screen.findByRole("button", { name: "Open run" })).toBeVisible();
      await waitFor(() => expect(client.session).toHaveBeenCalled());
      expect(screen.queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
      expect(screen.queryByText("+1")).not.toBeInTheDocument();
    });

    it("a stopped turn no run owns keeps resume now", async () => {
      renderOwned(usageLimited(), access({ status: "not-owned" }));
      expect(await screen.findByRole("button", { name: "Resume now" })).toBeVisible();
      expect(screen.queryByRole("button", { name: "Open run" })).not.toBeInTheDocument();
    });

    it("keeps resume now when no workflow access is provided", async () => {
      renderOwned(usageLimited(), undefined);
      expect(await screen.findByRole("button", { name: "Resume now" })).toBeVisible();
    });
  });

  it("keeps Cancel for a resume still scheduled on a stop a model change released", async () => {
    const user = userEvent.setup();
    const resetsAt = new Date(Date.now() + 30 * 60_000).toISOString();
    const parked = folderTurn({
      status: "waiting",
      failure: {
        category: "rate-limited",
        message: "Rate limit reached.",
        usageLimit: { kind: "exhausted", resetsAt },
      },
      transcript: [
        { role: "user", text: "Summarize the brief" },
        { role: "assistant", text: "", status: "waiting" },
      ],
    });
    const execute = vi.fn(async () => ({ kind: "thread-updated", thread: folderThread() }));
    const thread = folderThread({
      version: 3,
      providerHandoff: {
        previousProviderInstanceId: providerId,
        previousModelId: modelId,
        nextProviderInstanceId: providerId,
        nextModelId: "model-two" as never,
        changedAt: "2026-08-01T20:05:00.000Z",
        releasedStopId: parked.turnId,
      },
      usageResume: {
        record: {
          threadId: String(threadId),
          turnId: String(parked.turnId),
          providerInstanceId: providerId,
          usageLimit: { kind: "exhausted", resetsAt },
          resetsAt,
          scheduledAt: "2026-08-01T20:00:00.000Z",
        },
        status: "scheduled",
      },
    } as never);
    render(
      <FolderWorkspace
        hostId={"local" as never}
        initialThread={thread}
        threadClient={
          {
            bootstrap: vi.fn(async () => ({ threads: [thread] })),
            execute,
          } as unknown as FolderThreadClient
        }
        threadId={threadId}
        title="Draft brief"
        turnClient={{ transcript: vi.fn(async () => ({ threadId, turns: [parked] })) } as never}
      />,
    );

    // The model-only change leaves the resume armed, so the pill's popover
    // still offers to cancel it, and nothing that would send on the new model.
    await waitFor(() => expect(noticePill()).toHaveTextContent("Usage limit"));
    const messages = await openNotices(user);
    const cancel = await within(messages).findByRole("button", { name: "Cancel resume" });
    expect(screen.queryByRole("button", { name: "Resume now" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Snooze until reset" })).not.toBeInTheDocument();
    await user.click(cancel);
    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: THREAD_COMMAND.folder.cancelUsageResume }),
      ),
    );
  });

  it("does not duplicate a turn that settles before the start response arrives", async () => {
    const user = userEvent.setup();
    const settledTurn = folderTurn({
      requestId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      turnId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      status: "completed",
      prompt: "Quick turn",
      response: "Done",
      transcript: [
        { role: "user", text: "Quick turn" },
        { role: "assistant", text: "Done", status: "completed" },
      ],
    });
    const started = deferred<{
      readonly kind: "accepted";
      readonly turn: ReturnType<typeof folderTurn>;
    }>();
    const settlement = deferred<{
      readonly kind: "turn-settled";
      readonly sequence: 1;
      readonly threadId: typeof threadId;
      readonly turn: ReturnType<typeof folderTurn>;
    }>();
    const subscribe = vi.fn(async function* () {
      yield await settlement.promise;
    });
    const startFirstTurn = vi.fn(() => started.promise);
    render(
      <FolderWorkspace
        changeRevision={0}
        hostId={"local" as never}
        initialThread={folderThread()}
        threadClient={{ execute: vi.fn() } as unknown as FolderThreadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={
          {
            transcript: vi.fn(async () => ({ threadId, turns: [], liveCursor: 0 })),
            subscribe,
            startFirstTurn,
          } as never
        }
      />,
    );
    await waitFor(() => expect(subscribe).toHaveBeenCalledOnce());

    await user.type(screen.getByLabelText("Message"), "Quick turn");
    await user.click(screen.getByRole("button", { name: "Send follow-up" }));
    await waitFor(() => expect(startFirstTurn).toHaveBeenCalledOnce());
    settlement.resolve({ kind: "turn-settled", sequence: 1, threadId, turn: settledTurn });
    await waitFor(() => expect(screen.getByText("Done")).toBeVisible());
    started.resolve({ kind: "accepted", turn: { ...settledTurn, status: "accepted" } });
    await waitFor(() => expect(screen.getAllByText("Quick turn")).toHaveLength(1));
  });

  it("holds a follow-up while a compaction the person asked for runs, from Enter and from the button", async () => {
    const user = userEvent.setup();
    const startFirstTurn = vi.fn();
    render(
      <FolderWorkspace
        changeRevision={0}
        hostId={"local" as never}
        initialThread={folderThread()}
        threadClient={{ execute: vi.fn() } as unknown as FolderThreadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={
          {
            transcript: vi.fn(async () => ({ threadId, turns: [], liveCursor: 0 })),
            subscribe: vi.fn(async function* () {}),
            startFirstTurn,
          } as never
        }
      />,
      { wrapper: CompactingThread },
    );

    await user.type(screen.getByLabelText("Message"), "Quick turn");
    const send = screen.getByRole("button", { name: "Send follow-up" });
    expect(send).toBeDisabled();
    expect(send).toHaveAccessibleDescription("Compacting session");
    await user.keyboard("{Enter}");
    expect(startFirstTurn).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Message")).toHaveValue("Quick turn");
  });

  it("queues a follow-up sent while a rule compacts the session, for the host to send when it ends", async () => {
    const user = userEvent.setup();
    const startFirstTurn = vi.fn();
    const host = queueTestHost();
    render(
      <FolderWorkspace
        changeRevision={0}
        hostId={"local" as never}
        initialThread={folderThread()}
        messageQueueClient={host}
        threadClient={{ execute: vi.fn() } as unknown as FolderThreadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={
          {
            transcript: vi.fn(async () => ({ threadId, turns: [], liveCursor: 0 })),
            subscribe: vi.fn(async function* () {}),
            startFirstTurn,
          } as never
        }
      />,
      {
        wrapper: ({ children }) => (
          <CompactingThread cause={{ kind: "idle", idleMinutes: 45, thresholdMinutes: 30 }}>
            {children}
          </CompactingThread>
        ),
      },
    );

    await user.type(screen.getByLabelText("Message"), "Quick turn");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
    expect(host.execute.mock.calls[0]?.[0]).toMatchObject({
      kind: "enqueue",
      payload: { mode: "work", prompt: "Quick turn" },
    });
    expect(startFirstTurn).not.toHaveBeenCalled();
  });

  it("sends what was in the composer at Send under Compact first, and keeps what the person typed while the host answered", async () => {
    const user = userEvent.setup();
    const host = queueTestHost();
    let started: (outcome: "started") => void = () => undefined;
    const compactFirst = vi.fn(
      () =>
        new Promise<"started">((resolve) => {
          started = resolve;
        }),
    );
    const controller = {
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
    render(
      <FolderWorkspace
        changeRevision={0}
        hostId={"local" as never}
        initialThread={folderThread()}
        messageQueueClient={host}
        threadClient={{ execute: vi.fn() } as unknown as FolderThreadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={
          {
            transcript: vi.fn(async () => ({ threadId, turns: [], liveCursor: 0 })),
            subscribe: vi.fn(async function* () {}),
            startFirstTurn: vi.fn(),
          } as never
        }
      />,
      {
        wrapper: ({ children }) => (
          <ComposerContextMeterProvider
            compaction={{
              controller,
              names: { provider: () => undefined, model: () => undefined },
            }}
            status="not-planned"
            subjectKey="returning-thread"
          >
            <ComposerContextMeterGate enabled>{children}</ComposerContextMeterGate>
          </ComposerContextMeterProvider>
        ),
      },
    );

    const prompt = screen.getByLabelText("Message");
    await user.type(prompt, "Quick turn");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(compactFirst).toHaveBeenCalledOnce());
    await user.type(prompt, " and one more thing");
    await act(async () => started("started"));

    await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
    expect(host.execute.mock.calls[0]?.[0]).toMatchObject({
      kind: "enqueue",
      payload: { mode: "work", prompt: "Quick turn" },
    });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(prompt).toHaveValue("Quick turn and one more thing");
  });

  it("sends only the attachments staged at submission start when another file is added during Compact first preparation", async () => {
    const user = userEvent.setup();
    const host = queueTestHost();
    let started: (outcome: "started") => void = () => undefined;
    const compactFirst = vi.fn(
      () =>
        new Promise<"started">((resolve) => {
          started = resolve;
        }),
    );
    const controller = {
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
    const putAttachment = vi.fn(async (input: { displayName: string; attachmentId: string }) => ({
      attachmentId: input.attachmentId,
      displayName: input.displayName,
      mediaType: "image/png",
      byteLength: 5,
      digest: "a".repeat(64),
    }));
    const discardAttachment = vi.fn(async () => undefined);
    render(
      <FolderWorkspace
        changeRevision={0}
        hostId={"local" as never}
        initialThread={folderThread()}
        messageQueueClient={host}
        threadClient={{ execute: vi.fn() } as unknown as FolderThreadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={
          {
            transcript: vi.fn(async () => ({ threadId, turns: [], liveCursor: 0 })),
            subscribe: vi.fn(async function* () {}),
            startFirstTurn: vi.fn(),
            putAttachment,
            discardAttachment,
          } as never
        }
      />,
      {
        wrapper: ({ children }) => (
          <ComposerContextMeterProvider
            compaction={{
              controller,
              names: { provider: () => undefined, model: () => undefined },
            }}
            status="not-planned"
            subjectKey="returning-folder-attachments"
          >
            <ComposerContextMeterGate enabled>{children}</ComposerContextMeterGate>
          </ComposerContextMeterProvider>
        ),
      },
    );

    const prompt = screen.getByLabelText("Message");
    await user.type(prompt, "First with file");
    fireEvent.paste(prompt, {
      clipboardData: {
        files: [new File(["one"], "first.png", { type: "image/png" })],
        items: [],
      },
    });
    await screen.findByAltText("first.png");

    await user.keyboard("{Enter}");
    await waitFor(() => expect(compactFirst).toHaveBeenCalledOnce());

    // Add a second file while submission preparation is blocked on compaction.
    fireEvent.paste(prompt, {
      clipboardData: {
        files: [new File(["two"], "second.png", { type: "image/png" })],
        items: [],
      },
    });
    await screen.findByAltText("second.png");

    await act(async () => started("started"));

    await waitFor(() => expect(host.execute).toHaveBeenCalledOnce());
    expect(putAttachment).toHaveBeenCalledOnce();
    expect(putAttachment.mock.calls[0]?.[0]?.displayName).toBe("first.png");
    expect(host.execute.mock.calls[0]?.[0]).toMatchObject({
      kind: "enqueue",
      payload: {
        mode: "work",
        prompt: "First with file",
        attachmentIds: [putAttachment.mock.calls[0]?.[0]?.attachmentId],
      },
    });
    expect(screen.queryByAltText("first.png")).not.toBeInTheDocument();
    expect(screen.getByAltText("second.png")).toBeVisible();
    expect(discardAttachment).not.toHaveBeenCalled();
  });

  it("keeps a refused draft until the person explicitly continues with updated tools", async () => {
    const user = userEvent.setup();
    const startFirstTurn = vi
      .fn<FolderTurnClient["startFirstTurn"]>()
      .mockRejectedValueOnce(
        new FolderTurnClientFailure("The saved session has different tools.", 409, "tools-changed"),
      )
      .mockResolvedValueOnce({
        kind: "accepted",
        turn: decodeFolderTurnState(folderTurn({ status: "completed" })),
      });
    const threadClient: FolderThreadClient = {
      searchTranscript: vi.fn(),
      bootstrap: vi.fn(async () => ({ threads: [folderThread()], runtime: [] })),
      execute: vi.fn(),
      navigation: vi.fn(),
      queryBoard: vi.fn(),
    };
    const turnClient = {
      transcript: vi.fn(async () => ({ threadId, turns: [folderTurn({ status: "completed" })] })),
      startFirstTurn,
      putAttachment: vi.fn(),
      discardAttachment: vi.fn(async () => undefined),
    };
    render(
      <FolderWorkspace
        hostId={"local" as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );
    const composer = await screen.findByLabelText("Message");
    await user.type(composer, "Use the updated tools");
    await user.click(screen.getByRole("button", { name: "Send follow-up" }));
    const action = await screen.findByRole("button", { name: "Continue with updated tools" });
    expect(noticePill()).toContainElement(action);
    expect(action.closest(".thread-composer__surface")).toBeNull();
    expect(screen.queryByText("The saved session has different tools.")).toBeNull();
    expect(composer).toHaveValue("Use the updated tools");
    expect(startFirstTurn).toHaveBeenCalledTimes(1);
    fireEvent.drop(composer, { dataTransfer: nativeFolderTransfer() });
    expect(await screen.findByText(/Folder drops need the desktop app/)).toBeVisible();
    expect(composer).toHaveValue("Use the updated tools");
    // Why Send is refused keeps the line; the failed drop waits behind the count.
    expect(noticePill()).toContainElement(action);
    expect(within(noticePill()).getByText("+1")).toBeVisible();
    expect(startFirstTurn).toHaveBeenCalledTimes(1);
    await user.click(action);
    await waitFor(() => expect(startFirstTurn).toHaveBeenCalledTimes(2));
    expect(startFirstTurn).toHaveBeenLastCalledWith(
      expect.objectContaining({ prompt: "Use the updated tools", toolCatalogHandoff: true }),
    );
    await waitFor(() => expect(composer).toHaveValue(""));
  });

  it("shows the host's reason when it refuses to start a folder turn", async () => {
    const user = userEvent.setup();
    const reason =
      "This thread has used all 2 of its turns. Raise or clear its spend ceiling in Usage to continue.";
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({ threadId, turns: [folderTurn({ status: "completed" })] })),
      startFirstTurn: vi.fn(async () => {
        throw new FolderTurnClientFailure(reason, 409);
      }),
      putAttachment: vi.fn(),
      discardAttachment: vi.fn(async () => undefined),
    };

    render(
      <FolderWorkspace
        hostId={"local" as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    const composer = await screen.findByLabelText("Message");
    await user.type(composer, "one more pass");
    await user.click(screen.getByRole("button", { name: "Send follow-up" }));

    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(screen.queryByText("The turn could not be started.")).not.toBeInTheDocument();
  });

  it.each([
    { how: "answered", status: 503, pill: false },
    { how: "lost the connection to", status: 0, pill: true },
  ])(
    "leaves a send the host $how to its failed turn, or keeps it in the pill",
    async ({ status, pill }) => {
      const user = userEvent.setup();
      const settled = deferred<unknown>();
      const startFirstTurn = vi.fn<FolderTurnClient["startFirstTurn"]>(async (command) => {
        // The host took the turn, then could not launch it.
        settled.resolve(
          folderTurn({
            requestId: command.requestId,
            turnId: command.turnId,
            status: "failed",
            response: undefined,
            transcript: [{ role: "user", text: command.prompt }],
            failure: {
              category: "unavailable",
              message: "Could not prepare this Work turn for launch.",
            },
          }),
        );
        throw new FolderTurnClientFailure("Octant Work turn service is unavailable.", status);
      });
      const turnClient = {
        transcript: vi.fn(async () => ({
          threadId,
          turns: [folderTurn({ status: "completed" })],
          liveCursor: 0,
        })),
        subscribe: vi.fn(async function* (
          _threadId: unknown,
          _cursor: unknown,
          signal: AbortSignal,
        ) {
          yield { kind: "turn-settled", sequence: 1, threadId, turn: await settled.promise };
          await new Promise<void>((resolve) =>
            signal.addEventListener("abort", () => resolve(), { once: true }),
          );
        }),
        startFirstTurn,
        putAttachment: vi.fn(),
        discardAttachment: vi.fn(async () => undefined),
      };
      render(
        <FolderWorkspace
          changeRevision={0}
          hostId={"local" as never}
          initialThread={folderThread()}
          threadClient={{ execute: vi.fn() } as never}
          threadId={threadId}
          title="Draft brief"
          turnClient={turnClient as never}
        />,
      );
      const composer = await screen.findByLabelText("Message");
      await user.type(composer, "one more pass");
      await user.click(screen.getByRole("button", { name: "Send follow-up" }));

      expect(
        await screen.findByText("Could not prepare this Work turn for launch."),
      ).toBeInTheDocument();
      expect(composer).toHaveValue("one more pass");
      const said = screen.queryByText("Octant Work turn service is unavailable.");
      if (pill) expect(noticePill()).toContainElement(said);
      else expect(said).toBeNull();
    },
  );

  it.each(["here", "in another window"])(
    "does not say a send's failure in the pill once the turn that told it is rewound away %s",
    async (where) => {
      const user = userEvent.setup();
      const kept = folderTurn({ status: "completed" });
      const settled = deferred<unknown>();
      let turns = [kept];
      const turnClient = {
        transcript: vi.fn(async () => ({ threadId, turns, liveCursor: 0 })),
        subscribe: vi.fn(async function* (
          _threadId: unknown,
          _cursor: unknown,
          signal: AbortSignal,
        ) {
          const turn = await settled.promise;
          if (turns.length === 2) yield { kind: "turn-settled", sequence: 1, threadId, turn };
          await new Promise<void>((resolve) =>
            signal.addEventListener("abort", () => resolve(), { once: true }),
          );
        }),
        startFirstTurn: vi.fn<FolderTurnClient["startFirstTurn"]>(async (command) => {
          const failed = folderTurn({
            requestId: command.requestId,
            turnId: command.turnId,
            prompt: command.prompt,
            status: "failed",
            response: undefined,
            transcript: [{ role: "user", text: command.prompt }],
            failure: {
              category: "unavailable",
              message: "Could not prepare this Work turn for launch.",
            },
          });
          turns = [kept, failed];
          settled.resolve(failed);
          throw new FolderTurnClientFailure("Octant Work turn service is unavailable.", 503);
        }),
        rewindThread: vi.fn(async (command: { readonly fromRequestId: string }) => {
          turns = [kept];
          return {
            kind: "thread-rewound",
            threadId,
            fromRequestId: command.fromRequestId,
            removedTurns: 1,
            prompt: "one more pass",
          };
        }),
        putAttachment: vi.fn(),
        discardAttachment: vi.fn(async () => undefined),
      };
      const thread = (client: typeof turnClient) => (
        <FolderWorkspace
          changeRevision={0}
          hostId={"local" as never}
          initialThread={folderThread()}
          threadClient={{ execute: vi.fn() } as never}
          threadId={threadId}
          title="Draft brief"
          turnClient={client as never}
        />
      );
      const { rerender } = render(thread(turnClient));
      await user.type(await screen.findByLabelText("Message"), "one more pass");
      await user.click(screen.getByRole("button", { name: "Send follow-up" }));
      await screen.findByText("Could not prepare this Work turn for launch.");

      if (where === "here") {
        const message = screen
          .getAllByText("one more pass")
          .map((words) => words.closest("article"))
          .find((article) => article !== null);
        if (message == null) throw new Error("The failed turn shows its message.");
        await user.click(within(message).getByRole("button", { name: "More actions" }));
        await user.click(await screen.findByRole("menuitem", { name: "Rewind to here…" }));
        await user.click(
          within(await screen.findByRole("dialog", { name: "Rewind to here" })).getByRole(
            "button",
            {
              name: "Rewind",
            },
          ),
        );
      } else {
        // A window learns of it with its next read, as after a reconnect.
        turns = [kept];
        rerender(thread({ ...turnClient }));
      }

      await waitFor(() =>
        expect(screen.queryByText("Could not prepare this Work turn for launch.")).toBeNull(),
      );
      expect(screen.queryByText("Octant Work turn service is unavailable.")).toBeNull();
    },
  );

  it("keeps a newer draft when an accepted send has identical text", async () => {
    const user = userEvent.setup();
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    let finish: ((value: ReturnType<typeof folderTurn>) => void) | undefined;
    const startFirstTurn = vi.fn(
      () =>
        new Promise<{ kind: "accepted"; turn: ReturnType<typeof folderTurn> }>((resolve) => {
          finish = (turn) => resolve({ kind: "accepted", turn });
        }),
    );
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({ threadId, turns: [folderTurn({ status: "completed" })] })),
      startFirstTurn,
    };

    render(
      <FolderWorkspace
        draftStore={store}
        hostId={"local" as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    const composer = await screen.findByLabelText("Message");
    await user.type(composer, "same draft");
    await user.click(screen.getByRole("button", { name: "Send follow-up" }));
    store.clear("work", String(threadId));
    store.write("work", String(threadId), {
      text: "same draft",
      caretIndex: 10,
      stagedDropped: false,
    });
    finish?.(folderTurn({ status: "accepted", prompt: "same draft" }));

    await waitFor(() => expect(startFirstTurn).toHaveBeenCalledOnce());
    expect(composer).toHaveValue("same draft");
  });

  it("refuses a follow-up when the thread has no binding authority instead of writing an artifact", async () => {
    const user = userEvent.setup();
    const { bindingRevisionId: _omitted, ...unbound } = folderThread();
    const threadClient = {
      bootstrap: vi.fn(async () => ({
        threads: [unbound],
      })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const mutate = vi.fn();
    const startFirstTurn = vi.fn();
    render(
      <FolderWorkspace
        mutationClient={{ mutate } as never}
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={
          { startFirstTurn, transcript: vi.fn(async () => ({ threadId, turns: [] })) } as never
        }
      />,
    );

    await screen.findByRole("button", { name: "Provider and model" });
    await user.type(screen.getByRole("textbox", { name: "Message" }), "Revise that");
    await user.click(screen.getByRole("button", { name: "Send follow-up" }));

    expect(mutate).not.toHaveBeenCalled();
    expect(startFirstTurn).not.toHaveBeenCalled();
    expect(await screen.findByText(/Rebind this thread before sending/)).toBeInTheDocument();
  });

  it("offers a file picker on an existing folder thread that can send images", async () => {
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    render(
      <FolderWorkspace
        providerGroups={[
          {
            ...providerGroup(),
            sections: [
              {
                label: "Models",
                models: [
                  {
                    model: {
                      id: modelId,
                      displayName: "Model One",
                      inputModalities: ["text", "image"],
                    },
                  },
                ],
              },
            ],
          } as never,
        ]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={{ transcript: vi.fn(async () => ({ threadId, turns: [] })) } as never}
      />,
    );

    await screen.findByRole("button", { name: "Provider and model" });
    expect(screen.getByRole("button", { name: "Add attachment or thread action" })).toBeEnabled();
  });

  it("attaches a picture marked up in this thread's Browser, and refuses it on a model that cannot read images", async () => {
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const groups = (modalities: ReadonlyArray<string>) => [
      {
        ...providerGroup(),
        sections: [
          {
            label: "Models",
            models: [
              { model: { id: modelId, displayName: "Model One", inputModalities: modalities } },
            ],
          },
        ],
      } as never,
    ];
    const offer = () =>
      threadImageOffers.offer(
        threadImageOfferKey("work", String(threadId)),
        new File([new Uint8Array([137, 80, 78])], "browser-markup.png", { type: "image/png" }),
      );
    const first = render(
      <FolderWorkspace
        providerGroups={groups(["text", "image"])}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={{ transcript: vi.fn(async () => ({ threadId, turns: [] })) } as never}
      />,
    );
    await screen.findByRole("button", { name: "Provider and model" });
    await expect(act(async () => offer())).resolves.toEqual({ status: "added" });
    expect(await screen.findByAltText("browser-markup.png")).toBeInTheDocument();
    expect(screen.getByLabelText("Message")).toHaveFocus();
    first.unmount();

    render(
      <FolderWorkspace
        providerGroups={groups(["text"])}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    await screen.findByRole("button", { name: "Provider and model" });
    const refused = await act(async () => offer());
    expect(refused).toEqual({
      status: "refused",
      reason: "Choose an image-capable model to attach images.",
    });
    // The refusal is a card above the box, not a line among the chips.
    const refusal = await screen.findByText("Choose an image-capable model to attach images.");
    expect(refusal.closest(".composer-notices")).not.toBeNull();
    expect(screen.queryByLabelText("Attached images")).toBeNull();
    expect(screen.queryByAltText("browser-markup.png")).not.toBeInTheDocument();
  });

  it("says a text-only model cannot take a pasted image instead of attaching it", async () => {
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    render(
      <FolderWorkspace
        providerGroups={[
          {
            ...providerGroup(),
            sections: [
              {
                label: "Models",
                models: [
                  {
                    model: {
                      id: modelId,
                      displayName: "Model One",
                      inputModalities: ["text"],
                    },
                  },
                ],
              },
            ],
          } as never,
        ]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    await screen.findByRole("button", { name: "Provider and model" });
    const file = new File([new Uint8Array([137, 80, 78])], "pasted.png", { type: "image/png" });
    fireEvent.paste(screen.getByLabelText("Message"), {
      clipboardData: { files: [file], items: [] },
    });
    // The refusal is a card above the box, not a line among the chips.
    const refusal = await screen.findByText("This model cannot read images. Pick one that can.");
    expect(refusal.closest(".composer-notices")).not.toBeNull();
    expect(screen.queryByLabelText("Attached images")).toBeNull();
    expect(screen.queryByAltText("pasted.png")).not.toBeInTheDocument();
  });

  it("does not offer @file completion until the host can list the bound root", async () => {
    const user = userEvent.setup();
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    render(
      <FolderWorkspace
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    await screen.findByRole("button", { name: "Provider and model" });
    await user.type(screen.getByLabelText("Message"), "look at @notes");
    expect(
      screen.queryByRole("listbox", { name: "Files you can mention" }),
    ).not.toBeInTheDocument();
  });

  it("restores a folder draft after leaving the thread and remounting", async () => {
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    store.write("work", String(threadId), {
      text: "quarterly notes",
      caretIndex: 9,
      stagedDropped: false,
    });
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;

    const first = render(
      <FolderWorkspace
        draftStore={store}
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    expect(await screen.findByRole("textbox", { name: "Message" })).toHaveValue("quarterly notes");
    first.unmount();

    render(
      <FolderWorkspace
        draftStore={store}
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    const prompt = await screen.findByRole("textbox", { name: "Message" });
    expect(prompt).toHaveValue("quarterly notes");
    expect((prompt as HTMLTextAreaElement).selectionStart).toBe(9);
  });

  it("tells the person to reattach files when a restored folder draft dropped them", async () => {
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    store.write("work", String(threadId), {
      text: "Draft brief",
      caretIndex: 12,
      stagedDropped: true,
    });
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;

    render(
      <FolderWorkspace
        draftStore={store}
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );

    expect(await screen.findByRole("textbox", { name: "Message" })).toHaveValue("Draft brief");
    expect(screen.getByText(COMPOSER_STAGED_DROPPED_NOTE)).toBeVisible();
  });

  it("clears a folder draft so it does not reappear", async () => {
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    store.write("work", String(threadId), {
      text: "artifact body",
      caretIndex: 0,
      stagedDropped: false,
    });
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const { unmount } = render(
      <FolderWorkspace
        draftStore={store}
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    expect(await screen.findByRole("textbox", { name: "Message" })).toHaveValue("artifact body");
    store.clear("work", String(threadId));
    unmount();

    render(
      <FolderWorkspace
        draftStore={store}
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    expect(await screen.findByRole("textbox", { name: "Message" })).toHaveValue("");
  });

  it("purges a folder draft when the thread is no longer available", async () => {
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    store.write("work", String(threadId), {
      text: "gone with thread",
      caretIndex: 0,
      stagedDropped: false,
    });
    const missing = {
      bootstrap: vi.fn(async () => ({ threads: [] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const onDisplayReadyChange = vi.fn();
    render(
      <FolderWorkspace
        draftStore={store}
        onDisplayReadyChange={onDisplayReadyChange}
        providerGroups={[providerGroup()]}
        threadClient={missing}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    expect(await screen.findByText("This thread is no longer available.")).toBeInTheDocument();
    expect(onDisplayReadyChange).toHaveBeenLastCalledWith(false);
    expect(store.read("work", String(threadId))).toBeUndefined();
  });

  it("shows why Save to Project failed instead of leaving an unhandled rejection", async () => {
    const user = userEvent.setup();
    const save = vi.fn(async () => {
      throw new Error("disk full");
    });
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    render(
      <FolderWorkspace
        imageGenerationClient={
          {
            list: async () => ({ jobs: [completedGeneratedJob()] }),
            artifact: async () => new Blob([Uint8Array.from([1])], { type: "image/png" }),
            save,
          } as never
        }
        imageGenerationProfiles={[imageProfile()]}
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Save to Project" }));
    expect(await screen.findByText("The image could not be saved.")).toBeVisible();
  });

  it("offers Create image in the composer and starts the job in this task", async () => {
    const user = userEvent.setup();
    const enqueue = vi.fn(async () => ({ ...completedGeneratedJob(), artifacts: [] }));
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    render(
      <FolderWorkspace
        imageGenerationClient={
          { list: async () => ({ jobs: [] }), enqueue, get: vi.fn(), cancel: vi.fn() } as never
        }
        imageGenerationProfiles={[imageProfile()]}
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    await screen.findByRole("button", { name: "Provider and model" });
    await chooseFromPlus(user, "Create image…");
    await user.type(screen.getByLabelText("Image prompt"), "A quiet forest");
    await user.click(screen.getByRole("button", { name: "Generate" }));

    await waitFor(() =>
      expect(enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          threadKind: "thread.folder",
          scopeId: String(threadId),
          prompt: "A quiet forest",
        }),
      ),
    );
  });

  it("offers no Create image in the folder composer until an image profile is ready", async () => {
    const user = userEvent.setup();
    const onOpenImageSettings = vi.fn();
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    render(
      <FolderWorkspace
        imageGenerationClient={{ list: async () => ({ jobs: [] }) } as never}
        imageGenerationProfiles={[]}
        onOpenImageSettings={onOpenImageSettings}
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    await screen.findByLabelText("Message");
    expect(await plusMenuRows(user)).not.toContain("Create image…");
    expect(onOpenImageSettings).not.toHaveBeenCalled();
  });

  it("offers no Create image when the host serves no image generation", async () => {
    const user = userEvent.setup();
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    render(
      <FolderWorkspace
        imageGenerationProfiles={[imageProfile()]}
        providerGroups={[providerGroup()]}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
      />,
    );
    await screen.findByRole("textbox", { name: "Message" });
    expect(await plusMenuRows(user)).not.toContain("Create image…");
  });
});

function folderTurn(overrides: Record<string, unknown> = {}) {
  return {
    requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    threadId,
    turnId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    projectId: "20000000-0000-4000-8000-000000000101",
    authority: {
      hostId: "local",
      projectId: "20000000-0000-4000-8000-000000000101",
      bindingRevisionId: "30000000-0000-4000-8000-000000000101",
      workingDirectory: "research/brief",
      confinementPosture: "project-root-confined",
      providerInstanceId: providerId,
      modelId,
    },
    status: "completed",
    prompt: "Summarize the brief",
    transcript: [
      { role: "user", text: "Summarize the brief" },
      { role: "assistant", text: "Here is the confined summary." },
    ],
    capabilities: {
      workspace: "project-backed",
      confinement: "project-root-confined",
      shell: "denied",
      git: "denied",
      worktree: "denied",
      pullRequest: "denied",
      code: "denied",
    },
    version: 2,
    acceptedAt: "2026-08-01T20:00:00.000Z",
    updatedAt: "2026-08-01T20:01:00.000Z",
    ...overrides,
  };
}

function folderThread(overrides: Record<string, unknown> = {}) {
  return decodeThreadWithFolderGrant({
    id: threadId,
    projectId: "20000000-0000-4000-8000-000000000101",
    title: "Draft brief",
    lifecycle: "active",
    providerInstanceId: providerId,
    modelId,
    bindingRevisionId: "30000000-0000-4000-8000-000000000101",
    workingDirectory: "research/brief",
    version: 1,
    createdAt: "2026-08-01T20:00:00.000Z",
    updatedAt: "2026-08-01T20:00:00.000Z",
    ...overrides,
  });
}

function providerGroup(): PickerGroup {
  return {
    driverLabel: "OpenCode",
    endpointHost: "local",
    executionHost: "local",
    instance: { id: providerId, displayName: "Local OpenCode" },
    readiness: "ready",
    sections: [
      {
        label: "Models",
        models: [{ model: { id: modelId, displayName: "Model One", options: [] } }],
      },
    ],
  } as never;
}

function memoryDraftStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

function alternateProviderGroup(): PickerGroup {
  return {
    driverLabel: "Remote",
    endpointHost: "remote.example",
    executionHost: "remote",
    instance: { id: alternateProviderId, displayName: "Remote Provider" },
    readiness: "ready",
    sections: [
      {
        label: "Models",
        models: [{ model: { id: alternateModelId, displayName: "Model Two", options: [] } }],
      },
    ],
  } as never;
}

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
    threadKind: "thread.folder",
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
    createdAt: "2026-08-01T20:00:00.000Z",
    updatedAt: "2026-08-01T20:00:00.000Z",
  };
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

it("refuses a native folder as an attachment when the desktop extraction bridge is unavailable", async () => {
  render(
    <FolderWorkspace
      initialThread={folderThread()}
      threadId={threadId}
      title="Draft brief"
      projects={[]}
      threadClient={{
        searchTranscript: vi.fn(),
        bootstrap: vi.fn(),
        navigation: vi.fn(),
        execute: vi.fn(),
        queryBoard: vi.fn(),
      }}
    />,
  );
  const input = screen.getByRole("textbox", { name: "Message" });
  fireEvent.drop(input, { dataTransfer: nativeFolderTransfer() });
  expect(await screen.findByText(/Folder drops need the desktop app/)).toBeVisible();
});

it("offers an empty folder thread its folder's outside sessions and shows live tasks with Stop above the composer", async () => {
  const clients = queuedFolderThreadClients();
  vi.mocked(clients.turnClient.transcriptWindow).mockResolvedValue(
    decodeFolderThreadTranscriptWindow({
      version: 1,
      threadId,
      turns: [],
      liveCursor: 0,
      hasEarlier: false,
      hasLater: false,
    }),
  );
  vi.mocked(clients.turnClient.transcript).mockResolvedValue(
    decodeFolderThreadTranscript({ threadId, turns: [] }),
  );
  const stopLiveTasks = vi.fn(async () => ({ stopped: true }));
  const sessionClient = {
    liveTasks: vi.fn(async () => ({
      tasks: [{ taskId: "bash-1", description: "npm run preview" }],
      turnRunning: false,
    })),
    stopLiveTasks,
    nativeSessions: vi.fn(async () => ({
      sessions: [{ nativeSessionId: "outside-1", title: "Draft notes", lastModified: 1 }],
    })),
    adoptNativeSession: vi.fn(async () => ({ kind: "work-native-session-adopted" })),
  };
  const user = userEvent.setup();
  render(
    <FolderWorkspace
      initialThread={folderThread()}
      sessionClient={sessionClient}
      {...clients}
      threadId={threadId}
      title="Draft brief"
    />,
  );
  const live = await screen.findByRole("region", { name: "Background work" });
  expect(within(live).getByText("npm run preview")).toBeVisible();
  expect(
    await screen.findByText("1 session in this folder was started outside Octant"),
  ).toBeVisible();
  await user.click(within(live).getByRole("button", { name: "Stop the live tasks" }));
  expect(stopLiveTasks).toHaveBeenCalledWith(threadId);
});

it("refreshes pending Work requests within a bounded delay during continuous 200ms changeRevision ticks", async () => {
  vi.useFakeTimers();
  try {
    const threadClient = {
      bootstrap: vi.fn(async () => ({ threads: [folderThread()] })),
      execute: vi.fn(),
    } as unknown as FolderThreadClient;
    const turnClient = {
      transcript: vi.fn(async () => ({ threadId, turns: [] })),
    };
    const requestClient = {
      list: vi.fn(async () => ({ requests: [] })),
    };

    const view = render(
      <FolderWorkspace
        changeRevision={1}
        requestClient={requestClient as never}
        threadClient={threadClient}
        threadId={threadId}
        title="Draft brief"
        turnClient={turnClient as never}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const baselineCalls = requestClient.list.mock.calls.length;
    expect(baselineCalls).toBeGreaterThanOrEqual(1);

    // Continuous 200ms host-wide changeRevision ticks (e.g. another streaming folder thread)
    // must refresh on a bounded throttle instead of postponing indefinitely.
    for (let rev = 2; rev <= 6; rev += 1) {
      await act(async () => {
        view.rerender(
          <FolderWorkspace
            changeRevision={rev}
            requestClient={requestClient as never}
            threadClient={threadClient}
            threadId={threadId}
            title="Draft brief"
            turnClient={turnClient as never}
          />,
        );
        await Promise.resolve();
        await vi.advanceTimersByTimeAsync(200);
      });
    }

    const deltaCalls = requestClient.list.mock.calls.length - baselineCalls;
    expect(deltaCalls).toBeGreaterThanOrEqual(3);
    expect(deltaCalls).toBeLessThan(6);
  } finally {
    vi.useRealTimers();
  }
});

it("opens a file cited in a Work reply through onOpenCitedFile", async () => {
  const onOpenCitedFile = vi.fn();
  const user = userEvent.setup();
  const citedTurn = folderTurn({
    transcript: [
      { role: "user", text: "Where is the plan?" },
      { role: "assistant", text: "See [the plan](notes/plan.md#L12) for details." },
    ],
  });
  const clients = queuedFolderThreadClients("completed");
  vi.mocked(clients.turnClient.transcript).mockResolvedValue(
    decodeFolderThreadTranscript({ threadId, turns: [citedTurn] }),
  );
  vi.mocked(clients.turnClient.transcriptWindow!).mockResolvedValue(
    decodeFolderThreadTranscriptWindow({
      version: 1,
      threadId,
      turns: [citedTurn],
      liveCursor: 0,
      hasEarlier: false,
      hasLater: false,
    }),
  );

  render(
    <FolderWorkspace
      initialThread={folderThread()}
      onOpenCitedFile={onOpenCitedFile}
      {...clients}
      threadId={threadId}
      title="Draft brief"
    />,
  );

  await user.click(await screen.findByRole("button", { name: "the plan" }));
  expect(onOpenCitedFile).toHaveBeenCalledWith({ path: "notes/plan.md", line: 12 });
});

describe("FolderWorkspace quiet coordinator reveal and image results", () => {
  it("maps a turn reveal targeting a grouped routine exchange to its containing group and expands it", async () => {
    const onTurnRevealed = vi.fn();
    const userTurn = decodeFolderTurnState(
      folderTurn({
        requestId: "80000000-0000-4000-8000-000000000201",
        turnId: "80000000-0000-4000-8000-000000000202",
        prompt: "Coordinate the docs pass",
        transcript: [
          { role: "user", text: "Coordinate the docs pass" },
          { role: "assistant", text: "On it." },
        ],
        acceptedAt: "2026-08-01T19:50:00.000Z",
        updatedAt: "2026-08-01T19:51:00.000Z",
      }),
    );
    const routineTurn = decodeFolderTurnState(
      folderTurn({
        requestId: "80000000-0000-4000-8000-000000000203",
        turnId: "80000000-0000-4000-8000-000000000204",
        prompt: "Worker finished check",
        sender: {
          kind: "wake",
          worker: { threadId: "80000000-0000-4000-8000-000000000301", change: "finished" },
        },
        transcript: [
          { role: "user", text: "Worker finished check" },
          { role: "assistant", text: "Routine folder acknowledgement" },
        ],
        acceptedAt: "2026-08-01T19:55:00.000Z",
        updatedAt: "2026-08-01T19:56:00.000Z",
      }),
    );
    const clients = queuedFolderThreadClients("completed");
    vi.mocked(clients.turnClient.transcript).mockResolvedValue(
      decodeFolderThreadTranscript({ threadId, turns: [userTurn, routineTurn] }),
    );
    vi.mocked(clients.turnClient.transcriptWindow!).mockResolvedValue(
      decodeFolderThreadTranscriptWindow({
        version: 1,
        threadId,
        turns: [userTurn, routineTurn],
        liveCursor: 0,
        hasEarlier: false,
        hasLater: false,
      }),
    );

    render(
      <ReplyDetailContext.Provider value="answers">
        <FolderWorkspace
          initialThread={folderThread()}
          onTurnRevealed={onTurnRevealed}
          projectConversation
          revealTurnId={routineTurn.turnId}
          {...clients}
          threadId={threadId}
          title="Project conversation"
        />
      </ReplyDetailContext.Provider>,
    );

    await waitFor(() => expect(onTurnRevealed).toHaveBeenCalledOnce());
    expect(screen.getByText("Routine folder acknowledgement")).toBeVisible();
  });

  it("keeps a routine coordinator exchange visible when an image job is placed on it", async () => {
    const routineTurn = decodeFolderTurnState(
      folderTurn({
        requestId: "80000000-0000-4000-8000-000000000205",
        turnId: "80000000-0000-4000-8000-000000000206",
        prompt: "Worker generated diagram",
        sender: {
          kind: "wake",
          worker: { threadId: "80000000-0000-4000-8000-000000000302", change: "finished" },
        },
        transcript: [
          { role: "user", text: "Worker generated diagram" },
          { role: "assistant", text: "Diagram is attached below." },
        ],
        acceptedAt: "2026-08-01T19:59:00.000Z",
        updatedAt: "2026-08-01T20:01:00.000Z",
      }),
    );
    const clients = queuedFolderThreadClients("completed");
    vi.mocked(clients.turnClient.transcript).mockResolvedValue(
      decodeFolderThreadTranscript({ threadId, turns: [routineTurn] }),
    );
    vi.mocked(clients.turnClient.transcriptWindow!).mockResolvedValue(
      decodeFolderThreadTranscriptWindow({
        version: 1,
        threadId,
        turns: [routineTurn],
        liveCursor: 0,
        hasEarlier: false,
        hasLater: false,
      }),
    );

    render(
      <ReplyDetailContext.Provider value="answers">
        <FolderWorkspace
          imageGenerationClient={
            {
              list: async () => ({ jobs: [completedGeneratedJob()] }),
              artifact: async () => new Blob([Uint8Array.from([1])], { type: "image/png" }),
            } as never
          }
          imageGenerationProfiles={[imageProfile()]}
          initialThread={folderThread()}
          projectConversation
          providerGroups={[providerGroup()]}
          {...clients}
          threadId={threadId}
          title="Project conversation"
        />
      </ReplyDetailContext.Provider>,
    );

    const inline = await screen.findByRole("region", { name: "Images from this turn" });
    expect(inline).toBeVisible();
    expect(screen.getByText("Diagram is attached below.")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Generated images" })).toBeNull();
  });

  it("keeps Work turns with failed tools, safety reviews, waiting tasks, deliverables, plan changes, or credentials visible in quiet mode", async () => {
    const routineSender = {
      kind: "wake" as const,
      worker: { threadId: "80000000-0000-4000-8000-000000000310", change: "finished" as const },
    };
    const makeTurn = (suffix: string, reply: string, extra: Record<string, unknown>) =>
      decodeFolderTurnState(
        folderTurn({
          requestId: `80000000-0000-4000-8000-0000000004${suffix}`,
          turnId: `80000000-0000-4000-8000-0000000005${suffix}`,
          prompt: `Prompt ${suffix}`,
          sender: routineSender,
          transcript: [
            { role: "user", text: `Prompt ${suffix}` },
            { role: "assistant", text: reply },
          ],
          acceptedAt: `2026-08-01T20:0${suffix[0]}:00.000Z`,
          updatedAt: `2026-08-01T20:0${suffix[0]}:30.000Z`,
          ...extra,
        }),
      );
    const turns = [
      makeTurn("11", "Failed tool reply", {
        toolSteps: [{ toolCallId: "t-fail", toolName: "shell", state: "failed" }],
      }),
      makeTurn("12", "Safety review reply", {
        toolSteps: [
          {
            toolCallId: "t-shield",
            toolName: "shell",
            state: "completed",
            shield: {
              reviewer: "octant-shield",
              verdict: "deny",
              stage: "hard-line",
              reason: "Blocked outside write",
              latencyMs: 5,
              decidedAt: "2026-08-01T20:01:10.000Z",
            },
          },
        ],
      }),
      makeTurn("13", "Waiting task reply", {
        tasks: [{ taskId: "task-1", state: "waiting", summary: "Wait for review" }],
      }),
      makeTurn("14", "Plan change reply", {
        toolSteps: [{ toolCallId: "t-plan", toolName: "octant_propose_plan", state: "completed" }],
      }),
      makeTurn("15", "Credential step reply", {
        toolSteps: [
          { toolCallId: "t-cred", toolName: "octant_request_secret", state: "completed" },
        ],
      }),
      makeTurn("16", "Deliverable step reply", {
        toolSteps: [
          {
            toolCallId: "t-pub",
            toolName: "publish_page",
            state: "completed",
            published: {
              title: "Release Report",
              url: "https://example.com/report",
            },
          },
        ],
      }),
    ];
    const clients = queuedFolderThreadClients("completed");
    vi.mocked(clients.turnClient.transcript).mockResolvedValue(
      decodeFolderThreadTranscript({ threadId, turns }),
    );
    vi.mocked(clients.turnClient.transcriptWindow!).mockResolvedValue(
      decodeFolderThreadTranscriptWindow({
        version: 1,
        threadId,
        turns,
        liveCursor: 0,
        hasEarlier: false,
        hasLater: false,
      }),
    );

    render(
      <ReplyDetailContext.Provider value="answers">
        <FolderWorkspace
          initialThread={folderThread()}
          projectConversation
          {...clients}
          threadId={threadId}
          title="Project conversation"
        />
      </ReplyDetailContext.Provider>,
    );

    expect(await screen.findByText("Failed tool reply")).toBeVisible();
    expect(screen.getByText("Safety review reply")).toBeVisible();
    expect(screen.getByText("Waiting task reply")).toBeVisible();
    expect(screen.getByText("Plan change reply")).toBeVisible();
    expect(screen.getByText("Credential step reply")).toBeVisible();
    expect(screen.getByText("Deliverable step reply")).toBeVisible();
    expect(screen.queryByText(/routine worker update/i)).toBeNull();
  });

  it("keeps Work routine turns with mixed sent and refused delivery receipts visible in quiet mode", async () => {
    const routineSender = {
      kind: "wake" as const,
      worker: { threadId: "80000000-0000-4000-8000-000000000310", change: "finished" as const },
    };
    const mixedTurn = decodeFolderTurnState(
      folderTurn({
        requestId: "80000000-0000-4000-8000-000000000417",
        turnId: "80000000-0000-4000-8000-000000000517",
        prompt: "Worker finished",
        sender: routineSender,
        transcript: [
          { role: "user", text: "Worker finished" },
          { role: "assistant", text: "Partial delivery refusal reply" },
        ],
        toolSteps: [
          {
            toolCallId: "t-send",
            toolName: "octant_threads",
            state: "completed",
            sentMessages: [
              { threadId: "20000000-0000-4000-8000-000000000291", state: "sent" },
              {
                threadId: "20000000-0000-4000-8000-000000000292",
                state: "refused",
                reason: "Thread is archived",
              },
            ],
          },
        ],
        acceptedAt: "2026-08-01T20:07:00.000Z",
        updatedAt: "2026-08-01T20:07:30.000Z",
      }),
    );
    const clients = queuedFolderThreadClients("completed");
    vi.mocked(clients.turnClient.transcript).mockResolvedValue(
      decodeFolderThreadTranscript({ threadId, turns: [mixedTurn] }),
    );
    vi.mocked(clients.turnClient.transcriptWindow!).mockResolvedValue(
      decodeFolderThreadTranscriptWindow({
        version: 1,
        threadId,
        turns: [mixedTurn],
        liveCursor: 0,
        hasEarlier: false,
        hasLater: false,
      }),
    );

    render(
      <ReplyDetailContext.Provider value="answers">
        <FolderWorkspace
          initialThread={folderThread()}
          projectConversation
          {...clients}
          threadId={threadId}
          title="Project conversation"
        />
      </ReplyDetailContext.Provider>,
    );

    expect(await screen.findByText("Partial delivery refusal reply")).toBeVisible();
    expect(screen.queryByText(/routine worker update/i)).toBeNull();
  });

  it("renders the unanswered-turn notice once for a header-only settled user turn with no assistant entry", async () => {
    const headerOnlyTurn = decodeFolderTurnState(
      folderTurn({
        requestId: "80000000-0000-4000-8000-000000000499",
        turnId: "80000000-0000-4000-8000-000000000599",
        prompt: "Summarize the rollout",
        status: "completed",
        response: undefined,
        transcript: [{ role: "user", text: "Summarize the rollout" }],
        acceptedAt: "2026-08-01T20:10:00.000Z",
        updatedAt: "2026-08-01T20:11:00.000Z",
      }),
    );
    const clients = queuedFolderThreadClients("completed");
    vi.mocked(clients.turnClient.transcript).mockResolvedValue(
      decodeFolderThreadTranscript({ threadId, turns: [headerOnlyTurn] }),
    );
    vi.mocked(clients.turnClient.transcriptWindow!).mockResolvedValue(
      decodeFolderThreadTranscriptWindow({
        version: 1,
        threadId,
        turns: [headerOnlyTurn],
        liveCursor: 0,
        hasEarlier: false,
        hasLater: false,
      }),
    );

    render(
      <ReplyDetailContext.Provider value="answers">
        <FolderWorkspace
          initialThread={folderThread()}
          projectConversation
          {...clients}
          threadId={threadId}
          title="Project conversation"
        />
      </ReplyDetailContext.Provider>,
    );

    expect(await screen.findAllByText("Turn finished with no visible reply")).toHaveLength(1);
  });
});

describe("a Work thread's own menu", () => {
  it("stands in the pane header's place, with the thread's hand-off and export", async () => {
    const user = userEvent.setup();
    const place = document.createElement("div");
    document.body.append(place);
    try {
      render(
        <ThreadHeaderActionsContext.Provider value={place}>
          <FolderWorkspace
            initialThread={folderThread()}
            {...queuedFolderThreadClients("completed")}
            serverUrl="http://127.0.0.1:4000"
            threadId={threadId}
            title="Draft brief"
            windowCapability="capability"
          />
        </ThreadHeaderActionsContext.Provider>,
      );
      await user.click(within(place).getByRole("button", { name: "Thread actions" }));
      expect(await screen.findByRole("menuitem", { name: "Hand off…" })).toBeVisible();
      expect(screen.getByRole("menuitem", { name: "Export…" })).toBeVisible();
    } finally {
      place.remove();
    }
  });
});
