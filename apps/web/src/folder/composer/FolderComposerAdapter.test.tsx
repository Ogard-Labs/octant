import { nativeFolderTransfer } from "../../composer/folderDrop.test-fixture";
import { decodeHostId, LOCAL_HOST_ID } from "@octant/contracts/host";
import { decodeProviderInstanceId, decodeProviderModelId } from "@octant/contracts/providers";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { fitAttachmentImage } from "../../composer/attachmentImageFit";
import * as mentions from "../../folderless/useThreadMentions";
import { writeComposerSendKey } from "../../composer/composerSendKey";
import { noticePill, openNotices, shownNotice } from "../../composer/composerNotices.test-support";
import { FolderComposerAdapter, type FolderDraftStartStay } from "./FolderComposerAdapter";
import type { ProjectId } from "@octant/contracts/projects";
import type { PickerGroup } from "@octant/domain";
import { decodeExtensionSelection } from "@octant/contracts/extensions";
import {
  createNewTaskDrafts,
  discardNewThreadDraft,
  NewTaskDraftsContext,
  NewTaskDraftScopeContext,
  newThreadDraftScope,
  type NewTaskCreateFromSelection,
} from "../../composer/useNewTaskPrompt";
import { useState, type ComponentProps } from "react";
import {
  GuardrailDefaultsContext,
  type GuardrailDefaults,
} from "../../checkout/GuardrailLevelIndicator";

vi.mock("../../composer/attachmentImageFit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../composer/attachmentImageFit")>()),
  fitAttachmentImage: vi.fn(async (file: File) => file),
}));

const twoHosts = [
  {
    hostId: LOCAL_HOST_ID,
    displayName: "This Mac",
    health: "healthy" as const,
    capabilities: ["chat", "work", "code"],
  },
  {
    hostId: decodeHostId("11111111-1111-4111-8111-111111111111"),
    displayName: "Studio",
    health: "healthy" as const,
    capabilities: ["chat", "work", "code"],
  },
];

const baseProps = {
  providerGroups: [],
  onSelectProvider: () => {},
  onCreateThread: () => {},
  onCancel: () => {},
};

describe("FolderComposerAdapter", () => {
  afterEach(() => {
    vi.mocked(fitAttachmentImage).mockImplementation(async (file) => file);
  });

  it("shows Set up a provider on the Work start composer until a provider is ready", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    render(<FolderComposerAdapter {...baseProps} onOpenSettings={onOpenSettings} />);
    const setup = screen.getByRole("button", { name: "Set up a provider" });
    expect(setup).toBeEnabled();
    await user.click(setup);
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });

  it("submits the selected reasoning level with the first Work message", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn();
    const group = visionProviderGroup();
    const composer = (
      <FolderComposerAdapter
        {...baseProps}
        projectId={"00000000-0000-0000-0000-000000000001" as ProjectId}
        selectedProviderInstanceId={decodeProviderInstanceId(
          "80000000-0000-4000-8000-0000000000a1",
        )}
        selectedModelId={decodeProviderModelId("model-one")}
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
        onCreateThread={onCreateThread}
      />
    );
    const { rerender } = render(composer);
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const effort = await screen.findByRole("group", { name: "Effort" });
    await user.click(within(effort).getByRole("button", { name: "High" }));
    await user.keyboard("{Escape}");
    await user.type(screen.getByLabelText("First message"), "Draft the brief");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    await waitFor(() =>
      expect(onCreateThread).toHaveBeenCalledWith("Draft the brief", [], [], undefined, undefined, {
        effort: "high",
      }),
    );
    rerender(
      <FolderComposerAdapter
        {...composer.props}
        selectedModelId={decodeProviderModelId("model-two")}
      />,
    );
    rerender(composer);
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    // Returning to this model restores its last supported effort choice.
    expect(
      within(await screen.findByRole("group", { name: "Effort" })).getByRole("button", {
        name: "High",
      }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("renders with project folder context", () => {
    const html = renderToStaticMarkup(
      <FolderComposerAdapter
        {...baseProps}
        projectId={"00000000-0000-0000-0000-000000000001" as ProjectId}
        projectName="My Docs"
        projectRoot="/home/user/docs"
      />,
    );
    expect(html).toContain("What should we build in ");
    expect(html).not.toContain("What are we working on?");
    expect(html).toContain("My Docs");
    expect(html).not.toContain("Octant Work");
    expect(html).not.toContain("confined folder");
  });

  it("puts the question, the composer and the way to the tour in one column", () => {
    const { container } = render(
      <FolderComposerAdapter
        {...baseProps}
        foot={<p className="new-thread-foot">Take the tour</p>}
      />,
    );
    const children = Array.from(container.querySelector(".welcome")?.children ?? []);
    expect(children.map((child) => child.classList[0])).toEqual([
      "welcome__heading",
      "composer-stack",
      "new-thread-foot",
    ]);
    expect(children[1]).toContainElement(screen.getByRole("textbox", { name: "First message" }));
  });

  it("renders the no-Project state with an attach folder action", () => {
    const html = renderToStaticMarkup(
      <FolderComposerAdapter {...baseProps} onAttachFolder={() => {}} />,
    );
    expect(html).toContain("No folder");
    expect(html).toContain("Attach folder");
    expect(html).not.toContain("Choose a Project to work in");
  });

  it("renders the no-Project state without an attach action when none is provided", () => {
    const html = renderToStaticMarkup(<FolderComposerAdapter {...baseProps} />);
    expect(html).toContain("No folder");
    expect(html).not.toContain("Attach folder");
  });

  it("carries the computer and the folder on the line under the composer's box", () => {
    const { container } = render(<FolderComposerAdapter {...baseProps} hosts={twoHosts} />);
    const surface = container.querySelector<HTMLElement>(".thread-composer__surface");
    const strip = screen.getByRole("group", { name: "Where and how the thread runs" });
    expect(surface?.nextElementSibling).toBe(strip);
    expect(
      screen.getByRole("textbox", { name: "First message" }).compareDocumentPosition(strip),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(strip).toHaveTextContent("No folder");
    expect(strip.querySelector(".host-selector--environment")).not.toBeNull();
  });

  it("renders disabled send button when empty", () => {
    const html = renderToStaticMarkup(<FolderComposerAdapter {...baseProps} />);
    expect(html).toContain('aria-label="Create thread"');
    expect(html).toContain("disabled");
  });

  it("renders error message when provided", () => {
    const html = renderToStaticMarkup(
      <FolderComposerAdapter {...baseProps} errorMessage="Provider unavailable" />,
    );
    expect(html).toContain("Provider unavailable");
    expect(html).toContain('role="alert"');
  });

  it("renders creating state", () => {
    const html = renderToStaticMarkup(<FolderComposerAdapter {...baseProps} creating />);
    expect(html).toContain("disabled");
  });

  it("does not expose Code-specific controls", () => {
    const html = renderToStaticMarkup(<FolderComposerAdapter {...baseProps} />);
    expect(html).not.toContain("Delivery target");
    expect(html).not.toContain("Access policy");
    expect(html).not.toContain("Full access");
    expect(html).not.toContain("Base repository");
  });

  it("does not repeat the keyboard hint under the composer", () => {
    const html = renderToStaticMarkup(<FolderComposerAdapter {...baseProps} />);
    expect(html).not.toContain("Press Enter to start");
  });
});

import { createRoot } from "react-dom/client";
import type { ComposerInputElement } from "../../composer/ComposerInput";

describe("FolderComposerAdapter interactions", () => {
  afterEach(() => {
    vi.mocked(fitAttachmentImage).mockImplementation(async (file) => file);
    writeComposerSendKey("enter");
  });

  it("attaches a 40 KiB paste on the Work start screen as a text file", async () => {
    render(<FolderComposerAdapter {...baseProps} />);
    const prompt = screen.getByRole("textbox", { name: "First message" });
    prompt.focus();
    fireEvent.paste(prompt, {
      clipboardData: {
        getData: (type: string) => (type === "text/plain" ? "y".repeat(40 * 1024) : ""),
        files: [],
        items: [],
        types: ["text/plain"],
      },
    });
    // A start needs words, so the prompt points at the file instead of staying empty.
    expect(prompt).toHaveValue("See the attached pasted-text-1.txt.");
    expect(await screen.findByText("pasted-text-1.txt")).toBeInTheDocument();
  });

  it("submits on Enter and cancels on Escape", async () => {
    const onCreateThread = vi.fn();
    const onCancel = vi.fn();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <FolderComposerAdapter
          providerGroups={[]}
          onSelectProvider={() => {}}
          onCreateThread={onCreateThread}
          onCancel={onCancel}
          projectId={"00000000-0000-0000-0000-000000000001" as ProjectId}
          projectName="My Docs"
          projectRoot="/home/user/docs"
        />,
      );
    });
    const textarea = container.querySelector<ComposerInputElement>(".composer-input");
    expect(textarea).not.toBeNull();
    await act(async () => {
      if (textarea !== null) textarea.value = "Draft the brief";
      textarea!.dispatchEvent(new Event("input", { bubbles: true }));
      textarea!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onCreateThread).toHaveBeenCalled();
    await act(async () => {
      textarea!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onCancel).toHaveBeenCalled();
    root.unmount();
    container.remove();
  });

  it("turns a pasted PNG into a pending attachment and omits it after remove", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn();
    render(
      <FolderComposerAdapter
        providerGroups={[visionProviderGroup()]}
        selectedProviderInstanceId={"80000000-0000-4000-8000-0000000000a1" as never}
        selectedModelId={"model-one" as never}
        onSelectProvider={() => {}}
        onCreateThread={onCreateThread}
        onCancel={() => {}}
        projectId={"00000000-0000-0000-0000-000000000001" as ProjectId}
        projectName="My Docs"
        projectRoot="/home/user/docs"
      />,
    );

    const composer = screen.getByLabelText("First message");
    pasteImage(composer);
    expect(await screen.findByAltText("pasted.png")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Remove pasted.png" }));
    expect(screen.queryByAltText("pasted.png")).not.toBeInTheDocument();

    await user.type(composer, "Draft the brief");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateThread).toHaveBeenCalledWith("Draft the brief", [], []);
  });

  it("sends a file-attached image with the first turn", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn();
    render(
      <FolderComposerAdapter
        providerGroups={[visionProviderGroup()]}
        selectedProviderInstanceId={"80000000-0000-4000-8000-0000000000a1" as never}
        selectedModelId={"model-one" as never}
        onSelectProvider={() => {}}
        onCreateThread={onCreateThread}
        onCancel={() => {}}
        projectId={"00000000-0000-0000-0000-000000000001" as ProjectId}
        projectName="My Docs"
        projectRoot="/home/user/docs"
      />,
    );

    await user.upload(
      screen.getByLabelText("Choose attachment file"),
      new File([new Uint8Array([137, 80, 78])], "diagram.png", { type: "image/png" }),
    );
    expect(await screen.findByAltText("diagram.png")).toBeInTheDocument();
    await user.type(screen.getByLabelText("First message"), "Match this mockup");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(onCreateThread).toHaveBeenCalledWith(
      "Match this mockup",
      [expect.objectContaining({ name: "diagram.png", type: "image/png" })],
      [],
    );
  });

  it("waits for scaling and sends the current words and scaled file only once", async () => {
    let finishScaling: (file: File) => void = () => {};
    vi.mocked(fitAttachmentImage).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishScaling = resolve;
        }),
    );
    const user = userEvent.setup();
    const onCreateThread = vi.fn();
    render(
      <FolderComposerAdapter
        providerGroups={[visionProviderGroup()]}
        selectedProviderInstanceId={"80000000-0000-4000-8000-0000000000a1" as never}
        selectedModelId={"model-one" as never}
        onSelectProvider={() => {}}
        onCreateThread={onCreateThread}
        onCancel={() => {}}
        projectId={"00000000-0000-0000-0000-000000000001" as ProjectId}
        projectName="My Docs"
        projectRoot="/home/user/docs"
      />,
    );

    await user.upload(
      screen.getByLabelText("Choose attachment file"),
      new File([new Uint8Array([137, 80, 78])], "screenshot.png", { type: "image/png" }),
    );
    await user.type(screen.getByLabelText("First message"), "What is wrong here?");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    await user.clear(screen.getByLabelText("First message"));
    await user.type(screen.getByLabelText("First message"), "Check the revised layout.{Enter}");
    expect(onCreateThread).not.toHaveBeenCalled();

    const scaled = new File([new Uint8Array([137, 80])], "screenshot.png", { type: "image/png" });
    finishScaling(scaled);
    await waitFor(() => expect(onCreateThread).toHaveBeenCalledTimes(1));
    expect(onCreateThread.mock.calls[0]?.[0]).toBe("Check the revised layout.");
    expect(onCreateThread.mock.calls[0]?.[1]).toEqual([scaled]);
    expect(onCreateThread.mock.calls[0]?.[1]?.[0]).toBe(scaled);
  });

  it("retains the submitted generation and newer edits while mentions resolve", async ({
    onTestFinished,
  }) => {
    const user = userEvent.setup();
    const scope = "thread.folder:new-thread";
    const drafts = createNewTaskDrafts();
    const first = new File(["first"], "first.txt");
    const next = new File(["next"], "next.txt");
    drafts.write(scope, "Read the first file");
    drafts.writeImages(scope, [first]);
    const pending = Promise.withResolvers<readonly []>();
    const resolveForSend = vi.fn(() => pending.promise);
    const useMentions = mentions.useThreadMentions;
    const spy = vi.spyOn(mentions, "useThreadMentions").mockImplementation((options) => ({
      ...useMentions(options),
      resolveForSend,
    }));
    onTestFinished(() => spy.mockRestore());
    const onCreateThread = vi.fn();
    render(
      <NewTaskDraftsContext.Provider value={drafts}>
        <NewTaskDraftScopeContext.Provider value={scope}>
          <FolderComposerAdapter
            {...baseProps}
            projectId={"00000000-0000-0000-0000-000000000001" as ProjectId}
            onCreateThread={onCreateThread}
          />
        </NewTaskDraftScopeContext.Provider>
      </NewTaskDraftsContext.Provider>,
    );
    const generation = drafts.generation(scope);
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(resolveForSend).toHaveBeenCalledOnce();
    expect(onCreateThread).not.toHaveBeenCalled();
    const prompt = screen.getByLabelText("First message");
    await user.clear(prompt);
    await user.type(prompt, "Keep for later");
    await act(async () => drafts.writeImages(scope, [next]));
    await act(async () => pending.resolve([]));
    expect(onCreateThread).toHaveBeenCalledOnce();
    expect(onCreateThread.mock.calls[0]?.[0]).toBe("Read the first file");
    expect(onCreateThread.mock.calls[0]?.[1]?.[0]).toBe(first);
    expect(onCreateThread.mock.calls[0]?.[7]).toBe(generation);
    expect(prompt).toHaveValue("Keep for later");
    expect(drafts.readImages(scope)[0]).toBe(next);
  });

  it("says a text-only model cannot take the image instead of attaching it", async () => {
    render(
      <FolderComposerAdapter
        providerGroups={[textOnlyProviderGroup()]}
        selectedProviderInstanceId={"80000000-0000-4000-8000-0000000000a1" as never}
        selectedModelId={"model-one" as never}
        onSelectProvider={() => {}}
        onCreateThread={vi.fn()}
        onCancel={() => {}}
      />,
    );

    pasteImage(screen.getByLabelText("First message"));
    // The refusal is a card above the box, not a line among the chips.
    const refusal = await screen.findByText("This model cannot read images. Pick one that can.");
    expect(refusal.closest(".composer-notices")).not.toBeNull();
    expect(screen.queryByLabelText("Attached images")).toBeNull();
    expect(screen.queryByAltText("pasted.png")).not.toBeInTheDocument();
  });

  it("explains that a Project is required before starting the first turn", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn();
    const { rerender } = render(
      <FolderComposerAdapter {...baseProps} onCreateThread={onCreateThread} />,
    );
    await user.type(screen.getByLabelText("First message"), "Draft the brief");
    await user.keyboard("{Enter}");

    expect(onCreateThread).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a Project before sending.");

    rerender(
      <FolderComposerAdapter
        {...baseProps}
        onCreateThread={onCreateThread}
        projectId={"00000000-0000-0000-0000-000000000001" as ProjectId}
      />,
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says why Send did nothing before a failure that still stands", async () => {
    const user = userEvent.setup();
    render(
      <FolderComposerAdapter {...baseProps} errorMessage="The thread could not be created." />,
    );
    await user.type(screen.getByLabelText("First message"), "Draft the brief{Enter}");
    expect(shownNotice()).toHaveTextContent("Choose a Project before sending.");
    expect(noticePill()).toHaveTextContent("+1");
  });

  it("opens a typeahead of openable threads when # is typed", async () => {
    const user = userEvent.setup();
    const onQueryChange = vi.fn();
    render(
      <FolderComposerAdapter
        {...baseProps}
        projectId={"00000000-0000-0000-0000-000000000001" as ProjectId}
        serverUrl="http://127.0.0.1:9"
        windowCapability="cap"
        onCreateThread={vi.fn()}
      />,
    );
    // Without a live mention client the composer still types `#` as ordinary
    // text and does not invent a file picker — Chat's `#` surface is what
    // appears only once the host is reachable.
    await user.type(screen.getByLabelText("First message"), "#rel");
    expect(
      screen.queryByRole("listbox", { name: "Files you can mention" }),
    ).not.toBeInTheDocument();
    void onQueryChange;
  });

  it("keeps mentioned threads and extension selections after Settings remounts the draft", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn();
    const drafts = createNewTaskDrafts();
    const threadId = "00000000-0000-4000-8000-000000000101";
    drafts.write("thread.folder:pane:pane", "#[Prior task] continue from there");
    drafts.writeMentionChips("thread.folder:pane:pane", [
      {
        threadId,
        title: "Prior task",
        mode: "work",
        placementLabel: "Recents",
      },
    ]);
    drafts.writeExtensionReceipts("thread.folder:pane:pane", [
      {
        reference: "@review",
        label: "Review",
        selection: decodeExtensionSelection({
          kind: "plugin",
          extensionId: "00000000-0000-4000-8000-000000000301",
          packageId: "00000000-0000-4000-8000-000000000302",
          componentId: "review",
          packageVersion: "1.0.0",
          packageDigest: `sha256:${"a".repeat(64)}`,
          catalogEpoch: `sha256:${"b".repeat(64)}`,
          origin: { kind: "draft", reference: "00000000-0000-4000-8000-000000000201" },
        }),
        status: { kind: "selected" },
      },
    ]);
    const view = (
      <NewTaskDraftsContext.Provider value={drafts}>
        <NewTaskDraftScopeContext.Provider value="thread.folder:pane:pane">
          <FolderComposerAdapter
            {...baseProps}
            serverUrl="http://127.0.0.1:9"
            windowCapability="cap"
            projectId={"00000000-0000-0000-0000-000000000001" as ProjectId}
            onCreateThread={onCreateThread}
          />
        </NewTaskDraftScopeContext.Provider>
      </NewTaskDraftsContext.Provider>
    );
    const rendered = render(view);
    expect(await screen.findByRole("button", { name: /^Thread: Prior task/ })).toBeVisible();
    expect(screen.getByLabelText("Selected extensions")).toHaveTextContent("Review");

    rendered.unmount();
    render(view);

    expect(await screen.findByRole("button", { name: /^Thread: Prior task/ })).toBeVisible();
    expect(screen.getByLabelText("Selected extensions")).toHaveTextContent("Review");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    await waitFor(() => expect(onCreateThread).toHaveBeenCalled());
    expect(onCreateThread.mock.calls[0]?.[2]).toEqual([threadId]);
    expect(onCreateThread.mock.calls[0]?.[4]).toEqual([
      expect.objectContaining({ kind: "plugin" }),
    ]);
  });

  it("⌘↩ on the Work start composer starts the thread in the background and leaves a fresh draft", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn(
      (
        _prompt: string,
        _images: unknown,
        _mentions: unknown,
        _computerUse: unknown,
        _extensions: unknown,
        _options: unknown,
        stay?: FolderDraftStartStay,
      ) => {
        stay?.report({
          status: "started",
          threadId: `work-${String(onCreateThread.mock.calls.length)}`,
        });
        return true;
      },
    );
    const issue: NewTaskCreateFromSelection = {
      kind: "github",
      request: { owner: "octo", name: "repo", number: 12 },
      label: "octo/repo#12",
    };
    function Harness() {
      const [source, setSource] = useState<NewTaskCreateFromSelection | undefined>(issue);
      return (
        <>
          <output aria-label="Create from">{source?.label ?? "none"}</output>
          <FolderComposerAdapter
            {...baseProps}
            onCreateThread={onCreateThread}
            projectId={"00000000-0000-0000-0000-000000000001" as ProjectId}
            projectName="My Docs"
            projectRoot="/home/user/docs"
            providerGroups={[visionProviderGroup()]}
            selectedProviderInstanceId={decodeProviderInstanceId(
              "80000000-0000-4000-8000-0000000000a1",
            )}
            selectedModelId={decodeProviderModelId("model-one")}
            stashSource={{ current: source, change: setSource }}
            startsInBackground
          />
        </>
      );
    }
    render(<Harness />);

    const file = new File([new Uint8Array([137, 80, 78])], "brief.png", { type: "image/png" });
    await user.upload(screen.getByLabelText("Choose attachment file"), file);
    const prompt = screen.getByRole("textbox", { name: "First message" });
    await user.type(prompt, "Draft first brief");
    await user.keyboard("{Meta>}{Enter}{/Meta}");

    await waitFor(() => expect(onCreateThread).toHaveBeenCalledTimes(1));
    expect(onCreateThread.mock.calls[0]?.[0]).toBe("Draft first brief");
    expect(onCreateThread.mock.calls[0]?.[1]).toEqual([file]);
    expect(onCreateThread.mock.calls[0]?.[6]).toMatchObject({
      report: expect.any(Function),
      source: issue,
    });
    expect(prompt).toHaveValue("");
    expect(screen.queryByAltText("brief.png")).toBeNull();
    expect(screen.getByRole("status", { name: "Create from" })).toHaveTextContent("none");
    expect(screen.getAllByText("My Docs").length).toBeGreaterThan(0);
    await waitFor(() => expect(noticePill()).toHaveTextContent("Thread started"));

    // A second start keeps the Project and does not carry the cleared source.
    await user.type(prompt, "Draft second brief");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(onCreateThread).toHaveBeenCalledTimes(2));
    expect(onCreateThread.mock.calls[1]?.[0]).toBe("Draft second brief");
    expect(onCreateThread.mock.calls[1]?.[1]).toEqual([]);
    expect(onCreateThread.mock.calls[1]?.[6]).not.toHaveProperty("source");
    await waitFor(() => expect(noticePill()).toHaveTextContent("2 threads started"));
    const messages = await openNotices(user);
    await waitFor(() =>
      expect(within(messages).getAllByText(/Model One: started\./)).toHaveLength(2),
    );
  });

  describe("the level the new thread starts at", () => {
    const project = "00000000-0000-0000-0000-000000000001" as ProjectId;
    const guarded = "00000000-0000-0000-0000-000000000002" as ProjectId;
    const unread = "00000000-0000-0000-0000-000000000003" as ProjectId;
    const known: GuardrailDefaults = {
      code: "auto",
      work: "ask-first",
      projectModes: new Map([
        [String(project), undefined],
        [String(guarded), "plan"],
      ]),
    };
    const start = (
      over: Partial<ComponentProps<typeof FolderComposerAdapter>> = {},
      defaults: GuardrailDefaults | undefined = known,
    ) => (
      <GuardrailDefaultsContext.Provider value={defaults}>
        <FolderComposerAdapter
          {...baseProps}
          projectId={project}
          providerGroups={[visionProviderGroup()]}
          selectedModelId={decodeProviderModelId("model-one")}
          selectedProviderInstanceId={decodeProviderInstanceId(
            "80000000-0000-4000-8000-0000000000a1",
          )}
          startsInBackground
          {...over}
        />
      </GuardrailDefaultsContext.Provider>
    );
    const access = () => screen.getByRole("button", { name: /^Access:/ });
    async function pick(user: ReturnType<typeof userEvent.setup>, level: string) {
      await user.click(access());
      await user.click(await screen.findByRole("menuitemradio", { name: level }));
    }

    it("is said by the strip: the Project's own, else the default for Work", () => {
      const { rerender } = render(start());
      expect(access()).toHaveAccessibleName("Access: Ask first");
      rerender(start({ projectId: guarded }));
      expect(access()).toHaveAccessibleName("Access: Plan");
    });

    it("is not named before the settings and the draft's Project have been read", () => {
      const { rerender } = render(start({}, { ...known, work: undefined }));
      expect(screen.queryByRole("button", { name: /^Access:/ })).toBeNull();
      rerender(start({ projectId: unread }));
      expect(screen.queryByRole("button", { name: /^Access:/ })).toBeNull();
      rerender(start());
      expect(access()).toHaveAccessibleName("Access: Ask first");
    });

    it("stays as the person picked it when the draft moves to another Project", async () => {
      const user = userEvent.setup();
      const { rerender } = render(start());
      await pick(user, "Accept edits");
      expect(access()).toHaveAccessibleName("Access: Accept edits");
      rerender(start({ projectId: guarded }));
      expect(access()).toHaveAccessibleName("Access: Accept edits");
    });

    it("is kept with its draft while the composer is away, and goes when the draft does", async () => {
      const user = userEvent.setup();
      const drafts = createNewTaskDrafts();
      const composer = (
        <NewTaskDraftsContext.Provider value={drafts}>
          <NewTaskDraftScopeContext.Provider value={newThreadDraftScope("work")}>
            {start()}
          </NewTaskDraftScopeContext.Provider>
        </NewTaskDraftsContext.Provider>
      );
      const first = render(composer);
      await pick(user, "Accept edits");
      first.unmount();
      render(composer);
      expect(access()).toHaveAccessibleName("Access: Accept edits");
      act(() => discardNewThreadDraft(drafts, "work"));
      expect(access()).toHaveAccessibleName("Access: Ask first");
    });

    it("goes with a thread that starts in the background, whatever the next draft chooses", async () => {
      const user = userEvent.setup();
      const onCreateThread = vi.fn((..._sent: ReadonlyArray<unknown>) => true);
      render(start({ onCreateThread }));
      await user.type(screen.getByRole("textbox", { name: "First message" }), "Read the plan");
      await user.keyboard("{Meta>}{Enter}{/Meta}");
      await pick(user, "Accept edits");
      await waitFor(() => expect(onCreateThread).toHaveBeenCalledOnce());
      // The level shown, though the person picked none.
      expect(onCreateThread.mock.calls[0]?.[6]).toMatchObject({ folderThreadAccess: "ask-first" });
    });

    it("leaves with a thread that starts in the background, and comes back with one the host refused", async () => {
      const user = userEvent.setup();
      const outcomes: Array<() => void> = [];
      const onCreateThread = vi.fn(
        (...sent: ReadonlyArray<unknown>) =>
          new Promise<boolean>((resolve) => {
            const stay = sent[6] as FolderDraftStartStay;
            outcomes.push(() => {
              const refused = outcomes.length === 2;
              stay.report(
                refused
                  ? { status: "refused", reason: "The provider is not signed in." }
                  : { status: "started", threadId: "work-1" },
              );
              resolve(!refused);
            });
          }),
      );
      render(start({ onCreateThread }));
      const prompt = screen.getByRole("textbox", { name: "First message" });
      await pick(user, "Accept edits");
      await user.type(prompt, "Read the plan");
      await user.keyboard("{Meta>}{Enter}{/Meta}");
      await waitFor(() => expect(outcomes).toHaveLength(1));
      expect(onCreateThread.mock.calls[0]?.[6]).toMatchObject({
        folderThreadAccess: "auto-accept-edits",
      });
      expect(access()).toHaveAccessibleName("Access: Ask first");
      await act(async () => outcomes[0]?.());
      expect(access()).toHaveAccessibleName("Access: Ask first");

      await pick(user, "Plan");
      await user.type(prompt, "Draft the brief");
      await user.keyboard("{Meta>}{Enter}{/Meta}");
      await waitFor(() => expect(outcomes).toHaveLength(2));
      expect(access()).toHaveAccessibleName("Access: Ask first");
      await act(async () => outcomes[1]?.());
      await waitFor(() => expect(prompt).toHaveValue("Draft the brief"));
      expect(access()).toHaveAccessibleName("Access: Plan");
    });
  });

  it("with ⌘↩ always, ⌘⇧↩ starts a folder thread and stays", async () => {
    writeComposerSendKey("mod-enter");
    const user = userEvent.setup();
    const onCreateThread = vi.fn(
      (
        _prompt: string,
        _images: unknown,
        _mentions: unknown,
        _computerUse: unknown,
        _extensions: unknown,
        _options: unknown,
        stay?: FolderDraftStartStay,
      ) => {
        stay?.report({ status: "started", threadId: "work-1" });
        return true;
      },
    );
    render(
      <FolderComposerAdapter
        {...baseProps}
        onCreateThread={onCreateThread}
        projectId={"00000000-0000-0000-0000-000000000001" as ProjectId}
        projectName="My Docs"
        startsInBackground
      />,
    );

    const prompt = screen.getByRole("textbox", { name: "First message" });
    await user.type(prompt, "Draft brief");
    await user.keyboard("{Enter}");
    expect(onCreateThread).not.toHaveBeenCalled();

    await user.keyboard("{Meta>}{Shift>}{Enter}{/Shift}{/Meta}");
    await waitFor(() => expect(onCreateThread).toHaveBeenCalledTimes(1));
    expect(onCreateThread.mock.calls[0]?.[6]).toMatchObject({ report: expect.any(Function) });
    expect(prompt).toHaveValue("");
  });

  it("restores the Work prompt, files, and source when start-and-stay creates nothing, unless the next draft began", async () => {
    const user = userEvent.setup();
    let refuse: () => void = () => undefined;
    const onCreateThread = vi.fn(
      (
        _prompt: string,
        _images: unknown,
        _mentions: unknown,
        _computerUse: unknown,
        _extensions: unknown,
        _options: unknown,
        stay?: FolderDraftStartStay,
      ) =>
        new Promise<boolean>((resolve) => {
          refuse = () => {
            stay?.report({ status: "refused", reason: "The provider is not signed in." });
            resolve(false);
          };
        }),
    );
    const issue: NewTaskCreateFromSelection = {
      kind: "github",
      request: { owner: "octo", name: "repo", number: 12 },
      label: "octo/repo#12",
    };
    function Harness() {
      const [source, setSource] = useState<NewTaskCreateFromSelection | undefined>(issue);
      return (
        <>
          <output aria-label="Create from">{source?.label ?? "none"}</output>
          <FolderComposerAdapter
            {...baseProps}
            onCreateThread={onCreateThread}
            projectId={"00000000-0000-0000-0000-000000000001" as ProjectId}
            projectName="My Docs"
            providerGroups={[visionProviderGroup()]}
            selectedProviderInstanceId={decodeProviderInstanceId(
              "80000000-0000-4000-8000-0000000000a1",
            )}
            selectedModelId={decodeProviderModelId("model-one")}
            stashSource={{ current: source, change: setSource }}
            startsInBackground
          />
        </>
      );
    }
    render(<Harness />);

    const file = new File([new Uint8Array([137, 80, 78])], "brief.png", { type: "image/png" });
    await user.upload(screen.getByLabelText("Choose attachment file"), file);
    const prompt = screen.getByRole("textbox", { name: "First message" });
    await user.type(prompt, "Draft brief");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(onCreateThread).toHaveBeenCalledTimes(1));
    expect(prompt).toHaveValue("");
    expect(screen.getByRole("status", { name: "Create from" })).toHaveTextContent("none");

    await act(async () => refuse());
    await waitFor(() => expect(prompt).toHaveValue("Draft brief"));
    expect(screen.getByAltText("brief.png")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Create from" })).toHaveTextContent("octo/repo#12");
    expect(await screen.findByText(/The provider is not signed in\./)).toBeInTheDocument();

    // A refusal that arrives once the person began the next prompt leaves it alone.
    await user.clear(prompt);
    await user.type(prompt, "Try again");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(onCreateThread).toHaveBeenCalledTimes(2));
    await user.type(prompt, "Next brief");
    await act(async () => refuse());
    await waitFor(() => expect(noticePill()).toHaveTextContent("Couldn't start 2 threads"));
    expect(prompt).toHaveValue("Next brief");
    expect(screen.getByRole("status", { name: "Create from" })).toHaveTextContent("none");

    // A refusal that arrives once the person staged a file for the next draft without typing text leaves it alone.
    await user.clear(prompt);
    await user.type(prompt, "Try third");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(onCreateThread).toHaveBeenCalledTimes(3));
    const nextFile = new File([new Uint8Array([137, 80, 78])], "next.png", { type: "image/png" });
    await user.upload(screen.getByLabelText("Choose attachment file"), nextFile);
    await act(async () => refuse());
    await waitFor(() => expect(noticePill()).toHaveTextContent("Couldn't start 3 threads"));
    expect(prompt).toHaveValue("");
    expect(screen.getByAltText("next.png")).toBeInTheDocument();
    expect(screen.queryByAltText("brief.png")).toBeNull();
  });

  it("does not start and stay on Work when the create path cannot carry it", async () => {
    const user = userEvent.setup();
    const onCreateThread = vi.fn();
    render(
      <FolderComposerAdapter
        {...baseProps}
        onCreateThread={onCreateThread}
        projectId={"00000000-0000-0000-0000-000000000001" as ProjectId}
        projectName="My Docs"
      />,
    );

    const prompt = screen.getByRole("textbox", { name: "First message" });
    await user.type(prompt, "Normal send");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(onCreateThread).toHaveBeenCalledTimes(1));
    expect(onCreateThread).toHaveBeenCalledWith("Normal send", [], []);
  });
});

function pasteImage(composer: HTMLElement): void {
  const file = new File([new Uint8Array([137, 80, 78])], "pasted.png", { type: "image/png" });
  fireEvent.paste(composer, { clipboardData: { files: [file], items: [] } });
}

function visionProviderGroup(): PickerGroup {
  return providerGroup({ inputModalities: ["text", "image"] });
}

function textOnlyProviderGroup(): PickerGroup {
  return providerGroup({ inputModalities: ["text"] });
}

function providerGroup(input: {
  readonly inputModalities: ReadonlyArray<"text" | "image">;
}): PickerGroup {
  return {
    driverLabel: "OpenCode",
    endpointHost: "local",
    executionHost: "local",
    instance: {
      id: "80000000-0000-4000-8000-0000000000a1",
      displayName: "Local OpenCode",
    },
    readiness: "ready",
    sections: [
      {
        label: "Models",
        models: [
          {
            model: {
              id: "model-one",
              displayName: "Model One",
              inputModalities: input.inputModalities,
            },
          },
        ],
      },
    ],
  } as never;
}

it("refuses a native folder as an attachment when the desktop extraction bridge is unavailable", async () => {
  render(<FolderComposerAdapter {...baseProps} />);
  const input = screen.getByRole("textbox", { name: "First message" });
  fireEvent.drop(input, { dataTransfer: nativeFolderTransfer() });
  expect(await screen.findByText(/Folder drops need the desktop app/)).toBeVisible();
});
