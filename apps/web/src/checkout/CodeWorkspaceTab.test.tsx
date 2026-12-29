import { decodeUtcTimestamp, type CodeFileChangeNotice } from "@octant/contracts";
import { decodeCodeCheckoutId, type CodeRelativePath } from "@octant/contracts/checkout-threads";
import type { WorkspaceTab } from "@octant/contracts/shell";
import { CheckoutThreadClientFailure } from "@octant/client-runtime/checkout-thread-client";
import { useState } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { decodeProjectId } from "@octant/contracts/projects";
import DocumentModule from "../dockModules/DocumentModule";
import { checkoutThreadClient, ids } from "./CodeDeliveryPane.test-fixtures";
import CodeWorkspaceTab from "./CodeWorkspaceTab";
import { nativeCodeWorkspaceApprovals } from "./codeWorkspaceApprovals";
import {
  ServerCodeProjectsContext,
  type ServerCheckoutProjects,
} from "../projects/serverProjectEntries";

/**
 * The editor engine only has to make the mounted text observable, so the tab's
 * wiring can be asserted on what the pane actually shows.
 */
const editor = vi.hoisted(() => ({ change: undefined as ((value: string) => void) | undefined }));
vi.mock("./monacoRuntime", () => ({
  mount: (
    element: HTMLElement,
    options: { readonly onChange: (value: string) => void; readonly value: string },
  ) => {
    editor.change = options.onChange;
    element.textContent = options.value;
    return {
      dispose: () => void (element.textContent = ""),
      focus: () => undefined,
      setReadOnly: () => undefined,
      setValue: (value: string) => void (element.textContent = value),
    };
  },
  mountDiff: (
    element: HTMLElement,
    options: { readonly original: string; readonly modified: string },
  ) => {
    element.textContent = `${options.original}\n${options.modified}`;
    return {
      dispose: () => void (element.textContent = ""),
      setRenderSideBySide: () => undefined,
      setValues: (values: { readonly original: string; readonly modified: string }) => {
        element.textContent = `${values.original}\n${values.modified}`;
      },
    };
  },
}));

/**
 * The host's watch transport is covered where it lives; this file only needs to
 * deliver a notice to the surface under test.
 */
const fileWatch = vi.hoisted(() => ({
  notify: undefined as ((notice: CodeFileChangeNotice) => void) | undefined,
}));
vi.mock("./useCodeFileChangeWatch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./useCodeFileChangeWatch")>()),
  useCodeFileChangeWatch: (options: { readonly onChanged: (n: CodeFileChangeNotice) => void }) => {
    fileWatch.notify = options.onChanged;
  },
}));

const view = {
  thread: { id: "10000000-0000-4000-8000-000000000001" },
  checkout: { id: "20000000-0000-4000-8000-000000000001" },
} as never;
const operationId = "30000000-0000-4000-8000-000000000001" as never;
const approvalId = "40000000-0000-4000-8000-000000000001";

describe("native Code workspace approvals", () => {
  it("maps each pane to an exact native-host operation request", async () => {
    const requestCodeOperationApproval = vi.fn(async () => approvalId);
    const approvals = nativeCodeWorkspaceApprovals({ requestCodeOperationApproval } as never, view);
    const terminal = {
      kind: "start-terminal",
      threadId: "10000000-0000-4000-8000-000000000001",
      checkoutId: "20000000-0000-4000-8000-000000000001",
      operationId,
      terminalId: "50000000-0000-4000-8000-000000000001",
      columns: 100,
      rows: 30,
      credentialRefs: [],
    } as never;
    expect(await approvals?.git?.(terminal)).toBe(approvalId);
    expect(await approvals?.pullRequest?.(terminal)).toBe(approvalId);
    expect(requestCodeOperationApproval.mock.calls).toEqual([
      [{ effect: { kind: "operation", command: terminal } }],
      [{ effect: { kind: "operation", command: terminal } }],
    ]);
    const androidRequest = { kind: "open-input", emulatorId: "Pixel_8_API_34" } as never;
    expect(await approvals?.android?.(androidRequest)).toBe(approvalId);
    expect(requestCodeOperationApproval.mock.calls[2]).toEqual([
      { effect: { kind: "android-action", request: androidRequest } },
    ]);
  });

  it("keeps approval unavailable without the native host bridge", () => {
    expect(nativeCodeWorkspaceApprovals(undefined, view)).toBeUndefined();
  });

  it("positions the native approval with the active thread and Project identity", async () => {
    const updateCodeOperationApprovalAnchor = vi.fn(async () => undefined);
    const cancelCodeOperationApproval = vi.fn(async () => undefined);
    const approvals = nativeCodeWorkspaceApprovals(
      {
        requestCodeOperationApproval: vi.fn(),
        updateCodeOperationApprovalAnchor,
        cancelCodeOperationApproval,
      } as never,
      {
        thread: {
          id: "10000000-0000-4000-8000-000000000001",
          projectId: "70000000-0000-4000-8000-000000000001",
        },
      } as never,
    );
    await approvals?.updateAnchor?.({ x: 12, y: 400, width: 640, height: 96 });
    await approvals?.cancel?.();
    expect(updateCodeOperationApprovalAnchor).toHaveBeenCalledWith({
      kind: "thread",
      projectId: "70000000-0000-4000-8000-000000000001",
      threadId: "10000000-0000-4000-8000-000000000001",
      bounds: { x: 12, y: 400, width: 640, height: 96 },
    });
    expect(cancelCodeOperationApproval).toHaveBeenCalledOnce();
  });
});

/**
 * The Tests tab is only usable when the host's discovered definitions reach the
 * pane. Nothing else in the renderer may invent one.
 */
describe("CodeWorkspaceTab repository tests", () => {
  it("hands the Tests pane the definitions the host discovered", async () => {
    const client = checkoutThreadClient();
    render(<CodeWorkspaceTab controller={controller(client)} tab={testTab()} />);

    expect(
      await screen.findByRole("button", { name: "Run Web tests" }, { timeout: 5000 }),
    ).toBeVisible();
    expect(client.listTests).toHaveBeenCalledWith(ids.thread, ids.checkout);
  });

  it("says it is loading the tests until the host answers, not that there are none", async () => {
    const client = checkoutThreadClient();
    (client.listTests as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => undefined));
    render(<CodeWorkspaceTab controller={controller(client)} tab={testTab()} />);

    expect(await screen.findByText("Loading tests")).toBeVisible();
    expect(screen.queryByText("Tests can't open here")).toBeNull();
  });

  it("keeps the tests unavailable when the host answers nothing", async () => {
    const client = checkoutThreadClient();
    (client.listTests as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("unavailable"));
    render(<CodeWorkspaceTab controller={controller(client)} tab={testTab()} />);

    expect(await screen.findByText("Tests can't open here")).toBeVisible();
  });

  it("says a checkout it cannot reach as every checkout tool does, and lists again on Try again", async () => {
    const client = checkoutThreadClient();
    const listing = await client.listTests?.(ids.thread as never, ids.checkout as never);
    const listTests = client.listTests as ReturnType<typeof vi.fn>;
    listTests.mockReset();
    listTests.mockRejectedValueOnce(
      new CheckoutThreadClientFailure({
        category: "waiting",
        message: "Code checkout is unavailable.",
      }),
    );
    listTests.mockResolvedValue(listing);
    render(<CodeWorkspaceTab controller={controller(client)} tab={testTab()} />);

    const state = await screen.findByRole("alert");
    expect(
      within(state).getByRole("heading", { name: "This checkout can't be read" }),
    ).toBeVisible();
    expect(state).toHaveTextContent("Octant can't reach the thread's checkout right now.");
    expect(screen.queryByText("Tests can't open here")).toBeNull();
    await userEvent.click(within(state).getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("button", { name: "Run Web tests" }, { timeout: 5000 }),
    ).toBeVisible();
    expect(listTests).toHaveBeenCalledTimes(2);
  });

  it("restores the host's newest result when the Tests tab opens", async () => {
    const client = checkoutThreadClient();
    (client.readTestStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
      kind: "code-repository-test-status",
      threadId: ids.thread,
      checkoutId: ids.checkout,
      result: {
        kind: "repository-test-state",
        operationId: ids.operation,
        testRunId: ids.testRun,
        state: "interrupted",
        concerns: [],
      },
    });
    render(<CodeWorkspaceTab controller={controller(client)} tab={testTab()} />);

    expect(await screen.findByText("Interrupted")).toBeVisible();
    expect(client.readTestStatus).toHaveBeenCalledWith(ids.thread, ids.checkout);
  });

  it("stays at No test run yet when the host holds no result for the checkout", async () => {
    const client = checkoutThreadClient();
    render(<CodeWorkspaceTab controller={controller(client)} tab={testTab()} />);

    expect(
      await screen.findByRole("button", { name: "Run Web tests" }, { timeout: 5000 }),
    ).toBeVisible();
    expect(screen.getByText("No test run yet")).toBeVisible();
  });

  it("does not read the checkout for a tab that is not the Tests surface", () => {
    const client = checkoutThreadClient();
    render(
      <CodeWorkspaceTab
        controller={controller(client)}
        tab={{
          ...testTab(),
          kind: "code-file",
          title: "README.md",
          relativePath: "README.md" as never,
        }}
      />,
    );

    expect(client.listTests).not.toHaveBeenCalled();
  });
});

/**
 * A code-file tab is only usable when the host's authoritative open answer
 * reaches the editor pane. The renderer never invents file content.
 */
describe("CodeWorkspaceTab checkout reason", () => {
  const codeProject = {
    type: "code",
    id: "70000000-0000-4000-8000-000000000099",
    name: "Checkout Project",
  } as never;

  it("asks the Project service why once a checkout is unreadable", async () => {
    const client = checkoutThreadClient();
    const projectClient = {
      environment: vi.fn(),
      environmentForThread: vi.fn(async () => ({
        status: "refused",
        reason: "The checkout's repository could not be opened.",
      })),
    };
    render(
      <CodeWorkspaceTab
        controller={controller(client, undefined, "full-access", "unavailable")}
        project={codeProject}
        projectClient={projectClient as never}
        tab={testTab()}
      />,
    );
    // Tests says an unreadable checkout as every checkout tool does, and the
    // reason under the title is the Project service's.
    const state = await screen.findByRole("alert");
    expect(state).toHaveTextContent("This checkout can't be read");
    await waitFor(() =>
      expect(projectClient.environmentForThread).toHaveBeenCalledExactlyOnceWith(
        "70000000-0000-4000-8000-000000000099",
        ids.thread,
        expect.any(AbortSignal),
      ),
    );
    await waitFor(() =>
      expect(state).toHaveTextContent("The checkout's repository could not be opened."),
    );
    expect(screen.queryByRole("button", { name: "Run Web tests" })).toBeNull();
    // The Project-level read is never the pane's: the thread-scoped one is.
    expect(projectClient.environment).not.toHaveBeenCalled();
  });

  it("never asks again while the checkout reads fine", async () => {
    const client = checkoutThreadClient();
    const projectClient = {
      environment: vi.fn(),
      environmentForThread: vi.fn(),
    };
    render(
      <CodeWorkspaceTab
        controller={controller(client)}
        project={codeProject}
        projectClient={projectClient as never}
        tab={testTab()}
      />,
    );
    await screen.findByRole("button", { name: "Run Web tests" });
    expect(projectClient.environmentForThread).not.toHaveBeenCalled();
    expect(projectClient.environment).not.toHaveBeenCalled();
  });
});

describe("CodeWorkspaceTab code files", () => {
  it("opens the selected file through the host and renders the editor surface", async () => {
    const client = checkoutThreadClient();
    render(<CodeWorkspaceTab controller={controller(client)} tab={fileTab()} />);

    expect(await screen.findByLabelText("Code editor for src/index.ts")).toBeVisible();
    expect(client.openFile).toHaveBeenCalledWith(ids.thread, ids.checkout, "src/index.ts");
  });

  it("edits and reopens a Markdown itinerary from a thread without Git", async () => {
    const user = userEvent.setup();
    const client = checkoutThreadClient();
    const path = "travel/itinerary.md";
    const original = "# Oslo\n\nDinner at six.";
    const revision = "# Oslo\n\nDinner at ten.";
    const digest = "d".repeat(64);
    const saved = openedFile(reloadedContentId, "e".repeat(64));
    let savedText = "";
    vi.mocked(client.openFile).mockResolvedValue(openedFile(ids.content, digest));
    vi.mocked(client.content).mockImplementation(async (id) =>
      new TextEncoder().encode(id === reloadedContentId ? savedText : original),
    );
    vi.mocked(client.save).mockImplementation(async ({ text }) => {
      savedText = text;
      vi.mocked(client.openFile).mockResolvedValue(saved);
      return { status: "completed" as const, metadata: saved.metadata };
    });

    // No Project starts with a plain checkout. Follow the Document dock's
    // requested path into the file tab just as the window does.
    const workspace = controller(client, undefined, "full-access", "available", "plain-folder");
    function WritingThread() {
      const [relativePath, openFile] = useState<CodeRelativePath>();
      return relativePath === undefined ? (
        <DocumentModule
          checkoutThreadClient={client}
          onOpenFile={openFile}
          subject={{
            mode: "code",
            threadId: ids.thread,
            checkoutId: decodeCodeCheckoutId(ids.checkout),
          }}
          writtenDocumentPath={path}
        />
      ) : (
        <CodeWorkspaceTab
          controller={workspace}
          tab={{ ...testTab(), kind: "code-file", title: relativePath, relativePath }}
        />
      );
    }

    const mounted = render(<WritingThread />);
    expect(await screen.findByRole("heading", { name: "Oslo" })).toBeVisible();
    expect(screen.getByText("Dinner at six.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open in editor" }));
    expect(await screen.findByText("# Oslo Dinner at six.")).toBeVisible();
    expect(screen.getByText("Project folder")).toBeVisible();
    act(() => editor.change?.(revision));
    await user.click(await screen.findByRole("button", { name: `Save ${path}` }));
    expect(await screen.findByText("Saved")).toBeVisible();
    expect(client.save).toHaveBeenCalledExactlyOnceWith({
      threadId: ids.thread,
      checkoutId: ids.checkout,
      path,
      expectedIdentity: { device: "1", inode: "2" },
      expectedDigest: digest,
      text: revision,
    });
    mounted.unmount();

    render(<WritingThread />);
    expect(await screen.findByText("Dinner at ten.")).toBeVisible();
    expect(client.openFile).toHaveBeenLastCalledWith(ids.thread, ids.checkout, path);
    expect(client.content).toHaveBeenLastCalledWith(reloadedContentId);
    expect(client.executeOperation).not.toHaveBeenCalled();
  });

  it("keeps the file honestly unavailable when the host refuses to open it", async () => {
    const client = checkoutThreadClient();
    (client.openFile as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("unauthorized"));
    render(<CodeWorkspaceTab controller={controller(client)} tab={fileTab()} />);

    expect(await screen.findByText("src/index.ts can't be read")).toBeVisible();
  });

  it("renders the host's read-only answer instead of an editable surface", async () => {
    const client = checkoutThreadClient();
    (client.openFile as ReturnType<typeof vi.fn>).mockResolvedValue({
      status: "read-only",
      fileId: ids.file as never,
      metadata: {
        identity: { device: "1", inode: "2" },
        byteLength: 7,
        modifiedNanoseconds: "3",
        digest: "d".repeat(64),
      },
      reason: "binary",
    });
    render(<CodeWorkspaceTab controller={controller(client)} tab={fileTab()} />);

    expect(await screen.findByText("Binary files are read-only.")).toBeVisible();
  });

  // Plan mode is read-only, so it has to take effect when the thread enters it
  // — not when the next open happens to answer. A stalled request used to leave
  // the previous writable projection, Save included, on screen. The unsaved
  // draft has to survive that: it is the user's work, and the revision it was
  // based on is what makes a later external change a conflict.
  it("stops offering Save the moment the thread enters Plan mode, and keeps the draft", async () => {
    const client = checkoutThreadClient();
    const view = render(<CodeWorkspaceTab controller={controller(client)} tab={fileTab()} />);
    expect(await screen.findByText("const answer = 42;")).toBeVisible();
    act(() => editor.change?.("my unsaved draft"));
    expect(await screen.findByText("Unsaved changes")).toBeVisible();

    vi.mocked(client.openFile).mockReturnValue(new Promise(() => undefined));
    view.rerender(
      <CodeWorkspaceTab controller={controller(client, undefined, "plan")} tab={fileTab()} />,
    );

    expect(await screen.findByText("Plan · read-only")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save src/index.ts" })).toBeNull();

    // Back under Full access, the same draft saves against the revision it was
    // written on. A remount would have re-read the file and anchored the save
    // to whatever is on disk by then, overwriting an outside edit silently.
    view.rerender(<CodeWorkspaceTab controller={controller(client)} tab={fileTab()} />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Save src/index.ts" }));

    expect(client.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedDigest: "d".repeat(64), text: "my unsaved draft" }),
    );
  });

  it("re-opens the file through the host when the conflict action reloads it", async () => {
    const client = checkoutThreadClient();
    vi.mocked(client.openFile)
      .mockResolvedValueOnce(openedFile(ids.content, "d".repeat(64)))
      .mockResolvedValue(openedFile(reloadedContentId, "e".repeat(64)));
    vi.mocked(client.content).mockImplementation(async (contentId) =>
      new TextEncoder().encode(
        contentId === reloadedContentId ? "reloaded from disk" : "staged before the edit",
      ),
    );
    vi.mocked(client.save).mockResolvedValue({ status: "conflict" } as never);
    const drafts = draftStore("my unsaved draft");
    render(<CodeWorkspaceTab controller={controller(client, drafts)} tab={fileTab()} />);

    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Save src/index.ts" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This file changed outside this editor.",
    );

    await user.click(screen.getByRole("button", { name: "Discard draft and reload" }));

    expect(await screen.findByText("reloaded from disk")).toBeVisible();
    expect(client.openFile).toHaveBeenCalledTimes(2);
    expect(client.openFile).toHaveBeenLastCalledWith(ids.thread, ids.checkout, "src/index.ts");
    expect(client.content).toHaveBeenLastCalledWith(reloadedContentId);

    act(() => editor.change?.("edited after the reload"));
    await user.click(await screen.findByRole("button", { name: "Save src/index.ts" }));
    expect(client.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedDigest: "e".repeat(64), text: "edited after the reload" }),
    );
  });

  it("reloads a clean editor when the host reports that file changed", async () => {
    const client = checkoutThreadClient();
    vi.mocked(client.openFile)
      .mockResolvedValueOnce(openedFile(ids.content, "d".repeat(64)))
      .mockResolvedValue(openedFile(reloadedContentId, "e".repeat(64)));
    vi.mocked(client.content).mockImplementation(async (contentId) =>
      new TextEncoder().encode(
        contentId === reloadedContentId ? "changed on disk" : "opened before the edit",
      ),
    );
    render(<CodeWorkspaceTab controller={controller(client)} tab={fileTab()} />);

    expect(await screen.findByText("opened before the edit")).toBeVisible();
    act(() => fileWatch.notify?.({ paths: ["src/index.ts"], truncated: false } as never));

    expect(await screen.findByText("changed on disk")).toBeVisible();
    expect(client.openFile).toHaveBeenCalledTimes(2);
  });

  it("reloads a clean editor when a truncated notice cannot name every change", async () => {
    const client = checkoutThreadClient();
    vi.mocked(client.openFile)
      .mockResolvedValueOnce(openedFile(ids.content, "d".repeat(64)))
      .mockResolvedValue(openedFile(reloadedContentId, "e".repeat(64)));
    vi.mocked(client.content).mockImplementation(async (contentId) =>
      new TextEncoder().encode(
        contentId === reloadedContentId ? "checked out on disk" : "opened before the checkout",
      ),
    );
    render(<CodeWorkspaceTab controller={controller(client)} tab={fileTab()} />);

    expect(await screen.findByText("opened before the checkout")).toBeVisible();
    act(() => fileWatch.notify?.({ paths: [], truncated: true } as never));

    expect(await screen.findByText("checked out on disk")).toBeVisible();
    expect(client.openFile).toHaveBeenCalledTimes(2);
  });

  it("reloads a clean editor when the host names the directory that holds the file", async () => {
    const client = checkoutThreadClient();
    vi.mocked(client.openFile)
      .mockResolvedValueOnce(openedFile(ids.content, "d".repeat(64)))
      .mockResolvedValue(openedFile(reloadedContentId, "e".repeat(64)));
    vi.mocked(client.content).mockImplementation(async (contentId) =>
      new TextEncoder().encode(
        contentId === reloadedContentId ? "directory changed on disk" : "opened before the rename",
      ),
    );
    render(<CodeWorkspaceTab controller={controller(client)} tab={fileTab()} />);

    expect(await screen.findByText("opened before the rename")).toBeVisible();
    act(() => fileWatch.notify?.({ paths: ["src"], truncated: false } as never));

    expect(await screen.findByText("directory changed on disk")).toBeVisible();
    expect(client.openFile).toHaveBeenCalledTimes(2);
  });

  it("does not reopen a file the notice does not concern", async () => {
    const client = checkoutThreadClient();
    render(<CodeWorkspaceTab controller={controller(client)} tab={fileTab()} />);

    expect(await screen.findByText("const answer = 42;")).toBeVisible();
    act(() => fileWatch.notify?.({ paths: ["README.md"], truncated: false } as never));

    expect(client.openFile).toHaveBeenCalledTimes(1);
  });

  it("reports a watched external change as a conflict instead of saving over it", async () => {
    const client = checkoutThreadClient();
    vi.mocked(client.openFile)
      .mockResolvedValueOnce(openedFile(ids.content, "d".repeat(64)))
      .mockResolvedValue(openedFile(reloadedContentId, "e".repeat(64)));
    vi.mocked(client.content).mockImplementation(async (contentId) =>
      new TextEncoder().encode(
        contentId === reloadedContentId ? "changed on disk" : "opened before the edit",
      ),
    );
    vi.mocked(client.save).mockResolvedValue({ status: "conflict" } as never);
    render(<CodeWorkspaceTab controller={controller(client)} tab={fileTab()} />);

    await screen.findByText("opened before the edit");
    act(() => editor.change?.("my unsaved draft"));
    act(() => fileWatch.notify?.({ paths: ["src/index.ts"], truncated: false } as never));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A new external revision is available.",
    );

    const user = userEvent.setup();
    const save = screen.getByRole("button", { name: "Save src/index.ts" });
    expect(save).toBeDisabled();
    await user.click(save);
    expect(client.save).not.toHaveBeenCalled();

    // Only an explicit choice after comparison adopts the newer disk revision.
    expect(
      await screen.findByRole("region", { name: "Disk and draft comparison" }),
    ).toHaveTextContent("changed on disk");
    await user.click(
      await screen.findByRole("button", { name: "Keep draft against this version" }),
    );
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() =>
      expect(client.save).toHaveBeenCalledWith(
        expect.objectContaining({ expectedDigest: "e".repeat(64), text: "my unsaved draft" }),
      ),
    );
    expect(await screen.findByText("This file changed outside this editor.")).toBeVisible();
  });

  it("keeps the mounted file and reports the failure when the reload cannot re-open it", async () => {
    const client = checkoutThreadClient();
    vi.mocked(client.openFile)
      .mockResolvedValueOnce(openedFile(ids.content, "d".repeat(64)))
      .mockRejectedValue(new Error("unauthorized"));
    vi.mocked(client.content).mockResolvedValue(new TextEncoder().encode("staged before the edit"));
    vi.mocked(client.save).mockResolvedValue({ status: "conflict" } as never);
    const drafts = draftStore("my unsaved draft");
    render(<CodeWorkspaceTab controller={controller(client, drafts)} tab={fileTab()} />);

    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Save src/index.ts" }));
    await screen.findByRole("button", { name: "Discard draft and reload" });
    await user.click(screen.getByRole("button", { name: "Discard draft and reload" }));

    expect(await screen.findByText("The file is unavailable. Reconnect and retry.")).toBeVisible();
    expect(screen.queryByText("src/index.ts can't be read")).not.toBeInTheDocument();
  });

  it("defers opening a server Project file while its cloud machine wakes and loads it once running", async () => {
    const client = checkoutThreadClient();
    vi.mocked(client.openFile).mockResolvedValue(openedFile(reloadedContentId, "d".repeat(64)));
    vi.mocked(client.content).mockResolvedValue(
      new TextEncoder().encode("export const woke = 1;\n"),
    );
    const serverProjectId = decodeProjectId("70000000-0000-4000-8000-000000000088");
    const wakeCloudMachine = vi.fn();
    const providerValue = (state: "suspended" | "running"): ServerCheckoutProjects => ({
      catalog: "ready",
      projects: [
        {
          projectId: serverProjectId,
          name: "Boat Box",
          location: "boat:/workspace",
          serverName: "boat",
          folder: "/workspace",
          cloudMachine: {
            machineId: "80000000-0000-4000-8000-000000000088" as never,
            targetId: "octant.boat/cloud-machine",
            state,
            stateObservedAt: decodeUtcTimestamp("2026-12-11T12:00:00.000Z"),
          },
        },
      ],
      folderProjects: [],
      refresh: vi.fn(),
      wakeCloudMachine,
      cloudMachineWake:
        state === "suspended" ? { [String(serverProjectId)]: { kind: "waking" } } : {},
    });
    const base = controller(client) as {
      readonly activeView: {
        readonly checkout: object;
        readonly thread: object;
      };
    };
    const serverController = {
      ...base,
      activeView: {
        ...base.activeView,
        checkout: { ...base.activeView.checkout, kind: "remote-root", head: { kind: "none" } },
        thread: { ...base.activeView.thread, projectId: serverProjectId },
      },
    } as never;

    const rendered = render(
      <ServerCodeProjectsContext.Provider value={providerValue("suspended")}>
        <CodeWorkspaceTab controller={serverController} tab={fileTab()} />
      </ServerCodeProjectsContext.Provider>,
    );

    expect(await screen.findByText("Waking Boat Box…")).toBeVisible();
    await waitFor(() =>
      expect(wakeCloudMachine).toHaveBeenCalledExactlyOnceWith(serverProjectId, {
        observedAt: "2026-12-11T12:00:00.000Z",
      }),
    );
    expect(client.openFile).not.toHaveBeenCalled();

    rendered.rerender(
      <ServerCodeProjectsContext.Provider value={providerValue("running")}>
        <CodeWorkspaceTab controller={serverController} tab={fileTab()} />
      </ServerCodeProjectsContext.Provider>,
    );

    await waitFor(() =>
      expect(client.openFile).toHaveBeenCalledWith(ids.thread, ids.checkout, "src/index.ts"),
    );
    expect(await screen.findByText("export const woke = 1;")).toBeVisible();
  });
});

const reloadedContentId = "e0000000-0000-4000-8000-000000000001";

function openedFile(contentId: string, digest: string) {
  return {
    status: "editable" as const,
    fileId: ids.file as never,
    metadata: {
      identity: { device: "1", inode: "2" },
      byteLength: 22,
      modifiedNanoseconds: "3",
      digest,
    } as never,
    content: { contentId, digest, byteLength: 22 } as never,
  };
}

/** The pane restores its draft under the checkout-scoped model key. */
function draftStore(draft: string) {
  const values = new Map<string, string>([[`octant-code://${ids.checkout}/${ids.file}`, draft]]);
  return {
    clear: (key: string) => void values.delete(key),
    read: (key: string) => values.get(key),
    write: (key: string, value: string) => void values.set(key, value),
  };
}

function fileTab() {
  return {
    ...testTab(),
    kind: "code-file",
    title: "src/index.ts",
    relativePath: "src/index.ts" as never,
  } as Extract<WorkspaceTab, { readonly mode: "code" }>;
}

function testTab() {
  return {
    id: "d0000000-0000-4000-8000-000000000001",
    kind: "code-test",
    mode: "code",
    threadId: ids.thread,
    title: "Tests",
  } as Extract<WorkspaceTab, { readonly kind: "code-test" }>;
}

function controller(
  client: ReturnType<typeof checkoutThreadClient>,
  editorDrafts?: ReturnType<typeof draftStore>,
  executionPolicy: "full-access" | "plan" = "full-access",
  availability: "available" | "unavailable" = "available",
  checkoutKind: "existing-worktree" | "plain-folder" = "existing-worktree",
) {
  return {
    client,
    accessNotice: undefined,
    setAccessNotice: vi.fn(),
    ...(editorDrafts === undefined ? {} : { editorDrafts }),
    activeView: {
      checkout: {
        id: ids.checkout,
        repositoryId: "c0000000-0000-4000-8000-000000000001",
        kind: checkoutKind,
        availability,
        head:
          checkoutKind === "plain-folder"
            ? { kind: "none" }
            : { kind: "branch", name: "feature/tests", oid: "a".repeat(40) },
        observedAt: "2026-08-15T08:00:00.000Z",
      },
      thread: {
        id: ids.thread,
        checkoutId: ids.checkout,
        executionPolicy,
        lifecycle: "active",
        title: "Tests",
      },
      lastSequence: 1,
    },
    conversation: [],
    followUps: new Map(),
    status: "ready",
    turnStatus: "idle",
  } as never;
}
