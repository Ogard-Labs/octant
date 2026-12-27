import { decodeProjectId } from "@octant/contracts/projects";
import {
  CodeDebugClientFailure,
  type CodeDebugClient,
} from "@octant/client-runtime/code-debug-client";
import {
  decodeCodeCheckoutId,
  decodeCodeThreadId,
  decodeCodeFileId,
  decodeCodeFileMetadata,
} from "@octant/contracts/code";
import {
  decodeCodeDebugSessionId,
  decodeCodeDebugConfiguration,
  decodeCodeDebugConfigurationsResult,
  decodeCodeDebugSessionResult,
  type CodeDebugSessionCall,
  type CodeDebugSessionResult,
} from "@octant/contracts/code-debug";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { codeDebugThreadKey, CodeDebugWindowState } from "./codeDebugWindowState";
import { RunDebugPanel } from "./RunDebugPanel";

const threadId = decodeCodeThreadId("20000000-0000-4000-8000-000000000001");
const checkoutId = decodeCodeCheckoutId("30000000-0000-4000-8000-000000000001");
const sessionId = "80000000-0000-4000-8000-000000000001";
const adapter = "10000000-0000-4000-8000-000000000001/adapter";
const key = codeDebugThreadKey(String(threadId), String(checkoutId));
const fast = { running: 5, stopped: 5 };

const configuration = decodeCodeDebugConfiguration({
  name: "Run the fixture",
  adapter,
  program: "src/main.js",
  args: ["--verbose"],
  env: [{ key: "FIXTURE_MODE", value: "debug" }],
  stopOnEntry: false,
});

const fixtureAdapter = {
  adapter,
  displayName: "Fixture adapter",
  runtimes: ["node"],
  packageName: "Fixture tools",
  packageVersion: "1.0.0",
};

function listed(approved: boolean, adapters: ReadonlyArray<unknown> = [fixtureAdapter]) {
  return decodeCodeDebugConfigurationsResult({
    status: "listed",
    adapters,
    approved: approved
      ? [{ configurationDigest: `sha256:${"a".repeat(64)}`, configuration, scope: "checkout" }]
      : [],
    launchFile: {
      status: "read",
      proposals: [
        { status: "proposed", configuration, unusedFields: ["preLaunchTask", "console"] },
        { status: "unmappable", name: "Attach to the server", reason: "not-launch" },
      ],
      truncated: false,
    },
  });
}

/**
 * A host with one session: it stops at the breakpoint on line 3, steps to
 * line 5, and ends when stopped. Only the shapes the host answers in.
 */
function fakeHost(
  options: {
    readonly start?: unknown;
    readonly attach?: unknown;
    readonly children?: boolean;
    /** Holds the program's stack reads until it settles. */
    readonly programStackGate?: Promise<void>;
    /** Frames below the program's two, as a deep recursion reports. */
    readonly deepStack?: number;
    /** Extra leaf values in Locals, as a large array reports (the host sends at most 200). */
    readonly wideScope?: number;
  } = {},
) {
  let approved = false;
  let line = 3;
  let revision = 1;
  let ended = false;
  // With children: one child process, paused at line 9 until the person stops it.
  let childRunning = options.children === true;
  const answer = (value: unknown) => decodeCodeDebugSessionResult(value);
  const session = vi.fn(async (call: CodeDebugSessionCall): Promise<CodeDebugSessionResult> => {
    const request = call.request;
    if (ended) return answer({ status: "ended", endReason: "stopped" });
    const children =
      options.children === true
        ? {
            children: childRunning
              ? [{ child: 1, name: "Subprocess 4242", status: "stopped" }]
              : [],
            undebuggedChildren: 1,
          }
        : {};
    if (call.child !== undefined) {
      if (!childRunning) return answer({ status: "refused", reason: "no-session" });
      if (request.kind === "stop") {
        childRunning = false;
        return answer({ status: "ended", endReason: "stopped" });
      }
      if (request.kind === "stack-trace") {
        return answer({
          status: "stack",
          frames: [
            {
              id: 1,
              name: "worker",
              location: { kind: "checkout", path: "src/main.js", line: 9, column: 1 },
            },
          ],
          truncated: false,
        });
      }
    }
    if (request.kind === "stack-trace" && options.programStackGate !== undefined) {
      await options.programStackGate;
    }
    switch (request.kind) {
      case "state":
        return answer({
          ...children,
          status: "state",
          state: {
            status: "stopped",
            programThreadId: 1,
            reason: "breakpoint",
            allThreadsStopped: true,
          },
          revision,
          exceptionFilters: [],
          output:
            (request.afterOutput ?? 0) === 0
              ? [{ sequence: 1, category: "stdout", text: "fixture ready\n" }]
              : [],
          outputDropped: false,
        });
      case "stack-trace":
        return answer({
          status: "stack",
          frames: [
            {
              id: 1,
              name: "main",
              location: { kind: "checkout", path: "src/main.js", line, column: 1 },
            },
            {
              id: 2,
              name: "node:internal",
              location: { kind: "outside-checkout", label: "elsewhere" },
            },
            ...Array.from({ length: options.deepStack ?? 0 }, (_, index) => ({
              id: 100 + index,
              name: `recurse ${String(index)}`,
              location: { kind: "outside-checkout" as const, label: "elsewhere" },
            })),
          ],
          truncated: false,
        });
      case "scopes":
        return answer({
          status: "scopes",
          scopes: [{ name: "Locals", variablesReference: 10, expensive: false }],
        });
      case "variables":
        return answer(
          request.variablesReference === 10
            ? {
                status: "variables",
                variables: [
                  {
                    name: "count",
                    value: "42",
                    truncated: false,
                    type: "number",
                    variablesReference: 0,
                  },
                  { name: "settings", value: "Object", truncated: false, variablesReference: 11 },
                  ...Array.from({ length: options.wideScope ?? 0 }, (_value, index) => ({
                    name: `item${String(index)}`,
                    value: String(index),
                    truncated: false,
                    variablesReference: 0,
                  })),
                ],
                truncated: (options.wideScope ?? 0) > 0,
              }
            : {
                status: "variables",
                variables: [
                  { name: "port", value: "8080", truncated: false, variablesReference: 0 },
                ],
                truncated: false,
              },
        );
      case "evaluate":
        return answer({
          status: "evaluated",
          result: {
            name: request.expression,
            value: "84",
            truncated: false,
            variablesReference: 0,
          },
        });
      case "next":
        line = 5;
        revision += 1;
        return answer({ status: "done" });
      case "set-breakpoints":
        return answer({ status: "breakpoints", breakpoints: [] });
      case "stop":
        ended = true;
        return answer({ status: "ended", endReason: "stopped" });
      default:
        return answer({ status: "done" });
    }
  });
  const client: CodeDebugClient = {
    configurations: vi.fn(async () => listed(approved)),
    approve: vi.fn(async (request) => {
      approved = true;
      return {
        status: "approved" as const,
        configurationDigest: `sha256:${"a".repeat(64)}` as never,
        scope: request.scope,
      };
    }),
    start: vi.fn(async () => (options.start ?? { status: "started", sessionId }) as never),
    attach: vi.fn(
      async () =>
        (options.attach ?? {
          status: "attached",
          sessionId,
          name: "Attach PID 4242 (src/main.js)",
          pid: 4242,
          program: "src/main.js",
        }) as never,
    ),
    session,
  };
  return { client, session };
}

function sent(session: ReturnType<typeof fakeHost>["session"], kind: string) {
  return session.mock.calls
    .map(([call]) => call.request)
    .filter((request) => request.kind === kind);
}

describe("Run and debug panel", () => {
  it("shows a session this window did not start, such as the thread's agent's, and stops it", async () => {
    const store = new CodeDebugWindowState();
    const { client, session } = fakeHost();
    // The host lists the session only while it runs.
    vi.mocked(client.configurations).mockImplementation(async () =>
      sent(session, "stop").length > 0
        ? listed(true)
        : {
            ...listed(true),
            session: { sessionId: decodeCodeDebugSessionId(sessionId), name: "Run the fixture" },
          },
    );
    render(
      <RunDebugPanel
        checkoutId={checkoutId}
        threadId={threadId}
        store={store}
        client={client}
        pollMs={fast}
      />,
    );
    await screen.findByText("Paused at main.js, line 3");
    expect(client.start).not.toHaveBeenCalled();
    expect(store.read(key).session?.name).toBe("Run the fixture");
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(sent(session, "stop")).toHaveLength(1));
  });

  it("does not send a clean pane's new breakpoint while another editor owns a dirty draft", async () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
      key: (index: number) => [...values.keys()][index] ?? null,
      get length() {
        return values.size;
      },
    };
    const store = new CodeDebugWindowState({
      origin: "http://localhost:13773",
      windowId: "dirty-toggle",
      storage,
    });
    const path = "src/main.js" as const;
    const observation = {
      projectId: decodeProjectId("50000000-0000-4000-8000-000000000001"),
      fileId: decodeCodeFileId("60000000-0000-4000-8000-000000000001"),
      metadata: decodeCodeFileMetadata({
        identity: { device: "1", inode: "2" },
        digest: "a".repeat(64),
        byteLength: 30,
        modifiedNanoseconds: "1",
      }),
      lineCount: 8,
      clean: true,
    };
    let dirty = false;
    store.trackEditor(key, path as never, {}, () => dirty);
    store.trackEditor(key, path as never, {}, () => false);
    store.toggleBreakpoint(key, path as never, 3, observation);
    store.setSession(key, { sessionId: decodeCodeDebugSessionId(sessionId), name: "Fixture" });
    const { client, session } = fakeHost();
    const view = render(
      <RunDebugPanel
        checkoutId={checkoutId}
        threadId={threadId}
        store={store}
        client={client}
        pollMs={fast}
      />,
    );
    await screen.findByText("Paused at main.js, line 3");
    act(() => {
      dirty = true;
      store.observeFile(key, path as never, { ...observation, clean: false });
    });
    await waitFor(() =>
      expect(sent(session, "set-breakpoints")).toContainEqual({
        kind: "set-breakpoints",
        file: { path, breakpoints: [] },
      }),
    );
    session.mockClear();
    act(() => store.toggleBreakpoint(key, path as never, 5, observation));
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
    expect(
      sent(session, "set-breakpoints").filter(
        (request) => request.kind === "set-breakpoints" && request.file.breakpoints.length > 0,
      ),
    ).toEqual([]);
    expect(store.read(key).breakpointFiles?.get(path as never)?.reason).toBe("unsaved");
    act(() => {
      dirty = false;
      store.observeFile(key, path as never, observation);
      expect(store.reacceptFile(key, path as never)).toBe(true);
    });
    await waitFor(() =>
      expect(sent(session, "set-breakpoints")).toContainEqual({
        kind: "set-breakpoints",
        file: { path, breakpoints: [{ line: 3 }, { line: 5 }] },
      }),
    );
    expect(client.start).not.toHaveBeenCalled();
    view.unmount();
  });

  it("confirms an imported configuration, starts it, stops at a breakpoint, shows a variable, steps, evaluates, and stops", async () => {
    const user = userEvent.setup();
    const store = new CodeDebugWindowState();
    store.toggleBreakpoint(key, "src/main.js" as never, 3);
    const { client, session } = fakeHost();
    const onOpenFile = vi.fn();
    render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={client}
        onOpenFile={onOpenFile}
        pollMs={fast}
        store={store}
        threadId={threadId}
      />,
    );

    // The launch file's entry is only a proposal; its unmappable sibling says why.
    expect(await screen.findByText("Not a launch entry.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Start/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Review Run the fixture" }));
    const card = screen.getByRole("region", { name: "Confirm “Run the fixture”" });
    expect(within(card).getByText("src/main.js")).toBeVisible();
    expect(within(card).getByText("FIXTURE_MODE=debug")).toBeVisible();
    expect(within(card).getByText("preLaunchTask")).toBeVisible();
    expect(within(card).getByText(/kept in this Project's record/)).toBeVisible();
    await user.click(within(card).getByRole("button", { name: "Allow in this checkout" }));
    expect(client.approve).toHaveBeenCalledWith({
      threadId,
      checkoutId,
      configuration,
      scope: "checkout",
    });

    await user.click(await screen.findByRole("button", { name: "Start Run the fixture" }));
    expect(client.start).toHaveBeenCalledWith({
      threadId,
      checkoutId,
      configuration,
      breakpoints: [{ path: "src/main.js", breakpoints: [{ line: 3 }] }],
    });

    // Stopped at the breakpoint: the editor is asked to show the line.
    expect(await screen.findByText("Paused at main.js, line 3")).toBeVisible();
    expect(
      await within(screen.getByRole("region", { name: "Call stack" })).findByText("src/main.js:3"),
    ).toBeVisible();
    expect(screen.getByText("Outside the checkout")).toBeVisible();
    await waitFor(() => expect(store.read(key).stopped).toEqual({ path: "src/main.js", line: 3 }));
    expect(onOpenFile).toHaveBeenCalledWith("src/main.js");
    expect(await screen.findByText("42")).toBeVisible();
    expect(screen.getByText("fixture ready")).toBeVisible();

    await user.click(screen.getByRole("treeitem", { name: /settings/ }));
    expect(await screen.findByText("8080")).toBeVisible();

    await user.type(
      screen.getByRole("textbox", { name: "Evaluate an expression" }),
      "count * 2{Enter}",
    );
    expect(await screen.findByText("84")).toBeVisible();
    expect(sent(session, "evaluate")).toEqual([
      { kind: "evaluate", expression: "count * 2", context: "repl", frameId: 1 },
    ]);

    await user.click(screen.getByRole("button", { name: "Step over" }));
    expect(await screen.findByText("src/main.js:5")).toBeVisible();
    expect(sent(session, "next")).toEqual([{ kind: "next", programThreadId: 1 }]);
    await waitFor(() => expect(store.read(key).stopped).toEqual({ path: "src/main.js", line: 5 }));

    // A breakpoint set while the session runs goes to the adapter at once.
    store.toggleBreakpoint(key, "src/main.js" as never, 7);
    await waitFor(() =>
      expect(sent(session, "set-breakpoints")).toEqual([
        {
          kind: "set-breakpoints",
          file: { path: "src/main.js", breakpoints: [{ line: 3 }, { line: 7 }] },
        },
      ]),
    );

    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByText("You stopped the session.")).toBeVisible();
    expect(store.read(key).session).toBeUndefined();
    expect(store.read(key).stopped).toBeUndefined();
  });

  it("keeps the keyboard in the panel as the card, the list, a session, and its ending replace the control pressed", async () => {
    const user = userEvent.setup();
    const { client } = fakeHost();
    render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={client}
        pollMs={fast}
        store={new CodeDebugWindowState()}
        threadId={threadId}
      />,
    );
    // Nothing takes focus when the list first appears.
    await screen.findByText("Not a launch entry.");
    expect(document.body).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Review Run the fixture" }));
    expect(screen.getByRole("heading", { name: "Confirm “Run the fixture”" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("heading", { name: "Configurations" })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "New" }));
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("heading", { name: "Configurations" })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Review Run the fixture" }));
    await user.click(screen.getByRole("button", { name: "Allow in this checkout" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Configurations" })).toHaveFocus(),
    );

    await user.click(await screen.findByRole("button", { name: "Start Run the fixture" }));
    expect(await screen.findByText("Paused at main.js, line 3")).toBeVisible();
    expect(screen.getByText("Run the fixture")).toHaveFocus();
    // A step keeps focus on its own button while the adapter answers.
    const stepOver = screen.getByRole("button", { name: "Step over" });
    await user.click(stepOver);
    expect(await screen.findByText("src/main.js:5")).toBeVisible();
    expect(stepOver).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByText("You stopped the session.")).toHaveFocus();
  });

  it("says in one line that no adapter is on, and opens Editor & terminal or checks again", async () => {
    const user = userEvent.setup();
    const { client } = fakeHost();
    vi.mocked(client.configurations).mockResolvedValue(listed(false, []));
    const onOpenAdapterSettings = vi.fn();
    render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={client}
        onOpenAdapterSettings={onOpenAdapterSettings}
        store={new CodeDebugWindowState()}
        threadId={threadId}
      />,
    );
    const line = await screen.findByText(/^Add or switch one on in Editor & terminal, then/);
    const state = line.closest<HTMLElement>("[role=status]") ?? line;
    expect(state).toHaveTextContent("Add or switch one on in Editor & terminal, then check again.");
    // One button, the place the sentence names; Check again is the sentence's link.
    expect(
      within(state)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["check again", "Open Editor & terminal"]);
    await user.click(screen.getByRole("button", { name: "Open Editor & terminal" }));
    expect(onOpenAdapterSettings).toHaveBeenCalledTimes(1);
    const before = vi.mocked(client.configurations).mock.calls.length;
    await user.click(screen.getByRole("button", { name: "check again" }));
    await waitFor(() =>
      expect(vi.mocked(client.configurations).mock.calls.length).toBeGreaterThan(before),
    );
  });

  it("draws check again as a word of its sentence, not a padded button", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/debug.css"), "utf8");
    const selector =
      '.run-debug__body > .shell-state [data-slot="empty-description"] > [data-variant="link"] {';
    const rule = styles.slice(styles.indexOf(selector));
    const body = rule.slice(0, rule.indexOf("}"));
    expect(styles).toContain(selector);
    expect(body).toContain("height: auto;");
    expect(body).toContain("padding: 0;");
    expect(body).toContain("font-size: inherit;");
  });

  it("says a checkout it cannot reach as every checkout tool does, with Try again", async () => {
    const user = userEvent.setup();
    const { client } = fakeHost();
    vi.mocked(client.configurations).mockResolvedValue({
      status: "refused",
      reason: "checkout-unavailable",
    } as never);
    render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={client}
        store={new CodeDebugWindowState()}
        threadId={threadId}
      />,
    );
    const alert = await screen.findByRole("alert");
    expect(
      within(alert).getByRole("heading", { name: "This checkout can't be read" }),
    ).toBeVisible();
    expect(alert).toHaveTextContent("Octant can't reach the thread's checkout right now.");
    expect(screen.queryByText("This thread cannot debug a program")).not.toBeInTheDocument();
    // The state's own Try again is the one way to read again: no refresh mark beside it.
    expect(
      screen.queryByRole("button", { name: "Refresh configurations" }),
    ).not.toBeInTheDocument();
    const before = vi.mocked(client.configurations).mock.calls.length;
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(vi.mocked(client.configurations).mock.calls.length).toBeGreaterThan(before),
    );
  });

  it("names which adapter a configuration uses when two installed adapters share a name", async () => {
    const user = userEvent.setup();
    const { client } = fakeHost();
    const other = "10000000-0000-4000-8000-000000000002/adapter";
    vi.mocked(client.configurations).mockResolvedValue(
      listed(false, [
        fixtureAdapter,
        { ...fixtureAdapter, adapter: other, packageName: "Other tools", packageVersion: "2.1.0" },
      ]),
    );
    render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={client}
        store={new CodeDebugWindowState()}
        threadId={threadId}
      />,
    );
    expect(
      await screen.findByText("Fixture adapter (Fixture tools 1.0.0) · src/main.js"),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Review Run the fixture" }));
    const card = screen.getByRole("region", { name: "Confirm “Run the fixture”" });
    expect(within(card).getByText("Fixture adapter, from Fixture tools 1.0.0")).toBeVisible();
  });

  it("draws no launch-file section when the checkout has none, and says what the file is for beside Configurations when it has one", async () => {
    const { client } = fakeHost();
    const withoutFile = { ...listed(true), launchFile: { status: "absent" as const } };
    vi.mocked(client.configurations).mockResolvedValueOnce(withoutFile as never);
    const view = render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={client}
        store={new CodeDebugWindowState()}
        threadId={threadId}
      />,
    );
    await screen.findByRole("heading", { name: "Configurations" });
    expect(screen.queryByRole("heading", { name: "From .vscode/launch.json" })).toBeNull();
    expect(screen.queryByText(/has no .vscode\/launch.json/)).toBeNull();
    expect(screen.queryByRole("button", { name: /reads .vscode\/launch.json only/ })).toBeNull();
    view.unmount();

    render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={client}
        store={new CodeDebugWindowState()}
        threadId={threadId}
      />,
    );
    await screen.findByRole("heading", { name: "From .vscode/launch.json" });
    expect(
      screen.getByRole("button", { name: /reads .vscode\/launch.json only to propose/ }),
    ).toBeVisible();
    expect(screen.queryByText(/Nothing in it runs until you confirm it\.$/)).toBeNull();
  });

  it("clears the editor's stopped line when the tool closes, and marks it again when it reopens", async () => {
    const user = userEvent.setup();
    const store = new CodeDebugWindowState();
    const { client } = fakeHost();
    vi.mocked(client.configurations).mockResolvedValue(listed(true));
    const panel = () => (
      <RunDebugPanel
        checkoutId={checkoutId}
        client={client}
        pollMs={fast}
        store={store}
        threadId={threadId}
      />
    );
    const first = render(panel());
    await user.click(await screen.findByRole("button", { name: "Start Run the fixture" }));
    await waitFor(() => expect(store.read(key).stopped).toEqual({ path: "src/main.js", line: 3 }));

    // Closed, nothing follows the program, so the editor marks no line.
    first.unmount();
    expect(store.read(key).stopped).toBeUndefined();
    expect(store.read(key).session).toBeDefined();

    render(panel());
    await waitFor(() => expect(store.read(key).stopped).toEqual({ path: "src/main.js", line: 3 }));
  });

  it("drops the unreachable-host notice once the session answers again", async () => {
    const user = userEvent.setup();
    const { client, session } = fakeHost();
    vi.mocked(client.configurations).mockResolvedValue(listed(true));
    render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={client}
        pollMs={{ running: 5, stopped: 150 }}
        store={new CodeDebugWindowState()}
        threadId={threadId}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Start Run the fixture" }));
    expect(await screen.findByText("Paused at main.js, line 3")).toBeVisible();
    session.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await screen.findByText("This computer could not be reached.");
    await waitFor(() =>
      expect(screen.queryByText("This computer could not be reached.")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Paused at main.js, line 3")).toBeVisible();
  });

  it("shows the host's Plan refusal when Start is pressed in a Plan thread", async () => {
    const user = userEvent.setup();
    const { client } = fakeHost({ start: { status: "refused", reason: "plan-read-only" } });
    vi.mocked(client.configurations).mockResolvedValue(listed(true));
    const store = new CodeDebugWindowState();
    render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={client}
        pollMs={fast}
        store={store}
        threadId={threadId}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Start Run the fixture" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Plan access is read-only, so nothing can be started.",
    );
    expect(store.read(key).session).toBeUndefined();
  });

  it("offers a session a host restart ended back in one click as a fresh start the host may refuse", async () => {
    const user = userEvent.setup();
    const { client, session } = fakeHost({
      start: { status: "refused", reason: "plan-read-only" },
    });
    session.mockResolvedValue(
      decodeCodeDebugSessionResult({
        status: "state",
        state: { status: "ended", endReason: "host-restarted" },
        revision: 1,
        exceptionFilters: [],
        output: [],
        outputDropped: false,
      }),
    );
    vi.mocked(client.configurations).mockResolvedValue(listed(true));
    const store = new CodeDebugWindowState();
    store.setSession(key, {
      sessionId: decodeCodeDebugSessionId(sessionId),
      name: "Run the fixture",
    });
    render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={client}
        pollMs={fast}
        store={store}
        threadId={threadId}
      />,
    );

    expect(await screen.findByText("The session ended because Octant restarted.")).toBeVisible();
    await user.click(await screen.findByRole("button", { name: "Restart Run the fixture" }));
    expect(client.start).toHaveBeenCalledWith({
      threadId,
      checkoutId,
      configuration,
      breakpoints: [],
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Plan access is read-only, so nothing can be started.",
    );
    expect(
      screen.queryByRole("button", { name: "Restart Run the fixture" }),
    ).not.toBeInTheDocument();
  });

  it("offers no restart for a session that ended for any reason but a host restart", async () => {
    const { client, session } = fakeHost();
    session.mockResolvedValue(
      decodeCodeDebugSessionResult({
        status: "state",
        state: { status: "ended", endReason: "host-shutdown" },
        revision: 1,
        exceptionFilters: [],
        output: [],
        outputDropped: false,
      }),
    );
    vi.mocked(client.configurations).mockResolvedValue(listed(true));
    const store = new CodeDebugWindowState();
    store.setSession(key, {
      sessionId: decodeCodeDebugSessionId(sessionId),
      name: "Run the fixture",
    });
    render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={client}
        pollMs={fast}
        store={store}
        threadId={threadId}
      />,
    );

    expect(await screen.findByText("The session ended because Octant shut down.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Restart/ })).not.toBeInTheDocument();
  });

  it("shows a paired browser that debugging stays on this computer and offers it nothing to start", async () => {
    const { client } = fakeHost();
    vi.mocked(client.configurations).mockRejectedValue(
      new CodeDebugClientFailure("local-only", "Remote action is not authorized."),
    );
    render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={client}
        store={new CodeDebugWindowState()}
        threadId={threadId}
      />,
    );
    expect(await screen.findByText("Debugging stays on this computer")).toBeVisible();
    expect(
      screen.getByText(/A paired device cannot start, control, or watch a session/),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /Start|Review|New/ })).not.toBeInTheDocument();
  });

  it("writes a configuration, refuses a malformed environment line, and confirms it for the Project", async () => {
    const user = userEvent.setup();
    const { client } = fakeHost();
    render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={client}
        store={new CodeDebugWindowState()}
        threadId={threadId}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "New" }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Server");
    await user.type(
      screen.getByRole("textbox", { name: "Program, in the checkout" }),
      "src/server.js",
    );
    await user.type(
      screen.getByRole("textbox", { name: "Environment, one NAME=value per line" }),
      "PORT",
    );
    await user.click(screen.getByRole("button", { name: "Review" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("NAME=value");

    await user.type(
      screen.getByRole("textbox", { name: "Environment, one NAME=value per line" }),
      "=8080",
    );
    await user.click(screen.getByRole("button", { name: "Review" }));
    await user.click(await screen.findByRole("button", { name: "Allow in this Project" }));
    expect(client.approve).toHaveBeenCalledWith({
      threadId,
      checkoutId,
      configuration: decodeCodeDebugConfiguration({
        name: "Server",
        adapter,
        program: "src/server.js",
        args: [],
        env: [{ key: "PORT", value: "8080" }],
        stopOnEntry: false,
      }),
      scope: "project",
    });
  });

  it("lists the session's child processes, shows a child's stop when it is selected, and goes back to the program when the child is stopped", async () => {
    const user = userEvent.setup();
    const store = new CodeDebugWindowState();
    const { client, session } = fakeHost({ children: true });
    vi.mocked(client.configurations).mockResolvedValue(listed(true));
    render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={client}
        pollMs={fast}
        store={store}
        threadId={threadId}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Start Run the fixture" }));
    expect(await screen.findByText("src/main.js:3")).toBeVisible();
    const processes = screen.getByRole("region", { name: "Processes" });
    expect(within(processes).getByText("One child process ran undebugged.")).toBeVisible();

    await user.click(await within(processes).findByRole("button", { name: /Subprocess 4242/ }));
    expect(await screen.findByText("src/main.js:9")).toBeVisible();
    await waitFor(() => expect(store.read(key).stopped).toEqual({ path: "src/main.js", line: 9 }));
    expect(
      session.mock.calls.some(([call]) => call.child === 1 && call.request.kind === "stack-trace"),
    ).toBe(true);

    await user.click(screen.getByRole("button", { name: "Stop child process" }));
    // The session goes on: the program's stop is shown again, and the child is gone.
    expect(await screen.findByText("src/main.js:3")).toBeVisible();
    expect(within(processes).queryByRole("button", { name: /Subprocess 4242/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Stop" })).toBeVisible();
    expect(screen.queryByText("You stopped the session.")).toBeNull();
  });

  it("mounts only part of a deep call stack and keeps the selected frame current and reachable", async () => {
    const user = userEvent.setup();
    const store = new CodeDebugWindowState();
    const { client } = fakeHost({ deepStack: 150 });
    vi.mocked(client.configurations).mockResolvedValue(listed(true));
    // jsdom lays nothing out; the stack box and its rows report real heights.
    const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains("run-debug__frames-scroll")) return 280;
        return this.hasAttribute("data-index") ? 28 : (offsetHeight?.get?.call(this) ?? 0);
      },
    });
    try {
      render(
        <RunDebugPanel
          checkoutId={checkoutId}
          client={client}
          pollMs={fast}
          store={store}
          threadId={threadId}
        />,
      );
      await user.click(await screen.findByRole("button", { name: "Start Run the fixture" }));
      const stack = await screen.findByRole("region", { name: "Call stack" });
      const selected = await within(stack).findByRole("button", { current: true });
      expect(selected).toHaveTextContent("main");
      expect(within(stack).getAllByRole("listitem").length).toBeLessThan(152);
      expect(selected.closest("li")).toHaveAttribute("aria-setsize", "152");
    } finally {
      if (offsetHeight === undefined) Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
      else Object.defineProperty(HTMLElement.prototype, "offsetHeight", offsetHeight);
    }
  });

  it("mounts only part of a large scope as a tree and keeps arrow-key focus on mounted rows", async () => {
    const user = userEvent.setup();
    const store = new CodeDebugWindowState();
    const { client } = fakeHost({ wideScope: 198 });
    vi.mocked(client.configurations).mockResolvedValue(listed(true));
    // jsdom lays nothing out; the tree box and its rows report real heights.
    const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains("run-debug__tree-scroll")) return 240;
        return this.hasAttribute("data-index") ? 24 : (offsetHeight?.get?.call(this) ?? 0);
      },
    });
    try {
      render(
        <RunDebugPanel
          checkoutId={checkoutId}
          client={client}
          pollMs={fast}
          store={store}
          threadId={threadId}
        />,
      );
      await user.click(await screen.findByRole("button", { name: "Start Run the fixture" }));
      // Locals opens once its values arrive, which is what turns the tree virtual.
      await screen.findByRole("treeitem", { name: /item0/ });
      const tree = screen.getByRole("tree", { name: "Variables" });
      const scope = within(tree).getByRole("treeitem", { name: "Locals" });
      expect(scope).toHaveAttribute("aria-expanded", "true");
      expect(scope).toHaveAttribute("aria-level", "1");
      expect(within(tree).getAllByRole("treeitem").length).toBeLessThan(100);
      const count = within(tree).getByRole("treeitem", { name: /count/ });
      expect(count).toHaveAttribute("aria-level", "2");
      expect(count).toHaveAttribute("aria-posinset", "1");
      expect(count).toHaveAttribute("aria-setsize", "200");
      expect(count).not.toHaveAttribute("aria-expanded");

      // The tree is one Tab stop; arrows move focus row by row.
      expect(scope).toHaveAttribute("tabindex", "0");
      scope.focus();
      await user.keyboard("{ArrowDown}");
      expect(within(tree).getByRole("treeitem", { name: /count/ })).toHaveFocus();
      await user.keyboard("{ArrowDown}{ArrowRight}");
      const settings = within(tree).getByRole("treeitem", { name: /settings/ });
      expect(settings).toHaveAttribute("aria-expanded", "true");
      expect(await within(tree).findByRole("treeitem", { name: /port/ })).toHaveAttribute(
        "aria-level",
        "3",
      );

      // End reaches the last value, which mounts and takes focus.
      await user.keyboard("{End}");
      const last = await within(tree).findByRole("treeitem", { name: /item197/ });
      await waitFor(() => expect(last).toHaveFocus());
      expect(within(tree).getAllByRole("treeitem").length).toBeLessThan(100);
      await user.keyboard("{ArrowLeft}");
      await waitFor(() =>
        expect(within(tree).getByRole("treeitem", { name: "Locals" })).toHaveFocus(),
      );
    } finally {
      if (offsetHeight === undefined) Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
      else Object.defineProperty(HTMLElement.prototype, "offsetHeight", offsetHeight);
    }
  });

  it("keeps a selected child's stop when the program's slower stack read answers after the switch", async () => {
    const user = userEvent.setup();
    const store = new CodeDebugWindowState();
    let release = () => {};
    const programStackGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { client } = fakeHost({ children: true, programStackGate });
    vi.mocked(client.configurations).mockResolvedValue(listed(true));
    render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={client}
        pollMs={fast}
        store={store}
        threadId={threadId}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Start Run the fixture" }));
    const processes = await screen.findByRole("region", { name: "Processes" });
    // The program's stack is still being read when the person picks the child.
    await user.click(await within(processes).findByRole("button", { name: /Subprocess 4242/ }));
    expect(await screen.findByText("src/main.js:9")).toBeVisible();
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByText("src/main.js:9")).toBeVisible();
    expect(screen.queryByText("src/main.js:3")).toBeNull();
    expect(store.read(key).stopped).toEqual({ path: "src/main.js", line: 9 });
  });

  it("offers Start on an unconfirmed repository proposal only when the host reports Full access", async () => {
    const user = userEvent.setup();
    const belowFullHost = fakeHost();
    vi.mocked(belowFullHost.client.configurations).mockResolvedValue(
      decodeCodeDebugConfigurationsResult({
        status: "listed",
        adapters: [fixtureAdapter],
        approved: [],
        launchFile: {
          status: "read",
          proposals: [{ status: "proposed", configuration, unusedFields: [] }],
          truncated: false,
        },
        canStartUnconfirmed: false,
      }),
    );
    const first = render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={belowFullHost.client}
        pollMs={fast}
        store={new CodeDebugWindowState()}
        threadId={threadId}
      />,
    );
    expect(await screen.findByRole("button", { name: "Review Run the fixture" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Start Run the fixture" })).toBeNull();
    first.unmount();

    const fullHost = fakeHost();
    vi.mocked(fullHost.client.configurations).mockResolvedValue(
      decodeCodeDebugConfigurationsResult({
        status: "listed",
        adapters: [fixtureAdapter],
        approved: [],
        launchFile: {
          status: "read",
          proposals: [{ status: "proposed", configuration, unusedFields: [] }],
          truncated: false,
        },
        canStartUnconfirmed: true,
      }),
    );
    render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={fullHost.client}
        pollMs={fast}
        store={new CodeDebugWindowState()}
        threadId={threadId}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Start Run the fixture" }));
    expect(fullHost.client.start).toHaveBeenCalledTimes(1);
    expect(fullHost.client.approve).not.toHaveBeenCalled();
  });

  it("explains why Attach is disabled when no adapter supports attach or below Full access, and attaches by PID or loopback port and detaches cleanly at Full access", async () => {
    const user = userEvent.setup();
    const attachAdapter = {
      ...fixtureAdapter,
      attachModes: ["process", "port"] as const,
    };

    // 1. No attach-capable adapter installed: Attach is disabled with explanation.
    const noAttachHost = fakeHost();
    vi.mocked(noAttachHost.client.configurations).mockResolvedValue(
      decodeCodeDebugConfigurationsResult({
        status: "listed",
        adapters: [fixtureAdapter],
        approved: [],
        launchFile: { status: "absent" },
        canStartUnconfirmed: true,
        canAttach: false,
      }),
    );
    const view1 = render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={noAttachHost.client}
        pollMs={fast}
        store={new CodeDebugWindowState()}
        threadId={threadId}
      />,
    );
    expect(
      await screen.findByText(
        "No installed debug adapter supports attaching to a running process.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Attach" })).toHaveAttribute("aria-disabled", "true");
    view1.unmount();

    // 2. Attach-capable adapter installed, but thread is below Full access: disabled with explanation.
    const belowFullHost = fakeHost();
    vi.mocked(belowFullHost.client.configurations).mockResolvedValue(
      decodeCodeDebugConfigurationsResult({
        status: "listed",
        adapters: [attachAdapter],
        approved: [],
        launchFile: { status: "absent" },
        canStartUnconfirmed: false,
        canAttach: false,
      }),
    );
    const view2 = render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={belowFullHost.client}
        pollMs={fast}
        store={new CodeDebugWindowState()}
        threadId={threadId}
      />,
    );
    expect(
      await screen.findByText("Switch this thread to Full access to attach to a running process."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Attach" })).toHaveAttribute("aria-disabled", "true");
    view2.unmount();

    // 3. Full access with attach-capable adapter: attach by PID, see Detach button, and detach cleanly.
    const fullHost = fakeHost();
    vi.mocked(fullHost.client.configurations).mockResolvedValue(
      decodeCodeDebugConfigurationsResult({
        status: "listed",
        adapters: [attachAdapter],
        approved: [],
        launchFile: { status: "absent" },
        canStartUnconfirmed: true,
        canAttach: true,
      }),
    );
    const store = new CodeDebugWindowState();
    render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={fullHost.client}
        pollMs={fast}
        store={store}
        threadId={threadId}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Attach" }));
    await user.type(screen.getByRole("textbox", { name: "Process ID (PID)" }), "4242");
    await user.click(screen.getByRole("button", { name: "Attach" }));
    expect(fullHost.client.attach).toHaveBeenCalledWith({
      threadId,
      checkoutId,
      adapter,
      target: { kind: "process", processId: 4242 },
      breakpoints: [],
    });
    expect(await screen.findByText("Paused at main.js, line 3")).toBeVisible();
    expect(store.read(key).session?.attached).toBe(true);
    const detachButton = screen.getByRole("button", { name: "Detach" });
    expect(detachButton).toBeVisible();
    await user.click(detachButton);
    expect(await screen.findByText("You detached from the process.")).toBeVisible();
    expect(sent(fullHost.session, "stop")).toHaveLength(1);

    // 4. Port-only attach adapter skips mode selector and attaches by loopback port.
    const portOnlyHost = fakeHost({
      attach: {
        status: "attached",
        sessionId,
        name: "Attach :9229 (src/main.js)",
        pid: 4242,
        program: "src/main.js",
        port: 9229,
      },
    });
    vi.mocked(portOnlyHost.client.configurations).mockResolvedValue(
      decodeCodeDebugConfigurationsResult({
        status: "listed",
        adapters: [{ ...fixtureAdapter, attachModes: ["port"] }],
        approved: [],
        launchFile: { status: "absent" },
        canStartUnconfirmed: true,
        canAttach: true,
      }),
    );
    const portView = render(
      <RunDebugPanel
        checkoutId={checkoutId}
        client={portOnlyHost.client}
        pollMs={fast}
        store={new CodeDebugWindowState()}
        threadId={threadId}
      />,
    );
    await user.click(await within(portView.container).findByRole("button", { name: "Attach" }));
    await user.type(
      within(portView.container).getByRole("textbox", { name: "Loopback port" }),
      "9229",
    );
    await user.click(within(portView.container).getByRole("button", { name: "Attach" }));
    expect(portOnlyHost.client.attach).toHaveBeenCalledWith({
      threadId,
      checkoutId,
      adapter,
      target: { kind: "port", host: "127.0.0.1", port: 9229 },
      breakpoints: [],
    });
  });
});
