// Compiled for the browser and added only to the smoke's disposable build.
// Every call takes the page's real session path through the Electron partition.
// No window proof, bridge secret or testing API is supplied by the driver.
import {
  THREAD_COMMAND,
  THREAD_COMMAND_PATH,
  threadWireKind,
} from "@octant/contracts/thread-protocol";
import { turnOnOctantHarness } from "./turn-on-octant-harness";

export interface SmokeTurn {
  readonly windowId: string;
  readonly paneId: string;
  readonly surfaceId: string;
  readonly threadId: string;
  readonly turnId: string;
  readonly attemptId: string;
}

export type SmokePage =
  | { readonly stage: "seed"; readonly provider: string }
  | {
      readonly stage: "before" | "after" | "second" | "hang" | "recovery";
      readonly turn: SmokeTurn;
    }
  | { readonly stage: "restart"; readonly turn: SmokeTurn; readonly instanceId: string }
  | { readonly stage: "blank" };

export type VisibleStage = SmokePage["stage"] | "resumed" | "continued";

export const model = "worktree-smoke";
export const promptText = "Keep this Nightly turn open.";
export const answerText = "The fixture is streaming";
export const marker = (stage: VisibleStage) => "Nightly fixture " + stage;
const shellPath = "/api/shell/bootstrap";
const threadPath = THREAD_COMMAND_PATH.text;
type RequestPage = (path: string, body?: unknown) => Promise<Response>;

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || !value || Array.isArray(value))
    throw Error("Expected an object.");
  return value as Record<string, unknown>;
}

async function read(request: RequestPage, path: string, body?: unknown, expected?: string) {
  const response = await request(path, body);
  if (!response.ok) throw Error("Request failed for " + path + " (" + response.status + ").");
  const result = record(await response.json());
  if (expected && result.kind !== expected) throw Error("Unexpected response from " + path + ".");
  return result;
}

export async function seedTurn(request: RequestPage, provider: string): Promise<void> {
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(provider))
    throw Error("Local provider required.");
  await turnOnOctantHarness((path, body) => read(request, path, body));
  const instanceId = crypto.randomUUID();
  await read(
    request,
    "/api/providers/commands",
    {
      kind: "create-openai-compatible-provider",
      instanceId,
      expectedVersion: 0,
      displayName: "Worktree fixture",
      configuration: {
        kind: "openai-compatible-http",
        baseUrl: provider + "/v1",
        authentication: "none",
        protocol: "chat-completions",
        manualModelIds: [model],
      },
    },
    "provider-created",
  );
  // The shell can select the first eligible provider while the smoke is doing so.
  for (let attempt = 0; ; attempt++) {
    const settings = record((await read(request, "/api/chat/bootstrap")).settings);
    const response = await request(threadPath, {
      kind: threadWireKind(THREAD_COMMAND.text.updateSettings),
      expectedVersion: settings.version,
      defaultProviderInstanceId: instanceId,
      defaultModelId: model,
      defaultResearchEnabled: false,
      defaultResearchRouting: "automatic",
      defaultPersonalityInstructions: "Keep replies short.",
    });
    const result = record(await response.json());
    if (response.ok && result.kind === "settings-updated") break;
    if (attempt >= 2 || response.status !== 409 || result.category !== "stale")
      throw Error("Chat settings failed.");
  }
  const title = "Worktree smoke";
  const created = await read(
    request,
    threadPath,
    { kind: threadWireKind(THREAD_COMMAND.text.create), title },
    "thread-created",
  );
  const threadId = record(created.thread).id;
  if (typeof threadId !== "string") throw Error("No thread id.");
  const shell = await read(request, shellPath);
  const workspace = record(shell.workspace);
  const opened = await read(
    request,
    "/api/shell/commands",
    {
      kind: "apply-workspace-operation",
      windowId: workspace.windowId,
      expectedVersion: shell.workspaceVersion,
      operation: {
        kind: "open-surface",
        mode: "chat",
        paneId: record(workspace.activePaneIds).chat,
        surface: { kind: "thread", mode: "chat", id: crypto.randomUUID(), threadId, title },
      },
    },
    "workspace-replaced",
  );
  if (workspace.activeMode !== "chat") {
    await read(
      request,
      "/api/shell/commands",
      {
        kind: "apply-workspace-operation",
        windowId: workspace.windowId,
        expectedVersion: opened.version,
        operation: { kind: "set-active-mode", mode: "chat" },
      },
      "workspace-replaced",
    );
  }
  const view = await read(request, "/api/chat/threads/" + encodeURIComponent(threadId));
  const submission = read(
    request,
    threadPath,
    {
      kind: threadWireKind(THREAD_COMMAND.text.sendTurn),
      threadId,
      expectedVersion: record(view.thread).version,
      prompt: promptText,
      attachmentIds: [],
    },
    "turn-created",
  );
  // A normal web send can remain open for the entire turn. Observe the
  // accepted attempt through the same read the shell uses, never resubmit.
  const accepted = submission.then(() => true);
  for (let probe = 0; probe < 80; probe++) {
    if (
      await Promise.race([
        accepted,
        new Promise<false>((done) => setTimeout(() => done(false), 100)),
      ])
    )
      return;
    const current = await read(request, "/api/chat/threads/" + encodeURIComponent(threadId));
    if (!Array.isArray(current.turns) || current.turns.length !== 1) continue;
    const attempts = record(current.turns[0]).attempts;
    if (
      Array.isArray(attempts) &&
      attempts.length === 1 &&
      record(attempts[0]).outcome === "streaming"
    )
      return;
  }
  throw Error("The seed turn never started streaming.");
}

export async function checkPreview(
  request: RequestPage,
  expected: SmokeTurn,
  outcome: "streaming" | "completed",
) {
  const workspace = record((await read(request, shellPath)).workspace);
  const pane = record(record(workspace.layouts).chat);
  const surface = record(pane.surface);
  const view = await read(request, "/api/chat/threads/" + encodeURIComponent(expected.threadId));
  const turns = view.turns;
  const turn = record(Array.isArray(turns) && turns.length === 1 ? turns[0] : null);
  const attempts = turn.attempts;
  const attempt = record(Array.isArray(attempts) && attempts.length === 1 ? attempts[0] : null);
  if (
    workspace.activeMode !== "chat" ||
    workspace.windowId !== expected.windowId ||
    pane.paneId !== expected.paneId ||
    surface.id !== expected.surfaceId ||
    surface.threadId !== expected.threadId ||
    record(view.thread).id !== expected.threadId ||
    turn.id !== expected.turnId ||
    attempt.id !== expected.attemptId ||
    attempt.outcome !== outcome
  ) {
    throw Error("Different workspace, thread or turn.");
  }
  if (outcome === "streaming") {
    const cursor = view.lastSequence;
    if (typeof cursor !== "number" || !Number.isSafeInteger(cursor))
      throw Error("No thread cursor.");
    const response = await request(
      "/api/chat/threads/" +
        encodeURIComponent(expected.threadId) +
        "/events?afterSequence=" +
        cursor +
        "&appended=1",
    );
    if (!response.ok || !response.body) throw Error("Live thread stream unavailable.");
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    try {
      let pending = "";
      for (;;) {
        const data = await reader.read();
        if (data.done) throw Error("No new reply delta.");
        pending += data.value;
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) {
          if (!line) continue;
          const frame = record(JSON.parse(line));
          const event = record(frame.event);
          if (event.kind !== "attempt-response-appended") continue;
          if (
            typeof frame.sequence !== "number" ||
            frame.sequence <= cursor ||
            frame.threadId !== expected.threadId ||
            event.threadId !== expected.threadId ||
            event.turnId !== expected.turnId ||
            event.attemptId !== expected.attemptId
          )
            throw Error("Wrong live attempt.");
          return workspace;
        }
      }
    } finally {
      await reader.cancel();
    }
  }
  return workspace;
}

export async function createSecondProject(
  request: RequestPage,
  workspace: Record<string, unknown>,
) {
  const projectId = crypto.randomUUID();
  const hostId = record(record(workspace.contextByMode).chat).host;
  await read(
    request,
    "/api/projects/commands",
    {
      kind: "create-chat-project",
      hostId,
      projectId,
      expectedVersion: 0,
      name: "Second smoke window",
    },
    "chat-project-created",
  );
  return projectId;
}

/** Only the disposable, origin-local preview store carries this review. */
export function stagedReview(storage: Pick<Storage, "setItem" | "removeItem" | "getItem">) {
  const key = "octant.pullRequests.lineDrafts.v1:fixture/checkout#1";
  const value = JSON.stringify([
    {
      id: crypto.randomUUID(),
      headSha: "a".repeat(40),
      path: "fixture.md",
      side: "RIGHT",
      line: 1,
      excerpt: "First line",
      body: "An unsent review.",
    },
  ]);
  storage.setItem(key, value);
  return () => {
    if (storage.getItem(key) !== value) throw Error("The cancelled quit lost the draft.");
    storage.removeItem(key);
  };
}

async function runPage(encoded: string) {
  const page = JSON.parse(decodeURIComponent(encoded)) as SmokePage;
  const host = record(Reflect.get(window, "octantHost"));
  const identity = record(host.applicationIdentity);
  if (
    identity.productName !== "Octant Nightly" ||
    identity.data !== "test-data" ||
    typeof host.windowStarted !== "function" ||
    host.chooseNightlyData ||
    host.checkForAppUpdate ||
    !/^[0-9a-f]{48}$/.test(location.host)
  )
    throw Error("Wrong profile.");
  await host.windowStarted();
  const base = new URL(location.href).searchParams.get("serverUrl");
  if (base !== "http://127.0.0.1:13774" && base !== "http://127.0.0.1:13774/")
    throw Error("Wrong address.");
  const request: RequestPage = (path, body) =>
    fetch(new URL(path, base), {
      ...(body === undefined
        ? {}
        : {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  const deadline = performance.now() + 15_000;
  while (
    !document.querySelector('[aria-label="Octant sidebar"]') ||
    ("turn" in page && !document.body.innerText.includes(promptText))
  ) {
    if (performance.now() > deadline) throw Error("No rendered shell or thread.");
    await new Promise((done) => setTimeout(done, 100));
  }
  if (page.stage === "seed") await seedTurn(request, page.provider);
  if (!("turn" in page) && page.stage !== "seed") return;
  const button = document.createElement("button");
  if ("turn" in page) {
    const workspace = await checkPreview(
      request,
      page.turn,
      page.stage === "before" || page.stage === "after" ? "streaming" : "completed",
    );
    if (page.stage === "second") {
      const projectId = await createSecondProject(request, workspace);
      button.onclick = () => {
        if (typeof host.openInNewWindow === "function")
          void host.openInNewWindow({ kind: "project", projectId });
      };
    }
    if (page.stage === "hang") {
      // A bounded, user-triggered stall after the shell is ready. An unsuccessful
      // recovery must also leave a renderer that can be closed.
      button.onclick = () => {
        button.textContent = marker("hang") + " active";
        setTimeout(() => {
          const end = performance.now() + 25_000;
          while (performance.now() < end) {
            /* Deliberately unresponsive. */
          }
        }, 2000);
      };
    }
  }
  // The Linux operator reads this only after the real shell and stream
  // checks. Reloading the document changes the suffix even for the same build.
  const code = document.querySelector<HTMLScriptElement>("script[data-smoke]")?.dataset.code;
  const receipt = code ? " " + code + "-" + crypto.randomUUID().slice(0, 8) : "";
  button.textContent = marker(page.stage) + receipt;
  button.style.cssText =
    "position:fixed;bottom:16px;right:16px;z-index:2147483647;background:white;color:black;padding:12px";
  document.body.append(button);
  if (page.stage === "restart") {
    const end = performance.now() + 75_000;
    while (performance.now() < end) {
      await new Promise((done) => setTimeout(done, 300));
      const health = await read(request, "/health").catch(() => undefined);
      if (!health || typeof health.instanceId !== "string" || health.instanceId === page.instanceId)
        continue;
      await checkPreview(request, page.turn, "completed");
      const clear = stagedReview(sessionStorage);
      button.textContent = marker("resumed") + receipt;
      button.onclick = () => {
        clear();
        button.textContent = marker("continued") + receipt;
        button.onclick = null;
      };
      return;
    }
    throw Error("The same preview did not reconnect.");
  }
}

if (typeof document !== "undefined" && location.protocol === "octant-worktree:") {
  const encoded = document.querySelector<HTMLScriptElement>("script[data-smoke]")?.dataset.smoke;
  if (encoded)
    void runPage(encoded).catch((error) => {
      const failure = document.createElement("p");
      failure.textContent =
        "Nightly fixture failed: " +
        (error instanceof Error ? error.message : "unexpected response");
      document.body.append(failure);
    });
}
