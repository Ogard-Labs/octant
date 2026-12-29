import {
  decodeProviderInstance,
  decodeProviderInstanceId,
  decodeProviderModelId,
} from "@octant/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fitAttachmentImage } from "../composer/attachmentImageFit";
import { writeComposerSendKey } from "../composer/composerSendKey";
import { noticePill, openNotices, shownNotice } from "../composer/composerNotices.test-support";
import type { DraftStartStay } from "../composer/draftStartStay";
import { OctantCommandProvider } from "../palette/CommandRegistry";
import {
  createNewTaskDrafts,
  NewTaskDraftsContext,
  NewTaskDraftScopeContext,
} from "../composer/useNewTaskPrompt";
import { FolderlessWelcome } from "./FolderlessWelcome";

vi.mock("../composer/attachmentImageFit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../composer/attachmentImageFit")>()),
  fitAttachmentImage: vi.fn(async (file: File) => file),
}));

/** A picture that reports `mebibytes` without holding them. */
function picture(name: string, mebibytes = 1): File {
  const file = new File([new Uint8Array([1])], name, { type: "image/png" });
  Object.defineProperty(file, "size", { value: mebibytes * 1_048_576 });
  return file;
}

describe("FolderlessWelcome", () => {
  afterEach(() => {
    vi.mocked(fitAttachmentImage).mockImplementation(async (file) => file);
    writeComposerSendKey("enter");
  });

  it("submits the reasoning level chosen before the first message", async () => {
    const user = userEvent.setup();
    const onCreateFolderlessThread = vi.fn();
    const providerId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000001");
    const modelId = decodeProviderModelId("reasoning-model");
    const { rerender } = render(
      <FolderlessWelcome
        onCreateFolderlessThread={onCreateFolderlessThread}
        selectedProviderInstanceId={providerId}
        selectedModelId={modelId}
        providerGroups={[
          {
            instance: decodeProviderInstance({
              id: providerId,
              displayName: "Codex",
              driverKind: "codex",
              configuration: { kind: "codex-cli", binaryPath: "/usr/local/bin/codex" },
              enabled: true,
              environmentPolicy: "inherit-host",
              version: 1,
              createdAt: "2026-09-16T00:00:00.000Z",
              updatedAt: "2026-09-16T00:00:00.000Z",
            }),
            runtime: "provider",
            readiness: "ready",
            driverLabel: "Codex",
            endpointHost: undefined,
            executionHost: "This computer",
            sections: [
              {
                id: "all-models",
                label: "Models",
                models: [
                  {
                    badges: [],
                    toolCapable: true,
                    model: {
                      id: modelId,
                      displayName: "Reasoning model",
                      source: "discovered",
                      verification: "verified",
                      reasoning: "supported",
                      inputModalities: ["text"],
                      options: [
                        {
                          kind: "selection",
                          id: "effort",
                          displayName: "Effort",
                          values: ["low", "high"],
                        },
                      ],
                    },
                  },
                ],
              },
            ],
          },
        ]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const effort = await screen.findByRole("group", { name: "Effort" });
    const high = within(effort).getByRole("button", { name: "High" });
    await user.click(high);
    expect(high).toHaveAttribute("aria-pressed", "true");
    await user.keyboard("{Escape}");
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Hello");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateFolderlessThread).toHaveBeenCalledWith("Hello", { effort: "high" });

    onCreateFolderlessThread.mockClear();
    rerender(
      <FolderlessWelcome
        onCreateFolderlessThread={onCreateFolderlessThread}
        selectedProviderInstanceId={providerId}
        selectedModelId={decodeProviderModelId("other-model")}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateFolderlessThread).toHaveBeenCalledExactlyOnceWith("Hello");
    onCreateFolderlessThread.mockClear();
    rerender(
      <FolderlessWelcome
        onCreateFolderlessThread={onCreateFolderlessThread}
        selectedProviderInstanceId={providerId}
        selectedModelId={modelId}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateFolderlessThread).toHaveBeenCalledExactlyOnceWith("Hello");
  });

  it("sends a first message that names @computer as plain text", async () => {
    const user = userEvent.setup();
    const onCreateFolderlessThread = vi.fn();
    render(<FolderlessWelcome onCreateFolderlessThread={onCreateFolderlessThread} />);

    await user.type(
      screen.getByRole("textbox", { name: "First message" }),
      "@computer describe my screen",
    );
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateFolderlessThread).toHaveBeenCalledWith("@computer describe my screen");
  });

  it("opens the host command list from Chat's first-message composer", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    render(
      <OctantCommandProvider
        commands={[
          {
            id: "settings:open",
            title: "Open Settings",
            group: "Settings",
            action: { kind: "run", run: onOpenSettings },
          },
        ]}
      >
        <FolderlessWelcome onCreateFolderlessThread={vi.fn()} />
      </OctantCommandProvider>,
    );

    const draft = screen.getByRole("textbox", { name: "First message" });
    await user.type(draft, "/");
    const list = screen.getByRole("listbox", { name: "Commands you can run" });
    expect(within(list).getByRole("option", { name: /Open Settings/ })).toBeVisible();
    await user.click(within(list).getByRole("option", { name: /Open Settings/ }));
    expect(onOpenSettings).toHaveBeenCalledOnce();
    expect(draft).toHaveValue("");
  });

  it("starts a conversation from the harness composer", async () => {
    const user = userEvent.setup();
    const onCreateFolderlessThread = vi.fn();
    render(<FolderlessWelcome onCreateFolderlessThread={onCreateFolderlessThread} />);

    expect(screen.getByRole("heading", { name: "What are we building today?" })).toBeVisible();
    expect(screen.queryByText("Octant Chat")).not.toBeInTheDocument();
    expect(screen.queryByText(/Start a calm, focused conversation/)).not.toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Ship the preview");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateFolderlessThread).toHaveBeenCalledWith("Ship the preview");
  });

  it("is the question and the composer alone: no ideas, no counts and no list", async () => {
    const { container } = render(<FolderlessWelcome onCreateFolderlessThread={vi.fn()} />);
    const column = container.querySelector(".welcome");
    const children = Array.from(column?.children ?? []);
    expect(children.map((child) => child.classList[0])).toEqual([
      "welcome__heading",
      "composer-stack",
    ]);
    expect(children[0]).toHaveTextContent(/^What are we building today\?$/);
    expect(children[1]).toContainElement(screen.getByRole("textbox", { name: "First message" }));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(screen.queryByRole("region", { name: "Home cards" })).toBeNull();
  });

  it("keeps the first-message draft after the welcome remounts", async () => {
    const user = userEvent.setup();
    const drafts = createNewTaskDrafts();
    function view() {
      return (
        <NewTaskDraftsContext.Provider value={drafts}>
          <NewTaskDraftScopeContext.Provider value="thread.text:welcome:test">
            <FolderlessWelcome onCreateFolderlessThread={vi.fn()} />
          </NewTaskDraftScopeContext.Provider>
        </NewTaskDraftsContext.Provider>
      );
    }

    const rendered = render(view());
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Keep this draft");
    rendered.unmount();
    render(view());

    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Keep this draft");
  });

  it("keeps provider and model selection visible in the new folderless composer", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    render(
      <FolderlessWelcome onCreateFolderlessThread={vi.fn()} onOpenSettings={onOpenSettings} />,
    );

    const providerControl = screen.getByRole("button", { name: "Set up a provider" });
    expect(providerControl).toBeEnabled();
    await user.click(providerControl);
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });

  it("stages a file before the chat exists and sends it with the first message", async () => {
    const user = userEvent.setup();
    const onCreateFolderlessThread = vi.fn();
    render(<FolderlessWelcome onCreateFolderlessThread={onCreateFolderlessThread} />);
    const file = new File(["# Notes"], "notes.md", { type: "text/markdown" });

    await user.upload(screen.getByLabelText("Choose attachment file"), file);
    const attachments = screen.getByRole("list", { name: "Attachments" });
    expect(attachments).toHaveTextContent("notes.md");
    await waitFor(() =>
      expect(attachments.querySelector("svg.octant-icon-file-text")).toBeInTheDocument(),
    );

    await user.type(screen.getByRole("textbox", { name: "First message" }), "Summarize{Enter}");

    expect(onCreateFolderlessThread).toHaveBeenCalledWith("Summarize", undefined, undefined, [
      file,
    ]);
    expect(screen.queryByRole("list", { name: "Attachments" })).toBeNull();
  });

  it("keeps a staged file when the first send fails, and clears it once a send succeeds", async () => {
    const user = userEvent.setup();
    const onCreateFolderlessThread = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    render(<FolderlessWelcome onCreateFolderlessThread={onCreateFolderlessThread} />);
    const file = new File(["notes"], "notes.txt", { type: "text/plain" });
    const box = screen.getByRole("textbox", { name: "First message" });

    await user.upload(screen.getByLabelText("Choose attachment file"), file);
    await user.type(box, "Summarize{Enter}");
    expect(onCreateFolderlessThread).toHaveBeenLastCalledWith("Summarize", undefined, undefined, [
      file,
    ]);
    expect(await screen.findByRole("list", { name: "Attachments" })).toHaveTextContent("notes.txt");

    await user.type(box, "{Enter}");
    expect(onCreateFolderlessThread).toHaveBeenLastCalledWith("Summarize", undefined, undefined, [
      file,
    ]);
    await vi.waitFor(() => expect(screen.queryByRole("list", { name: "Attachments" })).toBeNull());
  });

  it("refuses a twenty-first file before the chat exists, with the hint to send it in a follow-up", async () => {
    const user = userEvent.setup();
    render(<FolderlessWelcome onCreateFolderlessThread={vi.fn()} />);
    const input = screen.getByLabelText("Choose attachment file");

    for (let index = 1; index <= 21; index += 1) {
      await user.upload(input, picture(`shot-${String(index)}.png`));
    }

    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Attachments" })).getAllByRole("listitem"),
      ).toHaveLength(20),
    );
    expect(
      screen.getByText(
        "A message carries at most 20 attachments. Send the rest in a follow-up message.",
      ),
    ).toBeInTheDocument();
  });

  it("sends a large picture scaled down, once, however often Send comes first", async () => {
    let finishScaling: (file: File) => void = () => {};
    vi.mocked(fitAttachmentImage).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishScaling = resolve;
        }),
    );
    const user = userEvent.setup();
    const onCreateFolderlessThread = vi.fn();
    render(<FolderlessWelcome onCreateFolderlessThread={onCreateFolderlessThread} />);

    await user.upload(screen.getByLabelText("Choose attachment file"), picture("screen.png", 12));
    await user.type(screen.getByRole("textbox", { name: "First message" }), "What is this?{Enter}");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateFolderlessThread).not.toHaveBeenCalled();

    const scaled = picture("screen.png", 2);
    finishScaling(scaled);
    await waitFor(() => expect(onCreateFolderlessThread).toHaveBeenCalledTimes(1));
    expect(onCreateFolderlessThread.mock.calls[0]?.[3]?.[0]).toBe(scaled);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onCreateFolderlessThread).toHaveBeenCalledTimes(1);
  });

  it("sends the message as it stands once a picture is scaled, with what was typed while waiting", async () => {
    let finishScaling: (file: File) => void = () => {};
    vi.mocked(fitAttachmentImage).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishScaling = resolve;
        }),
    );
    const user = userEvent.setup();
    const onCreateFolderlessThread = vi.fn();
    render(<FolderlessWelcome onCreateFolderlessThread={onCreateFolderlessThread} />);
    const message = screen.getByRole("textbox", { name: "First message" });

    await user.upload(screen.getByLabelText("Choose attachment file"), picture("screen.png", 12));
    await user.type(message, "What is this?{Enter}");
    await user.type(message, " And the colours?");
    finishScaling(picture("screen.png", 2));

    await waitFor(() => expect(onCreateFolderlessThread).toHaveBeenCalledTimes(1));
    expect(onCreateFolderlessThread.mock.calls[0]?.[0]).toBe("What is this? And the colours?");
  });

  it("holds the draft in place while a picture is still being scaled down", async () => {
    let finishScaling: (file: File) => void = () => {};
    vi.mocked(fitAttachmentImage).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishScaling = resolve;
        }),
    );
    const user = userEvent.setup();
    render(<FolderlessWelcome onCreateFolderlessThread={vi.fn()} />);
    await user.type(screen.getByRole("textbox", { name: "First message" }), "What is this?");
    await user.upload(screen.getByLabelText("Choose attachment file"), picture("screen.png", 12));

    await user.click(
      await screen.findByRole("button", { name: "Add attachment or thread action" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Draft" }));
    expect(await screen.findByRole("menuitem", { name: "Save draft" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    // One Escape leaves the inner list, the next the menu it opened from.
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("menuitem", { name: "Save draft" })).not.toBeInTheDocument(),
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());

    finishScaling(picture("screen.png", 2));
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Attachments" })).getAllByRole("listitem"),
      ).toHaveLength(1),
    );
    await user.click(screen.getByRole("button", { name: "Add attachment or thread action" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Draft" }));
    expect(await screen.findByRole("menuitem", { name: "Save draft" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("refuses a file too large to attach and the picture that takes the message past its total", async () => {
    const user = userEvent.setup();
    render(<FolderlessWelcome onCreateFolderlessThread={vi.fn()} />);
    const input = screen.getByLabelText("Choose attachment file");

    await user.upload(input, picture("huge.png", 26));
    expect(await screen.findByText("huge.png is too large to attach.")).toBeInTheDocument();
    await user.upload(input, picture("first.png", 25));
    await user.upload(input, picture("second.png", 25));
    await user.upload(input, picture("third.png", 1));

    expect(
      await screen.findByText(
        "third.png would take this message past 50 MB of attachments. Send it in a follow-up message.",
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("list", { name: "Attachments" })).getAllByRole("listitem"),
    ).toHaveLength(2);
  });

  it("drops a staged file the person removes before sending", async () => {
    const user = userEvent.setup();
    const onCreateFolderlessThread = vi.fn();
    render(<FolderlessWelcome onCreateFolderlessThread={onCreateFolderlessThread} />);
    const file = new File(["notes"], "notes.txt", { type: "text/plain" });

    await user.upload(screen.getByLabelText("Choose attachment file"), file);
    await user.click(screen.getByRole("button", { name: "Remove notes.txt" }));
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Hello{Enter}");

    expect(onCreateFolderlessThread).toHaveBeenCalledWith("Hello");
  });

  it("announces the host's error when the welcome composer disconnects", () => {
    render(
      <FolderlessWelcome
        errorMessage="The host is offline."
        onCreateFolderlessThread={vi.fn()}
        status="disconnected"
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("The host is offline.");
  });

  it("lets a failure be put away, down to the connection it also lost", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <FolderlessWelcome
        errorMessage="The chat could not be created."
        onCreateFolderlessThread={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("The chat could not be created.")).toBeNull();
    rerender(
      <FolderlessWelcome
        errorMessage="The chat could not be created."
        onCreateFolderlessThread={vi.fn()}
        onRetry={vi.fn()}
        status="disconnected"
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Connection lost.");
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeVisible();
  });

  it("says the connection is lost before a file it could not take", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <FolderlessWelcome onCreateFolderlessThread={vi.fn()} status="ready" />,
    );
    await user.upload(
      screen.getByLabelText("Choose attachment file"),
      new File([], "empty.txt", { type: "text/plain" }),
    );
    expect(shownNotice()).toHaveTextContent("empty.txt is empty.");
    rerender(<FolderlessWelcome onCreateFolderlessThread={vi.fn()} status="disconnected" />);
    expect(shownNotice()).toHaveTextContent("Connection lost.");
  });

  it("disables creation and offers to reconnect when the host gives no error message", async () => {
    const user = userEvent.setup();
    const onCreateFolderlessThread = vi.fn();
    const onRetry = vi.fn();
    render(
      <FolderlessWelcome
        onCreateFolderlessThread={onCreateFolderlessThread}
        onRetry={onRetry}
        status="disconnected"
      />,
    );

    expect(screen.getByRole("button", { name: "Create thread" })).toBeDisabled();
    expect(screen.getByText("Connection lost.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Reconnect" }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onCreateFolderlessThread).not.toHaveBeenCalled();
  });

  it("⌘↩ on Chat welcome starts the thread in the background and leaves a fresh draft", async () => {
    const user = userEvent.setup();
    const onCreateFolderlessThread = vi.fn(
      (
        _prompt: string,
        _options: unknown,
        _extensions: unknown,
        _attachments: unknown,
        stay?: DraftStartStay,
      ) => {
        stay?.report({
          status: "started",
          threadId: `chat-${String(onCreateFolderlessThread.mock.calls.length)}`,
        });
        return true;
      },
    );
    render(
      <FolderlessWelcome onCreateFolderlessThread={onCreateFolderlessThread} startsInBackground />,
    );

    const file = new File(["# Notes"], "notes.md", { type: "text/markdown" });
    await user.upload(screen.getByLabelText("Choose attachment file"), file);
    const prompt = screen.getByRole("textbox", { name: "First message" });
    await user.type(prompt, "Draft first topic");
    await user.keyboard("{Meta>}{Enter}{/Meta}");

    await waitFor(() => expect(onCreateFolderlessThread).toHaveBeenCalledTimes(1));
    expect(onCreateFolderlessThread.mock.calls[0]?.[0]).toBe("Draft first topic");
    expect(onCreateFolderlessThread.mock.calls[0]?.[3]).toEqual([file]);
    expect(onCreateFolderlessThread.mock.calls[0]?.[4]).toMatchObject({
      report: expect.any(Function),
    });
    expect(prompt).toHaveValue("");
    expect(screen.queryByRole("list", { name: "Attachments" })).toBeNull();
    await waitFor(() => expect(noticePill()).toHaveTextContent("Thread started"));

    // A second start right away gets listed beside the first.
    await user.type(prompt, "Draft second topic");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(onCreateFolderlessThread).toHaveBeenCalledTimes(2));
    expect(onCreateFolderlessThread.mock.calls[1]?.[0]).toBe("Draft second topic");
    expect(onCreateFolderlessThread.mock.calls[1]?.[3]).toBeUndefined();
    await waitFor(() => expect(noticePill()).toHaveTextContent("2 threads started"));
    const messages = await openNotices(user);
    await waitFor(() => expect(within(messages).getAllByText(/started\./)).toHaveLength(2));

    await user.click(within(messages).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/started/)).toBeNull();
  });

  it("with ⌘↩ always, ⌘⇧↩ starts a text thread and stays while Enter breaks the line", async () => {
    writeComposerSendKey("mod-enter");
    const user = userEvent.setup();
    const onCreateFolderlessThread = vi.fn(
      (
        _prompt: string,
        _options: unknown,
        _extensions: unknown,
        _attachments: unknown,
        stay?: DraftStartStay,
      ) => {
        stay?.report({ status: "started", threadId: "chat-1" });
        return true;
      },
    );
    render(
      <FolderlessWelcome onCreateFolderlessThread={onCreateFolderlessThread} startsInBackground />,
    );

    const prompt = screen.getByRole("textbox", { name: "First message" });
    await user.type(prompt, "Keep composing");
    await user.keyboard("{Enter}");
    expect(onCreateFolderlessThread).not.toHaveBeenCalled();

    await user.keyboard("{Meta>}{Shift>}{Enter}{/Shift}{/Meta}");
    await waitFor(() => expect(onCreateFolderlessThread).toHaveBeenCalledTimes(1));
    expect(onCreateFolderlessThread.mock.calls[0]?.[4]).toMatchObject({
      report: expect.any(Function),
    });
    expect(prompt).toHaveValue("");
  });

  it("restores the prompt and staged files when a Chat start-and-stay creates nothing, unless the next draft began", async () => {
    const user = userEvent.setup();
    let refuse: () => void = () => undefined;
    const onCreateFolderlessThread = vi.fn(
      (
        _prompt: string,
        _options: unknown,
        _extensions: unknown,
        _attachments: unknown,
        stay?: DraftStartStay,
      ) =>
        new Promise<boolean>((resolve) => {
          refuse = () => {
            stay?.report({ status: "refused", reason: "The provider is not signed in." });
            resolve(false);
          };
        }),
    );
    render(
      <FolderlessWelcome onCreateFolderlessThread={onCreateFolderlessThread} startsInBackground />,
    );

    const file = new File(["notes"], "notes.txt", { type: "text/plain" });
    await user.upload(screen.getByLabelText("Choose attachment file"), file);
    const prompt = screen.getByRole("textbox", { name: "First message" });
    await user.type(prompt, "First draft");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(onCreateFolderlessThread).toHaveBeenCalledTimes(1));
    expect(prompt).toHaveValue("");
    expect(screen.queryByRole("list", { name: "Attachments" })).toBeNull();

    await act(async () => refuse());
    await waitFor(() => expect(prompt).toHaveValue("First draft"));
    expect(screen.getByRole("list", { name: "Attachments" })).toHaveTextContent("notes.txt");
    expect(await screen.findByText(/The provider is not signed in\./)).toBeInTheDocument();

    // Once the next draft has started, a late refusal leaves it untouched.
    await user.clear(prompt);
    await user.type(prompt, "Retry draft");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(onCreateFolderlessThread).toHaveBeenCalledTimes(2));
    await user.type(prompt, "Next topic");
    await act(async () => refuse());
    await waitFor(() => expect(noticePill()).toHaveTextContent("Couldn't start 2 threads"));
    const messages = await openNotices(user);
    await waitFor(() =>
      expect(within(messages).getAllByText(/The provider is not signed in\./)).toHaveLength(2),
    );
    expect(prompt).toHaveValue("Next topic");
    expect(screen.queryByRole("list", { name: "Attachments" })).toBeNull();
  });

  it("does not start and stay on Chat welcome when the create path cannot carry it", async () => {
    const user = userEvent.setup();
    const onCreateFolderlessThread = vi.fn();
    render(<FolderlessWelcome onCreateFolderlessThread={onCreateFolderlessThread} />);

    const prompt = screen.getByRole("textbox", { name: "First message" });
    await user.type(prompt, "Normal send");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(onCreateFolderlessThread).toHaveBeenCalledExactlyOnceWith("Normal send");
  });
});
