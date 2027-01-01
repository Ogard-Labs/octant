import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { THREAD_COMMAND, threadWireKind } from "@octant/contracts/thread-protocol";
import { openWorktreeBuild } from "../apps/desktop/src/worktreeSnapshot";
import {
  assertTurn,
  runWithCleanup,
  onlyRenderer,
  prepareBuild,
  smokeEnvironment,
  startProvider,
  syntheticReply,
} from "./smoke-worktree-frontend";
import {
  answerText,
  checkPreview,
  model,
  promptText,
  seedTurn,
} from "./smoke-worktree-frontend-page";
import { buttonToken, trustMatches } from "./smoke-worktree-frontend-native";

it("keeps the original native failure when the staged app also needs forced cleanup", async () => {
  const picker = new Error("Could not observe the picker");
  const shutdown = new Error("Nightly did not quit cleanly");
  const cleanup = vi.fn(async () => {
    throw shutdown;
  });
  await expect(
    runWithCleanup(async () => {
      throw picker;
    }, cleanup),
  ).rejects.toMatchObject({
    errors: [picker, shutdown],
  });
  expect(cleanup).toHaveBeenCalledTimes(1);
  await expect(runWithCleanup(async () => undefined, cleanup)).rejects.toBe(shutdown);
  await expect(
    runWithCleanup(
      async () => {
        throw picker;
      },
      async () => undefined,
    ),
  ).rejects.toBe(picker);
});

const turn = {
  windowId: randomUUID(),
  paneId: randomUUID(),
  surfaceId: randomUUID(),
  threadId: randomUUID(),
  turnId: randomUUID(),
  attemptId: randomUUID(),
};

it("uses an isolated Nightly profile with no inherited secrets, web URLs or runtime flags", () => {
  const env = smokeEnvironment("/tmp/test-home");
  expect(env).toEqual({
    HOME: "/tmp/test-home",
    CFFIXED_USER_HOME: "/tmp/test-home",
    TMPDIR: join("/tmp/test-home", "tmp"),
    OCTANT_DATA_DIR: join("/tmp/test-home", "data"),
    OCTANT_BROWSER_DOWNLOAD: "0",
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    LANG: "en_US.UTF-8",
  });
});

it("opens the macOS picker at the fixture without placing host data in the selected build", () => {
  const base = "/private/tmp/octant-smoke";
  const fixture = join(base, "NightlyFixture");
  const env = smokeEnvironment(base, fixture);
  expect(env.HOME).toBe(fixture);
  expect(env.CFFIXED_USER_HOME).toBe(fixture);
  expect(env.OCTANT_DATA_DIR).toBe(join(base, "data"));
  expect(env.TMPDIR).toBe(join(base, "tmp"));
});

it("refuses to crash a renderer from a different app, parent, process group or ambiguous set", () => {
  const bundle = "/tmp/test/Octant Nightly.app";
  const line =
    "14 10 10 " +
    bundle +
    "/Contents/Frameworks/Octant Nightly Helper (Renderer).app/Contents/MacOS/Octant Nightly Helper (Renderer)";
  expect(onlyRenderer(line, 10, bundle)).toBe(14);
  for (const input of [
    line.replace("10 10", "11 10"),
    line.replace("10 10", "10 9"),
    line.replace("/test/", "/other/"),
    line + "\n" + line.replace("14", "15"),
    "",
  ]) {
    expect(() => onlyRenderer(input, 10, bundle)).toThrow();
  }
});

it("requires the exact disposable picker path, endpoint and unique native confirmation", () => {
  const dist = "/private/tmp/smoke/NightlyFixture/apps/web/dist";
  const message = [
    "Trust this worktree frontend?",
    dist,
    "Only this window at http://127.0.0.1:13774/.",
    "Cancel",
  ].join("\n");
  expect(trustMatches(message, dist)).toBe(true);
  expect(trustMatches(message.replace(dist, dist + "-other"), dist)).toBe(false);
  expect(trustMatches(message.replace("13774", "13773"), dist)).toBe(false);
  expect(trustMatches(message.replace("Cancel", ""), dist)).toBe(false);
  const button = {
    role: "AXButton",
    label: "Trust and Preview",
    elementIndex: 1n,
    elementToken: "unique",
    depth: 2,
  };
  expect(buttonToken([button], button.label, true)).toBe("unique");
  expect(buttonToken([button, button], button.label, true)).toBeUndefined();
  expect(buttonToken([{ ...button, enabled: false }], button.label, true)).toBeUndefined();
  expect(buttonToken([{ ...button, inWebContent: true }], button.label, true)).toBeUndefined();
});

it("requires exactly the same pane, thread, turn, attempt and expected outcome", () => {
  const row = { ...turn, outcome: "streaming" };
  expect(assertTurn([row], "streaming")).toEqual(turn);
  expect(() => assertTurn([{ ...row, windowId: "-".repeat(36) }], "streaming")).toThrow();
  expect(assertTurn([{ ...row, outcome: "completed" }], "completed", turn)).toEqual(turn);
  for (const field of Object.keys(row)) {
    expect(() => assertTurn([{ ...row, [field]: randomUUID() }], "streaming", turn)).toThrow();
  }
  for (const rows of [[], [row, row]]) expect(() => assertTurn(rows, "streaming", turn)).toThrow();
});

it("completes tool probes but rejects a second generation in the same smoke", async () => {
  const provider = await startProvider();
  const request = (content: string, tools: readonly unknown[] = []) =>
    fetch(provider.url + "/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({ messages: [{ role: "user", content }], tools, stream: true }),
      signal: AbortSignal.timeout(3_000),
    });
  try {
    const probe = await request("echo ready", [{ function: { name: "octant_capability_echo" } }]);
    expect(await probe.text()).toContain("data: [DONE]");
    const stream = await request(promptText);
    expect(stream.status).toBe(200);
    expect((await request(promptText)).status).toBe(400);
    expect(() => provider.finish()).toThrow("Expected one uninterrupted fixture request.");
    await stream.body?.cancel();
  } finally {
    await provider.close();
  }
});

it("keeps the loopback stream active beyond two minutes and finishes exactly once", () => {
  vi.useFakeTimers();
  const write = vi.fn();
  const end = vi.fn();
  const reply = syntheticReply({ write, end });
  try {
    expect(write).toHaveBeenCalledOnce();
    expect(write.mock.calls[0]?.[0]).toContain(JSON.stringify(answerText));
    vi.advanceTimersByTime(125_000);
    expect(write.mock.calls.at(-1)?.[0]).toContain('"content":"."');
    expect(end).not.toHaveBeenCalled();
    reply.finish();
    reply.finish();
    expect(end).toHaveBeenCalledOnce();
    expect(end.mock.calls[0]?.[0]).toContain('"finish_reason":"stop"');
    expect(end.mock.calls[0]?.[0]).toMatch(/data: \[DONE\]\n\n$/);
    const count = write.mock.calls.length;
    vi.advanceTimersByTime(5_000);
    expect(write).toHaveBeenCalledTimes(count);
  } finally {
    reply.stop();
    vi.useRealTimers();
  }
});

it("seeds through ordinary provider, shell and thread APIs and retries only a stale settings write", async () => {
  let writes = 0;
  const calls: unknown[] = [];
  const shell = {
    settings: { textThreadsEnabled: true },
    settingsVersion: 4,
    workspace: { windowId: turn.windowId, activePaneIds: { chat: turn.paneId } },
    workspaceVersion: 2,
  };
  const send = vi.fn(async (path: string, body?: unknown) => {
    calls.push(body);
    if (path === "/api/shell/bootstrap") return Response.json(shell);
    if (path === "/api/providers/commands") return Response.json({ kind: "provider-created" });
    if (path === "/api/chat/bootstrap") return Response.json({ settings: { version: writes } });
    if (path === "/api/shell/commands")
      return Response.json({
        kind:
          (body as { kind: string }).kind === "replace-settings"
            ? "settings-replaced"
            : "workspace-replaced",
      });
    if (path === "/api/chat/threads/" + turn.threadId)
      return Response.json({ thread: { version: 1 } });
    const kind = (body as { kind: string }).kind;
    if (kind === threadWireKind(THREAD_COMMAND.text.updateSettings)) {
      return ++writes === 1
        ? Response.json({ category: "stale" }, { status: 409 })
        : Response.json({ kind: "settings-updated" });
    }
    if (kind === threadWireKind(THREAD_COMMAND.text.create))
      return Response.json({ kind: "thread-created", thread: { id: turn.threadId } });
    if (kind === threadWireKind(THREAD_COMMAND.text.sendTurn))
      return Response.json({ kind: "turn-created" });
    throw Error("Unexpected API request");
  });
  await seedTurn(send, "http://127.0.0.1:45261");
  // A fresh host keeps Octant Harness off, and the turn runs on its endpoint.
  expect(calls).toContainEqual({
    kind: "replace-settings",
    windowId: turn.windowId,
    expectedVersion: 4,
    settings: {
      textThreadsEnabled: true,
      octantHarness: expect.objectContaining({ enabled: true }),
    },
  });
  expect(calls).toContainEqual(
    expect.objectContaining({
      kind: "create-openai-compatible-provider",
      configuration: {
        kind: "openai-compatible-http",
        baseUrl: "http://127.0.0.1:45261/v1",
        authentication: "none",
        protocol: "chat-completions",
        manualModelIds: [model],
      },
    }),
  );
  expect(writes).toBe(2);
  expect(calls).toContainEqual(
    expect.objectContaining({
      kind: "apply-workspace-operation",
      operation: { kind: "set-active-mode", mode: "chat" },
    }),
  );
  expect(calls).toContainEqual(
    expect.objectContaining({
      kind: "apply-workspace-operation",
      windowId: turn.windowId,
      operation: expect.objectContaining({
        paneId: turn.paneId,
        surface: expect.objectContaining({ threadId: turn.threadId }),
      }),
    }),
  );
  expect(
    calls.filter(
      (x) =>
        x &&
        typeof x === "object" &&
        "kind" in x &&
        x.kind === threadWireKind(THREAD_COMMAND.text.sendTurn),
    ),
  ).toHaveLength(1);
});

it("shows a preview marker only for the originally selected workspace and live turn", async () => {
  const shell = {
    workspace: {
      windowId: turn.windowId,
      activeMode: "chat",
      layouts: {
        chat: { paneId: turn.paneId, surface: { id: turn.surfaceId, threadId: turn.threadId } },
      },
    },
  };
  const attempt = { id: turn.attemptId, outcome: "streaming" };
  const answer = {
    thread: { id: turn.threadId },
    turns: [{ id: turn.turnId, attempts: [attempt] }],
    lastSequence: 24,
  };
  const delta = {
    sequence: 25,
    threadId: turn.threadId,
    event: {
      kind: "attempt-response-appended",
      threadId: turn.threadId,
      turnId: turn.turnId,
      attemptId: turn.attemptId,
    },
  };
  const request = vi.fn(async (path: string) => {
    if (path.includes("/events?")) {
      const bytes = new TextEncoder().encode(JSON.stringify(delta) + "\n");
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.slice(0, 10));
            controller.enqueue(bytes.slice(10));
            controller.close();
          },
        }),
      );
    }
    return Response.json(path === "/api/shell/bootstrap" ? shell : answer);
  });
  await checkPreview(request, turn, "streaming");
  expect(request).toHaveBeenCalledWith(
    "/api/chat/threads/" + turn.threadId + "/events?afterSequence=24&appended=1",
  );
  delta.sequence = 24;
  await expect(checkPreview(request, turn, "streaming")).rejects.toThrow();
  delta.sequence = 26;
  delta.event.attemptId = randomUUID();
  await expect(checkPreview(request, turn, "streaming")).rejects.toThrow();
  await expect(
    checkPreview(request, { ...turn, windowId: randomUUID() }, "streaming"),
  ).rejects.toThrow();
  attempt.outcome = "interrupted";
  await expect(checkPreview(request, turn, "streaming")).rejects.toThrow();
});

it.skipIf(process.platform === "win32")(
  "republishes a disposable copy through the real manifest writer, preserving the original build",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-smoke-test-"));
    try {
      const original = join(root, "original");
      await mkdir(join(original, "canvas-preview"), { recursive: true });
      const html = '<html><head><script src="./app.js"></script></head><body></body></html>';
      await writeFile(join(original, "index.html"), html);
      await writeFile(join(original, "app.js"), "void 0");
      await writeFile(join(original, "canvas-preview/canvas-preview.html"), "Canvas");
      const build = await prepareBuild(root, original, "void 0;");
      await build.publish({ stage: "before", turn });
      const opened = await openWorktreeBuild(build.root);
      try {
        const first = await opened.load();
        const before = Buffer.from(first.asset("index.html")?.bytes ?? []).toString();
        expect(before).toContain("app.js");
        expect(before).toContain("smoke-worktree.js");
        expect(before).toContain("before");
        await build.publish({ stage: "after", turn });
        const edited = await opened.load();
        expect(edited.generation).not.toEqual(first.generation);
        expect(Buffer.from(edited.asset("index.html")?.bytes ?? []).toString()).toContain("after");
        await build.publish({ stage: "blank" });
        const blank = await opened.load();
        const unready = Buffer.from(blank.asset("index.html")?.bytes ?? []).toString();
        expect(unready).not.toContain("app.js");
        expect(unready).toContain("Nightly fixture blank");
        expect(unready).toContain("background:white;color:black");
        expect(await readFile(join(original, "index.html"), "utf8")).toBe(html);
      } finally {
        await opened.close();
      }
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  },
);

it("waits for fresh host receipts before accepting a resumed page", async () => {
  const { replacementHost } = await import("./smoke-worktree-frontend");
  const old = { pid: 10, hostId: "one", instanceId: "first" };
  const next = { pid: 11, hostId: "one", instanceId: "second" };
  expect(replacementHost(old, next)).toEqual(next);
  for (const candidate of [
    old,
    { ...next, pid: 10 },
    { ...next, instanceId: "first" },
    { ...next, hostId: "other" },
  ])
    expect(() => replacementHost(old, candidate)).toThrow();
});

it("checks cancelled quit against a real, temporary review draft", async () => {
  const { stagedReview } = await import("./smoke-worktree-frontend-page");
  const values = new Map<string, string>();
  const storage = {
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => Array.from(values.keys())[index] ?? null,
    get length() {
      return values.size;
    },
  };
  vi.stubGlobal("sessionStorage", storage);
  try {
    const { hasStoredPullRequestLineDrafts } =
      await import("../apps/web/src/checkout/pullRequestLineDrafts");
    const clear = stagedReview(storage);
    expect(hasStoredPullRequestLineDrafts()).toBe(true);
    clear();
    expect(hasStoredPullRequestLineDrafts()).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});
