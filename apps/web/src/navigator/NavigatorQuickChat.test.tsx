import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  decodeFolderlessThreadView,
  decodeFolderlessTurn,
  type FolderlessThreadCommandResult,
} from "@octant/contracts/folderless-threads";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { NavigatorAvatarContext } from "../bots/BotAvatar";
import { TranscriptDisplayMaskContext } from "../transcript/displayMask";
import { NavigatorPanel, type NavigatorPanelProps } from "./NavigatorPanel";
import {
  NAVIGATOR_THREAD_ID,
  navigatorConversation,
  navigatorSnapshot,
} from "./navigatorConversation.test-fixture";

afterEach(cleanup);

function fixture() {
  const conversation = navigatorConversation();
  const controller = {
    state: { kind: "ready" as const, snapshot: navigatorSnapshot() },
    open: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
    busy: false,
  };
  const onOpenSettings = vi.fn();
  const onExpand = vi.fn();
  const onClose = vi.fn();
  function Panel({
    asks = 0,
    state = controller.state,
  }: {
    readonly asks?: number;
    readonly state?: NavigatorPanelProps["controller"]["state"];
  }) {
    const [draft, onDraft] = useState("");
    return (
      <NavigatorPanel
        controller={{ ...controller, state }}
        conversation={conversation}
        quickChat={{ draft, onDraft, onExpand, asks }}
        onClose={onClose}
        onOpenSettings={onOpenSettings}
      />
    );
  }
  return { Panel, controller, conversation, onOpenSettings, onExpand, onClose };
}

const userMessageRef = {
  contentId: "00000000-0000-4000-8000-000000000901",
  digest: "a".repeat(64),
  byteLength: 11,
};
const turn = decodeFolderlessTurn({
  id: "00000000-0000-4000-8000-000000000902",
  threadId: NAVIGATOR_THREAD_ID,
  sequence: 1,
  userMessageRef,
  attachmentIds: [],
  attempts: [],
  createdAt: "2026-08-15T08:00:00.000Z",
});

it("waits for Navigator's model, sends once on Enter and only clears an accepted quick draft", async () => {
  const { Panel, controller, conversation, onExpand, onClose } = fixture();
  const user = userEvent.setup();
  const opening = Promise.withResolvers<void>();
  controller.open.mockReturnValue(opening.promise);
  const sending = Promise.withResolvers<FolderlessThreadCommandResult>();
  const execute = vi
    .mocked(conversation.folderlessThreadClient.execute)
    .mockReturnValue(sending.promise);
  const { rerender } = render(<Panel />);
  expect(screen.getByText("Opening Navigator…")).toBeVisible();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(conversation.folderlessThreadClient.thread).not.toHaveBeenCalled();
  await act(async () => opening.resolve());
  const input = await screen.findByRole("textbox", { name: "Message Navigator" });
  await waitFor(() => expect(input).toHaveFocus());
  expect(screen.getByText("Model A")).toBeVisible();
  await user.type(input, "What{Shift>}{Enter}{/Shift}waits?");
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  expect(execute).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(execute).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: NAVIGATOR_THREAD_ID,
      prompt: "What\nwaits?",
    }),
  );
  expect(execute.mock.calls[0]?.[0]).not.toHaveProperty("typedByPerson");
  expect(input).toHaveValue("What\nwaits?");
  // Expanding to the workspace runs another open against the same controller.
  controller.busy = true;
  rerender(<Panel />);
  expect(screen.getByRole("textbox")).toBe(input);
  await act(async () => sending.resolve({ kind: "turn-created", turn }));
  expect(input).toHaveValue("");
  await user.click(screen.getByRole("button", { name: "Open in Octant" }));
  await user.click(screen.getByRole("button", { name: "Close" }));
  expect(onExpand).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
});

it("keeps a refused message and leaves Navigator's decisions for the full window", async () => {
  const { Panel, conversation, onExpand } = fixture();
  const user = userEvent.setup();
  const execute = vi
    .mocked(conversation.folderlessThreadClient.execute)
    .mockRejectedValue(new Error("Offline"));
  const { rerender } = render(<Panel />);
  const input = await screen.findByRole("textbox");
  await waitFor(() => expect(input).toBeEnabled());
  await user.type(input, "Which tests failed?");
  await user.click(screen.getByRole("button", { name: "Send" }));
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(input).toHaveValue("Which tests failed?");
  rerender(<Panel asks={1} />);
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Answer in Octant" }));
  expect(execute).toHaveBeenCalledOnce();
  expect(onExpand).toHaveBeenCalledOnce();
});

it("projects a masked, text-only answer while a reply is streaming", async () => {
  const { Panel, conversation } = fixture();
  const base = await conversation.folderlessThreadClient.thread(NAVIGATOR_THREAD_ID);
  const ref = {
    ...userMessageRef,
    contentId: "00000000-0000-4000-8000-000000000903",
    digest: "b".repeat(64),
  };
  vi.mocked(conversation.folderlessThreadClient.thread).mockResolvedValue(
    decodeFolderlessThreadView({
      ...base,
      turns: [
        {
          ...turn,
          attempts: [
            {
              id: "00000000-0000-4000-8000-000000000904",
              threadId: NAVIGATOR_THREAD_ID,
              turnId: turn.id,
              providerInstanceId: base.thread.providerInstanceId,
              modelId: base.thread.modelId,
              contextManifestId: "00000000-0000-4000-8000-000000000905",
              providerSessionId: "00000000-0000-4000-8000-000000000906",
              outcome: "streaming",
              responseRefs: [ref],
              citationIds: [],
              createdAt: turn.createdAt,
              updatedAt: turn.createdAt,
            },
          ],
        },
      ],
      contents: [
        { ...userMessageRef, role: "user", body: "Contact Sam" },
        {
          ...ref,
          role: "assistant",
          body: "<think>hidden</think>**Sam** is [here](https://example.com).",
        },
      ],
    }),
  );
  render(
    <TranscriptDisplayMaskContext value={{ enabled: true, identities: ["Sam"] }}>
      <Panel />
    </TranscriptDisplayMaskContext>,
  );
  expect(await screen.findByText("Contact ••••")).toBeVisible();
  expect(screen.getByRole("log")).toHaveTextContent("•••• is here.");
  expect(screen.getByRole("log")).not.toHaveTextContent(/Sam|hidden|example\.com|\*\*/);
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(screen.getByRole("textbox")).toBeDisabled();
});

it("shows the saved avatar in quick chat and opens its setting without a model", async () => {
  const { Panel, controller, onOpenSettings } = fixture();
  render(
    <NavigatorAvatarContext value={{ avatar: "iris", avatarColor: "teal" }}>
      <Panel state={{ kind: "unconfigured", settingsTarget: undefined }} />
    </NavigatorAvatarContext>,
  );
  const face = screen.getByRole("button", { name: "Change Navigator avatar" });
  await act(() => vi.dynamicImportSettled());
  expect(face.querySelector('[data-bot-avatar="iris"]')).toHaveAttribute(
    "data-avatar-color",
    "teal",
  );
  await userEvent.setup().click(face);
  expect(onOpenSettings).toHaveBeenCalledWith({
    section: "navigator",
    setting: "navigator-avatar",
  });
  expect(controller.open).not.toHaveBeenCalled();
});

it("opens the host's Navigator model setting without creating a conversation when unconfigured", async () => {
  const { Panel, controller, onOpenSettings } = fixture();
  render(
    <Panel
      state={{
        kind: "unconfigured",
        settingsTarget: { section: "navigator", setting: "default-model" },
      }}
    />,
  );
  expect(controller.open).not.toHaveBeenCalled();
  expect(screen.queryByRole("textbox")).toBeNull();
  await userEvent.setup().click(screen.getByRole("button", { name: "Open Navigator settings" }));
  expect(onOpenSettings).toHaveBeenCalledWith({ section: "navigator", setting: "default-model" });
});
