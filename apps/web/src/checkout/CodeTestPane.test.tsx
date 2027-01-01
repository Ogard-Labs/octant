import type { CodeOperationResult } from "@octant/contracts/code-operations";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CodeTestPane } from "./CodeTestPane";
import {
  checkoutThreadClient,
  evidence,
  ids,
  scope,
  testDefinition,
} from "./CodeDeliveryPane.test-fixtures";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

describe("CodeTestPane", () => {
  it("renders exact definition, verdict, concerns, artifacts, and evidence", async () => {
    const client = checkoutThreadClient({ evidence: "15 tests passed" });
    render(
      <CodeTestPane
        client={client}
        createOperationId={() => ids.operation as never}
        createTestRunId={() => ids.testRun as never}
        definitions={[testDefinition]}
        executionPolicy="full-access"
        result={
          {
            kind: "repository-test-state",
            operationId: ids.operation,
            testRunId: ids.testRun,
            state: "completed",
            verdict: "passed",
            evidence: evidence(true),
            concerns: ["output-truncated", "cleanup-uncertain"],
          } as never
        }
        scope={scope}
      />,
    );

    expect(screen.getByText("bun run test in apps/web")).toBeVisible();
    expect(screen.getByText("coverage/index.html")).toBeVisible();
    expect(screen.getByText("Passed")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(/truncated.*cleanup/i);
    expect(await screen.findByText("15 tests passed")).toBeVisible();
  });

  it("names the folder a test runs in instead of a dot for the checkout's top", () => {
    render(
      <CodeTestPane
        client={checkoutThreadClient()}
        createOperationId={() => ids.operation as never}
        createTestRunId={() => ids.testRun as never}
        definitions={[{ ...testDefinition, cwd: "." }]}
        executionPolicy="full-access"
        folderName="notes-app"
        scope={scope}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Runs bun run test in notes-app.");
    // The command is set as a command, in the mono face, inside the sentence.
    expect(screen.getByText("bun run test", { selector: "code" })).toBeVisible();
    expect(screen.queryByText(/Working directory/)).toBeNull();
  });

  it("offers Run in the tools' one empty state until a run exists", () => {
    render(
      <CodeTestPane
        client={checkoutThreadClient()}
        createOperationId={() => ids.operation as never}
        createTestRunId={() => ids.testRun as never}
        definitions={[testDefinition]}
        executionPolicy="full-access"
        scope={scope}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("No test run yet");
    expect(screen.queryByText("Not run")).toBeNull();
    expect(screen.getByRole("button", { name: "Run Web tests" })).toBeVisible();
  });

  it("shows a running state immediately after approval, before the host answers", async () => {
    const client = checkoutThreadClient();
    const pending = deferred<CodeOperationResult>();
    const createTestRunId = vi.fn(() => ids.testRun as never);
    vi.mocked(client.executeOperation).mockReturnValue(pending.promise);
    render(
      <CodeTestPane
        client={client}
        createOperationId={() => ids.operation as never}
        createTestRunId={createTestRunId}
        definitions={[testDefinition]}
        executionPolicy="full-access"
        scope={scope}
      />,
    );

    // The test's name stands once, as the card's title; the button says Run.
    expect(screen.getByRole("button", { name: "Run Web tests" })).toHaveTextContent(/^Run$/);
    fireEvent.click(screen.getByRole("button", { name: "Run Web tests" }));

    expect(screen.getByText(/Running Web tests/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Run Web tests" })).not.toBeInTheDocument();
    expect(createTestRunId).toHaveBeenCalledOnce();
    expect(vi.mocked(client.executeOperation)).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "run-repository-test", testRunId: ids.testRun }),
    );

    pending.resolve({
      kind: "repository-test-state",
      operationId: ids.operation,
      testRunId: ids.testRun,
      state: "completed",
      verdict: "passed",
      concerns: [],
    } as unknown as CodeOperationResult);

    // The head says it once; no second sentence repeats it.
    expect(await screen.findByText("Passed")).toBeVisible();
    expect(screen.queryByText(/All tests passed/)).not.toBeInTheDocument();
  });

  it("refuses a second submission while the first run is pending", async () => {
    const client = checkoutThreadClient();
    const pending = deferred<CodeOperationResult>();
    vi.mocked(client.executeOperation).mockReturnValue(pending.promise);
    render(
      <CodeTestPane
        client={client}
        createOperationId={() => ids.operation as never}
        createTestRunId={() => ids.testRun as never}
        definitions={[testDefinition]}
        executionPolicy="full-access"
        scope={scope}
      />,
    );

    // Two clicks inside one act run before React re-renders, so the second
    // reaches the same Run handler while the first run is still pending: the
    // guard, not the disabled button, is what refuses it.
    const run = screen.getByRole("button", { name: "Run Web tests" });
    act(() => {
      run.click();
      run.click();
    });

    expect(vi.mocked(client.executeOperation)).toHaveBeenCalledOnce();
    expect(vi.mocked(client.executeOperation)).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "run-repository-test" }),
    );
    expect(screen.queryByRole("button", { name: "Run Web tests" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel test" })).toBeVisible();
  });

  it("runs only the selected structured definition and hides mutation in Plan", async () => {
    const client = checkoutThreadClient();
    const { rerender } = render(
      <CodeTestPane
        client={client}
        createOperationId={() => ids.operation as never}
        createTestRunId={() => ids.testRun as never}
        definitions={[testDefinition]}
        executionPolicy="plan"
        scope={scope}
      />,
    );
    expect(screen.queryByRole("button", { name: "Run Web tests" })).not.toBeInTheDocument();
    expect(screen.getByText("Plan access is read-only.")).toBeVisible();

    const onOpenModeMenu = vi.fn();
    rerender(
      <CodeTestPane
        client={client}
        createOperationId={() => ids.operation as never}
        createTestRunId={() => ids.testRun as never}
        definitions={[testDefinition]}
        executionPolicy="plan"
        onOpenModeMenu={onOpenModeMenu}
        scope={scope}
      />,
    );
    const changeMode = screen.getByRole("button", { name: "Change access" });
    expect(changeMode).toBeVisible();
    fireEvent.click(changeMode);
    expect(onOpenModeMenu).toHaveBeenCalledOnce();
    expect(client.executeOperation).not.toHaveBeenCalled();

    rerender(
      <CodeTestPane
        client={client}
        createOperationId={() => ids.operation as never}
        createTestRunId={() => ids.testRun as never}
        definitions={[testDefinition]}
        executionPolicy="full-access"
        scope={scope}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run Web tests" }));
    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "run-repository-test", definition: testDefinition }),
      ),
    );
  });

  it("says so and offers nothing to run when the checkout has no definitions", () => {
    const client = checkoutThreadClient();
    render(
      <CodeTestPane
        client={client}
        createOperationId={() => ids.operation as never}
        createTestRunId={() => ids.testRun as never}
        definitions={[]}
        executionPolicy="full-access"
        scope={scope}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("No tests to run");
    expect(screen.queryByRole("button", { name: /Run/ })).not.toBeInTheDocument();
  });

  it("prompts before an approval-gated run and stays idle when approval is refused", async () => {
    const client = checkoutThreadClient();
    const requestApproval = vi.fn(async () => false);
    render(
      <CodeTestPane
        client={client}
        createOperationId={() => ids.operation as never}
        createTestRunId={() => ids.testRun as never}
        definitions={[testDefinition]}
        executionPolicy="approval-gated"
        requestApproval={requestApproval}
        scope={scope}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run Web tests" }));
    await waitFor(() =>
      expect(requestApproval).toHaveBeenCalledWith({
        command: expect.objectContaining({
          kind: "run-repository-test",
          definition: testDefinition,
          operationId: ids.operation,
        }),
      }),
    );
    expect(client.executeOperation).not.toHaveBeenCalled();
    // A refused approval leaves the pane idle: Run is back and no run is named.
    expect(await screen.findByRole("button", { name: "Run Web tests" })).toBeVisible();
    expect(screen.queryByText(/Running Web tests/)).not.toBeInTheDocument();
  });

  it("renders an actionable test command failure", async () => {
    const client = checkoutThreadClient();
    (client.executeOperation as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("offline"));
    render(
      <CodeTestPane
        client={client}
        createOperationId={() => ids.operation as never}
        createTestRunId={() => ids.testRun as never}
        definitions={[testDefinition]}
        executionPolicy="full-access"
        scope={scope}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Run Web tests" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/test command failed/i);
  });

  it("cancels the exact active test run, naming its test-run, thread, and checkout ids", async () => {
    const client = checkoutThreadClient();
    const pending = deferred<CodeOperationResult>();
    const createOperationId = vi
      .fn()
      .mockReturnValueOnce(ids.operation as never)
      .mockReturnValueOnce("c0000000-0000-4000-8000-000000000001" as never);
    vi.mocked(client.executeOperation).mockImplementation((command) => {
      if (command.kind === "cancel-repository-test") {
        return Promise.resolve({
          kind: "repository-test-state",
          operationId: "c0000000-0000-4000-8000-000000000001",
          testRunId: ids.testRun,
          state: "interrupted",
          concerns: [],
        } as unknown as CodeOperationResult);
      }
      return pending.promise;
    });
    render(
      <CodeTestPane
        client={client}
        createOperationId={createOperationId}
        createTestRunId={() => ids.testRun as never}
        definitions={[testDefinition]}
        executionPolicy="full-access"
        scope={scope}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Run Web tests" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel test" }));

    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenCalledWith({
        kind: "cancel-repository-test",
        operationId: "c0000000-0000-4000-8000-000000000001",
        testRunId: ids.testRun,
        ...scope,
      }),
    );

    // A delivered cancellation keeps the pane in the cancelling phase until the
    // run's own call settles, rather than offering a second Cancel for a run
    // that is already stopping.
    expect(screen.getByText(/Cancelling Web tests/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Cancel test" })).not.toBeInTheDocument();

    pending.resolve({
      kind: "repository-test-state",
      operationId: ids.operation,
      testRunId: ids.testRun,
      state: "interrupted",
      concerns: [],
    } as unknown as CodeOperationResult);
    expect(await screen.findByText("Interrupted")).toBeVisible();
  });

  it("keeps the run cancellable when the cancel approval is refused", async () => {
    const client = checkoutThreadClient();
    const pending = deferred<CodeOperationResult>();
    vi.mocked(client.executeOperation).mockReturnValue(pending.promise);
    const requestApproval = vi.fn(async () => true);
    render(
      <CodeTestPane
        client={client}
        createOperationId={() => ids.operation as never}
        createTestRunId={() => ids.testRun as never}
        definitions={[testDefinition]}
        executionPolicy="approval-gated"
        requestApproval={requestApproval}
        scope={scope}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Run Web tests" }));
    const cancelButton = await screen.findByRole("button", { name: "Cancel test" });
    requestApproval.mockResolvedValue(false);
    fireEvent.click(cancelButton);

    await waitFor(() => expect(requestApproval).toHaveBeenCalledTimes(2));
    // The refused cancel approval never reached the host; the run is still
    // cancellable and the pane did not claim it stopped.
    expect(vi.mocked(client.executeOperation)).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Cancel test" })).toBeVisible();
  });

  it("returns Cancel and reports the host's reason when a cancellation fails", async () => {
    const client = checkoutThreadClient();
    const pending = deferred<CodeOperationResult>();
    vi.mocked(client.executeOperation).mockImplementation((command) =>
      command.kind === "cancel-repository-test"
        ? Promise.resolve({
            kind: "operation-failed",
            operationId: command.operationId,
            failure: { category: "unavailable", message: "Repository test is unavailable." },
          } as unknown as CodeOperationResult)
        : pending.promise,
    );
    render(
      <CodeTestPane
        client={client}
        createOperationId={() => ids.operation as never}
        createTestRunId={() => ids.testRun as never}
        definitions={[testDefinition]}
        executionPolicy="full-access"
        scope={scope}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Run Web tests" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel test" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Repository test is unavailable/);
    // The run never stopped, so Cancel is offered again.
    expect(screen.getByRole("button", { name: "Cancel test" })).toBeVisible();
  });

  it("says at once that a run waits and for what, and stays cancellable until it starts", async () => {
    vi.useFakeTimers();
    try {
      const client = checkoutThreadClient();
      const pending = deferred<CodeOperationResult>();
      vi.mocked(client.executeOperation).mockReturnValue(pending.promise);
      const active = { testRunId: ids.testRun, definitionId: testDefinition.id };
      const status = (extra: object) =>
        ({
          kind: "code-repository-test-status",
          threadId: ids.thread,
          checkoutId: ids.checkout,
          ...extra,
        }) as never;
      vi.mocked(client.readTestStatus!).mockResolvedValue(
        status({ active: { ...active, waitingFor: "paused" } }),
      );
      const onOpenResourceSettings = vi.fn();
      render(
        <CodeTestPane
          client={client}
          createOperationId={() => ids.operation as never}
          createTestRunId={() => ids.testRun as never}
          definitions={[testDefinition]}
          executionPolicy="full-access"
          onOpenResourceSettings={onOpenResourceSettings}
          scope={scope}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Run Web tests" }));
      await act(() => vi.advanceTimersByTimeAsync(300));

      expect(screen.getByRole("status")).toHaveTextContent("Waiting to start Web tests");
      expect(screen.getByText(/New work is paused on this computer/)).toHaveTextContent(
        "Settings › This computer",
      );
      expect(screen.getByRole("button", { name: "Cancel test" })).toBeEnabled();
      fireEvent.click(screen.getByRole("button", { name: "Open Settings" }));
      expect(onOpenResourceSettings).toHaveBeenCalledOnce();

      vi.mocked(client.readTestStatus!).mockResolvedValue(status({ active }));
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(screen.getByRole("status")).toHaveTextContent("Running Web tests…");
      expect(screen.queryByText(/New work is paused/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("follows a run that was already waiting when the panel opened, to its result", async () => {
    vi.useFakeTimers();
    try {
      const client = checkoutThreadClient({ evidence: "\n" });
      const active = { testRunId: ids.testRun, definitionId: testDefinition.id };
      vi.mocked(client.readTestStatus!).mockResolvedValue({
        kind: "code-repository-test-status",
        threadId: ids.thread,
        checkoutId: ids.checkout,
        result: {
          kind: "repository-test-state",
          operationId: ids.operation,
          testRunId: ids.testRun,
          state: "interrupted",
          evidence: evidence(false),
          neverStarted: "computer-busy",
          concerns: [],
        },
      } as never);
      const { container } = render(
        <CodeTestPane
          active={{ ...active, waitingFor: "computer-busy" } as never}
          client={client}
          createOperationId={() => ids.operation as never}
          createTestRunId={() => ids.testRun as never}
          definitions={[testDefinition]}
          executionPolicy="full-access"
          scope={scope}
        />,
      );
      expect(screen.getByRole("status")).toHaveTextContent("Waiting to start Web tests");
      expect(screen.getByRole("button", { name: "Cancel test" })).toBeEnabled();

      await act(() => vi.advanceTimersByTimeAsync(300));
      expect(screen.getByRole("status")).toHaveTextContent("Not started");
      expect(
        screen.getByText(
          "The test never started: this computer was busy. Run it again when you are ready.",
        ),
      ).toBeVisible();
      // Nothing was printed, so no empty box stands under the words.
      expect(container.querySelector("pre")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows an interrupted restored result and makes the next step clear", () => {
    render(
      <CodeTestPane
        client={checkoutThreadClient()}
        createOperationId={() => ids.operation as never}
        createTestRunId={() => ids.testRun as never}
        definitions={[testDefinition]}
        executionPolicy="full-access"
        result={
          {
            kind: "repository-test-state",
            operationId: ids.operation,
            testRunId: ids.testRun,
            state: "interrupted",
            concerns: ["timeout"],
          } as never
        }
        scope={scope}
      />,
    );

    expect(screen.getByText("Interrupted")).toBeVisible();
    expect(screen.getByText(/Run it again to get a verdict/)).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Timed out");
  });

  it("reports unavailable evidence actionably instead of leaving the pane blank", async () => {
    const client = checkoutThreadClient();
    (client.operationContent as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("gone"));
    render(
      <CodeTestPane
        client={client}
        createOperationId={() => ids.operation as never}
        createTestRunId={() => ids.testRun as never}
        definitions={[testDefinition]}
        executionPolicy="full-access"
        result={
          {
            kind: "repository-test-state",
            operationId: ids.operation,
            testRunId: ids.testRun,
            state: "completed",
            verdict: "failed",
            evidence: evidence(false),
            concerns: [],
          } as never
        }
        scope={scope}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(/evidence is unavailable/i);
  });

  it("leads with what failed, and leaves a request about it for the person to send", async () => {
    const onAskToFix = vi.fn();
    const onOpenFile = vi.fn();
    const client = checkoutThreadClient({
      evidence: [
        " ✓ src/round.test.ts (6 tests) 14ms",
        " FAIL  src/total.test.ts > total > rounds once",
        "- Expected",
        "+ Received",
        "- 100.00",
        "+ 100.03",
        "      Tests  1 failed | 6 passed (7)",
        "   Duration  1.42s",
      ].join("\n"),
    });
    render(
      <CodeTestPane
        client={client}
        createOperationId={() => ids.operation as never}
        createTestRunId={() => ids.testRun as never}
        definitions={[testDefinition]}
        executionPolicy="full-access"
        onAskToFix={onAskToFix}
        onOpenFile={onOpenFile}
        result={
          {
            kind: "repository-test-state",
            operationId: ids.operation,
            testRunId: ids.testRun,
            state: "completed",
            verdict: "failed",
            evidence: evidence(false),
            concerns: [],
          } as never
        }
        scope={scope}
      />,
    );

    expect(await screen.findByText("1 failed, 6 passed")).toBeVisible();
    expect(screen.getByText("bun run test in apps/web · 1.42s")).toBeVisible();
    const failed = screen.getByRole("region", { name: "Failed" });
    expect(failed).toHaveTextContent("Expected 100.00");
    expect(failed).toHaveTextContent("Received 100.03");
    expect(screen.getByRole("region", { name: "Passed" })).toHaveTextContent("src/round.test.ts");
    // The whole output waits behind its name when the reading has said it all.
    expect(screen.getByRole("button", { name: "Output" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );

    fireEvent.click(screen.getByRole("button", { name: "Open file" }));
    expect(onOpenFile).toHaveBeenCalledWith("apps/web/src/total.test.ts");
    fireEvent.click(screen.getByRole("button", { name: "Ask the agent to fix it" }));
    expect(onAskToFix).toHaveBeenCalledWith(
      'Fix the failing test "rounds once" in apps/web/src/total.test.ts. It expected 100.00 and received 100.03. Run `bun run test` to check it.',
    );
    expect(screen.getByText(/Added to your message/)).toBeVisible();
  });

  it("cuts long values and opens the output at the failure for the rest", async () => {
    const long = "b".repeat(400);
    const scrolled = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrolled;
    render(
      <CodeTestPane
        client={checkoutThreadClient({
          evidence: [
            " ✓ src/round.test.ts (6 tests) 14ms",
            " FAIL  src/total.test.ts > total > rounds once",
            `Expected: "${long}1"`,
            `Received: "${long}2"`,
            "      Tests  1 failed | 6 passed (7)",
          ].join("\n"),
        })}
        createOperationId={() => ids.operation as never}
        createTestRunId={() => ids.testRun as never}
        definitions={[testDefinition]}
        executionPolicy="full-access"
        result={
          {
            kind: "repository-test-state",
            operationId: ids.operation,
            testRunId: ids.testRun,
            state: "completed",
            verdict: "failed",
            evidence: evidence(false),
            concerns: [],
          } as never
        }
        scope={scope}
      />,
    );

    const failed = await screen.findByRole("region", { name: "Failed" });
    expect(failed).toHaveTextContent(/Expected …b+1"/);
    expect(failed).not.toHaveTextContent(long);
    fireEvent.click(screen.getByRole("button", { name: "See all in Output" }));
    expect(screen.getByRole("button", { name: "Output" })).toHaveFocus();
    expect(screen.getByRole("region", { name: "Output" })).toHaveTextContent(`${long}1`);
    expect(scrolled.mock.contexts[0]).toHaveTextContent(/^FAIL src\/total\.test\.ts/);
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  });

  it.each([
    { state: "completed", verdict: "failed", title: "Failed, 2 passed", says: /Tests failed/ },
    { state: "completed", verdict: "cancelled", title: "Cancelled, 2 passed", says: /cancelled/ },
    { state: "interrupted", title: "Interrupted, 2 passed", says: /was interrupted/ },
  ])("keeps the host's verdict over counts that miss it ($title)", async (run) => {
    // One suite never loaded, so no test in it was counted as failed.
    const printed = ["Test Suites: 1 failed, 1 passed, 2 total", "Tests:       2 passed, 2 total"];
    const { container } = render(
      <CodeTestPane
        client={checkoutThreadClient({ evidence: printed.join("\n") })}
        createOperationId={() => ids.operation as never}
        createTestRunId={() => ids.testRun as never}
        definitions={[testDefinition]}
        executionPolicy="full-access"
        result={
          {
            kind: "repository-test-state",
            operationId: ids.operation,
            testRunId: ids.testRun,
            state: run.state,
            ...(run.verdict === undefined ? {} : { verdict: run.verdict }),
            evidence: evidence(false),
            concerns: [],
          } as never
        }
        scope={scope}
      />,
    );

    expect(await screen.findByText(run.title)).toBeVisible();
    expect(screen.getByText(run.says)).toBeVisible();
    // No bar drawn wholly in the passing colour, and the output stands open.
    expect(container.querySelector(".code-test-pane__share")).toBeNull();
    expect(screen.getByText(/1 failed, 1 passed, 2 total/)).toBeVisible();
  });
});
