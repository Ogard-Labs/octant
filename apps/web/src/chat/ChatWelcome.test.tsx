import {
  decodeProviderInstance,
  decodeProviderInstanceId,
  decodeProviderModelId,
} from "@octant/contracts";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fitAttachmentImage } from "../composer/attachmentImageFit";
import { OctantCommandProvider } from "../palette/CommandRegistry";
import {
  createNewTaskDrafts,
  NewTaskDraftsContext,
  NewTaskDraftScopeContext,
} from "../composer/useNewTaskPrompt";
import { ChatWelcome } from "./ChatWelcome";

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

describe("ChatWelcome", () => {
  afterEach(() => {
    vi.mocked(fitAttachmentImage).mockImplementation(async (file) => file);
  });

  it("submits the reasoning level chosen before the first message", async () => {
    const user = userEvent.setup();
    const onCreateChat = vi.fn();
    const providerId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000001");
    const modelId = decodeProviderModelId("reasoning-model");
    const { rerender } = render(
      <ChatWelcome
        onCreateChat={onCreateChat}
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
    const effort = screen.getByRole("group", { name: "Effort level" });
    await user.click(within(effort).getByRole("button", { name: "High" }));
    expect(within(effort).getByRole("button", { name: "High" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.keyboard("{Escape}");
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Hello");
    await user.click(screen.getByRole("button", { name: "Start chat" }));
    expect(onCreateChat).toHaveBeenCalledWith("Hello", { effort: "high" });

    onCreateChat.mockClear();
    rerender(
      <ChatWelcome
        onCreateChat={onCreateChat}
        selectedProviderInstanceId={providerId}
        selectedModelId={decodeProviderModelId("other-model")}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Start chat" }));
    expect(onCreateChat).toHaveBeenCalledExactlyOnceWith("Hello");
    onCreateChat.mockClear();
    rerender(
      <ChatWelcome
        onCreateChat={onCreateChat}
        selectedProviderInstanceId={providerId}
        selectedModelId={modelId}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Start chat" }));
    expect(onCreateChat).toHaveBeenCalledExactlyOnceWith("Hello");
  });

  it("sends a first message that names @computer as plain text", async () => {
    const user = userEvent.setup();
    const onCreateChat = vi.fn();
    render(<ChatWelcome onCreateChat={onCreateChat} />);

    await user.type(
      screen.getByRole("textbox", { name: "First message" }),
      "@computer describe my screen",
    );
    await user.click(screen.getByRole("button", { name: "Start chat" }));
    expect(onCreateChat).toHaveBeenCalledWith("@computer describe my screen");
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
        <ChatWelcome onCreateChat={vi.fn()} />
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
    const onCreateChat = vi.fn();
    render(<ChatWelcome onCreateChat={onCreateChat} />);

    expect(screen.getByRole("heading", { name: "What are we building today?" })).toBeVisible();
    expect(screen.queryByText("Octant Chat")).not.toBeInTheDocument();
    expect(screen.queryByText(/Start a calm, focused conversation/)).not.toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Ship the preview");
    await user.click(screen.getByRole("button", { name: "Start chat" }));
    expect(onCreateChat).toHaveBeenCalledWith("Ship the preview");
  });

  it("puts the question, the composer, the starter ideas and the list in one column", async () => {
    const { container } = render(<ChatWelcome onCreateChat={vi.fn()} />);
    const column = container.querySelector(".welcome");
    const children = Array.from(column?.children ?? []);
    expect(children[0]).toHaveClass("welcome__heading");
    expect(children[0]).toContainElement(
      screen.getByRole("heading", { name: "What are we building today?" }),
    );
    expect(children[1]).toHaveClass("composer-stack");
    expect(children[1]).toContainElement(screen.getByRole("textbox", { name: "First message" }));
    expect(children[2]).toBe(screen.getByRole("group", { name: "Starter ideas" }));
    expect(children[3]).toHaveClass("home-start");
  });

  it("lists the threads to continue under the composer and offers starter ideas only while there are none", async () => {
    const first = render(<ChatWelcome onCreateChat={vi.fn()} />);
    expect(screen.getByRole("group", { name: "Starter ideas" })).toBeVisible();
    first.unmount();

    render(
      <ChatWelcome
        onCreateChat={vi.fn()}
        recentThreads={[{ id: "thread-a", title: "Latency telemetry", onOpen: vi.fn() }]}
      />,
    );
    expect(await screen.findByText("Latency telemetry")).toBeVisible();
    expect(screen.queryByRole("group", { name: "Starter ideas" })).not.toBeInTheDocument();
  });

  it("keeps the first-message draft after the welcome remounts", async () => {
    const user = userEvent.setup();
    const drafts = createNewTaskDrafts();
    function view() {
      return (
        <NewTaskDraftsContext.Provider value={drafts}>
          <NewTaskDraftScopeContext.Provider value="chat-welcome:test">
            <ChatWelcome onCreateChat={vi.fn()} />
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

  it("keeps provider and model selection visible in the new Chat composer", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    render(<ChatWelcome onCreateChat={vi.fn()} onOpenSettings={onOpenSettings} />);

    const providerControl = screen.getByRole("button", { name: "Set up a provider" });
    expect(providerControl).toBeEnabled();
    await user.click(providerControl);
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });

  it("offers quiet starter categories that prepare a draft without sending it", async () => {
    const user = userEvent.setup();
    const onCreateChat = vi.fn();
    render(<ChatWelcome onCreateChat={onCreateChat} />);

    await user.click(screen.getByRole("button", { name: "Learn" }));

    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
      "Explain a concept clearly, then check my understanding.",
    );
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveFocus();
    expect(onCreateChat).not.toHaveBeenCalled();
  });

  it("stages a file before the chat exists and sends it with the first message", async () => {
    const user = userEvent.setup();
    const onCreateChat = vi.fn();
    render(<ChatWelcome onCreateChat={onCreateChat} />);
    const file = new File(["# Notes"], "notes.md", { type: "text/markdown" });

    await user.upload(screen.getByLabelText("Choose attachment file"), file);
    const attachments = screen.getByRole("list", { name: "Attachments" });
    expect(attachments).toHaveTextContent("notes.md");
    await waitFor(() =>
      expect(attachments.querySelector("svg.octant-icon-file-text")).toBeInTheDocument(),
    );

    await user.type(screen.getByRole("textbox", { name: "First message" }), "Summarize{Enter}");

    expect(onCreateChat).toHaveBeenCalledWith("Summarize", undefined, undefined, [file]);
    expect(screen.queryByRole("list", { name: "Attachments" })).toBeNull();
  });

  it("keeps a staged file when the first send fails, and clears it once a send succeeds", async () => {
    const user = userEvent.setup();
    const onCreateChat = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<ChatWelcome onCreateChat={onCreateChat} />);
    const file = new File(["notes"], "notes.txt", { type: "text/plain" });
    const box = screen.getByRole("textbox", { name: "First message" });

    await user.upload(screen.getByLabelText("Choose attachment file"), file);
    await user.type(box, "Summarize{Enter}");
    expect(onCreateChat).toHaveBeenLastCalledWith("Summarize", undefined, undefined, [file]);
    expect(await screen.findByRole("list", { name: "Attachments" })).toHaveTextContent("notes.txt");

    await user.type(box, "{Enter}");
    expect(onCreateChat).toHaveBeenLastCalledWith("Summarize", undefined, undefined, [file]);
    await vi.waitFor(() => expect(screen.queryByRole("list", { name: "Attachments" })).toBeNull());
  });

  it("refuses a twenty-first file before the chat exists, with the hint to send it in a follow-up", async () => {
    const user = userEvent.setup();
    render(<ChatWelcome onCreateChat={vi.fn()} />);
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
    const onCreateChat = vi.fn();
    render(<ChatWelcome onCreateChat={onCreateChat} />);

    await user.upload(screen.getByLabelText("Choose attachment file"), picture("screen.png", 12));
    await user.type(screen.getByRole("textbox", { name: "First message" }), "What is this?{Enter}");
    await user.click(screen.getByRole("button", { name: "Start chat" }));
    expect(onCreateChat).not.toHaveBeenCalled();

    const scaled = picture("screen.png", 2);
    finishScaling(scaled);
    await waitFor(() => expect(onCreateChat).toHaveBeenCalledTimes(1));
    expect(onCreateChat.mock.calls[0]?.[3]?.[0]).toBe(scaled);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onCreateChat).toHaveBeenCalledTimes(1);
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
    const onCreateChat = vi.fn();
    render(<ChatWelcome onCreateChat={onCreateChat} />);
    const message = screen.getByRole("textbox", { name: "First message" });

    await user.upload(screen.getByLabelText("Choose attachment file"), picture("screen.png", 12));
    await user.type(message, "What is this?{Enter}");
    await user.type(message, " And the colours?");
    finishScaling(picture("screen.png", 2));

    await waitFor(() => expect(onCreateChat).toHaveBeenCalledTimes(1));
    expect(onCreateChat.mock.calls[0]?.[0]).toBe("What is this? And the colours?");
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
    render(<ChatWelcome onCreateChat={vi.fn()} />);
    await user.type(screen.getByRole("textbox", { name: "First message" }), "What is this?");
    await user.upload(screen.getByLabelText("Choose attachment file"), picture("screen.png", 12));

    await user.click(
      await screen.findByRole("button", { name: "Add attachment or thread action" }),
    );
    expect(await screen.findByRole("menuitem", { name: "Stash draft" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.keyboard("{Escape}");

    finishScaling(picture("screen.png", 2));
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Attachments" })).getAllByRole("listitem"),
      ).toHaveLength(1),
    );
    await user.click(screen.getByRole("button", { name: "Add attachment or thread action" }));
    expect(await screen.findByRole("menuitem", { name: "Stash draft" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("refuses a file too large to attach and the picture that takes the message past its total", async () => {
    const user = userEvent.setup();
    render(<ChatWelcome onCreateChat={vi.fn()} />);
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
    const onCreateChat = vi.fn();
    render(<ChatWelcome onCreateChat={onCreateChat} />);
    const file = new File(["notes"], "notes.txt", { type: "text/plain" });

    await user.upload(screen.getByLabelText("Choose attachment file"), file);
    await user.click(screen.getByRole("button", { name: "Remove notes.txt attachment" }));
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Hello{Enter}");

    expect(onCreateChat).toHaveBeenCalledWith("Hello");
  });

  it("disables creation and surfaces a retry path while Chat is disconnected", async () => {
    const user = userEvent.setup();
    const onCreateChat = vi.fn();
    const onRetry = vi.fn();
    render(
      <ChatWelcome
        errorMessage="Chat is disconnected."
        onCreateChat={onCreateChat}
        onRetry={onRetry}
        status="disconnected"
      />,
    );

    expect(screen.getByRole("button", { name: "Start chat" })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Chat is disconnected.");
    await user.click(screen.getByRole("button", { name: "Retry Chat" }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onCreateChat).not.toHaveBeenCalled();
  });
});
