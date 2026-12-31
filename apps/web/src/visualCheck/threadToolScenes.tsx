import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { CodeDebugClient } from "@octant/client-runtime/code-debug-client";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { decodeCodeCheckoutId } from "@octant/contracts/checkout-threads";
import {
  decodeCodeDebugConfiguration,
  decodeCodeDebugConfigurationsResult,
  decodeCodeDebugSessionId,
  decodeCodeDebugSessionResult,
  type CodeDebugSessionCall,
} from "@octant/contracts/code-debug";
import type { CodeRelativePath } from "@octant/contracts/checkout-threads";
import { decodeCodeOperationResult } from "@octant/contracts/code-operations";
import { decodeCodeRepositoryTestDefinition } from "@octant/contracts/code-test-definitions";
import type { HostResourceSnapshot } from "@octant/contracts/host-resources";
import type { ReactNode } from "react";
import { CodeTestPane, type CodeTestPaneProps } from "../checkout/CodeTestPane";
import { checkoutDebugThreadKey, CodeDebugWindowState } from "../debug/codeDebugWindowState";
import { RunDebugPanel } from "../debug/RunDebugPanel";
import { VitalsView } from "../dockModules/VitalsModule";
import { ThreadTaskBoard } from "../dockModules/ThreadTaskBoard";
import { DockBarContext, type DockBarHost } from "../shell/dockBarControls";
import type { ThreadTaskProgress } from "../transcript/ThreadTasksPanel";
import { drawn } from "./surfaceScenes";
import { VISUAL_NOW } from "./fixtures";

const noop = (): void => undefined;
const id = (n: number) => `00000000-0000-4000-8000-0000000007${String(n).padStart(2, "0")}`;
const THREAD = decodeThreadId(id(1));
const CHECKOUT = decodeCodeCheckoutId(id(2));

/** Three tools beside each other, each in the box the side panel gives it. */
function ToolRow(props: { readonly children: ReadonlyArray<ReactNode> }) {
  return (
    <div className="visual-check__tools">
      {props.children.map((tool, index) => (
        <div className="right-utility-dock__tool" key={index}>
          {tool}
        </div>
      ))}
    </div>
  );
}

const TASKS: ThreadTaskProgress = {
  running: true,
  startedAt: new Date(Date.parse(VISUAL_NOW) - 12 * 60_000).toISOString(),
  tasks: [
    { id: "1", state: "completed", summary: "Find every place that draws a total" },
    { id: "2", state: "completed", summary: "Round once in total.ts" },
    { id: "3", state: "completed", summary: "Check the invoice email" },
    {
      id: "4",
      state: "running",
      summary: "Check the invoice PDF",
      runningSummary: "Running the cart tests",
    },
    { id: "5", state: "pending", summary: "Open a pull request" },
  ],
};

const FAILED_RUN = [
  " ✓ src/cart/round.test.ts (6 tests) 14ms",
  " ✓ src/cart/lines.test.ts (13 tests) 41ms",
  " ❯ src/cart/total.test.ts (1 test | 1 failed) 8ms",
  "",
  " FAIL  src/cart/total.test.ts > total > rounds seven lines once",
  "AssertionError: expected '100.03' to be '100.00'",
  "",
  "- Expected",
  "+ Received",
  "",
  "- 100.00",
  "+ 100.03",
  "",
  " ❯ src/cart/total.test.ts:31:24",
  "",
  " Test Files  1 failed | 2 passed (3)",
  "      Tests  1 failed | 19 passed (20)",
  "   Duration  1.42s",
].join("\n");

const PASSED_RUN = [
  " ✓ src/cart/total.test.ts (14 tests) 22ms",
  " ✓ src/cart/round.test.ts (6 tests) 14ms",
  "",
  " Test Files  2 passed (2)",
  "      Tests  20 passed (20)",
  "   Duration  1.38s",
].join("\n");

const TEST_DEFINITION = decodeCodeRepositoryTestDefinition({
  id: id(10),
  name: "Cart tests",
  source: {
    kind: "package-script",
    packagePath: "package.json",
    packageManager: "bun",
    script: "test",
  },
  argv: ["bun", "run", "test"],
  cwd: ".",
  environmentRefs: [],
  timeoutMs: 60_000,
  artifactPaths: [],
});

function finishedRun(output: string, verdict: "passed" | "failed") {
  const result = decodeCodeOperationResult({
    kind: "repository-test-state",
    operationId: id(11),
    testRunId: id(12),
    state: "completed",
    verdict,
    evidence: { contentId: id(13), digest: "c".repeat(64), byteLength: output.length },
    concerns: [],
  });
  if (result.kind !== "repository-test-state") throw new Error("A test run was expected.");
  return result;
}

function Tests(props: { readonly output: string; readonly verdict: "passed" | "failed" }) {
  const client: CodeTestPaneProps["client"] = {
    executeOperation: async () => await new Promise<never>(noop),
    operationContent: async () => new TextEncoder().encode(props.output),
  } satisfies Pick<CheckoutThreadClient, "executeOperation" | "operationContent">;
  return (
    <CodeTestPane
      client={client}
      createOperationId={() => id(11) as never}
      createTestRunId={() => id(12) as never}
      definitions={[TEST_DEFINITION]}
      executionPolicy="full-access"
      folderName="storefront"
      onAskToFix={noop}
      onOpenFile={noop}
      result={finishedRun(props.output, props.verdict)}
      scope={{ checkoutId: CHECKOUT, threadId: THREAD }}
    />
  );
}

const ADAPTER = `${id(20)}/adapter`;
const TOTAL = "src/cart/total.ts" as CodeRelativePath;
const ORDER_PAGE = decodeCodeDebugConfiguration({
  name: "Order page",
  adapter: ADAPTER,
  program: "src/main.ts",
  args: [],
  env: [],
  stopOnEntry: false,
});

/** A program that has stopped at a breakpoint and answers what it holds there. */
const DEBUG_CLIENT: CodeDebugClient = {
  configurations: async () =>
    decodeCodeDebugConfigurationsResult({
      status: "listed",
      adapters: [
        {
          adapter: ADAPTER,
          displayName: "JavaScript",
          runtimes: ["node"],
          packageName: "JavaScript debugger",
          packageVersion: "1.0.0",
        },
      ],
      approved: [
        {
          configurationDigest: `sha256:${"a".repeat(64)}`,
          configuration: ORDER_PAGE,
          scope: "checkout",
        },
      ],
      launchFile: {
        status: "read",
        proposals: [
          {
            status: "proposed",
            configuration: { ...ORDER_PAGE, name: "Invoice worker", program: "src/worker.ts" },
            unusedFields: [],
          },
        ],
        truncated: false,
      },
    }),
  approve: async () => await new Promise<never>(noop),
  start: async () => await new Promise<never>(noop),
  attach: async () => await new Promise<never>(noop),
  session: async (call: CodeDebugSessionCall) => decodeCodeDebugSessionResult(sessionAnswer(call)),
};

const variable = (name: string, value: string, reference = 0) => ({
  name,
  value,
  truncated: false,
  variablesReference: reference,
});

function sessionAnswer(call: CodeDebugSessionCall): unknown {
  switch (call.request.kind) {
    case "state":
      return {
        status: "state",
        state: {
          status: "stopped",
          programThreadId: 1,
          reason: "breakpoint",
          allThreadsStopped: true,
        },
        revision: 1,
        exceptionFilters: [],
        output:
          (call.request.afterOutput ?? 0) === 0
            ? [{ sequence: 1, category: "stdout", text: "Order page on http://localhost:4173\n" }]
            : [],
        outputDropped: false,
      };
    case "stack-trace":
      return {
        status: "stack",
        frames: [
          { id: 1, name: "total", location: checkoutLine(TOTAL, 14) },
          { id: 2, name: "Summary", location: checkoutLine("src/order/Summary.tsx", 31) },
        ],
        truncated: false,
      };
    case "scopes":
      return {
        status: "scopes",
        scopes: [{ name: "Locals", variablesReference: 10, expensive: false }],
      };
    case "variables":
      return {
        status: "variables",
        variables: [
          variable("lines", "Line[7]", 11),
          variable("sum", "100.03"),
          variable("line.value", "14.285"),
        ],
        truncated: false,
      };
    case "set-breakpoints":
      return { status: "breakpoints", breakpoints: [] };
    default:
      return { status: "done" };
  }
}

const checkoutLine = (path: string, line: number) => ({
  kind: "checkout",
  path,
  line,
  column: 1,
});

const DOCK_BAR: DockBarHost = { placement: "side", set: noop };

function Debug(props: { readonly paused: boolean }) {
  const key = checkoutDebugThreadKey(String(THREAD), String(CHECKOUT));
  const store = new CodeDebugWindowState();
  if (props.paused) {
    store.toggleBreakpoint(key, TOTAL, 14);
    store.setSession(key, { sessionId: decodeCodeDebugSessionId(id(21)), name: ORDER_PAGE.name });
  }
  return (
    // The side panel's own bar holds the tool's name and its buttons, as in the app.
    <DockBarContext.Provider value={DOCK_BAR}>
      <RunDebugPanel
        checkoutId={CHECKOUT}
        client={DEBUG_CLIENT}
        onOpenFile={noop}
        pollMs={{ running: 60_000, stopped: 60_000 }}
        store={store}
        threadId={THREAD}
      />
    </DockBarContext.Provider>
  );
}

/** Five minutes of a machine at work: slow swells with two short peaks. */
const swell = (index: number, base: number, peak: number) =>
  base +
  peak *
    (0.12 * Math.sin(index / 2.1) +
      0.1 * Math.cos(index / 5.3) +
      Math.exp(-((index - 22) ** 2) / 9) +
      0.7 * Math.exp(-((index - 48) ** 2) / 14));

const LOAD: ReadonlyArray<HostResourceSnapshot> = Array.from({ length: 60 }, (_, index) => ({
  cores: 12,
  cpuPercent: Math.round(swell(index, 26, 36)),
  gpu: { percent: Math.round(swell(index + 9, 14, 14)) },
  memory: { usedBytes: 12_400_000_000, totalBytes: 17_200_000_000 },
  disk: { usedBytes: 172_000_000_000, freeBytes: 73_100_000_000 },
  network: {
    inBytesPerSecond: Math.round(swell(index, 1_300_000, 2_900_000)),
    outBytesPerSecond: Math.round(swell(index + 4, 240_000, 420_000)),
  },
  diskIo: {
    inBytesPerSecond: Math.round(swell(index + 2, 11_000_000, 22_000_000)),
    outBytesPerSecond: Math.round(swell(index + 6, 4_000_000, 7_000_000)),
  },
  sampledAt: new Date(Date.parse(VISUAL_NOW) - (59 - index) * 5_000).toISOString() as never,
}));

/** A laptop with little left: no graphics reading, memory nearly full, one sample so far. */
const FIRST_LOAD: ReadonlyArray<HostResourceSnapshot> = [
  {
    cores: 8,
    cpuPercent: 54,
    memory: { usedBytes: 15_800_000_000, totalBytes: 17_200_000_000 },
    energy: { batteryPercent: 81, charging: true },
    sampledAt: VISUAL_NOW as never,
  },
];

export const THREAD_TOOL_RENDERERS = [
  {
    id: "tools-vitals",
    render: () => (
      <ToolRow>
        {[LOAD, FIRST_LOAD].map((history, index) => (
          <VitalsView
            history={history}
            key={index}
            labelled
            machine="This computer"
            waitingTitle="Reading this computer"
          />
        ))}
      </ToolRow>
    ),
  },
  {
    id: "tools-working",
    render: () => (
      <ToolRow>
        {[
          <ThreadTaskBoard key="tasks" tasks={TASKS} />,
          <Tests key="tests" output={FAILED_RUN} verdict="failed" />,
          <Debug key="debug" paused />,
        ]}
      </ToolRow>
    ),
    settled: async () => {
      await drawn(".code-test-pane__failures")();
      await drawn(".run-debug__variable")();
    },
  },
  {
    id: "tools-settled",
    render: () => (
      <ToolRow>
        {[
          <ThreadTaskBoard
            key="tasks"
            tasks={{
              running: false,
              tasks: TASKS.tasks.map((task) => ({ ...task, state: "completed" as const })),
            }}
          />,
          <Tests key="tests" output={PASSED_RUN} verdict="passed" />,
          <Debug key="debug" paused={false} />,
        ]}
      </ToolRow>
    ),
    settled: async () => {
      await drawn(".code-test-pane .tool-rows")();
      await drawn(".run-debug__row")();
    },
  },
];
