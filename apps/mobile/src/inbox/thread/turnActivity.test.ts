import { describe, expect, it } from "vitest";
import type { FolderlessAttempt, FolderTurnState } from "@octant/contracts";
import type { MobileCheckoutConversationTurn } from "@octant/client-runtime";
import {
  connectorAppAllowsLoad,
  connectorAppFrame,
  connectorAppOpening,
  connectorAppPageUrl,
  connectorAppWebViewGrants,
} from "./connectorApp";
import {
  folderlessAttemptActivity,
  checkoutTurnActivity,
  turnSubagents,
  folderTurnActivity,
} from "./turnActivity";

const tool = (toolName: string, state: "running" | "completed" | "failed", summary?: string) => ({
  toolCallId: toolName,
  toolName,
  state,
  ...(summary === undefined ? {} : { summary }),
});
const work = (fields: object): FolderTurnState =>
  ({ status: "running", updatedAt: "2026-11-25T08:00:00.000Z", ...fields }) as FolderTurnState;
const code = (fields: Partial<MobileCheckoutConversationTurn>): MobileCheckoutConversationTurn => ({
  operationId: "op",
  status: "completed",
  prompt: "",
  reply: "",
  steps: [],
  stepsTruncated: false,
  routines: [],
  startedAt: "2026-11-25T08:00:00.000Z",
  updatedAt: "2026-11-25T08:01:00.000Z",
  ...fields,
});

describe("what a turn did", () => {
  it("lists a folder turn's calls, plan and changed files as the host reports them", () => {
    const activity = folderTurnActivity(
      work({
        toolSteps: [tool("Read", "completed", "12 files"), tool("Bash", "running")],
        tasks: [
          { taskId: "1", state: "completed", summary: "Read the code" },
          { taskId: "2", state: "running", summary: "Run", runningSummary: "Running the tests" },
        ],
        reasoningMs: 12_400,
        wroteFiles: { paths: ["notes.md"], truncated: true },
      }),
    );
    expect(activity.calls).toEqual([
      { toolCallId: "Read", name: "Read", status: "done", summary: "12 files" },
      { toolCallId: "Bash", name: "Bash", status: "running", summary: "" },
    ]);
    expect(activity.plan.map((task) => `${task.state} ${task.text}`)).toEqual([
      "completed Read the code",
      // A running task is named in the words it has while it runs.
      "running Running the tests",
    ]);
    expect(activity.reasoningMs).toBe(12_400);
    expect(activity.files).toEqual({ files: [{ path: "notes.md" }], total: 1, truncated: true });
  });

  it("lists a checkout turn's calls with what the reviewer decided, and its changed lines", () => {
    const activity = checkoutTurnActivity(
      code({
        steps: [
          { kind: "tool", ...tool("Edit", "failed", "No match") },
          {
            kind: "review",
            summary: "Run npm test",
            decision: { reviewer: "provider", verdict: "deny", reason: "Not here" },
          },
        ] as never,
        stepsTruncated: true,
        changedFiles: {
          files: [{ path: "src/a.ts", insertions: 4, deletions: 1 }],
          total: 3,
          truncated: true,
        } as never,
      }),
      false,
    );
    // A denied call never ran, so it stands beside the calls and not among them.
    expect(activity.calls.map((call) => `${call.status} ${call.name}`)).toEqual(["failed Edit"]);
    expect(activity.reviews).toEqual([
      {
        callsBefore: 1,
        summary: "Run npm test",
        decision: { reviewer: "provider", verdict: "deny", reason: "Not here" },
      },
    ]);
    expect(activity.callsTruncated).toBe(true);
    expect(activity.files).toEqual({
      files: [{ path: "src/a.ts", insertions: 4, deletions: 1 }],
      total: 3,
      truncated: true,
    });
  });

  it("does not call a step running once its turn is over", () => {
    const steps = [{ kind: "tool", ...tool("Bash", "running") }] as never;
    expect(
      checkoutTurnActivity(code({ steps, status: "interrupted" }), false).calls[0]?.status,
    ).toBe("unfinished");
    expect(checkoutTurnActivity(code({ steps, status: "incomplete" }), true).calls[0]?.status).toBe(
      "running",
    );
    const tasks = [
      { taskId: "1", state: "running", summary: "Run", runningSummary: "Running the tests" },
      { taskId: "2", state: "pending", summary: "Report" },
    ];
    const plan = (status: string) =>
      folderTurnActivity(work({ status, tasks })).plan.map((task) => `${task.state} ${task.text}`);
    expect(plan("running")).toEqual(["running Running the tests", "pending Report"]);
    expect(plan("cancelled")).toEqual(["unfinished Run", "pending Report"]);
  });

  it("does not call a step failed that the person's own Stop ended", () => {
    const steps = [
      { kind: "tool", ...tool("Bash", "failed", "App-managed action was cancelled.") },
      { kind: "tool", ...tool("Read", "failed", "File unavailable") },
    ] as never;
    expect(
      checkoutTurnActivity(code({ steps, status: "interrupted" }), false).calls.map(
        (call) => call.status,
      ),
    ).toEqual(["stopped", "failed"]);
  });

  it("reads a call that was denied as denied, with the reason and no time", () => {
    const timing = { startedAt: "2026-11-25T08:00:00.000Z", endedAt: "2026-11-25T08:00:30.000Z" };
    const steps = [
      { kind: "tool", ...tool("Bash", "failed", "Denied, so it did not run."), timing },
      {
        kind: "tool",
        ...tool("Edit", "failed", "Denied, so it did not run. Reason: Ask Sam first."),
        timing,
      },
    ] as never;
    expect(checkoutTurnActivity(code({ steps }), false).calls).toEqual([
      { toolCallId: "Bash", name: "Bash", status: "denied", summary: "" },
      { toolCallId: "Edit", name: "Edit", status: "denied", summary: "Ask Sam first." },
    ]);
  });

  it("reads a step Shield answered in Work as a review, in Shield's name", () => {
    const shield = { reviewer: "octant-shield", verdict: "deny", reason: "Outside the Project" };
    const activity = folderTurnActivity(
      work({
        toolSteps: [
          tool("Read", "completed"),
          { ...tool("Bash", "failed", "rm -rf build"), shield },
          tool("Edit", "completed"),
        ],
      }),
    );
    expect(activity.calls.map((call) => call.name)).toEqual(["Read", "Edit"]);
    expect(activity.reviews).toEqual([
      { callsBefore: 1, summary: "rm -rf build", decision: shield },
    ]);
  });

  it("keeps a Code call's own argument and how long it ran, and each file's repository", () => {
    const activity = checkoutTurnActivity(
      code({
        steps: [
          {
            kind: "tool",
            ...tool("Bash", "completed", "exit 0"),
            argument: "bun run test",
            timing: { startedAt: "2026-11-25T08:00:00.000Z", endedAt: "2026-11-25T08:00:12.000Z" },
          },
        ] as never,
        changedFiles: {
          files: [
            { path: "a.ts", repository: "app", insertions: 1, deletions: 0 },
            { path: "logo.png", repository: "site", insertions: 0, deletions: 0, binary: true },
          ],
          total: 2,
          truncated: false,
        } as never,
      }),
      false,
    );
    expect(activity.calls[0]).toMatchObject({ argument: "bun run test", timing: "12 s" });
    expect(activity.files?.files).toEqual([
      { path: "a.ts", repository: "app", insertions: 1, deletions: 0 },
      { path: "logo.png", repository: "site", binary: true },
    ]);
  });

  it("counts the subagents still at work", () => {
    const child = (childAgentId: string, lifecycleStatus: string) => ({
      childAgentId,
      lifecycleStatus,
      task: `Task ${childAgentId}`,
      latestSummary: "",
      updatedAt: "2026-11-25T08:00:00.000Z",
    });
    const agents = turnSubagents(
      work({
        childObservations: {
          children: [child("a", "running"), child("b", "completed"), child("c", "waiting")],
          truncated: false,
        },
      }),
    );
    expect(agents.map((agent) => agent.working)).toEqual([true, false, true]);
  });

  it("a tool step with a kept app runs on the phone, and waits for Run in Strict", () => {
    const app = { connectorApp: { pageDigest: "a".repeat(64) } };
    const workActivity = folderTurnActivity(
      work({
        toolSteps: [tool("Read", "completed"), { ...tool("forecast", "completed"), ...app }],
      }),
    );
    expect(workActivity.apps).toEqual([{ toolCallId: "forecast", toolName: "forecast" }]);
    const checkoutActivity = checkoutTurnActivity(
      code({
        steps: [
          { kind: "tool", ...tool("forecast", "completed"), ...app },
          {
            kind: "review",
            summary: "Run npm test",
            decision: { reviewer: "provider", verdict: "allow" },
          },
        ] as never,
      }),
      false,
    );
    expect(checkoutActivity.apps).toEqual([{ toolCallId: "forecast", toolName: "forecast" }]);
    expect(connectorAppOpening({ strict: false })).toBe("run");
    expect(connectorAppOpening({ strict: true })).toBe("wait");
  });

  it("clips a scrolling app below the header and above the composer, retaining its page size", () => {
    const stage = { pageX: 300, pageY: 20, width: 420, height: 900 };
    const viewport = { ...stage, pageY: 90, height: 600 };
    const slot = { pageX: 315, pageY: 40, width: 390, height: 360 };
    expect(connectorAppFrame(stage, viewport, slot)).toEqual({
      left: 15,
      top: 70,
      width: 390,
      height: 310,
      pageTop: -50,
      pageLeft: 0,
      pageHeight: 360,
      pageWidth: 390,
    });
    expect(connectorAppFrame(stage, viewport, { ...slot, pageY: 660 })).toMatchObject({
      top: 640,
      height: 30,
      pageTop: 0,
      pageHeight: 360,
    });
    expect(connectorAppFrame(stage, viewport, { ...slot, pageY: 760 }).height).toBe(0);
  });

  it("loads only the ticketed page on the paired computer's address, and refuses any other", () => {
    const page = `/api/canvas/design-page?ticket=${"T".repeat(43)}`;
    const url = connectorAppPageUrl("https://Mac.tail1.ts.net:443/", page);
    expect(url).toBe(`https://mac.tail1.ts.net${page}`);
    expect(connectorAppPageUrl("https://mac.tail1.ts.net", "/api/canvas/get?ticket=x")).toBe(
      undefined,
    );
    expect(connectorAppPageUrl("https://user@evil.test", page)).toBe(undefined);
    if (url === undefined) throw new Error("expected a page address");
    const shown = { url, frameOrigins: [] };
    const top = (requested: string) => ({ url: requested, isTopFrame: true });
    expect(connectorAppAllowsLoad(shown, top(url))).toBe(true);
    expect(connectorAppAllowsLoad(shown, top("about:blank"))).toBe(true);
    for (const elsewhere of [
      "https://evil.test/",
      `https://mac.tail1.ts.net/api/canvas/design-page?ticket=${"U".repeat(43)}`,
      "https://mac.tail1.ts.net/",
      "tel:123",
      "file:///etc/hosts",
    ]) {
      expect(connectorAppAllowsLoad(shown, top(elsewhere))).toBe(false);
      expect(connectorAppAllowsLoad(shown, { url: elsewhere, isTopFrame: false })).toBe(false);
    }
  });

  it("a declared frame and a blob subframe may load on the phone, and the page itself may not navigate away", () => {
    const url = `https://mac.tail1.ts.net/api/canvas/design-page?ticket=${"T".repeat(43)}`;
    const shown = {
      url,
      frameOrigins: ["https://embed.example.com", "https://maps.example.com:8443"],
    };
    const frame = (requested: string) => ({ url: requested, isTopFrame: false });
    for (const allowed of [
      "https://embed.example.com/player?id=1",
      "https://EMBED.example.com:443/",
      "https://maps.example.com:8443/tiles",
      "blob:https://mac.tail1.ts.net/0b6f2d4e",
      // A sandboxed page's origin is opaque, so its own blobs name none.
      "blob:null/0b6f2d4e",
      "about:blank",
      "about:srcdoc",
    ]) {
      expect(connectorAppAllowsLoad(shown, frame(allowed))).toBe(true);
    }
    for (const refused of [
      "https://evil.test/",
      "https://maps.example.com/tiles",
      "https://embed.example.com.evil.test/",
      "https://user@embed.example.com/",
      "http://embed.example.com/",
      "javascript:alert(1)",
    ]) {
      expect(connectorAppAllowsLoad(shown, frame(refused))).toBe(false);
    }
    for (const away of [
      "https://embed.example.com/",
      "blob:https://mac.tail1.ts.net/0b6f2d4e",
      "about:srcdoc",
    ]) {
      expect(connectorAppAllowsLoad(shown, { url: away, isTopFrame: true })).toBe(false);
    }
  });

  it("grants the page only the permissions its app declared", () => {
    expect(connectorAppWebViewGrants([])).toEqual({
      mediaCapturePermissionGrantType: "deny",
      geolocationEnabled: false,
    });
    expect(connectorAppWebViewGrants(["microphone", "geolocation"])).toEqual({
      mediaCapturePermissionGrantType: "prompt",
      geolocationEnabled: true,
    });
  });

  it("reads a folderless attempt's tool calls, connector apps, reasoning time, and task progress", () => {
    const activity = folderlessAttemptActivity({
      outcome: "streaming",
      toolSteps: [
        tool("search", "completed", "3 results"),
        { ...tool("forecast", "running"), connectorApp: { pageDigest: "b".repeat(64) } },
      ],
      toolStepsTruncated: true,
      reasoningMs: 3_200,
      tasks: [{ taskId: "t1", state: "running", summary: "Check", runningSummary: "Checking…" }],
    } as unknown as FolderlessAttempt);
    expect(activity.calls).toEqual([
      { toolCallId: "search", name: "search", status: "done", summary: "3 results" },
      { toolCallId: "forecast", name: "forecast", status: "running", summary: "" },
    ]);
    expect(activity.apps).toEqual([{ toolCallId: "forecast", toolName: "forecast" }]);
    expect(activity.callsTruncated).toBe(true);
    expect(activity.reasoningMs).toBe(3_200);
    expect(activity.plan).toEqual([{ id: "t1", state: "running", text: "Checking…" }]);
  });
});
