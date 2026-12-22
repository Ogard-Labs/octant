import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  decodeContentSha256,
  decodePreviewContextSelectionId,
  decodePreviewTargetId,
} from "@octant/contracts/previews";
import { decodeChatAttachmentId, decodeProviderInstanceId } from "@octant/contracts";
import type { PickerGroup } from "@octant/domain";
import { useState, type ReactNode } from "react";
import { CompactingThread } from "../context/compactionTestSupport";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatComposer, composerClearance, type ChatComposerProps } from "./ChatComposer";
import { writeComposerSendKey } from "../composer/composerSendKey";
import { registerNextWaitingOpener } from "../shell/nextWaitingNavigation";
import { OctantCommandProvider } from "../palette/CommandRegistry";
import type { OctantCommand } from "../palette/commandModel";
import { SpeechCapabilityProvider } from "../voice/SpeechCapabilityContext";
import {
  fakeSpeechClient,
  installFakeMicrophone,
  speechTestInstances,
  speechTestSettings,
  uninstallFakeMicrophone,
} from "../voice/speechTestSupport";

function renderComposer(
  overrides: Partial<ChatComposerProps> = {},
  wrapper?: (props: { readonly children: ReactNode }) => ReactNode,
) {
  const props: ChatComposerProps = {
    draft: "",
    isSending: false,
    model: {
      options: [{ id: "model-a", label: "Model A" }],
      value: "model-a",
    },
    onDraftChange: vi.fn(),
    onFileSelected: vi.fn(() => ({ status: "accepted" as const })),
    onModelChange: vi.fn(),
    onProviderChange: vi.fn(),
    onResearchEnabledChange: vi.fn(),
    onResearchRoutingChange: vi.fn(),
    onSend: vi.fn(async () => true),
    provider: {
      options: [{ id: "provider-a", label: "Provider A" }],
      value: "provider-a",
    },
    research: {
      backend: { kind: "selected", backend: "searxng" },
      enabled: false,
      routing: "automatic",
    },
    ...overrides,
  };
  return {
    props,
    ...render(<ChatComposer {...props} />, wrapper === undefined ? {} : { wrapper }),
  };
}

describe("ChatComposer", () => {
  afterEach(() => writeComposerSendKey("enter"));

  it("shows distinct glyphs beside staged filenames and keeps them removable", async () => {
    const user = userEvent.setup();
    const files = [
      { displayName: "notes.md", icon: "file-text" },
      { displayName: "Script.TS", icon: "code" },
      { displayName: "theme.scss", icon: "code" },
      { displayName: "config.cjs", icon: "code" },
      { displayName: "manual.rst", icon: "file-text" },
      { displayName: "favicon.ico", icon: "image" },
      { displayName: "budget.xlsx", icon: "file-spreadsheet" },
      { displayName: "bundle.zip", icon: "archive" },
      { displayName: "diagram.png", icon: "image" },
      { displayName: "unknown", icon: "file" },
    ].map((file) => ({ ...file, id: decodeChatAttachmentId(crypto.randomUUID()) }));
    const onRemoveAttachment = vi.fn();
    renderComposer({ pendingAttachments: files, onRemoveAttachment });

    const list = screen.getByRole("list", { name: "Attached files" });
    const chips = within(list).getAllByRole("listitem");
    files.forEach((file, index) => {
      expect(chips[index]).toHaveTextContent(file.displayName);
    });
    const removeNotes = screen.getByRole("button", { name: "Remove notes.md" });
    await waitFor(() => {
      files.forEach((file, index) => {
        expect(chips[index]?.querySelector(`svg.octant-icon-${file.icon}`)).toHaveAttribute(
          "aria-hidden",
          "true",
        );
      });
    });
    await user.click(removeNotes);
    expect(onRemoveAttachment).toHaveBeenCalledWith(files[0]?.id);
  });

  it("opens an attached picture in the viewer and a text file in the text preview", async () => {
    const user = userEvent.setup();
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:shot");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    renderComposer({
      pendingAttachments: [
        {
          id: decodeChatAttachmentId(crypto.randomUUID()),
          displayName: "shot.png",
          file: new File([new Uint8Array(4)], "shot.png", { type: "image/png" }),
        },
        {
          id: decodeChatAttachmentId(crypto.randomUUID()),
          displayName: "notes.txt",
          file: new File(["first line"], "notes.txt", { type: "text/plain" }),
        },
      ],
      onRemoveAttachment: vi.fn(),
    });

    const list = screen.getByRole("list", { name: "Attached files" });
    expect(within(list).getAllByRole("listitem")[0]?.querySelector("img")).toHaveAttribute(
      "src",
      "blob:shot",
    );
    await user.click(screen.getByRole("button", { name: "Open shot.png" }));
    expect(await screen.findByRole("dialog", { name: "Preview shot.png" })).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Open notes.txt" }));
    const preview = await screen.findByRole("dialog", { name: "notes.txt" }, { timeout: 10_000 });
    expect(await within(preview).findByTestId("preview-viewer-text")).toHaveTextContent(
      "first line",
    );
    createObjectURL.mockRestore();
  });

  it("holds a send while a compaction the person asked for runs, from Enter and from the button", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(async () => true);
    renderComposer({ draft: "Reply", onSend }, CompactingThread);

    const send = screen.getByRole("button", { name: "Send message" });
    expect(send).toBeDisabled();
    expect(send).toHaveAccessibleDescription("Compacting session");
    await user.click(screen.getByLabelText("Message"));
    await user.keyboard("{Enter}");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("sends a message while a rule compacts the session, for the queue to hold until it ends", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(async () => true);
    renderComposer({ draft: "Reply", onSend }, ({ children }) => (
      <CompactingThread cause={{ kind: "idle", idleMinutes: 45, thresholdMinutes: 30 }}>
        {children}
      </CompactingThread>
    ));

    const send = screen.getByRole("button", { name: "Send message" });
    expect(send).toBeEnabled();
    expect(send).not.toHaveAccessibleDescription("Compacting session");
    await user.click(screen.getByLabelText("Message"));
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledWith("Reply");
  });

  it("offers dictation in the composer's box only when transcription is ready, and appends the words to the draft", async () => {
    const user = userEvent.setup();
    renderComposer({ draft: "Please" });
    expect(screen.queryByRole("button", { name: "Dictate message" })).toBeNull();

    installFakeMicrophone();
    try {
      const { client } = fakeSpeechClient({ transcript: "fix the flaky test" });
      const onDraftChange = vi.fn();
      const props: ChatComposerProps = {
        draft: "Please",
        isSending: false,
        model: { options: [{ id: "model-a", label: "Model A" }], value: "model-a" },
        onDraftChange,
        onFileSelected: vi.fn(() => ({ status: "accepted" as const })),
        onModelChange: vi.fn(),
        onProviderChange: vi.fn(),
        onResearchEnabledChange: vi.fn(),
        onResearchRoutingChange: vi.fn(),
        onSend: vi.fn(async () => true),
        provider: { options: [{ id: "provider-a", label: "Provider A" }], value: "provider-a" },
        research: {
          backend: { kind: "selected", backend: "searxng" },
          enabled: false,
          routing: "automatic",
        },
      };
      render(
        <SpeechCapabilityProvider
          client={client}
          instances={speechTestInstances()}
          settings={speechTestSettings()}
        >
          <ChatComposer {...props} />
        </SpeechCapabilityProvider>,
      );
      const toolbar = screen.getAllByRole("toolbar", { name: "Composer controls" })[1]!;
      const composer = toolbar.closest<HTMLElement>(".composer");
      expect(composer).not.toBeNull();
      // Attach and the microphone live on the bottom control row inside the
      // composer box, keeping the prompt row full-width above them.
      const surface = (composer as HTMLElement).querySelector<HTMLElement>(
        ".thread-composer__surface",
      );
      expect(surface).not.toBeNull();
      expect(surface).toContainElement(toolbar);
      const attach = within(toolbar).getByRole("button", { name: "Add attachment" });
      const mic = within(toolbar).getByRole("button", { name: "Dictate message" });
      expect(attach).toBeVisible();
      expect(
        within(composer as HTMLElement).getAllByRole("button", { name: "Dictate message" }),
      ).toHaveLength(1);
      await user.click(mic);
      await user.click(await within(toolbar).findByRole("button", { name: "Stop dictating" }));
      await waitFor(() => expect(onDraftChange).toHaveBeenCalledWith("Please fix the flaky test"));
      expect(props.onSend).not.toHaveBeenCalled();
    } finally {
      uninstallFakeMicrophone();
    }
  });

  it("starts with the composer's shared prompt height and hides a redundant provider picker", () => {
    renderComposer();

    expect(screen.getByRole("textbox", { name: "Message" })).toHaveClass("composer-input");
    expect(screen.getByRole("toolbar", { name: "Composer controls" })).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "Provider" })).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Model" })).toBeVisible();
  });

  it("asks for a plain reply that stays put while a turn is running", () => {
    const { rerender, props } = renderComposer();
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveAttribute(
      "placeholder",
      "Reply…",
    );

    rerender(<ChatComposer {...props} isSending />);
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveAttribute(
      "placeholder",
      "Reply…",
    );
  });

  it("keeps its caller-owned multiline draft until the send succeeds", async () => {
    const user = userEvent.setup();
    const onDraftChange = vi.fn();
    const onSend = vi.fn(async () => true);
    const { rerender, props } = renderComposer({
      draft: "Keep this\ndraft",
      onDraftChange,
      onSend,
    });

    const draft = screen.getByLabelText("Message");
    expect(draft).toHaveValue("Keep this\ndraft");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(onSend).toHaveBeenCalledWith("Keep this\ndraft");
    expect(draft).toHaveValue("Keep this\ndraft");

    rerender(<ChatComposer {...props} draft="" onDraftChange={onDraftChange} onSend={onSend} />);
    expect(screen.getByLabelText("Message")).toHaveValue("");
  });

  it("keeps the draft and explains when sending is refused", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(async () => {
      throw new Error("Chat service is unavailable.");
    });
    renderComposer({ draft: "Try this again", onSend });

    await user.click(screen.getByRole("button", { name: "Send message" }));

    // A refusal is an alert in a card above the box, never a line inside it.
    const refusal = await screen.findByRole("alert");
    expect(refusal).toHaveTextContent(
      "Message could not be sent. Your draft is still here; try again.",
    );
    expect(refusal.closest(".composer-notices")).not.toBeNull();
    expect(document.querySelector(".thread-composer__surface")).not.toContainElement(refusal);
    expect(screen.getByLabelText("Message")).toHaveValue("Try this again");
  });

  it("restores the caret when returning to a thread", () => {
    renderComposer({
      caretIndex: 4,
      caretRestoreKey: "thread-a",
      draft: "half-written",
    });
    const message = screen.getByLabelText("Message") as HTMLTextAreaElement;
    expect(message.selectionStart).toBe(4);
    expect(message.selectionEnd).toBe(4);
  });

  it("sends with Enter, keeps Shift+Enter for newlines, and exposes Stop while streaming", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(async () => true);
    const onStop = vi.fn();
    const { rerender, props } = renderComposer({ draft: "Reply", isSending: true, onSend, onStop });

    await user.click(screen.getByRole("button", { name: "Stop response" }));
    expect(onStop).toHaveBeenCalledOnce();

    // Until the host says how the response ended, Stop reads as stopping and
    // cannot be pressed again.
    rerender(
      <ChatComposer {...props} draft="Reply" isSending onSend={onSend} onStop={onStop} stopping />,
    );
    expect(screen.getByRole("button", { name: "Stopping response…" })).toBeDisabled();

    rerender(
      <ChatComposer {...props} draft="Reply" isSending={false} onSend={onSend} onStop={onStop} />,
    );
    const draft = screen.getByLabelText("Message");
    await user.click(draft);
    await user.keyboard("{Shift>}{Enter}{/Shift}");
    expect(onSend).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledWith("Reply");
  });

  describe("send and go to the next thread that needs you", () => {
    const pressSendAndNext = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByLabelText("Message"));
      await user.keyboard("{Meta>}{Alt>}{Enter}{/Alt}{/Meta}");
    };

    it("sends, and opens the next waiting thread once the host accepts the send", async () => {
      const user = userEvent.setup();
      const open = vi.fn(() => true);
      const unregister = registerNextWaitingOpener(open);
      const onSend = vi.fn(async () => true);
      renderComposer({ draft: "Reply", onSend });

      await pressSendAndNext(user);

      expect(onSend).toHaveBeenCalledWith("Reply");
      await waitFor(() => expect(open).toHaveBeenCalledOnce());
      unregister();
    });

    it("keeps the person in the thread, with the draft and the refusal shown, when the host refuses the send", async () => {
      const user = userEvent.setup();
      const open = vi.fn(() => true);
      const unregister = registerNextWaitingOpener(open);
      const onSend = vi.fn(async () => false);
      renderComposer({ draft: "Reply", onSend });

      await pressSendAndNext(user);

      expect(
        await screen.findByText("Message could not be sent. Your draft is still here; try again."),
      ).toBeInTheDocument();
      expect(open).not.toHaveBeenCalled();
      unregister();
    });

    it("sends and stays when no other thread waits", async () => {
      const user = userEvent.setup();
      const unregister = registerNextWaitingOpener(() => false);
      const onSend = vi.fn(async () => true);
      renderComposer({ draft: "Reply", onSend });

      await pressSendAndNext(user);

      expect(onSend).toHaveBeenCalledOnce();
      unregister();
    });
  });

  it("with ⌘↩ always, Enter sends nothing and ⌘↩ sends", async () => {
    writeComposerSendKey("mod-enter");
    const user = userEvent.setup();
    const onSend = vi.fn(async () => true);
    renderComposer({ draft: "Reply", onSend });
    await user.click(screen.getByLabelText("Message"));
    await user.keyboard("{Enter}");
    await user.keyboard("{Shift>}{Enter}{/Shift}");
    expect(onSend).not.toHaveBeenCalled();
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(onSend).toHaveBeenCalledExactlyOnceWith("Reply");
  });

  it("with ⌘↩ for multi-line prompts, Enter sends a one-line prompt and ⌘↩ sends a two-line one", async () => {
    writeComposerSendKey("mod-enter-multiline");
    const user = userEvent.setup();
    const onSend = vi.fn(async () => true);
    const { props, rerender } = renderComposer({ draft: "One line", onSend });
    await user.click(screen.getByLabelText("Message"));
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledExactlyOnceWith("One line");

    onSend.mockClear();
    rerender(<ChatComposer {...props} draft={"First\nSecond"} onSend={onSend} />);
    await user.click(screen.getByLabelText("Message"));
    await user.keyboard("{Enter}");
    expect(onSend).not.toHaveBeenCalled();
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(onSend).toHaveBeenCalledExactlyOnceWith("First\nSecond");
  });

  it("offers Force stop beside Stop only when the workspace says Stop did not end the response", async () => {
    const user = userEvent.setup();
    const onForceStop = vi.fn();
    const { rerender, props } = renderComposer({
      draft: "Reply",
      isSending: true,
      onStop: vi.fn(),
    });
    expect(screen.queryByRole("button", { name: "Force stop" })).toBeNull();

    rerender(
      <ChatComposer
        {...props}
        draft="Reply"
        isSending
        onForceStop={onForceStop}
        onStop={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Force stop" }));
    expect(onForceStop).toHaveBeenCalledOnce();
  });

  it("marks a running turn without drawing a card: the streaming state is the status region's, and Stop says it", () => {
    renderComposer({ isSending: true, onStop: vi.fn() });

    // Passing progress is never a card, so the transcript above does not move.
    expect(document.querySelector(".composer-notices")).toBeEmptyDOMElement();
    // The Stop control already says a response runs, so no line is drawn,
    // but the persistent polite region carries the words.
    expect(screen.getByRole("button", { name: "Stop response" })).toBeVisible();
    expect(document.querySelector(".composer-progress__line")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Response is streaming. Sending adds your message to the queue.",
    );
    expect(document.querySelector(".chat-composer--running")).not.toBeNull();
  });

  it("tells assistive technology what Send does while a turn runs, as the send button does", () => {
    const { unmount } = renderComposer({
      draft: "Also check the footer",
      isSending: true,
      onStop: vi.fn(),
      whileTurnRuns: "steer",
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Response is streaming. Sending puts your message into the running turn.",
    );
    expect(screen.getByRole("button", { name: "Send into the running turn" })).toBeVisible();
    unmount();

    renderComposer({
      draft: "Also check the footer",
      isSending: true,
      onStop: vi.fn(),
      whileTurnRuns: "queue",
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Response is streaming. Sending queues your message for the next turn.",
    );
    expect(screen.getByRole("button", { name: "Queue for the next turn" })).toBeVisible();
  });

  it("says why Send is held in the prompt's description when no turn is running", () => {
    renderComposer({ isSending: false });

    expect(document.querySelector(".composer-notices")).toBeEmptyDOMElement();
    expect(document.querySelector(".chat-composer--running")).toBeNull();
    const prompt = screen.getByLabelText("Message");
    expect(prompt).toHaveAccessibleDescription(
      "Research uses Octant web search. Enter a message before sending.",
    );
    // The region the prompt names is the one polite status region.
    expect(screen.getByRole("status")).toHaveTextContent("Enter a message before sending.");
  });

  it("keeps a newer draft editable beside the queue while the response runs", async () => {
    const onSend = vi.fn(async () => true);
    renderComposer({
      draft: "A newer message",
      isSending: true,
      onSend,
      queue: <div>2 queued</div>,
    });
    expect(screen.getByLabelText("Message")).toBeEnabled();
    expect(screen.getByText("2 queued")).toBeVisible();
    expect(screen.getByRole("button", { name: "Queue message" })).toBeEnabled();
  });

  it("submits an explicit Enter press to the queue callback during a running response", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn(async () => true);
    renderComposer({ draft: "After this", isSending: true, onSend, onStop: vi.fn() });
    await user.click(screen.getByLabelText("Message"));
    await user.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledWith("After this");
    expect(screen.getByRole("button", { name: "Queue message" })).toBeEnabled();
  });

  it("passes only the chosen File to the attachment callback and explains unsupported attachments", async () => {
    const user = userEvent.setup();
    const onFileSelected = vi.fn(() => ({ status: "accepted" as const }));
    renderComposer({
      attachment: { kind: "unavailable", reason: "The selected model cannot accept attachments." },
      onFileSelected,
    });

    expect(screen.getByRole("button", { name: "Add attachment" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Add attachment" }));
    // The refusal is an alert card above the box.
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The selected model cannot accept attachments.",
    );
    expect(screen.getByRole("alert").closest(".composer-notices")).not.toBeNull();

    const file = new File(["image"], "diagram.png", { type: "image/png" });
    await user.upload(screen.getByLabelText("Choose attachment file"), file);
    expect(onFileSelected).not.toHaveBeenCalled();
  });

  it("clears an attachment refusal when the selected provider becomes capable", async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderComposer({
      attachment: { kind: "unavailable", reason: "Attachments are unavailable." },
    });
    await user.click(screen.getByRole("button", { name: "Add attachment" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Attachments are unavailable.");
    rerender(<ChatComposer {...props} attachment={{ kind: "supported" }} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("forwards the selected File without reading or exposing a file path", async () => {
    const user = userEvent.setup();
    const onFileSelected = vi.fn(() => ({ status: "accepted" as const }));
    renderComposer({ onFileSelected });

    const file = new File(["image"], "diagram.png", { type: "image/png" });
    await user.upload(screen.getByLabelText("Choose attachment file"), file);

    expect(onFileSelected).toHaveBeenCalledWith(file);
    expect(onFileSelected.mock.calls[0]).toHaveLength(1);
  });

  it("inserts the attached-file line only when onFileSelected accepts a large paste and leaves the prompt empty on refusal", async () => {
    const largeText = "y".repeat(40 * 1024);
    const pasteLarge = (field: HTMLElement) => {
      field.focus();
      fireEvent.paste(field, {
        clipboardData: {
          getData: (type: string) => (type === "text/plain" ? largeText : ""),
          files: [],
          items: [],
          types: ["text/plain"],
        },
      });
    };

    function StatefulComposer(props: {
      readonly onFileSelected: (
        file: File,
      ) => Promise<
        { readonly status: "accepted" } | { readonly status: "refused"; readonly reason: string }
      >;
    }) {
      const [draft, setDraft] = useState("");
      return (
        <ChatComposer
          draft={draft}
          isSending={false}
          model={{ options: [{ id: "model-a", label: "Model A" }], value: "model-a" }}
          onDraftChange={setDraft}
          onFileSelected={props.onFileSelected}
          onModelChange={vi.fn()}
          onProviderChange={vi.fn()}
          onResearchEnabledChange={vi.fn()}
          onResearchRoutingChange={vi.fn()}
          onSend={vi.fn(async () => true)}
          provider={{ options: [{ id: "provider-a", label: "Provider A" }], value: "provider-a" }}
          research={{ backend: { kind: "disabled" }, enabled: false, routing: "automatic" }}
        />
      );
    }

    const accepted = vi.fn(async () => ({ status: "accepted" as const }));
    const first = render(<StatefulComposer onFileSelected={accepted} />);
    const acceptedField = first.getByLabelText("Message");
    pasteLarge(acceptedField);
    await waitFor(() => expect(accepted).toHaveBeenCalledOnce());
    await waitFor(() => expect(acceptedField).toHaveValue("See the attached pasted-text-1.txt."));
    first.unmount();

    const refused = vi.fn(async () => ({
      status: "refused" as const,
      reason: "A message can hold 4 attachments.",
    }));
    const second = render(<StatefulComposer onFileSelected={refused} />);
    const refusedField = second.getByLabelText("Message");
    pasteLarge(refusedField);
    await waitFor(() => expect(refused).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(refusedField).toHaveValue("");
  });

  it("reports resolved research routing and exposes provider and model controls through callbacks", async () => {
    const user = userEvent.setup();
    const onProviderChange = vi.fn();
    const onModelChange = vi.fn();
    const onResearchEnabledChange = vi.fn();
    const onResearchRoutingChange = vi.fn();
    renderComposer({
      model: {
        options: [
          { id: "model-a", label: "Model A" },
          { id: "model-b", label: "Model B" },
        ],
        value: "model-a",
      },
      onModelChange,
      onProviderChange,
      onResearchEnabledChange,
      onResearchRoutingChange,
      provider: {
        options: [
          { id: "provider-a", label: "Provider A" },
          { id: "provider-b", label: "Provider B" },
        ],
        value: "provider-a",
      },
      research: {
        backend: { kind: "unavailable", reason: "SearXNG is not configured." },
        enabled: true,
        routing: "searxng",
      },
    });

    await user.click(screen.getByRole("combobox", { name: "Provider" }));
    await user.click(await screen.findByRole("option", { name: "Provider B" }));
    await user.click(screen.getByRole("combobox", { name: "Model" }));
    await user.click(await screen.findByRole("option", { name: "Model B" }));
    await user.click(screen.getByRole("button", { name: "Web research" }));
    await user.click(screen.getByRole("combobox", { name: "Research routing" }));
    await user.click(await screen.findByRole("option", { name: "Provider-native" }));

    expect(onProviderChange).toHaveBeenCalledWith("provider-b");
    expect(onModelChange).toHaveBeenCalledWith("model-b");
    expect(onResearchEnabledChange).toHaveBeenCalledWith(false);
    expect(onResearchRoutingChange).toHaveBeenCalledWith("provider-native");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Research unavailable: SearXNG is not configured.",
    );
  });

  it("keeps model options hidden until the model-options control is opened", async () => {
    const user = userEvent.setup();
    renderComposer({
      modelOptions: [{ id: "service-tier", displayName: "Service tier", values: ["fast", "flex"] }],
      onModelOptionChange: vi.fn(),
    });

    const trigger = screen.getByRole("button", { name: "Model options" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    // Every value is the provider default, so the trigger shows no active mark.
    expect(trigger).not.toHaveAttribute("data-customized");
    expect(screen.queryByRole("combobox", { name: "Service tier" })).toBeNull();

    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("combobox", { name: "Service tier" })).toBeVisible();

    await user.click(trigger);
    expect(screen.queryByRole("combobox", { name: "Service tier" })).toBeNull();
  });

  it("opens model options 8px above the composer's top edge, clear of its text line", () => {
    const surface = document.createElement("div");
    surface.className = "thread-composer__surface";
    const trigger = document.createElement("div");
    surface.append(trigger);
    surface.getBoundingClientRect = () => ({ top: 730 }) as DOMRect;
    trigger.getBoundingClientRect = () => ({ top: 776 }) as DOMRect;
    expect(composerClearance(trigger)).toBe(54);
    // Outside a composer it keeps the popover's own 4px.
    expect(composerClearance(document.createElement("div"))).toBe(4);
    expect(composerClearance(null)).toBe(4);
  });

  it("offers no model-options control when the model declares none and no pool exists", () => {
    renderComposer();
    expect(screen.queryByRole("button", { name: "Model options" })).toBeNull();
  });

  it("marks the model-options trigger when any option is off the provider default", () => {
    renderComposer({
      modelOptions: [
        { id: "service-tier", displayName: "Service tier", values: ["fast"], value: "fast" },
      ],
      onModelOptionChange: vi.fn(),
    });
    expect(screen.getByRole("button", { name: "Model options" })).toHaveAttribute(
      "data-customized",
    );
  });

  it("offers one named row per declared model option with Default first and reports changes", async () => {
    const user = userEvent.setup();
    const onModelOptionChange = vi.fn();
    const { rerender, props } = renderComposer({
      modelOptions: [
        { id: "service-tier", displayName: "Service tier", values: ["fast"], value: "fast" },
        { id: "verbosity", displayName: "Verbosity", values: ["brief", "full"] },
      ],
      onModelOptionChange,
    });

    await user.click(screen.getByRole("button", { name: "Model options" }));
    expect(screen.getByRole("combobox", { name: "Service tier" })).toHaveTextContent("fast");
    expect(screen.getByRole("combobox", { name: "Verbosity" })).toHaveTextContent("Default");

    await user.click(screen.getByRole("combobox", { name: "Service tier" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "Default",
      "fast",
    ]);
    await user.click(screen.getByRole("option", { name: "Default" }));
    expect(onModelOptionChange).toHaveBeenCalledWith("service-tier", undefined);

    await user.click(screen.getByRole("combobox", { name: "Verbosity" }));
    await user.click(await screen.findByRole("option", { name: "brief" }));
    expect(onModelOptionChange).toHaveBeenCalledWith("verbosity", "brief");

    rerender(<ChatComposer {...props} modelOptions={[]} />);
    expect(screen.queryByRole("combobox", { name: "Service tier" })).toBeNull();
    rerender(<ChatComposer {...props} isSending />);
    expect(screen.getByRole("button", { name: "Model options" })).toBeDisabled();
  });

  it("leaves the reasoning level to the model picker instead of the options surface", () => {
    renderComposer({
      modelOptions: [{ id: "effort", displayName: "Effort", values: ["low", "high"] }],
      onModelOptionChange: vi.fn(),
    });
    // The picker draws the level control; nothing is left for the separate
    // options surface, so its trigger is not rendered at all.
    expect(screen.queryByRole("button", { name: "Model options" })).toBeNull();
  });

  it("makes disabled reasons available without relying on color", async () => {
    renderComposer({
      draft: "Can I send?",
      sendDisabledReason: "Choose an available provider before sending.",
    });

    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Choose an available provider before sending.",
    );
  });

  it("lists pending preview selections and removes one through its explicit control", async () => {
    const user = userEvent.setup();
    const onRemovePreviewSelection = vi.fn();
    const selectionId = decodePreviewContextSelectionId("11111111-2222-4333-8444-555555555555");
    const targetId = decodePreviewTargetId("22222222-3333-4444-8555-666666666666");
    renderComposer({
      draft: "Summarize the report",
      pendingPreviewSelections: [
        {
          id: selectionId,
          displayName: "report.pdf",
          selection: {
            kind: "pdf",
            targetId,
            sourceVersion: {
              contentSha256: decodeContentSha256(
                "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
              ),
              byteSize: 1024,
              observedAt: "2026-07-22T00:00:00.000Z" as never,
            },
            page: 1,
          },
        },
      ],
      onRemovePreviewSelection,
    });

    const list = screen.getByRole("list", { name: "Attached preview selections" });
    expect(list).toBeVisible();
    expect(list).toHaveTextContent("report.pdf");
    const remove = screen.getByRole("button", { name: "Remove report.pdf selection" });
    expect(remove).toHaveClass("chip-x");
    expect(remove.querySelector("svg")).not.toBeNull();
    expect(remove).not.toHaveTextContent("Remove");
    await user.click(remove);
    expect(onRemovePreviewSelection).toHaveBeenCalledWith(selectionId);
  });

  it("renders compact accessible extension receipts and supports keyboard removal", async () => {
    const user = userEvent.setup();
    const onRemoveExtensionSelection = vi.fn();
    const selection = {
      kind: "plugin" as const,
      extensionId: "30000000-0000-4000-8000-000000000001" as never,
      packageId: "31000000-0000-4000-8000-000000000001" as never,
      componentId: "instructions" as never,
      packageVersion: "1.2.3" as never,
      packageDigest: `sha256:${"a".repeat(64)}` as never,
      catalogEpoch: `sha256:${"c".repeat(64)}` as never,
      origin: { kind: "draft" as const, reference: "draft-1" },
    };
    renderComposer({
      draft: "Build the project",
      pendingExtensionSelections: [
        {
          reference: "@build-tools",
          label: "Build guidance",
          selection,
          status: { kind: "selected" },
        },
      ],
      onRemoveExtensionSelection,
    });

    const list = screen.getByRole("list", { name: "Selected extensions" });
    expect(list).toHaveTextContent("Build guidance");
    expect(list).toHaveTextContent("Selection verified");
    const remove = screen.getByRole("button", { name: "Remove Build guidance extension" });
    expect(remove).toHaveClass("chip-x");
    expect(remove.querySelector("svg")).not.toBeNull();
    expect(remove).not.toHaveTextContent("Remove");
    remove.focus();
    await user.keyboard("{Enter}");
    expect(onRemoveExtensionSelection).toHaveBeenCalledWith("@build-tools");
  });
});

const CHAT_PROVIDER = decodeProviderInstanceId("84000000-0000-4000-8000-0000000000a1");

/**
 * A caller-owned draft, exactly as the workspace owns it in production, so the
 * `/` affordance is exercised through real typing rather than rerenders.
 */
function SlashHarness(props: {
  readonly commands: ReadonlyArray<OctantCommand>;
  readonly onDraftChange?: (draft: string, caretIndex?: number) => void;
  readonly onCaretIndexChange?: (caretIndex: number) => void;
  readonly onResolveExtensionReference?: (draft: string) => Promise<boolean>;
  readonly providerGroups?: ReadonlyArray<PickerGroup>;
}) {
  const [draft, setDraft] = useState("");
  return (
    <OctantCommandProvider commands={props.commands}>
      <ChatComposer
        draft={draft}
        isSending={false}
        model={{ options: [{ id: "model-a", label: "Model A" }], value: "model-a" }}
        onDraftChange={(next, caretIndex) => {
          setDraft(next);
          props.onDraftChange?.(next, caretIndex);
        }}
        {...(props.onCaretIndexChange === undefined
          ? {}
          : { onCaretIndexChange: props.onCaretIndexChange })}
        onFileSelected={vi.fn(() => ({ status: "accepted" as const }))}
        onModelChange={vi.fn()}
        onProviderChange={vi.fn()}
        onResearchEnabledChange={vi.fn()}
        onResearchRoutingChange={vi.fn()}
        onSend={vi.fn(async () => true)}
        provider={{ options: [{ id: "provider-a", label: "Provider A" }], value: "provider-a" }}
        research={{ backend: { kind: "disabled" }, enabled: false, routing: "automatic" }}
        {...(props.onResolveExtensionReference === undefined
          ? {}
          : { onResolveExtensionReference: props.onResolveExtensionReference })}
        {...(props.providerGroups === undefined
          ? {}
          : {
              providerGroups: props.providerGroups,
              selectedProviderInstanceId: CHAT_PROVIDER,
            })}
      />
    </OctantCommandProvider>
  );
}

describe("ChatComposer slash commands", () => {
  const newChat = vi.fn();
  const skillReference = `$bundled:writing:sha256:${"a".repeat(64)}`;

  function hostCommands(): ReadonlyArray<OctantCommand> {
    return [
      {
        id: "thread:new:chat",
        title: "New chat",
        group: "Threads",
        action: { kind: "run", run: newChat },
      },
      {
        id: "skill:writing",
        title: "Writing review",
        group: "Skills",
        detail: "Skill",
        action: { kind: "address", reference: skillReference },
      },
    ];
  }

  beforeEach(() => vi.clearAllMocks());

  it("offers no slash affordance when this host published no commands", async () => {
    const user = userEvent.setup();
    render(<SlashHarness commands={[]} />);

    const draft = screen.getByLabelText("Message");
    await user.type(draft, "/");

    expect(draft).not.toHaveAttribute("aria-expanded");
    expect(screen.queryByRole("listbox", { name: "Commands you can run" })).not.toBeInTheDocument();
  });

  it("filters host commands from a leading slash and runs one by keyboard alone", async () => {
    const user = userEvent.setup();
    const onDraftChange = vi.fn();
    const onCaretIndexChange = vi.fn();
    render(
      <SlashHarness
        commands={hostCommands()}
        onCaretIndexChange={onCaretIndexChange}
        onDraftChange={onDraftChange}
      />,
    );

    const draft = screen.getByLabelText("Message");
    await user.type(draft, "/new");

    const list = screen.getByRole("listbox", { name: "Commands you can run" });
    const option = within(list).getByRole("option", { name: /New chat/ });
    expect(option).toHaveAttribute("aria-selected", "true");
    expect(draft).toHaveAttribute("aria-expanded", "true");
    expect(draft).toHaveAttribute("aria-controls", list.id);
    expect(draft).toHaveAttribute("aria-activedescendant", option.id);
    // The skill is withheld: this composer was given no host resolution path.
    expect(within(list).queryByRole("option", { name: /Writing review/ })).not.toBeInTheDocument();

    await user.keyboard("{Enter}");

    expect(newChat).toHaveBeenCalledOnce();
    expect(onDraftChange).toHaveBeenLastCalledWith("", 0);
    expect(onCaretIndexChange).toHaveBeenCalledWith(0);
    expect(screen.getByLabelText("Message")).toHaveValue("");
  });

  it("lists the Chat thread's provider's own commands and writes the chosen one into the message", async () => {
    const user = userEvent.setup();
    const onResolveExtensionReference = vi.fn(async () => true);
    const providerGroups: ReadonlyArray<PickerGroup> = [
      {
        driverLabel: "Claude Code",
        instance: { id: CHAT_PROVIDER, displayName: "Claude" },
        providerCommands: [{ name: "review", description: "Review a pull request" }],
      },
    ] as never;
    render(
      <SlashHarness
        commands={hostCommands()}
        onResolveExtensionReference={onResolveExtensionReference}
        providerGroups={providerGroups}
      />,
    );

    const draft = screen.getByLabelText("Message");
    await user.type(draft, "/rev");
    const option = screen.getByRole("option", { name: /\/review/ });
    expect(option).toHaveTextContent("Claude Code's own · Review a pull request");
    await user.click(option);

    expect(draft).toHaveValue("/review ");
    expect(onResolveExtensionReference).not.toHaveBeenCalled();
  });

  it("closes on Escape without running anything and keeps the draft as ordinary text", async () => {
    const user = userEvent.setup();
    render(<SlashHarness commands={hostCommands()} />);

    const draft = screen.getByLabelText("Message");
    await user.type(draft, "/new");
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("listbox", { name: "Commands you can run" })).not.toBeInTheDocument();
    expect(newChat).not.toHaveBeenCalled();
    expect(draft).toHaveValue("/new");
  });

  it("says no commands match a slash word it does not know and leaves it as text", async () => {
    const user = userEvent.setup();
    render(<SlashHarness commands={hostCommands()} />);

    const draft = screen.getByLabelText("Message");
    await user.type(draft, "/zzq");

    expect(screen.getByText("No commands match. Leaving this as ordinary text.")).toHaveAttribute(
      "role",
      "status",
    );
    expect(draft).toHaveValue("/zzq");
  });

  it("keeps skills out of the slash list even when the host can resolve them", async () => {
    const user = userEvent.setup();
    render(
      <SlashHarness
        commands={hostCommands()}
        onResolveExtensionReference={vi.fn(async () => true)}
      />,
    );

    await user.type(screen.getByLabelText("Message"), "/writ");

    expect(screen.queryByRole("option", { name: /Writing review/ })).not.toBeInTheDocument();
  });

  it("hands a skill chosen from the @ list to the host resolution path instead of resolving it itself", async () => {
    const user = userEvent.setup();
    const onResolveExtensionReference = vi.fn(async () => true);
    render(
      <SlashHarness
        commands={hostCommands()}
        onResolveExtensionReference={onResolveExtensionReference}
      />,
    );

    const draft = screen.getByLabelText("Message");
    await user.type(draft, "@writ");
    const list = screen.getByRole("listbox", {
      name: "Models, providers, computers, skills, tools and files you can mention",
    });
    await user.click(within(list).getByRole("option", { name: /Writing review/ }));

    expect(onResolveExtensionReference).toHaveBeenCalledWith(skillReference);
    expect(screen.getByLabelText("Message")).toHaveValue("");
  });
});
