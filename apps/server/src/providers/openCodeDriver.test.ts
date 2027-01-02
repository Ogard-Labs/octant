import type { ThreadRoute } from "@octant/contracts/thread-route";
import { fileAnswer, questionTool } from "./managedQuestion.test-support";
import {
  decodeProviderInstanceId,
  type ProviderModelId,
  type ProviderRuntimeEvent,
  type ProviderResumeCursor,
  decodeProviderResumeCursor,
  decodeProviderSessionId,
} from "@octant/contracts";
import type { Event, PermissionV2Ruleset, Provider, Session } from "@opencode-ai/sdk/v2/types";
import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, Exit, Fiber, Scope, Stream } from "effect";
import { runApprovalAnswerConformance } from "@octant/provider-sdk/conformance";
import { describe, expect, it, vi } from "vitest";
import {
  adaptOpenCodeEvent,
  agentPermissionRules,
  sessionPermissionRules,
  OPENCODE_REMEMBERED_APPROVAL_NOTE,
  openCodeBlockedToolNames,
  permissionEffect,
  makeOpenCodeDriver,
  normalizeOpenCodeProbe,
  OpenCodeCommandNotRun,
  type OpenCodeClientPort,
} from "./openCodeDriver";
import type { OpenCodeEvent } from "./openCodeEventMapper";
import { NO_OPENCODE_OWN_SETUP, type OpenCodeOwnSetup } from "./openCodeOwnSetup";
import { ProviderRuntimeRegistry } from "./providerRuntimeRegistry";
import {
  createOwnOpenCodeProfile,
  createPrivateOpenCodeProfile,
  makeOpenCodeProcessLive,
  openCodeHoldsBackgroundCompactionOff,
  type OpenCodeProcessPort,
  type OpenCodeProcessStartInput,
} from "./openCodeProcess";
import { WINDOWS_STRICT_FOLDERLESS_REFUSAL } from "@octant/domain/guardrail-policy";
import { withVerifiedProjectModel } from "./threadProviderMentions";
import { SECRET_QUESTION_REFUSAL } from "./secretQuestion";

const fakeCliPath = fileURLToPath(new URL("./fixtures/fakeOpenCodeCli.ts", import.meta.url));
const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000101");
const sessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000102");
const otherSessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000104");
const modelId = "anthropic/claude-sonnet" as ProviderModelId;
const now = "2026-07-15T00:00:00.000Z";

describe("OpenCode driver", () => {
  it.each([
    ["approval-gated", true, "Run the tests"],
    ["approval-gated", false, undefined],
    ["plan", true, undefined],
  ] as const)(
    "asks for a prediction once after success (%s, enabled %s)",
    async (executionPolicy, enabled, expected) => {
      const fixture = driverFixture({ eventsOnReply: () => [] });
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* fixture.driver.acquire({
              instanceId,
              projectRoot: "/tmp/project",
            });
            const stream = yield* connection.subscribe;
            const collector = yield* Effect.forkChild(
              Stream.runCollect(
                stream.pipe(Stream.takeUntil((event) => event.kind === "completed")),
              ),
            );
            yield* connection.start({
              sessionId,
              modelId,
              executionPolicy,
              ...(enabled ? { nativePromptPrediction: true as const } : {}),
            });
            yield* connection.send({ sessionId, prompt: "go", attachments: [], tools: [] });
            fixture.push([idleEvent("provider-session")]);
            yield* Fiber.join(collector);
            const read = () =>
              connection.predictNextMessage?.(sessionId, new AbortController().signal) ??
              Promise.resolve(undefined);
            expect(yield* Effect.promise(read)).toBe(expected);
            expect(yield* Effect.promise(read)).toBeUndefined();
            expect(fixture.calls.filter((call) => call.startsWith("predict:"))).toEqual(
              expected ? ["predict:provider-session"] : [],
            );
          }),
        ),
      );
    },
  );

  it("does not start a provider process until the session supplies its execution policy", async () => {
    const fixture = driverFixture();
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* fixture.driver.acquire({
            instanceId,
            projectRoot: "/tmp/project",
            mode: "code",
          });
          expect(fixture.calls).not.toContain("process.start");
          yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
          expect(fixture.calls).toContain("process.start");
          expect(fixture.processInputs[0]).toMatchObject({
            cwd: "/tmp/project",
            mode: "code",
            executionPolicy: "plan",
          });
        }),
      ),
    );
  });

  it("runs a resumed session on the thread's current model when it changed", async () => {
    const fixture = driverFixture();
    const otherModel = "anthropic/claude-opus" as ProviderModelId;
    await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }).pipe(
              Effect.flatMap((handle) =>
                connection.resume({
                  sessionId,
                  resumeCursor: handle.resumeCursor!,
                  executionPolicy: "approval-gated",
                  modelId: otherModel,
                }),
              ),
              Effect.flatMap(() =>
                connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] }),
              ),
            ),
          ),
        ),
      ),
    );
    // The resume must not refuse a model change it can honor, and the prompt
    // must name the new model rather than the one the session was opened with.
    expect(fixture.promptModels).toEqual([otherModel]);
  });

  it("does not widen the process authority when a live session resumes with another policy", async () => {
    const fixture = driverFixture();
    const exit = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({ sessionId, modelId, executionPolicy: "plan" }).pipe(
              Effect.flatMap((handle) =>
                Effect.exit(
                  connection.resume({
                    sessionId,
                    resumeCursor: handle.resumeCursor!,
                    executionPolicy: "approval-gated",
                  }),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    expect(String(exit)).toContain("unauthorized");
    expect(fixture.processInputs).toHaveLength(1);
    expect(fixture.processInputs[0]?.executionPolicy).toBe("plan");
  });

  it("starts a sandboxed Full access session's server inside the sandbox, and refuses to resume it open on the same server", async () => {
    const fixture = driverFixture();
    const exit = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            connection
              .start({
                sessionId,
                modelId,
                executionPolicy: "full-access",
                fullAccessSandbox: true,
              })
              .pipe(
                Effect.flatMap((handle) =>
                  Effect.exit(
                    connection.resume({
                      sessionId,
                      resumeCursor: handle.resumeCursor!,
                      executionPolicy: "full-access",
                    }),
                  ),
                ),
              ),
          ),
        ),
      ),
    );
    expect(String(exit)).toContain("unauthorized");
    expect(fixture.processInputs).toHaveLength(1);
    expect(fixture.processInputs[0]).toMatchObject({
      executionPolicy: "full-access",
      fullAccessSandbox: true,
    });
  });

  it("proves MCP declaration support through a confined loopback probe lease", async () => {
    const fixture = driverFixture();
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    // macOS and Linux reach the bridge, and both probe the Chat and Plan
    // jail, which starts the git stand-in; elsewhere turns run only in Work
    // and Code outside Plan, so the probe attests that jail.
    expect(probe.capabilities.appManagedTools).toBe("supported");
    // A rewind continues OpenCode's own fork of the session cut at the last
    // kept turn, so the rewind preview may promise a copy.
    expect(probe.capabilities.sessionRollback).toBe("supported");
    expect(fixture.processInputs[0]).toMatchObject(
      process.platform === "darwin" || process.platform === "linux" || process.platform === "win32"
        ? { mode: "chat", executionPolicy: "plan", loopbackPorts: [expect.any(Number)] }
        : { mode: "code", executionPolicy: "approval-gated", loopbackPorts: [expect.any(Number)] },
    );
    expect(fixture.calls.some((call) => call.startsWith("mcp.add:"))).toBe(true);
    expect(fixture.calls.some((call) => call.startsWith("mcp.disconnect:"))).toBe(true);
  });

  it("becomes ready on a Windows host whose new threads run unconfined, and stays unready otherwise", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-opencode-windows-probe-")));
    try {
      const binaryPath = join(root, "opencode-fixture");
      writeFileSync(binaryPath, `#!/bin/sh\nexec '${fakeCliPath}' "$@"\n`);
      chmodSync(binaryPath, 0o755);
      // The production process port, told it runs on Windows; the fixture's
      // client answers the readiness routes.
      const windowsProcess = (catalogUnconfined: boolean): OpenCodeProcessPort => {
        const live = makeOpenCodeProcessLive({
          platform: "win32",
          runtimeConfigResolver: async () => undefined,
          startupTimeoutMs: 10_000,
          windowsCatalogUnconfined: () => catalogUnconfined,
        });
        return { start: (input) => live.start({ ...input, binaryPath }) };
      };
      const ready = driverFixture({ process: windowsProcess(true) });
      const probe = await Effect.runPromise(Effect.scoped(ready.driver.probe({ instanceId })));
      expect(probe.readiness).toBe("ready");
      expect(probe.models.length).toBeGreaterThan(0);

      const refused = driverFixture({ process: windowsProcess(false) });
      const unready = await Effect.runPromise(
        Effect.result(Effect.scoped(refused.driver.probe({ instanceId }))),
      );
      expect(JSON.stringify(unready)).toContain("Windows does not have yet");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("keeps app tools unsupported when the provider rejects the MCP declaration", async () => {
    const fixture = driverFixture({ mcpSupported: false });
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    expect(probe.capabilities.appManagedTools).toBe("unsupported");
  });

  it("requires app-managed tools to be registered before the process lease starts", async () => {
    const fixture = driverFixture();
    const result = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }).pipe(
              Effect.flatMap(() =>
                Effect.exit(
                  connection.send({
                    sessionId,
                    prompt: "late tool",
                    attachments: [],
                    tools: [{ name: "octant_browser", inputSchema: { type: "object" } }],
                  }),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    expect(String(result)).toContain("must be registered when the session starts");
    expect(fixture.calls.some((call) => call.startsWith("mcp.add:"))).toBe(false);
    expect(fixture.calls).not.toContain("session.promptAsync");
  });

  it("holds a live turn for recovery, not as a Stop, when its dedicated provider process exits", async () => {
    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], {
      stdio: "ignore",
    });
    const pid = child.pid;
    if (pid === undefined) throw new Error("Expected a provider fixture process.");
    const fixture = driverFixture({
      process: {
        start: () =>
          Effect.acquireRelease(
            Effect.succeed({
              authorization: "Basic redacted",
              pid,
              url: new URL("http://127.0.0.1:1/"),
            }),
            () =>
              Effect.sync(() => {
                child.kill("SIGKILL");
              }),
          ),
      },
    });
    try {
      const events = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* fixture.driver.acquire({
              instanceId,
              projectRoot: "/tmp/project",
            });
            const stream = yield* connection.subscribe;
            const collector = yield* Effect.forkScoped(
              Stream.runCollect(stream.pipe(Stream.take(1))),
            );
            yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
            yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
            child.kill("SIGKILL");
            const output = yield* Fiber.join(collector).pipe(Effect.timeout("2 seconds"));
            expect(fixture.registry.activeSessionCount(instanceId)).toBe(0);
            return output;
          }),
        ),
      );
      expect(Array.from(events)).toMatchObject([
        {
          kind: "waiting",
          message: expect.stringContaining("OpenCode stopped before it finished."),
        },
      ]);
      // The prompt went out once; nothing sends it again on its own.
      expect(fixture.calls.filter((call) => call === "session.promptAsync")).toHaveLength(1);
    } finally {
      child.kill("SIGKILL");
    }
  });

  /** Starts a session offered one of Octant's tools, then sends a turn offering it again. */
  const startAndSendWithTools = async (
    fixture: ReturnType<typeof driverFixture>,
    start: { readonly strict?: boolean; readonly mode?: ThreadRoute } = {},
  ) => {
    const tools = [{ name: "octant_browser", inputSchema: { type: "object" } }];
    const result = await Effect.runPromise(
      Effect.scoped(
        fixture.driver
          .acquire({ instanceId, projectRoot: "/tmp/project", mode: start.mode ?? "code" })
          .pipe(
            Effect.flatMap((connection) =>
              Effect.exit(
                connection
                  .start({
                    sessionId,
                    modelId,
                    executionPolicy: "approval-gated",
                    ...(start.strict === undefined ? {} : { strict: start.strict }),
                    tools,
                  })
                  .pipe(
                    Effect.flatMap(() =>
                      connection.send({ sessionId, prompt: "go", attachments: [], tools }),
                    ),
                  ),
              ),
            ),
          ),
      ),
    );
    return {
      result,
      attached: fixture.calls.some((call) => call.startsWith("mcp.add:")),
      prompted: fixture.calls.includes("session.promptAsync"),
    };
  };

  it("starts a session without Octant's tools, and runs its turns without them, when the launch does not admit them", async () => {
    // Under Strict on a release not proved exclusive nothing admits the
    // tools. The session used to fail with "OpenCode app tools require a
    // confined provider process" whenever the host had offered them.
    const fixture = driverFixture({ isolatedConfiguration: false });
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    expect(probe.capabilities.appManagedTools).toBe("unsupported");
    fixture.calls.length = 0;
    const { result, attached, prompted } = await startAndSendWithTools(fixture);
    expect(Exit.isSuccess(result)).toBe(true);
    expect(attached).toBe(false);
    expect(prompted).toBe(true);
  });

  it("offers Octant's tools at Ask first outside Strict on a launch with no Octant sandbox, whichever configuration it reads, and never under Strict", async () => {
    for (const launch of [
      { ownConfiguration: true },
      // The launch fell back to Octant's private configuration: its rules
      // were too long for the inline document, or a policy of the person's
      // allows a tool server.
      { unsandboxed: true },
      { privateConfiguration: true },
    ] as const) {
      for (const strict of [false, true]) {
        const fixture = driverFixture({
          platform: "darwin",
          isolatedConfiguration: false,
          // Under Strict the launch is confined, so it reports none of these.
          ...(strict ? {} : launch),
        });
        const { result, attached, prompted } = await startAndSendWithTools(fixture, { strict });
        // No launch fails the session; only the offer differs.
        expect(Exit.isSuccess(result), JSON.stringify({ launch, strict })).toBe(true);
        expect(attached, JSON.stringify({ launch, strict })).toBe(!strict);
        expect(prompted).toBe(true);
      }
    }
  });

  it("keeps a withheld session's tools withheld when it is resumed on the same process", async () => {
    const fixture = driverFixture({ isolatedConfiguration: false });
    const tools = [{ name: "octant_browser", inputSchema: { type: "object" } }];
    const result = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.exit(
              connection
                .start({ sessionId, modelId, executionPolicy: "approval-gated", tools })
                .pipe(
                  Effect.flatMap((started) =>
                    connection.resume({
                      sessionId,
                      modelId,
                      executionPolicy: "approval-gated",
                      resumeCursor: started.resumeCursor ?? {
                        driverKind: "opencode",
                        value: "provider-session",
                      },
                      tools,
                    }),
                  ),
                  Effect.flatMap(() =>
                    connection.send({ sessionId, prompt: "go", attachments: [], tools }),
                  ),
                ),
            ),
          ),
        ),
      ),
    );
    expect(Exit.isSuccess(result)).toBe(true);
    expect(fixture.calls.some((call) => call.startsWith("mcp.add:"))).toBe(false);
    expect(fixture.calls).toContain("session.promptAsync");
  });

  describe("subagent sessions on a launch that reads the person's own configuration", () => {
    const rootRead = {
      type: "permission.v2.asked",
      properties: {
        id: "perm-read",
        sessionID: "provider-session",
        action: "read",
        resources: ["/tmp/project/a.ts"],
      },
    } as unknown as Event;
    const childCreated = {
      type: "session.created",
      properties: {
        sessionID: "child-session",
        info: { id: "child-session", parentID: "provider-session", title: "Fix it" },
      },
    } as unknown as Event;
    const childAsksToEdit = {
      type: "permission.v2.asked",
      properties: {
        id: "child-gate",
        sessionID: "child-session",
        action: "edit",
        resources: ["/tmp/project/a.ts"],
      },
    } as unknown as Event;
    /** Runs one turn in which OpenCode delegates after the root's first read. */
    const delegatingTurn = async (
      fixture: ReturnType<typeof launchDriver>,
      executionPolicy: "approval-gated" | "full-access",
    ) =>
      Array.from(
        await Effect.runPromise(
          Effect.scoped(
            fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
              Effect.flatMap((connection) =>
                Effect.gen(function* () {
                  const stream = yield* connection.subscribe;
                  const collector = yield* Effect.forkChild(
                    Stream.runCollect(
                      stream.pipe(
                        Stream.takeUntil((event) =>
                          ["completed", "failed", "interrupted"].includes(event.kind),
                        ),
                      ),
                    ),
                  );
                  yield* connection.start({
                    sessionId,
                    modelId,
                    executionPolicy,
                    strict: false,
                  });
                  return yield* Fiber.join(collector);
                }),
              ),
            ),
          ),
        ),
      );

    it("holds a subagent session below Full access to the thread's level as soon as OpenCode creates it", async () => {
      for (const ownConfiguration of [true, false]) {
        const fixture = launchDriver({
          ...(ownConfiguration ? { ownConfiguration: true as const } : {}),
          events: [rootRead],
          eventsOnReply: (requestId) =>
            requestId === "perm-read" ? [childCreated, idleEvent("provider-session")] : [],
        });
        await delegatingTurn(fixture, "approval-gated");
        const held = fixture.calls.filter((call) => call.startsWith("session.permissions:"));
        // The private configuration has none of the person's agents, so there
        // the configured rules already hold every session.
        expect(held.map((call) => call.split(":")[1])).toEqual(
          ownConfiguration ? ["provider-session", "child-session"] : [],
        );
        for (const rules of fixture.sessionPermissions) {
          expect(evaluatePermission([...rules], "edit")).toBe("ask");
          expect(evaluatePermission([...rules], "shell")).toBe("ask");
        }
        expect(fixture.abortedSessions).toEqual([]);
      }
    });

    it("leaves a subagent session as OpenCode created it at Full access", async () => {
      const fixture = launchDriver({
        ownConfiguration: true,
        events: [rootRead],
        eventsOnReply: (requestId) =>
          requestId === "perm-read" ? [childCreated, idleEvent("provider-session")] : [],
      });
      await delegatingTurn(fixture, "full-access");
      expect(
        fixture.calls
          .filter((call) => call.startsWith("session.permissions:"))
          .map((call) => call.split(":")[1]),
      ).toEqual(["provider-session"]);
    });

    it("stops a subagent session it cannot hold to the level and declines what it asks", async () => {
      const fixture = launchDriver({
        ownConfiguration: true,
        sessionPermissionsRefused: ["child-session"],
        events: [rootRead],
        eventsOnReply: (requestId) =>
          requestId === "perm-read"
            ? [childCreated, childAsksToEdit, idleEvent("provider-session")]
            : [],
      });
      const events = await delegatingTurn(fixture, "approval-gated");
      expect(fixture.abortedSessions).toEqual(["child-session"]);
      expect(fixture.calls).toContain("permission.reply:reject");
      expect(fixture.permissionReplies).toContain("child-session:child-gate");
      // The person is never asked to approve a call of a session the level
      // does not hold.
      expect(events.filter((event) => event.kind === "approval-request")).toEqual([]);
      expect(events).toContainEqual(
        expect.objectContaining({
          kind: "child-agent-activity",
          childAgentId: "child-session",
          status: "failed",
        }),
      );
    });

    it("holds the subagent sessions a resumed session already has, and asks through it what they ask", async () => {
      const levelRules = (fixture: ReturnType<typeof launchDriver>) =>
        fixture.sessionPermissions[0] ?? [];
      // Read what the level sets on a session, to stand for a child that
      // already carries it.
      const probe = launchDriver({ ownConfiguration: true });
      await Effect.runPromise(
        Effect.scoped(
          probe.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
            Effect.flatMap((connection) =>
              connection.start({
                sessionId,
                modelId,
                executionPolicy: "approval-gated",
                strict: false,
              }),
            ),
          ),
        ),
      );
      const fixture = launchDriver({
        ownConfiguration: true,
        childSessions: {
          "provider-session": [
            {
              id: "child-session",
              permissions: [{ action: "*", resource: "*", effect: "allow" }],
            },
            { id: "held-child", permissions: levelRules(probe) },
          ],
          "child-session": [{ id: "grandchild-session", permissions: undefined }],
        },
        eventsOnReply: [],
      });
      const events = Array.from(
        await Effect.runPromise(
          Effect.scoped(
            fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
              Effect.flatMap((connection) =>
                Effect.gen(function* () {
                  const stream = yield* connection.subscribe;
                  const collector = yield* Effect.forkChild(
                    Stream.runCollect(
                      stream.pipe(Stream.takeUntil((event) => event.kind === "approval-request")),
                    ),
                  );
                  yield* connection.resume({
                    sessionId,
                    modelId,
                    executionPolicy: "approval-gated",
                    strict: false,
                    resumeCursor: { driverKind: "opencode", value: "provider-session" },
                  });
                  // The child asks again once the session is live.
                  fixture.push([childAsksToEdit]);
                  return yield* Fiber.join(collector);
                }),
              ),
            ),
          ),
        ),
      );
      expect(
        fixture.calls
          .filter((call) => call.startsWith("session.permissions:"))
          .map((call) => call.split(":")[1]),
      ).toEqual(["provider-session", "child-session", "grandchild-session"]);
      expect(events).toContainEqual(
        expect.objectContaining({ kind: "approval-request", requestId: "child-gate" }),
      );
    });

    it("does not resume a session whose subagent sessions cannot be held to the level", async () => {
      const fixture = launchDriver({
        ownConfiguration: true,
        sessionPermissionsRefused: ["child-session"],
        childSessions: {
          "provider-session": [{ id: "child-session", permissions: [] }],
        },
      });
      const exit = await Effect.runPromiseExit(
        Effect.scoped(
          fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
            Effect.flatMap((connection) =>
              connection.resume({
                sessionId,
                modelId,
                executionPolicy: "approval-gated",
                strict: false,
                resumeCursor: { driverKind: "opencode", value: "provider-session" },
              }),
            ),
          ),
        ),
      );
      expect(Exit.isFailure(exit)).toBe(true);
      expect(fixture.calls).not.toContain("session.promptAsync");
    });
  });

  it("sets the level's rules on the session itself only on a launch that reads the person's own configuration", async () => {
    for (const ownConfiguration of [true, false]) {
      const fixture = driverFixture({
        platform: "darwin",
        ...(ownConfiguration ? { ownConfiguration: true as const } : {}),
      });
      await Effect.runPromise(
        Effect.scoped(
          fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
            Effect.flatMap((connection) =>
              connection.start({
                sessionId,
                modelId,
                executionPolicy: "approval-gated",
                strict: false,
              }),
            ),
          ),
        ),
      );
      expect(fixture.sessionPermissions).toHaveLength(ownConfiguration ? 1 : 0);
      for (const rules of fixture.sessionPermissions) {
        // A rule the person wrote for one agent cannot lift an edit or a
        // command past the level: the session's own rules are read last.
        expect(evaluatePermission([...rules], "edit")).toBe("ask");
        expect(evaluatePermission([...rules], "shell")).toBe("ask");
        expect(evaluatePermission([...rules], "read")).toBe("allow");
      }
    }
  });

  it("offers a Full access thread app tools on a runtime that can inherit external configuration", async () => {
    const fixture = driverFixture({ isolatedConfiguration: false });
    const result = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            connection
              .start({
                sessionId,
                modelId,
                executionPolicy: "full-access",
                tools: [{ name: "octant_browser", inputSchema: { type: "object" } }],
              })
              .pipe(
                Effect.flatMap(() =>
                  Effect.exit(
                    connection.send({
                      sessionId,
                      prompt: "use the tool",
                      attachments: [],
                      tools: [{ name: "octant_browser", inputSchema: { type: "object" } }],
                    }),
                  ),
                ),
              ),
          ),
        ),
      ),
    );
    expect(Exit.isSuccess(result)).toBe(true);
    expect(fixture.calls.some((call) => call.startsWith("mcp.add:"))).toBe(true);
    expect(fixture.calls).toContain("session.promptAsync");
  });

  it("reports app tools as mixed at Full access and outside Strict when the runtime accepts them without proving exclusivity", () => {
    const unproved = normalizeOpenCodeProbe(
      instanceId,
      { version: "opencode v2.4.1" },
      providerList(),
      now,
      {
        accepted: true,
        exclusive: false,
      },
    );
    expect(unproved.capabilities.appManagedTools).toBe("unsupported");
    expect(unproved.capabilities.appManagedToolsAtFullAccess).toBe("mixed");
    // A Work or Code launch outside Strict runs with no Octant sandbox beside
    // the person's own setup, and carries the tools there as mixed too.
    expect(unproved.capabilities.appManagedToolsOutsideStrict).toBe("mixed");
    // A Strict folder or checkout thread in a Project trusted for OpenCode loads the
    // Project's own configuration and admits Octant's tools beside it as mixed.
    expect(unproved.capabilities.appManagedToolsInTrustedProject).toBe("mixed");
    // Full access launches this runtime outside the sandbox the proof rests on.
    const proved = normalizeOpenCodeProbe(
      instanceId,
      { version: "opencode v2.4.1" },
      providerList(),
      now,
      {
        accepted: true,
        exclusive: true,
      },
    );
    expect(proved.capabilities.appManagedTools).toBe("supported");
    expect(proved.capabilities.appManagedToolsAtFullAccess).toBe("mixed");
    expect(proved.capabilities.appManagedToolsInTrustedProject).toBe("mixed");
    const refused = normalizeOpenCodeProbe(
      instanceId,
      { version: "opencode v2.4.1" },
      providerList(),
      now,
      {
        accepted: false,
        exclusive: true,
      },
    );
    expect(refused.capabilities.appManagedTools).toBe("unsupported");
    expect(refused.capabilities.appManagedToolsAtFullAccess).toBeUndefined();
    expect(refused.capabilities.appManagedToolsOutsideStrict).toBeUndefined();
    expect(refused.capabilities.appManagedToolsInTrustedProject).toBeUndefined();
  });

  it("reports that a model reasons without offering a variant it cannot send", () => {
    expect(
      normalizeOpenCodeProbe(instanceId, { version: "opencode v2.4.1" }, providerList(), now),
    ).toMatchObject({
      instanceId,
      readiness: "ready",
      detectedVersion: "opencode v2.4.1",
      models: [
        {
          id: "anthropic/claude-sonnet",
          displayName: "Claude Sonnet",
          source: "discovered",
          verification: "verified",
          contextLimit: 200000,
          reasoning: "supported",
          // The fixture reports low/high variants, but this driver prompts with
          // provider and model ids only. Declaring the variants would put a
          // control in the composer whose choice is saved and then ignored, so
          // the honest report is that the model reasons and nothing is
          // selectable about how.
          options: [],
        },
      ],
      capabilities: {
        streaming: "supported",
        approvals: "supported",
        fileChanges: "unsupported",
        nativeChildAgents: "unsupported",
        harnessAutoReview: "unsupported",
      },
    });
  });

  it("advertises native attachments for audio-only models", () => {
    const providers = providerList();
    const source = providers.all[0]!;
    const sourceModel = source.models["claude-sonnet"]!;
    const audioOnly = {
      ...sourceModel,
      capabilities: {
        ...sourceModel.capabilities,
        input: {
          text: true,
          audio: true,
          image: false,
          video: false,
          pdf: false,
        },
      },
    };

    const result = normalizeOpenCodeProbe(
      instanceId,
      { version: "opencode v2.4.1" },
      {
        all: [{ ...source, models: { [audioOnly.id]: audioOnly } }],
        connected: providers.connected,
      },
      now,
    );

    expect(result.models[0]?.inputModalities).toEqual(["text", "audio"]);
    expect(result.models[0]?.imageInput).toBe("unsupported");
    expect(result.capabilities.nativeAttachments).toBe("supported");
  });

  it("subscribes before prompting, preserves current-session approval, and aborts authoritatively", async () => {
    const fixture = driverFixture({
      events: [permissionEvent("provider-session", "permission-1")],
    });
    await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }).pipe(
              Effect.tap(() =>
                connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] }),
              ),
              Effect.tap(() =>
                connection.answerApproval({ sessionId, requestId: "permission-1", approved: true }),
              ),
              Effect.tap(() => connection.interrupt(sessionId)),
            ),
          ),
        ),
      ),
    );
    expect(fixture.calls).toEqual([
      "process.start",
      "event.subscribe",
      "session.create:ask",
      "session.promptAsync",
      "permission.reply:once",
      "session.abort",
    ]);
  });

  it("follows a delegated session as a child run and sends its approval through the parent", async () => {
    const fixture = driverFixture({
      events: [permissionEvent("provider-session", "gate")],
      eventsOnReply: [
        {
          type: "session.created",
          properties: {
            sessionID: "child-session",
            info: { id: "child-session", parentID: "provider-session", title: "Read the logs" },
          },
        } as unknown as Event,
        textEvent("child-session", "the child's own words"),
        permissionEvent("child-session", "child-gate"),
      ],
    });
    const seen = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const stream = yield* connection.subscribe;
              const collector = yield* Effect.forkChild(
                Stream.runCollect(
                  stream.pipe(
                    Stream.takeUntil(
                      (event) =>
                        event.kind === "approval-request" && event.requestId === "child-gate",
                    ),
                  ),
                ),
              );
              yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
              yield* connection.send({ sessionId, prompt: "go", attachments: [], tools: [] });
              yield* connection.answerApproval({ sessionId, requestId: "gate", approved: true });
              const events = Array.from(yield* Fiber.join(collector));
              yield* connection.answerApproval({
                sessionId,
                requestId: "child-gate",
                approved: true,
              });
              return events;
            }),
          ),
        ),
      ),
    );
    expect(seen.map((event) => event.kind)).not.toContain("text-delta");
    expect(seen).toContainEqual(
      expect.objectContaining({
        kind: "child-agent-activity",
        childAgentId: "child-session",
        task: "Read the logs",
        status: "starting",
      }),
    );
    expect(fixture.permissionReplies).toEqual([
      "provider-session:gate",
      "child-session:child-gate",
    ]);
  });

  it("names the turn's last assistant message as where it ends in OpenCode's session, not a delegated session's", async () => {
    const message = (id: string, role: "user" | "assistant", session: string) =>
      ({
        type: "message.updated",
        properties: { sessionID: session, info: { id, role, sessionID: session } },
      }) as unknown as Event;
    const fixture = driverFixture({
      events: [
        message("msg_1", "user", "provider-session"),
        message("msg_2", "assistant", "provider-session"),
        message("msg_9", "assistant", "child-session"),
        idleEvent("provider-session"),
      ],
    });
    const output = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* fixture.driver.acquire({
            instanceId,
            projectRoot: "/tmp/project",
          });
          const stream = yield* connection.subscribe;
          const collector = yield* Effect.forkChild(
            Stream.runCollect(
              stream.pipe(
                Stream.filter((event) => event.sessionId === sessionId),
                Stream.takeUntil((event) => event.kind === "completed"),
              ),
            ),
          );
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          return yield* Fiber.join(collector);
        }),
      ),
    );
    expect(Array.from(output).at(-1)).toMatchObject({ kind: "completed", nativeAnchor: "msg_2" });
  });

  it("reports cumulative usage across every model step in one prompt", async () => {
    const fixture = driverFixture({
      events: [
        stepEndedEvent("provider-session", "message-1", {
          input: 12,
          output: 7,
          reasoning: 3,
          cache: { read: 2, write: 1 },
          cost: 0.25,
        }),
        stepEndedEvent("provider-session", "message-2", {
          input: 30,
          output: 11,
          reasoning: 5,
          cache: { read: 4, write: 2 },
          cost: 0.5,
        }),
        idleEvent("provider-session"),
      ],
    });
    const output = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* fixture.driver.acquire({
            instanceId,
            projectRoot: "/tmp/project",
          });
          const stream = yield* connection.subscribe;
          const collector = yield* Effect.forkChild(
            Stream.runCollect(
              stream.pipe(
                Stream.filter((event) => event.sessionId === sessionId),
                Stream.takeUntil((event) => event.kind === "completed"),
              ),
            ),
          );
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          return yield* Fiber.join(collector);
        }),
      ),
    );

    expect(
      Array.from(output).filter(
        (event): event is Extract<ProviderRuntimeEvent, { kind: "usage" }> =>
          event.kind === "usage",
      ),
    ).toMatchObject([
      {
        inputTokens: 15,
        outputTokens: 10,
        reasoningTokens: 3,
        cacheReadInputTokens: 2,
        cacheWriteInputTokens: 1,
        costUsd: 0.25,
      },
      {
        inputTokens: 51,
        outputTokens: 26,
        reasoningTokens: 8,
        cacheReadInputTokens: 6,
        cacheWriteInputTokens: 3,
        costUsd: 0.75,
      },
    ]);
  });

  it("reports one compaction however OpenCode names it, and leaves each usage report saying prompts are kept", async () => {
    const tokens = { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 }, cost: 0 };
    const fixture = driverFixture({
      events: [
        stepEndedEvent("provider-session", "message-1", tokens),
        { type: "session.compacted", properties: { sessionID: "provider-session" } } as Event,
        {
          type: "session.next.compaction.ended",
          properties: { sessionID: "provider-session" },
        } as Event,
        stepEndedEvent("provider-session", "message-2", tokens),
        { type: "session.compacted", properties: { sessionID: "provider-session" } } as Event,
        stepEndedEvent("provider-session", "message-3", tokens),
        idleEvent("provider-session"),
      ],
    });
    const output = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* fixture.driver.acquire({
            instanceId,
            projectRoot: "/tmp/project",
          });
          const stream = yield* connection.subscribe;
          const collector = yield* Effect.forkChild(
            Stream.runCollect(
              stream.pipe(
                Stream.filter((event) => event.sessionId === sessionId),
                Stream.takeUntil((event) => event.kind === "completed"),
              ),
            ),
          );
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          return yield* Fiber.join(collector);
        }),
      ),
    );

    expect(
      Array.from(output).flatMap((event) =>
        event.kind === "usage"
          ? [`usage ${event.promptRetention}`]
          : event.kind === "context-compacted"
            ? [`compacted ${event.trigger}`]
            : [],
      ),
    ).toEqual([
      "usage kept",
      "compacted automatic",
      "usage kept",
      "compacted automatic",
      "usage kept",
    ]);
  });

  it("starts Octant's OpenCode server with background preparation off when the switch is off, and leaves an external server alone", async () => {
    const startWith = (fixture: ReturnType<typeof driverFixture>, backgroundCompaction: boolean) =>
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* fixture.driver.acquire({
              instanceId,
              projectRoot: "/tmp/project",
            });
            yield* connection.start({
              sessionId,
              modelId,
              executionPolicy: "approval-gated",
              backgroundCompaction,
            });
          }),
        ),
      );
    for (const backgroundCompaction of [false, true]) {
      const own = driverFixture();
      await startWith(own, backgroundCompaction);
      expect(own.processInputs[0]?.backgroundCompaction).toBe(backgroundCompaction);
    }
    // Octant never changes how an external server compacts.
    const external = driverFixture({ external: true });
    await startWith(external, false);
    expect(external.processInputs[0]).not.toHaveProperty("backgroundCompaction");
    const externalProbe = await Effect.runPromise(
      Effect.scoped(external.driver.probe({ instanceId })),
    );
    expect(externalProbe.capabilities.backgroundCompaction).toBe("unsupported");

    // The launch turns it off only for a release that reads the key, and only
    // while the switch is off; on, OpenCode keeps its own setting.
    expect(openCodeHoldsBackgroundCompactionOff(false, "opencode v2.3.1")).toBe(true);
    expect(openCodeHoldsBackgroundCompactionOff(undefined, "opencode v2.5.1")).toBe(true);
    expect(openCodeHoldsBackgroundCompactionOff(true, "opencode v2.5.1")).toBe(false);
    expect(openCodeHoldsBackgroundCompactionOff(false, "opencode v2.3.0")).toBe(false);

    // The inline document, which OpenCode reads after Octant's private file
    // and any Project file, carries the key on either kind of launch.
    const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-opencode-background-")));
    try {
      const posture = [{ action: "*", resource: "*", effect: "ask" }] as const;
      const privateProfile = createPrivateOpenCodeProfile(
        { content: "{}" },
        { HOME: root },
        () => root,
        posture,
        false,
        undefined,
        false,
        false,
        false,
        true,
      );
      expect(JSON.parse(privateProfile.environment.OPENCODE_CONFIG_CONTENT ?? "")).toEqual({
        compaction: { background: false },
      });
      const configPath = privateProfile.environment.OPENCODE_CONFIG ?? "";
      expect(JSON.parse(readFileSync(configPath, "utf8"))).not.toHaveProperty("compaction");
      privateProfile.cleanup();
      const ownProfile = createOwnOpenCodeProfile(
        { HOME: root },
        posture,
        "darwin",
        false,
        false,
        false,
        false,
        true,
      );
      expect(JSON.parse(ownProfile?.environment.OPENCODE_CONFIG_CONTENT ?? "")).toMatchObject({
        compaction: { background: false },
      });
      const switchedOn = createOwnOpenCodeProfile({ HOME: root }, posture, "darwin");
      expect(JSON.parse(switchedOn?.environment.OPENCODE_CONFIG_CONTENT ?? "")).not.toHaveProperty(
        "compaction",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps the person's own inline OpenCode config when it adds the compaction key", () => {
    const posture = [{ action: "*", resource: "*", effect: "ask" }] as const;
    // JSONC, as OpenCode accepts it: comments and trailing commas.
    const inline = `{
      // the person's own
      "share": "disabled",
      "compaction": { "auto": true, "keep": { "tokens": 20000 }, },
    }`;
    const off = createOwnOpenCodeProfile(
      { OPENCODE_CONFIG_CONTENT: inline },
      posture,
      "darwin",
      false,
      false,
      false,
      false,
      true,
    );
    expect(JSON.parse(off?.environment.OPENCODE_CONFIG_CONTENT ?? "")).toEqual({
      share: "disabled",
      compaction: { auto: true, keep: { tokens: 20000 }, background: false },
      permissions: posture,
    });
    const on = createOwnOpenCodeProfile({ OPENCODE_CONFIG_CONTENT: inline }, posture, "darwin");
    expect(JSON.parse(on?.environment.OPENCODE_CONFIG_CONTENT ?? "")).toEqual({
      share: "disabled",
      compaction: { auto: true, keep: { tokens: 20000 } },
      permissions: posture,
    });
  });

  it("journals OpenCode's own background summary as a runtime compaction and counts its tokens once", async () => {
    const step = { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 }, cost: 0.1 };
    // OpenCode 2.5.1 (`session/compaction.ts`): a summary prepared in the
    // background is billed internally as it finishes (`session.usage.recorded`,
    // which never reaches clients), and the compaction that later uses it is
    // announced like any automatic one, its `ended` event carrying the
    // summary's whole cost.
    const fixture = driverFixture({
      events: [
        stepEndedEvent("provider-session", "message-1", step),
        {
          type: "session.usage.recorded",
          properties: {
            sessionID: "provider-session",
            source: "compaction",
            cost: 0.4,
            tokens: { input: 200, output: 40, reasoning: 0, cache: { read: 0, write: 0 } },
          },
        } as unknown as Event,
        {
          type: "session.compaction.started",
          properties: { sessionID: "provider-session", reason: "auto" },
        } as unknown as Event,
        {
          type: "session.next.compaction.ended",
          properties: {
            sessionID: "provider-session",
            reason: "auto",
            text: "summary",
            cost: 0.4,
            tokens: { input: 200, output: 40, reasoning: 0, cache: { read: 0, write: 0 } },
          },
        } as unknown as Event,
        { type: "session.compacted", properties: { sessionID: "provider-session" } } as Event,
        stepEndedEvent("provider-session", "message-2", step),
        idleEvent("provider-session"),
      ],
    });
    const output = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* fixture.driver.acquire({
            instanceId,
            projectRoot: "/tmp/project",
          });
          const stream = yield* connection.subscribe;
          const collector = yield* Effect.forkChild(
            Stream.runCollect(
              stream.pipe(
                Stream.filter((event) => event.sessionId === sessionId),
                Stream.takeUntil((event) => event.kind === "completed"),
              ),
            ),
          );
          yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
          yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
          return yield* Fiber.join(collector);
        }),
      ),
    );
    const events = Array.from(output);
    expect(
      events.flatMap((event) =>
        event.kind === "context-compacted"
          ? [`compacted ${event.trigger}`]
          : event.kind === "usage"
            ? [`usage ${event.inputTokens}/${event.outputTokens}`]
            : [],
      ),
    ).toEqual(["usage 10/5", "compacted automatic", "usage 210/45", "usage 220/50"]);
    const last = events.filter((event) => event.kind === "usage").at(-1);
    expect(last).toMatchObject({ costUsd: expect.closeTo(0.6, 10) });
  });

  it("rejects a second start for the same session", async () => {
    const fixture = driverFixture();
    const exit = await Effect.runPromise(
      Effect.scoped(
        fixture.driver
          .acquire({ instanceId, projectRoot: "/tmp/project" })
          .pipe(
            Effect.flatMap((connection) =>
              connection
                .start({ sessionId, modelId, executionPolicy: "approval-gated" })
                .pipe(
                  Effect.flatMap(() =>
                    Effect.exit(
                      connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
                    ),
                  ),
                ),
            ),
          ),
      ),
    );
    expect(String(exit)).toContain("Provider session is already active");
    expect(fixture.calls.filter((call) => call === "session.create:ask")).toHaveLength(1);
  });

  it("rejects a provider session that starts in another Project root", async () => {
    const fixture = driverFixture({ sessionDirectory: "/tmp/other" });
    const exit = await Effect.runPromise(
      Effect.scoped(
        fixture.driver
          .acquire({ instanceId, projectRoot: "/tmp/project" })
          .pipe(
            Effect.flatMap((connection) =>
              Effect.exit(
                connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
              ),
            ),
          ),
      ),
    );
    expect(String(exit)).toContain("Provider session belongs to a different Project root");
    expect(fixture.calls).toContain("session.abort");
  });

  it.each(["complete", "interrupt"] as const)(
    "answers a question set once, as one questionnaire, when the turn must %s",
    async (outcome) => {
      const fixture = driverFixture({
        events: [
          questionFormEvent("provider-session", "question-set", [
            {
              question: "How should I proceed?",
              options: [{ label: "Dequeue, push, re-queue" }, { label: "Let it merge" }],
            },
            {
              question: "Mark the threads resolved?",
              options: [{ label: "Resolve" }, { label: "Leave open" }],
            },
          ]),
        ],
      });
      const questions: Array<Extract<ProviderRuntimeEvent, { kind: "user-input-request" }>> = [];
      await Effect.runPromise(
        Effect.scoped(
          fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
            Effect.flatMap((connection) =>
              Effect.gen(function* () {
                const subscriber = yield* Effect.forkChild(
                  (yield* connection.subscribe).pipe(
                    Stream.filter(
                      (event) =>
                        event.sessionId === sessionId && event.kind === "user-input-request",
                    ),
                    Stream.runForEach((event) =>
                      Effect.sync(() => {
                        if (event.kind === "user-input-request") questions.push(event);
                      }),
                    ),
                  ),
                );
                yield* connection.start({
                  sessionId,
                  modelId,
                  executionPolicy: "approval-gated",
                });
                yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
                yield* Effect.promise(
                  () =>
                    new Promise<void>((resolve, reject) => {
                      const started = Date.now();
                      const poll = () => {
                        if (questions.length === 1) {
                          resolve();
                          return;
                        }
                        if (Date.now() - started > 5_000) {
                          reject(new Error("Timed out waiting for the question set."));
                          return;
                        }
                        setTimeout(poll, 10);
                      };
                      poll();
                    }),
                );
                const asked = questions[0];
                if (asked === undefined) throw new Error("Missing questionnaire");
                expect(asked.questionnaire?.questions).toHaveLength(2);
                const partial = yield* Effect.exit(
                  connection.answerUserInput({
                    sessionId,
                    requestId: asked.requestId,
                    answer: JSON.stringify({
                      version: 1,
                      answers: [{ questionId: "q1", selectedOptionIds: ["o0"] }],
                    }),
                  }),
                );
                // An answer that leaves a question out answers nothing.
                expect(partial._tag).toBe("Failure");
                expect(fixture.calls.filter((call) => call.startsWith("question.reply:"))).toEqual(
                  [],
                );
                const whole = JSON.stringify({
                  version: 1,
                  answers: [
                    { questionId: "q0", selectedOptionIds: ["o0"] },
                    { questionId: "q1", selectedOptionIds: ["o0"] },
                  ],
                });
                if (outcome === "interrupt") {
                  yield* connection.interrupt(sessionId);
                  const late = yield* Effect.exit(
                    connection.answerUserInput({
                      sessionId,
                      requestId: asked.requestId,
                      answer: whole,
                    }),
                  );
                  expect(late._tag).toBe("Failure");
                  yield* Fiber.interrupt(subscriber);
                  return;
                }
                yield* connection.answerUserInput({
                  sessionId,
                  requestId: asked.requestId,
                  answer: whole,
                });
                const duplicate = yield* Effect.exit(
                  connection.answerUserInput({
                    sessionId,
                    requestId: asked.requestId,
                    answer: whole,
                  }),
                );
                expect(duplicate._tag).toBe("Failure");
                yield* Fiber.interrupt(subscriber);
              }),
            ),
          ),
        ),
      );
      expect(fixture.calls.filter((call) => call.startsWith("question.reply:"))).toEqual(
        outcome === "complete" ? ["question.reply:Dequeue, push, re-queue|Resolve"] : [],
      );
    },
  );

  it("gives each subscriber the same terminal stream and rejects sends after completion", async () => {
    const fixture = driverFixture({
      events: [
        textEvent("provider-session", "hello"),
        permissionEvent("provider-session", "late-approval"),
        idleEvent("provider-session"),
      ],
    });
    const result = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const first = yield* connection.subscribe;
              const second = yield* connection.subscribe;
              const collectors = [
                yield* Effect.forkChild(
                  Stream.runCollect(
                    first.pipe(
                      Stream.takeUntil((event) =>
                        ["completed", "failed", "interrupted"].includes(event.kind),
                      ),
                    ),
                  ),
                ),
                yield* Effect.forkChild(
                  Stream.runCollect(
                    second.pipe(
                      Stream.takeUntil((event) =>
                        ["completed", "failed", "interrupted"].includes(event.kind),
                      ),
                    ),
                  ),
                ),
              ];
              yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)));
              yield* connection.start({
                sessionId,
                modelId,
                executionPolicy: "approval-gated",
              });
              const streams = yield* Effect.all(
                collectors.map((collector) => Fiber.join(collector)),
                { concurrency: 2 },
              );
              const send = yield* Effect.exit(
                connection.send({ sessionId, prompt: "late", attachments: [], tools: [] }),
              );
              const approval = yield* Effect.exit(
                connection.answerApproval({
                  sessionId,
                  requestId: "late-approval",
                  approved: true,
                }),
              );
              return { streams, send, approval };
            }),
          ),
        ),
      ),
    );
    expect(Array.from(result.streams[0] ?? [])).toEqual(Array.from(result.streams[1] ?? []));
    expect(String(result.send)).toContain("Provider session is already terminal");
    expect(String(result.approval)).toContain("Provider session is already terminal");
  });

  it("retires the old managed-tool bridge before resuming its session", async () => {
    const fixture = driverFixture();
    const tool = { name: "octant_browser", inputSchema: { type: "object" } } as const;
    const resumed = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            connection
              .start({
                sessionId,
                modelId,
                executionPolicy: "approval-gated",
                tools: [tool],
              })
              .pipe(
                Effect.flatMap((handle) =>
                  connection.resume({
                    sessionId,
                    resumeCursor: handle.resumeCursor!,
                    executionPolicy: "approval-gated",
                  }),
                ),
              ),
          ),
        ),
      ),
    );
    expect(resumed.sessionId).toBe(sessionId);
    expect(fixture.calls.some((call) => call.startsWith("mcp.disconnect:"))).toBe(true);
  });

  it.each([
    ["full-access", "edit", "allow"],
    ["full-access", "bash", "allow"],
    ["full-access", "task", "allow"],
    ["full-access", "todowrite", "allow"],
    ["full-access", "external_directory", "allow"],
    ["approval-gated", "edit", "ask"],
    ["approval-gated", "bash", "ask"],
    ["approval-gated", "task", "allow"],
    ["auto-accept-edits", "task", "allow"],
    ["approval-gated", "todowrite", "ask"],
    ["approval-gated", "todoread", "ask"],
    ["approval-gated", "lsp", "ask"],
    ["auto-accept-edits", "codesearch", "ask"],
    ["auto-accept-edits", "bash", "ask"],
    ["approval-gated", "external_directory", "ask"],
    ["plan", "read", "allow"],
    ["approval-gated", "read", "allow"],
    ["approval-gated", "glob", "allow"],
    ["plan", "grep", "allow"],
    ["plan", "edit", "deny"],
    ["plan", "bash", "deny"],
    ["plan", "task", "deny"],
    ["plan", "external_directory", "deny"],
    ["plan", "todowrite", "allow"],
    ["plan", "todoread", "allow"],
    ["plan", "codesearch", "allow"],
    ["plan", "lsp", "allow"],
    ["plan", "list", "allow"],
    ["plan", "webfetch", "deny"],
    ["plan", "websearch", "deny"],
  ] as const)(
    "maps %s %s through official last-match permission semantics under Strict",
    async (policy, permission, action) => {
      const fixture = driverFixture();
      await Effect.runPromise(
        Effect.scoped(
          fixture.driver
            .acquire({ instanceId, projectRoot: "/tmp/project" })
            .pipe(
              Effect.flatMap((connection) =>
                connection.start({ sessionId, modelId, executionPolicy: policy }),
              ),
            ),
        ),
      );
      expect(evaluatePermission(fixture.createdPermissions[0]!, permission)).toBe(action);
    },
  );

  it.each([
    ["approval-gated", "todowrite"],
    ["approval-gated", "todoread"],
    ["approval-gated", "lsp"],
    ["auto-accept-edits", "codesearch"],
  ] as const)(
    "starts a %s session outside Strict with %s allowed without asking",
    async (policy, permission) => {
      const fixture = driverFixture();
      await Effect.runPromise(
        Effect.scoped(
          fixture.driver
            .acquire({ instanceId, projectRoot: "/tmp/project" })
            .pipe(
              Effect.flatMap((connection) =>
                connection.start({ sessionId, modelId, executionPolicy: policy, strict: false }),
              ),
            ),
        ),
      );
      expect(evaluatePermission(fixture.createdPermissions[0]!, permission)).toBe("allow");
    },
  );

  it("keeps asking under Strict at Ask first and Accept edits for the read-only tools Plan allows", () => {
    const own = { rules: [], toolServers: false, webTools: true };
    for (const level of ["approval-gated", "auto-accept-edits"] as const) {
      for (const tool of ["todowrite", "todoread", "codesearch", "lsp", "webfetch", "websearch"]) {
        expect(
          evaluatePermission(
            sessionPermissionRules(level, "code", undefined, [], false, own),
            tool,
          ),
        ).toBe("ask");
        expect(
          evaluatePermission(
            [...sessionPermissionRules(level, "code", undefined, [], false, own)],
            tool,
          ),
        ).toBe("ask");
      }
      // Subagents started unasked at these levels before the read-only tools
      // joined them, so Strict keeps that.
      expect(
        evaluatePermission(
          sessionPermissionRules(level, "code", undefined, [], false, own),
          "task",
        ),
      ).toBe("allow");
      expect(
        evaluatePermission(
          [...sessionPermissionRules(level, "code", undefined, [], false, own)],
          "subagent",
        ),
      ).toBe("allow");
    }
  });

  it("allows outside Strict at Ask first and Accept edits every tool Plan allows without asking", () => {
    const own = { rules: [], toolServers: false, webTools: true };
    const outsideStrict = [undefined, undefined, undefined, false] as const;
    const tools = [
      "read",
      "glob",
      "grep",
      "list",
      "todowrite",
      "todoread",
      "codesearch",
      "lsp",
      "webfetch",
      "websearch",
      "question",
    ];
    for (const level of ["approval-gated", "auto-accept-edits"] as const) {
      for (const tool of tools) {
        if (
          evaluatePermission(
            sessionPermissionRules("plan", "code", undefined, [], false, own),
            tool,
          ) === "allow"
        ) {
          expect(
            evaluatePermission(
              sessionPermissionRules(level, "code", undefined, [], false, own, ...outsideStrict),
              tool,
            ),
          ).toBe("allow");
        }
        if (
          evaluatePermission(
            [...sessionPermissionRules("plan", "code", undefined, [], false, own)],
            tool,
          ) === "allow"
        ) {
          expect(
            evaluatePermission(
              [
                ...sessionPermissionRules(
                  level,
                  "code",
                  undefined,
                  [],
                  false,
                  own,
                  ...outsideStrict,
                ),
              ],
              tool,
            ),
          ).toBe("allow");
        }
      }
      // Effects still follow the level.
      expect(
        evaluatePermission(
          [...sessionPermissionRules(level, "code", undefined, [], false, own, ...outsideStrict)],
          "shell",
        ),
      ).toBe("ask");
    }
  });

  it.each(["approval-gated", "auto-accept-edits", "full-access"] as const)(
    "gives a Work session at %s the shell and task rules a Code session at that level gets",
    async (executionPolicy) => {
      const rulesFor = async (mode: "work" | "code") => {
        const fixture = driverFixture();
        await Effect.runPromise(
          Effect.scoped(
            fixture.driver
              .acquire({ instanceId, projectRoot: "/tmp/project", mode })
              .pipe(
                Effect.flatMap((connection) =>
                  connection.start({ sessionId, modelId, executionPolicy }),
                ),
              ),
          ),
        );
        return fixture.createdPermissions[0]!;
      };
      const work = await rulesFor("work");
      expect(work).toEqual(await rulesFor("code"));
      const shell = executionPolicy === "full-access" ? "allow" : "ask";
      expect(evaluatePermission(work, "bash")).toBe(shell);
      // OpenCode's subagents start unasked at every level outside Plan.
      expect(evaluatePermission(work, "task")).toBe("allow");
      expect(evaluatePermission(work, "external_directory")).toBe(
        executionPolicy === "full-access" ? "allow" : "ask",
      );
    },
  );

  it("isolates MCP tools to the session-owned bridge", async () => {
    const fixture = driverFixture();
    await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({
              sessionId,
              modelId,
              executionPolicy: "approval-gated",
              tools: [{ name: "octant_browser", inputSchema: { type: "object" } }],
            }),
          ),
        ),
      ),
    );
    expect(fixture.processInputs[0]?.loopbackPorts).toHaveLength(1);
    const rules = fixture.createdPermissions[0];
    if (rules === undefined) throw new Error("Expected managed-tool permissions.");
    const allowRule = rules.find(
      (rule) =>
        rule.action.startsWith("octant-") && rule.action.endsWith("_*") && rule.effect === "allow",
    );
    if (allowRule === undefined) throw new Error("Expected a session bridge allow rule.");
    const ownPrefix = allowRule.action.slice(0, -2);
    expect(evaluatePermission(rules, `${ownPrefix}_octant_browser`)).toBe("allow");
    expect(evaluatePermission(rules, "octant-other_octant_browser")).toBe("deny");
  });

  it("rejects every plan-mode approval answer server-side", async () => {
    const fixture = driverFixture({
      events: [permissionEvent("provider-session", "future-write")],
    });
    const exit = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({ sessionId, modelId, executionPolicy: "plan" }).pipe(
              Effect.flatMap(() =>
                Effect.exit(
                  connection.answerApproval({
                    sessionId,
                    requestId: "future-write",
                    approved: true,
                  }),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    expect(String(exit)).toContain("unauthorized");
    // Plan's own rules decline the edit OpenCode asked about; nothing approves it.
    expect(fixture.calls.filter((call) => call.startsWith("permission.reply"))).toEqual([
      "permission.reply:reject",
    ]);
  });

  it("resumes a thread whose stored session an OpenCode 1 install created as one that can no longer be reopened", async () => {
    // What a journal keeps for a session OpenCode 1 opened: the same cursor
    // shape, naming a session OpenCode 2's store does not hold.
    const stored = decodeProviderResumeCursor(
      JSON.parse(
        JSON.stringify({
          driverKind: "opencode",
          value: "ses_5f1c0a9e2b7d4c8e",
          binding: {
            instanceId,
            sessionId,
            projectRoot: "/tmp/project",
            mode: "code",
            modelId,
          },
        }),
      ),
    );
    const fixture = driverFixture({ sessionMissing: true });
    const exit = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.exit(
              connection.resume({
                sessionId,
                modelId,
                resumeCursor: stored,
                executionPolicy: "approval-gated",
              }),
            ),
          ),
        ),
      ),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(String(exit)).toContain("stale-resume");
    expect(String(exit)).toContain("Provider resume session is no longer available.");
  });

  it("preserves plan authority across a fresh-connection resume", async () => {
    const fixture = driverFixture({
      events: [permissionEvent("provider-session", "restart-write")],
    });
    let resumeCursor: ProviderResumeCursor | undefined;
    await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({ sessionId, modelId, executionPolicy: "plan" }),
          ),
          Effect.tap((handle) =>
            Effect.sync(() => {
              resumeCursor = handle.resumeCursor;
            }),
          ),
        ),
      ),
    );
    for (const permission of ["edit", "bash", "task", "external_directory"]) {
      expect(evaluatePermission(fixture.createdPermissions[0]!, permission)).toBe("deny");
    }

    const exit = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            connection
              .resume({ sessionId, resumeCursor: resumeCursor!, executionPolicy: "plan" })
              .pipe(
                Effect.flatMap(() =>
                  Effect.exit(
                    connection.answerApproval({
                      sessionId,
                      requestId: "restart-write",
                      approved: true,
                    }),
                  ),
                ),
              ),
          ),
        ),
      ),
    );
    expect(String(exit)).toContain("unauthorized");
    expect(
      fixture.calls
        .filter((call) => call.startsWith("permission.reply"))
        .every((call) => call === "permission.reply:reject"),
    ).toBe(true);
  });

  it("answers a one-call approval once, even when the person remembers approvals for the Project", async () => {
    const fixture = driverFixture({
      permissionPersistence: "project-default",
      events: [permissionEvent("provider-session", "one")],
    });
    await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }).pipe(
              Effect.tap(() =>
                connection.answerApproval({
                  sessionId,
                  requestId: "one",
                  approved: true,
                  scope: "once",
                }),
              ),
            ),
          ),
        ),
      ),
    );
    expect(fixture.calls).toContain("permission.reply:once");
    expect(fixture.calls).not.toContain("permission.reply:always");
  });

  it("answers an approval once on a thread that keeps answers for the session, whose grant OpenCode would hold wider", async () => {
    const nativeSetup = {
      subagents: true,
      webTools: true,
      skills: true,
      toolServers: true,
      hooks: true,
      projectCode: false,
    } as const;
    await expect(
      runApprovalAnswerConformance({
        remembersForSession: false,
        pending: async (hostDefault) => {
          const fixture = driverFixture({
            permissionPersistence: hostDefault,
            events: [permissionEvent("provider-session", "one")],
          });
          const scope = await Effect.runPromise(Scope.make());
          const connection = await Effect.runPromise(
            fixture.driver
              .acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" })
              .pipe(Effect.provideService(Scope.Scope, scope)),
          );
          await Effect.runPromise(
            connection.start({
              sessionId,
              modelId,
              executionPolicy: "approval-gated",
              nativeSetup,
            }),
          );
          await Effect.runPromise(
            connection.send({ sessionId, prompt: "edit", attachments: [], tools: [] }),
          );
          await Effect.runPromise(Effect.sleep("20 millis"));
          return {
            connection,
            sessionId,
            requestId: "one",
            remembered: () => fixture.calls.includes("permission.reply:always"),
            close: () => Effect.runPromise(Scope.close(scope, Exit.void)),
          };
        },
      }),
    ).resolves.toMatchObject({ sessionAnswerRemembered: false });
  });

  it("does not say an approval saves a grant on a thread that keeps answers for the session", async () => {
    const fixture = driverFixture({
      permissionPersistence: "project-default",
      events: [permissionEvent("provider-session", "perm-1")],
    });
    const approvals: string[] = [];
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* fixture.driver.acquire({
            instanceId,
            projectRoot: "/tmp/project",
            mode: "code",
            permissionPersistence: "current-session",
          });
          const stream = yield* connection.subscribe;
          yield* Effect.forkChild(
            Stream.runForEach(stream, (event) =>
              Effect.sync(() => {
                if (event.kind === "approval-request") approvals.push(event.description);
              }),
            ),
          );
          yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            nativeSetup: {
              subagents: true,
              webTools: true,
              skills: true,
              toolServers: true,
              hooks: true,
              projectCode: false,
            },
          });
          yield* connection.send({ sessionId, prompt: "edit", attachments: [], tools: [] });
          yield* Effect.sleep("20 millis");
        }),
      ),
    );
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).not.toContain(OPENCODE_REMEMBERED_APPROVAL_NOTE);
  });

  it("answers a remembered approval once where OpenCode does not run as itself, and a denial with reject", async () => {
    const fixture = driverFixture({
      permissionPersistence: "project-default",
      events: [
        permissionEvent("provider-session", "one"),
        permissionEvent("provider-session", "two"),
      ],
    });
    await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }).pipe(
              Effect.tap(() =>
                connection.answerApproval({ sessionId, requestId: "one", approved: true }),
              ),
              Effect.tap(() =>
                connection.answerApproval({ sessionId, requestId: "two", approved: false }),
              ),
            ),
          ),
        ),
      ),
    );
    expect(fixture.calls).toContain("permission.reply:once");
    expect(fixture.calls).not.toContain("permission.reply:always");
    expect(fixture.calls).toContain("permission.reply:reject");
  });

  it("reads permission persistence dynamically for each approval answer", async () => {
    let persistence: "current-session" | "project-default" = "current-session";
    const fixture = driverFixture({
      permissionPersistence: () => persistence,
      events: [
        permissionEvent("provider-session", "one"),
        permissionEvent("provider-session", "two"),
      ],
    });
    await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            connection
              .start({
                sessionId,
                modelId,
                executionPolicy: "approval-gated",
                // An `always` answer is saved in OpenCode's own store, so it
                // is given only where the person let OpenCode run as itself.
                nativeSetup: {
                  subagents: true,
                  webTools: true,
                  skills: true,
                  toolServers: true,
                  hooks: false,
                  projectCode: false,
                },
              })
              .pipe(
                Effect.tap(() =>
                  connection.answerApproval({ sessionId, requestId: "one", approved: true }),
                ),
                Effect.tap(() =>
                  Effect.sync(() => {
                    persistence = "project-default";
                  }),
                ),
                Effect.tap(() =>
                  connection.answerApproval({ sessionId, requestId: "two", approved: true }),
                ),
              ),
          ),
        ),
      ),
    );
    expect(fixture.calls.filter((call) => call.startsWith("permission.reply"))).toEqual([
      "permission.reply:once",
      "permission.reply:always",
    ]);
  });

  it("registers current app tools when recovering a native session in a fresh driver", async () => {
    const fixture = driverFixture();
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* fixture.driver.acquire({
            instanceId,
            projectRoot: "/tmp/project",
          });
          yield* connection.resume({
            sessionId,
            modelId,
            resumeCursor: { driverKind: "opencode", value: "provider-session" },
            executionPolicy: "approval-gated",
            tools: [{ name: "octant_browser", inputSchema: { type: "object" } }],
          });
          yield* connection.send({
            sessionId,
            prompt: "Use the browser",
            attachments: [],
            tools: [{ name: "octant_browser", inputSchema: { type: "object" } }],
          });
        }),
      ),
    );
    expect(fixture.calls.some((call) => call.startsWith("mcp.add:"))).toBe(true);
    expect(fixture.calls.some((call) => call.startsWith("session.create:"))).toBe(false);
    expect(fixture.calls).toContain("session.promptAsync");
    // The fixture's session record names no model; the prompt runs on the thread's.
    expect(fixture.promptModels).toEqual([modelId]);
  });

  it("refuses to resume a session it cannot name a model for", async () => {
    const fixture = driverFixture();
    const exit = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            Effect.exit(
              connection.resume({
                sessionId,
                resumeCursor: { driverKind: "opencode", value: "provider-session" },
                executionPolicy: "approval-gated",
              }),
            ),
          ),
        ),
      ),
    );
    expect(String(exit)).toContain("stale-resume");
    expect(fixture.calls).not.toContain("session.promptAsync");
  });

  it("records the session's task, folder, and mode at start and refuses a resume that names others of those", async () => {
    const fixture = driverFixture();
    const binding = {
      instanceId,
      sessionId,
      projectRoot: "/tmp/project",
      mode: "work" as const,
      modelId,
    };
    const started = await Effect.runPromise(
      Effect.scoped(
        fixture.driver
          .acquire({ instanceId, projectRoot: "/tmp/project", mode: "work" })
          .pipe(
            Effect.flatMap((connection) =>
              connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }),
            ),
          ),
      ),
    );
    expect(started.resumeCursor).toEqual({
      driverKind: "opencode",
      value: "provider-session",
      binding,
    });
    for (const mismatch of [
      { sessionId: decodeProviderSessionId("90000000-0000-4000-8000-0000000000aa") },
      { projectRoot: "/tmp/other" },
      { mode: "code" as const },
    ]) {
      const exit = await Effect.runPromise(
        Effect.scoped(
          fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "work" }).pipe(
            Effect.flatMap((connection) =>
              Effect.exit(
                connection.resume({
                  sessionId,
                  modelId,
                  resumeCursor: {
                    driverKind: "opencode",
                    value: "provider-session",
                    binding: { ...binding, ...mismatch },
                  },
                  executionPolicy: "approval-gated",
                }),
              ),
            ),
          ),
        ),
      );
      expect(String(exit)).toContain("stale-resume");
    }
    expect(fixture.calls.filter((call) => call.startsWith("mcp.add:"))).toEqual([]);
  });

  it("refuses a replacement native identity returned during resume", async () => {
    const fixture = driverFixture({ resumedSessionId: "different-session" });
    const exit = await Effect.runPromise(
      Effect.scoped(
        Effect.exit(
          fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
            Effect.flatMap((connection) =>
              connection.resume({
                sessionId,
                resumeCursor: { driverKind: "opencode", value: "provider-session" },
                executionPolicy: "approval-gated",
                tools: [{ name: "octant_browser", inputSchema: { type: "object" } }],
              }),
            ),
          ),
        ),
      ),
    );
    expect(exit._tag).toBe("Failure");
    expect(String(exit)).toContain("stale-resume");
    expect(fixture.calls).not.toContain("session.promptAsync");
    expect(fixture.calls.some((call) => call.startsWith("mcp.disconnect:"))).toBe(true);
    expect(fixture.calls).not.toContain("session.abort");
  });

  it("rejects resume when the source session belongs to another project root", async () => {
    const fixture = driverFixture({ sessionDirectory: "/tmp/other" });
    const exit = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            Effect.exit(
              connection.resume({
                sessionId,
                resumeCursor: { driverKind: "opencode", value: "provider-session" },
                executionPolicy: "approval-gated",
              }),
            ),
          ),
        ),
      ),
    );
    expect(exit).toMatchObject({ _tag: "Failure" });
    expect(String(exit)).toContain("stale-resume");
  });

  it("rejects an unnormalized Project root before starting a managed runtime", async () => {
    const fixture = driverFixture();
    const exit = await Effect.runPromise(
      Effect.scoped(
        Effect.exit(fixture.driver.acquire({ instanceId, projectRoot: "relative/project" })),
      ),
    );
    expect(exit).toMatchObject({ _tag: "Failure" });
    expect(String(exit)).toContain("invalid-configuration");
    expect(fixture.calls).toEqual([]);
  });

  it("preserves typed managed-process startup failures", async () => {
    const fixture = driverFixture({
      processFailure: {
        category: "invalid-configuration",
        message: "OpenCode binary path must be absolute.",
      },
    });
    const exit = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            Effect.exit(
              connection.start({
                sessionId,
                modelId,
                executionPolicy: "approval-gated",
              }),
            ),
          ),
        ),
      ),
    );
    expect(String(exit)).toContain("invalid-configuration");
  });

  it("delivers assistant message parts once and never echoes user parts", async () => {
    const events: Event[] = [
      {
        id: "role-user",
        type: "message.updated",
        properties: {
          sessionID: "provider-session",
          info: { id: "user-message", sessionID: "provider-session", role: "user" },
        },
      } as Event,
      {
        id: "user-part",
        type: "message.part.updated",
        properties: {
          sessionID: "provider-session",
          time: 1,
          part: {
            id: "user-part",
            sessionID: "provider-session",
            messageID: "user-message",
            type: "text",
            text: "User prompt",
          },
        },
      },
      {
        id: "role-assistant",
        type: "message.updated",
        properties: {
          sessionID: "provider-session",
          info: { id: "answer", sessionID: "provider-session", role: "assistant" },
        },
      } as Event,
      {
        id: "part-start",
        type: "message.part.updated",
        properties: {
          sessionID: "provider-session",
          time: 2,
          part: {
            id: "text",
            sessionID: "provider-session",
            messageID: "answer",
            type: "text",
            text: "Hello",
          },
        },
      },
      {
        id: "part-delta",
        type: "message.part.delta",
        properties: {
          sessionID: "provider-session",
          messageID: "answer",
          partID: "text",
          field: "text",
          delta: " there",
        },
      },
      {
        id: "part-end",
        type: "message.part.updated",
        properties: {
          sessionID: "provider-session",
          time: 3,
          part: {
            id: "text",
            sessionID: "provider-session",
            messageID: "answer",
            type: "text",
            text: "Hello there",
          },
        },
      },
      idleEvent("provider-session"),
    ];
    const fixture = driverFixture({ events });
    const output = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const stream = yield* connection.subscribe;
              const collector = yield* Effect.forkChild(
                Stream.runCollect(
                  stream.pipe(
                    Stream.takeUntil((event) =>
                      ["completed", "failed", "interrupted"].includes(event.kind),
                    ),
                  ),
                ),
              );
              yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)));
              yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
              return yield* Fiber.join(collector);
            }),
          ),
        ),
      ),
    );
    expect(
      Array.from(output)
        .flatMap((event) => (event.kind === "text-delta" ? [event.text] : []))
        .join(""),
    ).toBe("Hello there");
  });

  it("routes only matching source sessions, suppresses duplicate terminals, and keeps todo IDs stable", async () => {
    const events = [
      textEvent("other", "ignored"),
      { type: "file.edited", properties: { file: "global.txt" } } as unknown as Event,
      textEvent("provider-session", "hello"),
      todoEvent("provider-session", ["build", "test"]),
      todoEvent("provider-session", ["test", "build"]),
      idleEvent("provider-session"),
      idleEvent("provider-session"),
    ];
    const fixture = driverFixture({ events });
    const output = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const stream = yield* connection.subscribe;
              const collector = yield* Effect.forkChild(
                Stream.runCollect(
                  stream.pipe(
                    Stream.takeUntil((event) =>
                      ["completed", "failed", "interrupted"].includes(event.kind),
                    ),
                  ),
                ),
              );
              yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)));
              yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
              return yield* Fiber.join(collector);
            }),
          ),
        ),
      ),
    );
    const values = Array.from(output);
    expect(values.filter(({ kind }) => kind === "completed")).toHaveLength(1);
    expect(values.some(({ kind }) => kind === "file-change")).toBe(false);
    expect(values.filter(({ kind }) => kind === "text-delta")).toMatchObject([{ text: "hello" }]);
    const tasks = values.filter(
      (event): event is Extract<(typeof values)[number], { kind: "task-progress" }> =>
        event.kind === "task-progress",
    );
    expect(tasks.map((event) => event.taskId)).toEqual(["task-1", "task-2", "task-2", "task-1"]);
    // Each restated list names the same stable ids, in OpenCode's order.
    expect(values.flatMap((event) => (event.kind === "task-list" ? [event.taskIds] : []))).toEqual([
      ["task-1", "task-2"],
      ["task-2", "task-1"],
    ]);
  });

  it("counts active sessions exactly once and releases them on terminal/finalization", async () => {
    const terminal = driverFixture({
      events: [idleEvent("provider-session"), idleEvent("provider-session")],
    });
    await Effect.runPromise(
      Effect.scoped(
        terminal.driver
          .acquire({ instanceId, projectRoot: "/tmp/project" })
          .pipe(
            Effect.flatMap((connection) =>
              connection
                .start({ sessionId, modelId, executionPolicy: "approval-gated" })
                .pipe(
                  Effect.tap(() =>
                    Effect.sync(() =>
                      expect(terminal.registry.activeSessionCount(instanceId)).toBe(0),
                    ),
                  ),
                ),
            ),
          ),
      ),
    );
    expect(terminal.registry.activeSessionCount(instanceId)).toBe(0);

    const resumed = driverFixture();
    await Effect.runPromise(
      Effect.scoped(
        resumed.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }).pipe(
              Effect.tap(() =>
                Effect.sync(() => expect(resumed.registry.activeSessionCount(instanceId)).toBe(1)),
              ),
              Effect.flatMap((handle) =>
                connection.resume({
                  sessionId,
                  resumeCursor: handle.resumeCursor!,
                  executionPolicy: "approval-gated",
                }),
              ),
              Effect.tap(() =>
                Effect.sync(() => expect(resumed.registry.activeSessionCount(instanceId)).toBe(1)),
              ),
              Effect.tap(() => connection.stop(sessionId)),
              Effect.tap(() =>
                Effect.sync(() => expect(resumed.registry.activeSessionCount(instanceId)).toBe(0)),
              ),
            ),
          ),
        ),
      ),
    );

    const finalized = driverFixture();
    await Effect.runPromise(
      Effect.scoped(
        finalized.driver
          .acquire({ instanceId, projectRoot: "/tmp/project" })
          .pipe(
            Effect.flatMap((connection) =>
              connection
                .start({ sessionId, modelId, executionPolicy: "approval-gated" })
                .pipe(
                  Effect.tap(() =>
                    Effect.sync(() =>
                      expect(finalized.registry.activeSessionCount(instanceId)).toBe(1),
                    ),
                  ),
                ),
            ),
          ),
      ),
    );
    expect(finalized.registry.activeSessionCount(instanceId)).toBe(0);
  });

  it.each(["eof", "throw"] as const)(
    "fails closed after an unexpected event-stream %s",
    async (streamEnd) => {
      const fixture = driverFixture({ streamEnd });
      const result = await Effect.runPromise(
        Effect.scoped(
          fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
            Effect.flatMap((connection) =>
              Effect.gen(function* () {
                const stream = yield* connection.subscribe;
                const collector = yield* Effect.forkChild(
                  Stream.runCollect(
                    stream.pipe(
                      Stream.takeUntil((event) =>
                        ["completed", "failed", "interrupted"].includes(event.kind),
                      ),
                    ),
                  ),
                );
                yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
                yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 0)));
                const exit = yield* Effect.exit(
                  connection.send({ sessionId, prompt: "no", attachments: [], tools: [] }),
                );
                const collected = yield* Fiber.join(collector);
                return { exit, collected };
              }),
            ),
          ),
        ),
      );
      expect(String(result.exit)).toContain("protocol");
      expect(Array.from(result.collected)).toMatchObject([
        { kind: "failed", failure: { category: "protocol" } },
      ]);
      expect(JSON.stringify(result)).not.toContain("private stream detail");
      expect(fixture.calls).not.toContain("session.promptAsync");
    },
  );

  it("reports 2.x resume, interruption, tool activity, approvals, and questions from the first release read for its question forms", async () => {
    const fixture = driverFixture({
      healthVersion: "opencode v2.0.22",
      process: {
        start: () =>
          Effect.acquireRelease(
            Effect.succeed({
              authorization: "Basic redacted",
              pid: process.pid,
              version: "opencode v2.0.22",
              temporaryDirectory: launchScratchDirectory(),
              url: new URL("http://127.0.0.1:1/"),
            }),
            () => Effect.void,
          ),
      },
    });
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    expect(probe.readiness).toBe("ready");
    expect(probe.models.length).toBeGreaterThan(0);
    expect(probe.message).toBeUndefined();
    expect(probe.capabilities).toMatchObject({
      resume: "supported",
      interruption: "supported",
      toolActivity: "supported",
      approvals: "supported",
      userQuestions: "supported",
      fileChanges: "unsupported",
      sessionRollback: "supported",
    });
    // Where the Chat and Plan jail starts no process the launch refuses both,
    // and the report says so. Windows runs Chat and Plan unconfined outside Strict.
    expect(probe.capabilities.turnModes).toEqual(
      process.platform === "darwin" || process.platform === "linux" || process.platform === "win32"
        ? undefined
        : {
            chat: "unsupported",
            plan: "unsupported",
            work: "supported",
            code: "supported",
            unsupportedReason: "host-confinement",
          },
    );
  });

  it("reports OpenCode 2 turns available in Chat and Plan on Windows without a host-confinement restriction", async () => {
    const fixture = driverFixture({
      platform: "win32",
      healthVersion: "opencode v2.0.22",
      process: {
        start: () =>
          Effect.acquireRelease(
            Effect.succeed({
              authorization: "Basic redacted",
              pid: process.pid,
              version: "opencode v2.0.22",
              temporaryDirectory: launchScratchDirectory(),
              url: new URL("http://127.0.0.1:1/"),
            }),
            () => Effect.void,
          ),
      },
    });
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    expect(probe.readiness).toBe("ready");
    expect(probe.capabilities.turnModes).toBeUndefined();
  });

  it("starts OpenCode Chat on Windows outside Strict with a deny-everything permission ruleset and refuses Strict", async () => {
    const own = {
      rules: [
        { action: "read", resource: "*", effect: "allow" as const },
        { action: "bash", resource: "*", effect: "allow" as const },
      ],
      toolServers: true,
      webTools: true,
      blockedTools: ["octant_blocked"],
    };
    const winChat = sessionPermissionRules(
      "approval-gated",
      "chat",
      "octant-bridge",
      ["/tmp/extra"],
      true,
      own,
      { belowFullAccess: [], atFullAccess: [] },
      [],
      "win32",
    );
    expect(winChat).toEqual([
      { action: "*", resource: "*", effect: "deny" },
      { action: "question", resource: "*", effect: "allow" },
      { action: "octant-bridge_*", resource: "*", effect: "allow" },
      { action: "octant_blocked", resource: "*", effect: "deny" },
    ]);
    expect(
      agentPermissionRules("approval-gated", "chat", [], own.rules, undefined, "win32"),
    ).toEqual([{ action: "*", resource: "*", effect: "deny" }]);

    // macOS / Linux Chat rules remain unchanged.
    for (const posixPlatform of ["darwin", "linux"] as const) {
      expect(
        sessionPermissionRules(
          "approval-gated",
          "chat",
          undefined,
          [],
          false,
          undefined,
          undefined,
          [],
          posixPlatform,
        )[0],
      ).toEqual({ action: "*", resource: "*", effect: "ask" });
    }

    const fixture = driverFixture({
      platform: "win32",
      readOwnSetup: () => ({
        rules: own.rules,
        mcp: { docs: { type: "local", command: ["node", "docs.js"] } },
      }),
    });
    await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "chat" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({
              sessionId,
              modelId,
              executionPolicy: "approval-gated",
              strict: false,
              nativeSetup: {
                subagents: true,
                webTools: true,
                skills: true,
                toolServers: true,
                hooks: false,
                projectCode: false,
              },
            }),
          ),
        ),
      ),
    );
    expect(fixture.processInputs[0]).toMatchObject({
      mode: "chat",
      strict: false,
      permissions: [
        { action: "*", resource: "*", effect: "deny" },
        { action: "question", resource: "*", effect: "allow" },
      ],
    });
    expect(fixture.processInputs[0]?.ownSkills).toBeUndefined();
    expect(fixture.processInputs[0]?.ownToolServers).toBeUndefined();
    expect(fixture.processInputs[0]?.projectConfig).toBeUndefined();
    expect(fixture.createdPermissions[0]).toEqual([
      { action: "*", resource: "*", effect: "deny" },
      { action: "question", resource: "*", effect: "allow" },
    ]);

    // Under Strict on Windows, Chat refuses cleanly before spawning.
    const strictFixture = driverFixture({
      platform: "win32",
      process: makeOpenCodeProcessLive({
        platform: "win32",
        runtimeConfigResolver: async () => undefined,
      }),
    });
    const refused = await Effect.runPromise(
      Effect.flip(
        Effect.scoped(
          strictFixture.driver
            .acquire({ instanceId, projectRoot: "/tmp/project", mode: "chat" })
            .pipe(
              Effect.flatMap((connection) =>
                connection.start({
                  sessionId,
                  modelId,
                  executionPolicy: "approval-gated",
                  strict: true,
                }),
              ),
            ),
        ),
      ),
    );
    expect(refused).toMatchObject({
      category: "incompatible",
      message: WINDOWS_STRICT_FOLDERLESS_REFUSAL,
    });
  });

  it("offers app-managed tools in native Windows Chat outside Strict for a verified release with private config, and starts an unverified release without them", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-opencode-windows-tools-")));
    try {
      const writeBinary = (name: string, mode: string) => {
        const binaryPath = join(root, name);
        writeFileSync(
          binaryPath,
          `#!/bin/sh\nOCTANT_FAKE_OPENCODE_MODE=${mode} exec '${fakeCliPath}' "$@"\n`,
        );
        chmodSync(binaryPath, 0o755);
        return binaryPath;
      };
      const verifiedBinary = writeBinary("opencode-verified", "isolation-supported");
      const unverifiedBinary = writeBinary("opencode-unverified", "ready");
      const windowsProcessFor = (binaryPath: string): OpenCodeProcessPort => {
        const live = makeOpenCodeProcessLive({
          platform: "win32",
          runtimeConfigResolver: async () => undefined,
          startupTimeoutMs: 10_000,
          windowsCatalogUnconfined: () => true,
        });
        return { start: (input) => live.start({ ...input, binaryPath }) };
      };
      const tools = [{ name: "octant_browser", inputSchema: { type: "object" } }] as const;

      const verified = driverFixture({
        platform: "win32",
        sessionDirectory: root,
        process: windowsProcessFor(verifiedBinary),
      });
      const verifiedProbe = await Effect.runPromise(
        Effect.scoped(verified.driver.probe({ instanceId })),
      );
      expect(verifiedProbe.readiness).toBe("ready");
      expect(verifiedProbe.capabilities.appManagedTools).toBe("supported");

      await Effect.runPromise(
        Effect.scoped(
          verified.driver.acquire({ instanceId, projectRoot: root, mode: "chat" }).pipe(
            Effect.flatMap((connection) =>
              connection
                .start({
                  sessionId,
                  modelId,
                  executionPolicy: "approval-gated",
                  strict: false,
                  tools: [...tools],
                })
                .pipe(
                  Effect.flatMap(() =>
                    connection.send({
                      sessionId,
                      prompt: "Use the browser tool",
                      attachments: [],
                      tools: [...tools],
                    }),
                  ),
                ),
            ),
          ),
        ),
      );
      expect(verified.calls.some((call) => call.startsWith("mcp.add:"))).toBe(true);
      expect(verified.calls).toContain("session.promptAsync");
      // The readiness check created a session of its own first.
      expect(verified.createdPermissions.at(-1)).toEqual([
        { action: "*", resource: "*", effect: "deny" },
        { action: "question", resource: "*", effect: "allow" },
        {
          action: expect.stringMatching(/^octant-[0-9a-f]{16}_\*$/),
          resource: "*",
          effect: "allow",
        },
      ]);

      // An unverified release without OS confinement still cannot carry app
      // tools in Chat, so its session starts without them.
      const unverified = driverFixture({
        platform: "win32",
        sessionDirectory: root,
        process: windowsProcessFor(unverifiedBinary),
      });
      const unverifiedProbe = await Effect.runPromise(
        Effect.scoped(unverified.driver.probe({ instanceId })),
      );
      expect(unverifiedProbe.capabilities.appManagedTools).toBe("unsupported");

      unverified.calls.length = 0;
      await Effect.runPromise(
        Effect.scoped(
          unverified.driver.acquire({ instanceId, projectRoot: root, mode: "chat" }).pipe(
            Effect.flatMap((connection) =>
              connection.start({
                sessionId,
                modelId,
                executionPolicy: "approval-gated",
                strict: false,
                tools: [...tools],
              }),
            ),
          ),
        ),
      );
      expect(unverified.calls.some((call) => call.startsWith("mcp.add:"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("hands a Strict launch the names the person let through and keeps its switches closed, and an open launch its switches alone", async () => {
    const launched = async (strict: boolean) => {
      const fixture = driverFixture();
      await Effect.runPromise(
        Effect.scoped(
          fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
            Effect.flatMap((connection) =>
              connection.start({
                sessionId,
                modelId,
                executionPolicy: "approval-gated",
                strict,
                ownChannels: {
                  telemetry: true,
                  selfUpdate: true,
                  credentialPassThrough: ["GH_TOKEN"],
                },
              }),
            ),
          ),
        ),
      );
      return fixture.processInputs.at(-1)?.ownChannels;
    };
    // Strict closes both switches whatever the person chose, and its fixed
    // environment adds the names they let through.
    expect(await launched(true)).toEqual({
      telemetry: false,
      selfUpdate: false,
      credentialPassThrough: ["GH_TOKEN"],
    });
    // Outside Strict the launch already receives the person's environment.
    expect(await launched(false)).toEqual({ telemetry: true, selfUpdate: true });
  });

  it("reports an installed OpenCode 1 as incompatible, with the release required, and starts nothing for it", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-opencode-v1-")));
    try {
      const binaryPath = join(root, "opencode");
      writeFileSync(
        binaryPath,
        `#!/bin/sh\ncd '${root}'\nOCTANT_FAKE_OPENCODE_MODE=v1-ready exec '${fakeCliPath}' "$@"\n`,
      );
      chmodSync(binaryPath, 0o755);
      const live = makeOpenCodeProcessLive({
        confinement: { prepare: (input) => ({ command: input.executable, args: input.args }) },
        runtimeConfigResolver: async () => undefined,
        startupTimeoutMs: 10_000,
      });
      const fixture = driverFixture({
        process: { start: (input) => live.start({ ...input, binaryPath }) },
      });
      const failure = await Effect.runPromise(
        Effect.flip(Effect.scoped(fixture.driver.probe({ instanceId }))),
      );
      // The host turns this diagnostic into the provider card's sentence,
      // "Provider runtime 2.0.22 or later is required."
      expect(failure).toMatchObject({
        category: "incompatible",
        reason: "runtime-incompatible",
        message:
          "This OpenCode is too old for Octant. Upgrade to OpenCode 2 (2.0.22 or later), then check the provider again.",
        diagnostic: {
          stage: "version-check",
          kind: "version-mismatch",
          detectedVersion: "1.18.21",
          supportedVersion: "2.0.22",
        },
      });
      // No server process ran: the fixture records each one it starts.
      expect(existsSync(join(root, ".fake-opencode-pids"))).toBe(false);
      expect(fixture.calls.some((call) => call.startsWith("session."))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("lists a runtime without offering turns when its confined server cannot resolve a Git work tree", async () => {
    const fixture = launchDriver({ worktreeSessionCreate: "refused" });
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    expect(probe.readiness).toBe("incompatible");
    expect(probe.reason).toBe("runtime-incompatible");
    expect(probe.message).toContain("Git");
    expect(probe.models.length).toBeGreaterThan(0);
    const { usage, ...offered } = probe.capabilities;
    expect(Object.values(offered).every((support) => support === "unsupported")).toBe(true);
    // Usage stays unproven rather than unsupported: the instance may hold
    // turns from a runtime that reported usage, and a spend ceiling would
    // stop counting their unreported turns.
    expect(usage).toBe("unavailable");
    const marker = fixture.sessionRoots.find((root) => root.includes("octant-opencode-probe-"));
    expect(marker).toBeDefined();
    expect(existsSync(marker!)).toBe(false);
  });

  it("attests a 2.x runtime ready when session create succeeds at a Git marker the confined launch can read", async () => {
    const fixture = launchDriver();
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    expect(probe.readiness).toBe("ready");
    expect(probe.models.length).toBeGreaterThan(0);
    // The probe attested at a directory with a `.git` marker inside the
    // launch's scratch directory; the marker is cleaned up after the probe.
    const marker = fixture.sessionRoots.find((root) => root.includes("octant-opencode-probe-"));
    expect(marker?.startsWith(`${fixture.launchScratch}/`)).toBe(true);
    expect(existsSync(marker ?? "")).toBe(false);
  });

  it("deletes the session it created to attest a 2.x Git work tree", async () => {
    const fixture = launchDriver();
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    expect(probe.readiness).toBe("ready");
    expect(fixture.calls).toContain("session.delete:provider-session");
  });

  it("keeps a 2.x attestation when deleting its session fails, and deletes nothing it did not create", async () => {
    const leftBehind = launchDriver({ sessionDelete: "refused" });
    const ready = await Effect.runPromise(Effect.scoped(leftBehind.driver.probe({ instanceId })));
    expect(ready.readiness).toBe("ready");
    expect(leftBehind.calls).toContain("session.delete:provider-session");

    const refused = launchDriver({ worktreeSessionCreate: "refused" });
    const incompatible = await Effect.runPromise(
      Effect.scoped(refused.driver.probe({ instanceId })),
    );
    expect(incompatible.readiness).toBe("incompatible");
    expect(refused.calls.some((call) => call.startsWith("session.delete:"))).toBe(false);
  });

  it("lists a 2.x runtime without offering turns when its launch reports no readable scratch directory", async () => {
    const fixture = launchDriver({ launchScratch: "unreported" });
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    expect(probe.readiness).toBe("incompatible");
    expect(probe.reason).toBe("runtime-incompatible");
    expect(probe.models.length).toBeGreaterThan(0);
  });

  it("lists OpenCode 2's own commands on the probe", async () => {
    const commands = [{ name: "review", description: "review changes" }];
    const fixture = launchDriver({ commands });
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    expect(probe.readiness).toBe("ready");
    expect(probe.commands).toEqual(commands);
  });

  it("runs a chosen OpenCode 2 command through its command route in Code", async () => {
    const fixture = launchDriver({ commands: [{ name: "review" }] });
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    fixture.registry.setObservedState(probe);
    await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }).pipe(
              Effect.tap(() =>
                connection.send({
                  sessionId,
                  prompt: "/review main",
                  attachments: [],
                  tools: [],
                  context: [{ kind: "instructions", text: "Octant instructions" }],
                }),
              ),
              Effect.tap(() =>
                connection.send({
                  sessionId,
                  prompt: "/tmp is a path",
                  attachments: [],
                  tools: [],
                }),
              ),
            ),
          ),
        ),
      ),
    );
    expect(fixture.calls).toContain("session.command:review:main:context");
    // Text that only starts with a slash names no listed command.
    expect(fixture.calls.filter((call) => call === "session.promptAsync")).toHaveLength(1);
  });

  it("routes a command by its own Project's list, not by the list another Project's session left", async () => {
    const fixture = launchDriver({
      commands: (root) => (root === "/tmp/project" ? [{ name: "review" }] : [{ name: "deploy" }]),
    });
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    fixture.registry.setObservedState(probe);
    const sent = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  // Another Project's session started since and left its own list.
                  fixture.registry.setObservedCommands(instanceId, [{ name: "deploy" }]);
                }),
              ),
              Effect.flatMap(() =>
                Effect.all([
                  Effect.exit(
                    connection.send({
                      sessionId,
                      prompt: "/deploy now",
                      attachments: [],
                      tools: [],
                    }),
                  ),
                  Effect.exit(
                    connection.send({
                      sessionId,
                      prompt: "/review main",
                      attachments: [],
                      tools: [],
                    }),
                  ),
                ]),
              ),
            ),
          ),
        ),
      ),
    );
    // This Project lists no /deploy: it is neither run nor sent to the model as text.
    expect(String(sent[0])).toContain("not one of OpenCode's commands in this Project");
    expect(fixture.calls).not.toContain("session.command:deploy:now:");
    expect(fixture.calls).not.toContain("session.promptAsync");
    // Its own /review runs, though the list the other Project left lacks it.
    expect(Exit.isSuccess(sent[1])).toBe(true);
    expect(fixture.calls).toContain("session.command:review:main:");
  });

  it("refuses a Project-only command that disappeared from the live listing without falling through to prompt submission", async () => {
    let liveCommands: ReadonlyArray<{ readonly name: string; readonly description?: string }> = [
      { name: "project-ship", description: "Ship this Project" },
    ];
    const fixture = launchDriver({
      commands: (root) => (root === "/tmp/project" ? liveCommands : []),
    });
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    fixture.registry.setObservedState(probe);
    const outcome = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  // The Project-only command disappears before the person sends it.
                  liveCommands = [];
                }),
              ),
              Effect.flatMap(() =>
                Effect.exit(
                  connection.send({
                    sessionId,
                    prompt: "/project-ship prod",
                    attachments: [],
                    tools: [],
                  }),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    expect(String(outcome)).toContain("not one of OpenCode's commands in this Project");
    expect(fixture.calls).not.toContain("session.command:project-ship:prod:");
    expect(fixture.calls).not.toContain("session.promptAsync");
  });

  it("still refuses a removed Project-only command after a new session starts or resumes with an empty command list", async () => {
    const trustedSetup = {
      subagents: true,
      webTools: true,
      skills: true,
      toolServers: true,
      hooks: true,
      projectCode: true,
    } as const;
    let liveCommands: ReadonlyArray<{ readonly name: string; readonly description?: string }> = [
      { name: "project-ship", description: "Ship this Project" },
    ];
    const fixture = launchDriver({
      commands: (root) => (root === "/tmp/project" ? liveCommands : []),
    });
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    fixture.registry.setObservedState(probe);

    // First session advertises `/project-ship` for this Project.
    const started = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({
              sessionId,
              modelId,
              executionPolicy: "approval-gated",
              nativeSetup: trustedSetup,
            }),
          ),
        ),
      ),
    );
    expect(fixture.registry.observedProjectCommands(instanceId, "/tmp/project")).toEqual([
      { name: "project-ship", description: "Ship this Project" },
    ]);

    // The Project-only command disappears before the next session starts or resumes.
    liveCommands = [];

    // Starting a new session refreshes the Project command cache to `[]`, yet
    // `/project-ship` is still refused rather than sent as ordinary text.
    const secondSessionId = decodeProviderSessionId("90000000-0000-4000-8000-000000000102");
    const afterRestart = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            connection
              .start({
                sessionId: secondSessionId,
                modelId,
                executionPolicy: "approval-gated",
                nativeSetup: trustedSetup,
              })
              .pipe(
                Effect.flatMap(() =>
                  Effect.exit(
                    connection.send({
                      sessionId: secondSessionId,
                      prompt: "/project-ship prod",
                      attachments: [],
                      tools: [],
                    }),
                  ),
                ),
              ),
          ),
        ),
      ),
    );
    expect(fixture.registry.observedProjectCommands(instanceId, "/tmp/project")).toEqual([]);
    expect(String(afterRestart)).toContain("not one of OpenCode's commands in this Project");

    // Resuming the original session also refreshes commands to `[]` and still refuses `/project-ship`.
    const resumeCursor = started.resumeCursor;
    if (resumeCursor === undefined)
      throw new Error("Expected OpenCode start to return a resumeCursor");
    const afterResume = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            connection
              .resume({
                sessionId,
                modelId,
                resumeCursor,
                executionPolicy: "approval-gated",
                nativeSetup: trustedSetup,
              })
              .pipe(
                Effect.flatMap(() =>
                  Effect.exit(
                    connection.send({
                      sessionId,
                      prompt: "/project-ship staging",
                      attachments: [],
                      tools: [],
                    }),
                  ),
                ),
              ),
          ),
        ),
      ),
    );
    expect(String(afterResume)).toContain("not one of OpenCode's commands in this Project");
    expect(fixture.calls).not.toContain("session.command:project-ship:prod:");
    expect(fixture.calls).not.toContain("session.command:project-ship:staging:");
    expect(fixture.calls).not.toContain("session.promptAsync");
  });

  it("refuses a command first discovered during a turn once it is later removed", async () => {
    let liveCommands: ReadonlyArray<{ readonly name: string; readonly description?: string }> = [];
    const fixture = launchDriver({
      commands: (root) => (root === "/tmp/project" ? liveCommands : []),
    });
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    fixture.registry.setObservedState(probe);

    const outcomes = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  // Command added only after startup.
                  liveCommands = [{ name: "late-ship", description: "Added mid-session" }];
                }),
              ),
              Effect.flatMap(() =>
                Effect.exit(
                  connection.send({
                    sessionId,
                    prompt: "/late-ship first",
                    attachments: [],
                    tools: [],
                  }),
                ),
              ),
              Effect.flatMap((firstTurn) =>
                Effect.sync(() => {
                  // Command removed before the next turn.
                  liveCommands = [];
                }).pipe(
                  Effect.flatMap(() =>
                    Effect.exit(
                      connection.send({
                        sessionId,
                        prompt: "/late-ship second",
                        attachments: [],
                        tools: [],
                      }),
                    ),
                  ),
                  Effect.map((secondTurn) => ({ firstTurn, secondTurn })),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    expect(Exit.isSuccess(outcomes.firstTurn)).toBe(true);
    expect(fixture.calls).toContain("session.command:late-ship:first:");
    expect(String(outcomes.secondTurn)).toContain("not one of OpenCode's commands in this Project");
    expect(fixture.calls).not.toContain("session.command:late-ship:second:");
    expect(fixture.calls).not.toContain("session.promptAsync");
  });

  it("never resumes a session holding a turn's context that its failed command left queued", async () => {
    const fixture = launchDriver({
      commands: [{ name: "review" }],
      commandFailure: "context-queued",
    });
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    fixture.registry.setObservedState(probe);
    const first = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }).pipe(
              Effect.flatMap((handle) =>
                Effect.exit(
                  connection.send({
                    sessionId,
                    prompt: "/review main",
                    attachments: [],
                    tools: [],
                    context: [{ kind: "instructions", text: "Octant instructions" }],
                  }),
                ).pipe(Effect.map((exit) => ({ exit, handle }))),
              ),
            ),
          ),
        ),
      ),
    );
    expect(Exit.isFailure(first.exit)).toBe(true);
    expect(String(first.exit)).toContain("stale-resume");
    const resumeCursor = first.handle.resumeCursor;
    expect(resumeCursor).toBeDefined();
    const resumed = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.exit(
              connection.resume({
                sessionId,
                resumeCursor: resumeCursor!,
                executionPolicy: "approval-gated",
              }),
            ),
          ),
        ),
      ),
    );
    expect(String(resumed)).toContain("did not run its command");
  });

  it("runs a listed OpenCode command in Plan through its command route, under the session's Plan rules", async () => {
    const fixture = launchDriver({ commands: [{ name: "review" }] });
    const probe = await Effect.runPromise(Effect.scoped(fixture.driver.probe({ instanceId })));
    fixture.registry.setObservedState(probe);
    const result = await Effect.runPromise(
      Effect.scoped(
        fixture.driver
          .acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" })
          .pipe(
            Effect.flatMap((connection) =>
              connection
                .start({ sessionId, modelId, executionPolicy: "plan" })
                .pipe(
                  Effect.flatMap(() =>
                    Effect.exit(
                      connection.send({ sessionId, prompt: "/review", attachments: [], tools: [] }),
                    ),
                  ),
                ),
            ),
          ),
      ),
    );
    expect(Exit.isSuccess(result)).toBe(true);
    expect(fixture.calls).toContain("session.command:review::");
    expect(fixture.calls).not.toContain("session.promptAsync");
  });

  it("offers a 2.x turn in every mode once the jail serves a Git work tree", async () => {
    for (const [mode, policy] of [
      ["chat", "approval-gated"],
      ["work", "plan"],
      ["work", "approval-gated"],
      ["code", "approval-gated"],
    ] as const) {
      const fixture = launchDriver();
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* fixture.driver.acquire({
              instanceId,
              projectRoot: "/tmp/project",
              mode,
            });
            yield* connection.start({ sessionId, modelId, executionPolicy: policy });
          }),
        ),
      );
      expect(fixture.calls).toContain("session.create:ask");
    }
  });

  it("registers the managed-tool bridge for a 2.x Chat start that includes tools", async () => {
    const fixture = launchDriver();
    await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "chat" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({
              sessionId,
              modelId,
              executionPolicy: "approval-gated",
              tools: [{ name: "octant_browser", inputSchema: { type: "object" } }],
            }),
          ),
        ),
      ),
    );
    expect(fixture.calls).toContain("session.create:ask");
    expect(fixture.calls.some((call) => call.startsWith("mcp.add:"))).toBe(true);
  });

  it("starts a 2.x folderless turn twice without poisoning the connection", async () => {
    const fixture = launchDriver();
    const outcome = await Effect.runPromise(
      Effect.scoped(
        fixture.driver
          .acquire({ instanceId, projectRoot: "/tmp/project", mode: "chat" })
          .pipe(
            Effect.flatMap((connection) =>
              connection
                .start({ sessionId, modelId, executionPolicy: "approval-gated" })
                .pipe(
                  Effect.andThen(
                    connection
                      .start({ sessionId, modelId, executionPolicy: "approval-gated" })
                      .pipe(Effect.exit),
                  ),
                ),
            ),
          ),
      ),
    );
    // The second start on the same session is refused as a protocol error,
    // not a stale-exit or aborted-stream failure masquerading as one.
    expect(outcome._tag).toBe("Failure");
    expect(String(outcome)).toContain("already active");
    expect(fixture.calls.filter((call) => call === "session.create:ask")).toHaveLength(1);
  });

  it("reads 2.0.22's permission.asked and permission.replied events as 2.x permission events", () => {
    expect(
      adaptOpenCodeEvent({
        type: "permission.asked",
        data: { id: "per_1", sessionID: "ses_1", action: "edit", resources: ["a.ts"] },
      }),
    ).toEqual({
      type: "permission.v2.asked",
      properties: { id: "per_1", sessionID: "ses_1", action: "edit", resources: ["a.ts"] },
    });
    expect(
      adaptOpenCodeEvent({
        type: "permission.replied",
        data: { sessionID: "ses_1", requestID: "per_1", reply: "reject" },
      }),
    ).toMatchObject({ type: "permission.v2.replied" });
  });

  it("reads 2.0.22's finished compaction as the 2.x compaction end, so the session's reports say it compacted", () => {
    expect(
      adaptOpenCodeEvent({
        type: "session.compaction.ended",
        data: { sessionID: "ses_1", reason: "auto" },
      }),
    ).toEqual({
      type: "session.next.compaction.ended",
      properties: { sessionID: "ses_1", reason: "auto" },
    });
  });

  it("adapts a 2.x event from data when properties is empty", () => {
    expect(
      adaptOpenCodeEvent({
        type: "session.idle",
        properties: {},
        data: { sessionID: "provider-session" },
      }),
    ).toEqual({
      type: "session.idle",
      properties: { sessionID: "provider-session" },
    });
  });

  it("keeps a 2.x approved edit when OpenCode settles it and reports the change before the reply returns", async () => {
    const fixture = launchDriver({
      events: [
        {
          type: "permission.v2.asked",
          properties: {
            id: "perm-edit",
            sessionID: "provider-session",
            action: "edit",
            resources: ["/tmp/project/a.ts"],
          },
        } as unknown as Event,
      ],
      eventsOnReply: [
        {
          type: "permission.v2.replied",
          properties: { sessionID: "provider-session", requestID: "perm-edit", reply: "once" },
        } as unknown as Event,
        {
          type: "file.edited",
          properties: { sessionID: "provider-session", file: "/tmp/project/a.ts" },
        } as unknown as Event,
        { type: "session.idle", properties: { sessionID: "provider-session" } } as unknown as Event,
      ],
    });
    const output = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const stream = yield* connection.subscribe;
              const collector = yield* Effect.forkChild(
                Stream.runCollect(
                  stream.pipe(
                    Stream.takeUntil((event) =>
                      ["completed", "failed", "interrupted"].includes(event.kind),
                    ),
                  ),
                ),
              );
              yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
              yield* Effect.sleep("20 millis");
              yield* connection.answerApproval({
                sessionId,
                requestId: "perm-edit",
                approved: true,
              });
              return yield* Fiber.join(collector);
            }),
          ),
        ),
      ),
    );
    const events = Array.from(output);
    expect(events.some((event) => event.kind === "file-change")).toBe(true);
    expect(events.some((event) => event.kind === "failed")).toBe(false);
  });

  it("fails a 2.x turn when a file the approved edit did not name changes, even while grants remain", async () => {
    const fixture = launchDriver({
      events: [
        {
          type: "permission.v2.asked",
          properties: {
            id: "perm-edit",
            sessionID: "provider-session",
            action: "edit",
            resources: ["/tmp/project/a.ts", "b.ts"],
          },
        } as unknown as Event,
      ],
      eventsOnReply: [
        {
          type: "permission.v2.replied",
          properties: { sessionID: "provider-session", requestID: "perm-edit", reply: "once" },
        } as unknown as Event,
        {
          type: "file.edited",
          properties: { sessionID: "provider-session", file: "/tmp/project/a.ts" },
        } as unknown as Event,
        {
          type: "file.edited",
          properties: { sessionID: "provider-session", file: "/tmp/project/c.ts" },
        } as unknown as Event,
        {
          type: "file.edited",
          properties: { sessionID: "provider-session", file: "/tmp/project/b.ts" },
        } as unknown as Event,
        { type: "session.idle", properties: { sessionID: "provider-session" } } as unknown as Event,
      ],
    });
    const output = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const stream = yield* connection.subscribe;
              const collector = yield* Effect.forkChild(
                Stream.runCollect(
                  stream.pipe(
                    Stream.takeUntil((event) =>
                      ["completed", "failed", "interrupted"].includes(event.kind),
                    ),
                  ),
                ),
              );
              yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
              yield* Effect.sleep("20 millis");
              yield* connection.answerApproval({
                sessionId,
                requestId: "perm-edit",
                approved: true,
              });
              return yield* Fiber.join(collector);
            }),
          ),
        ),
      ),
    );
    const events = Array.from(output);
    expect(events.flatMap((event) => (event.kind === "file-change" ? [event.path] : []))).toEqual([
      "/tmp/project/a.ts",
    ]);
    expect(events.at(-1)).toMatchObject({
      kind: "failed",
      failure: { category: "unsupported" },
    });
  });

  it("keeps a 2.x approved edit when the user rejects another edit before it is reported", async () => {
    const fixture = launchDriver({
      events: [
        {
          type: "permission.v2.asked",
          properties: {
            id: "perm-a",
            sessionID: "provider-session",
            action: "edit",
            resources: ["/tmp/project/a.ts"],
          },
        } as unknown as Event,
        {
          type: "permission.v2.asked",
          properties: {
            id: "perm-b",
            sessionID: "provider-session",
            action: "edit",
            resources: ["/tmp/project/b.ts"],
          },
        } as unknown as Event,
      ],
      eventsOnReply: (requestId) =>
        requestId === "perm-b"
          ? [
              {
                type: "permission.v2.replied",
                properties: { sessionID: "provider-session", requestID: "perm-b", reply: "reject" },
              } as unknown as Event,
              {
                type: "file.edited",
                properties: { sessionID: "provider-session", file: "/tmp/project/a.ts" },
              } as unknown as Event,
              {
                type: "session.idle",
                properties: { sessionID: "provider-session" },
              } as unknown as Event,
            ]
          : [],
    });
    const output = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const stream = yield* connection.subscribe;
              const collector = yield* Effect.forkChild(
                Stream.runCollect(
                  stream.pipe(
                    Stream.takeUntil((event) =>
                      ["completed", "failed", "interrupted"].includes(event.kind),
                    ),
                  ),
                ),
              );
              yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
              yield* Effect.sleep("20 millis");
              yield* connection.answerApproval({ sessionId, requestId: "perm-a", approved: true });
              yield* connection.answerApproval({ sessionId, requestId: "perm-b", approved: false });
              return yield* Fiber.join(collector);
            }),
          ),
        ),
      ),
    );
    const events = Array.from(output);
    expect(events.some((event) => event.kind === "file-change")).toBe(true);
    expect(events.some((event) => event.kind === "failed")).toBe(false);
  });

  it("answers a 2.x approval once even when approvals are remembered for the project", async () => {
    const fixture = launchDriver({
      permissionPersistence: "project-default",
      events: [
        {
          type: "permission.v2.asked",
          properties: {
            id: "perm-1",
            sessionID: "provider-session",
            action: "edit",
            resources: ["/tmp/project/a.ts"],
          },
        } as unknown as Event,
      ],
    });
    await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }).pipe(
              Effect.tap(() =>
                connection.send({ sessionId, prompt: "edit", attachments: [], tools: [] }),
              ),
              Effect.tap(() =>
                connection.answerApproval({ sessionId, requestId: "perm-1", approved: true }),
              ),
            ),
          ),
        ),
      ),
    );
    // `always` would save a grant in OpenCode's shared data directory,
    // outside Octant's revocation.
    expect(fixture.calls).toContain("permission.reply:once");
    expect(fixture.calls).not.toContain("permission.reply:always");
  });

  it("maps a 2.x permission.v2.asked event to an approval request and replies through the v2 route", async () => {
    const fixture = launchDriver({
      events: [
        {
          type: "permission.v2.asked",
          properties: {
            id: "perm-1",
            sessionID: "provider-session",
            action: "edit",
            resources: ["*"],
          },
        } as unknown as Event,
      ],
    });
    await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }).pipe(
              Effect.tap(() =>
                connection.send({ sessionId, prompt: "edit", attachments: [], tools: [] }),
              ),
              Effect.tap(() =>
                connection.answerApproval({ sessionId, requestId: "perm-1", approved: true }),
              ),
            ),
          ),
        ),
      ),
    );
    expect(fixture.calls).toContain("permission.reply:once");
  });

  it("answers a remembered 2.x approval always only once the person let OpenCode run as itself, and says where the grant goes", async () => {
    const answer = async (nativeSetup: boolean) => {
      const fixture = launchDriver({
        permissionPersistence: "project-default",
        events: [
          {
            type: "permission.v2.asked",
            properties: {
              id: "perm-1",
              sessionID: "provider-session",
              action: "edit",
              resources: ["*"],
            },
          } as unknown as Event,
        ],
      });
      const approvals: string[] = [];
      await Effect.runPromise(
        Effect.scoped(
          fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
            Effect.flatMap((connection) =>
              Effect.gen(function* () {
                const stream = yield* connection.subscribe;
                yield* Effect.forkChild(
                  Stream.runForEach(stream, (event) =>
                    Effect.sync(() => {
                      if (event.kind === "approval-request") approvals.push(event.description);
                    }),
                  ),
                );
                yield* connection.start({
                  sessionId,
                  modelId,
                  executionPolicy: "approval-gated",
                  ...(nativeSetup
                    ? {
                        nativeSetup: {
                          subagents: true,
                          webTools: true,
                          skills: true,
                          toolServers: true,
                          hooks: true,
                          projectCode: false,
                        },
                      }
                    : {}),
                });
                yield* connection.send({ sessionId, prompt: "edit", attachments: [], tools: [] });
                yield* Effect.sleep("20 millis");
                yield* connection.answerApproval({
                  sessionId,
                  requestId: "perm-1",
                  approved: true,
                });
              }),
            ),
          ),
        ),
      );
      return { calls: fixture.calls, approvals };
    };
    const own = await answer(true);
    expect(own.calls).toContain("permission.reply:always");
    expect(own.approvals.at(-1)).toContain("OpenCode's own settings");
    const locked = await answer(false);
    expect(locked.calls).toContain("permission.reply:once");
    expect(locked.approvals.at(-1)).not.toContain("OpenCode's own settings");
  });

  it.each([false, true])(
    "admits the edits OpenCode makes later on a grant it remembers from an always answer, and the requests it settles by itself (full ledger: %s)",
    async (fullLedger) => {
      const asked = (id: string, files: ReadonlyArray<string>) =>
        ({
          type: "permission.v2.asked",
          properties: { id, sessionID: "provider-session", action: "edit", resources: [...files] },
        }) as unknown as Event;
      const edited = (file: string) =>
        ({
          type: "file.edited",
          properties: { sessionID: "provider-session", file },
        }) as unknown as Event;
      const fixture = launchDriver({
        permissionPersistence: "project-default",
        events: [
          asked(
            "perm-a",
            fullLedger
              ? [
                  "/tmp/project/a.ts",
                  ...Array.from({ length: 1023 }, (_, index) => `/tmp/project/f${index}.ts`),
                ]
              : ["/tmp/project/a.ts"],
          ),
          asked("perm-b", ["/tmp/project/b.ts"]),
        ],
        eventsOnReply: [
          {
            type: "permission.v2.replied",
            properties: { sessionID: "provider-session", requestID: "perm-a", reply: "always" },
          } as unknown as Event,
          // OpenCode settles the other pending request by the remembered grant.
          {
            type: "permission.v2.replied",
            properties: { sessionID: "provider-session", requestID: "perm-b", reply: "always" },
          } as unknown as Event,
          edited("/tmp/project/a.ts"),
          // A later edit of the same file asks nothing: OpenCode applies its grant.
          edited("/tmp/project/a.ts"),
          edited("/tmp/project/b.ts"),
          // A full ledger leaves the settled b.ts grant one-use only: its
          // first change spends it, so a second has nothing left to admit it.
          ...(fullLedger ? [edited("/tmp/project/b.ts")] : []),
          {
            type: "session.idle",
            properties: { sessionID: "provider-session" },
          } as unknown as Event,
        ],
      });
      const output = await Effect.runPromise(
        Effect.scoped(
          fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
            Effect.flatMap((connection) =>
              Effect.gen(function* () {
                const stream = yield* connection.subscribe;
                const collector = yield* Effect.forkChild(
                  Stream.runCollect(
                    stream.pipe(
                      Stream.takeUntil((event) =>
                        ["completed", "failed", "interrupted"].includes(event.kind),
                      ),
                    ),
                  ),
                );
                yield* connection.start({
                  sessionId,
                  modelId,
                  executionPolicy: "approval-gated",
                  nativeSetup: {
                    subagents: false,
                    webTools: true,
                    skills: true,
                    toolServers: true,
                    hooks: true,
                    projectCode: false,
                  },
                });
                yield* Effect.sleep("20 millis");
                yield* connection.answerApproval({
                  sessionId,
                  requestId: "perm-a",
                  approved: true,
                });
                return yield* Fiber.join(collector);
              }),
            ),
          ),
        ),
      );
      const events = Array.from(output);
      expect(fixture.calls).toContain("permission.reply:always");
      expect(events.filter((event) => event.kind === "file-change")).toHaveLength(3);
      // Only under a full ledger does the second b.ts report find its
      // one-use grant spent and fail the turn.
      expect(events.some((event) => event.kind === "failed")).toBe(fullLedger);
    },
  );

  it("does not admit an always-remembered edit on a fresh connection of the same Project", async () => {
    const asked = (id: string, file: string) =>
      ({
        type: "permission.v2.asked",
        properties: { id, sessionID: "provider-session", action: "edit", resources: [file] },
      }) as unknown as Event;
    const fixture = launchDriver({
      permissionPersistence: "project-default",
      events: [asked("perm-1", "/tmp/project/a.ts"), asked("perm-2", "/tmp/project/b.ts")],
      eventsOnReply: (requestId) =>
        requestId === "perm-2"
          ? [
              {
                type: "file.edited",
                properties: { sessionID: "provider-session", file: "/tmp/project/b.ts" },
              } as unknown as Event,
              // The first connection answered `always` for this file; on this
              // connection's process generation nothing remembers it.
              {
                type: "file.edited",
                properties: { sessionID: "provider-session", file: "/tmp/project/a.ts" },
              } as unknown as Event,
              {
                type: "session.idle",
                properties: { sessionID: "provider-session" },
              } as unknown as Event,
            ]
          : [],
    });
    const resumeCursor = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const handle = yield* connection.start({
                sessionId,
                modelId,
                executionPolicy: "approval-gated",
                nativeSetup: {
                  subagents: false,
                  webTools: true,
                  skills: true,
                  toolServers: true,
                  hooks: true,
                  projectCode: false,
                },
              });
              yield* Effect.sleep("20 millis");
              yield* connection.answerApproval({
                sessionId,
                requestId: "perm-1",
                approved: true,
              });
              return handle.resumeCursor;
            }),
          ),
        ),
      ),
    );
    expect(fixture.calls).toContain("permission.reply:always");

    const output = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const stream = yield* connection.subscribe;
              const collector = yield* Effect.forkChild(
                Stream.runCollect(
                  stream.pipe(
                    Stream.takeUntil((event) =>
                      ["completed", "failed", "interrupted"].includes(event.kind),
                    ),
                  ),
                ),
              );
              yield* connection.resume({
                sessionId,
                resumeCursor: resumeCursor!,
                executionPolicy: "approval-gated",
              });
              yield* Effect.sleep("20 millis");
              yield* connection.answerApproval({
                sessionId,
                requestId: "perm-2",
                approved: true,
                scope: "once",
              });
              return yield* Fiber.join(collector);
            }),
          ),
        ),
      ),
    );
    const events = Array.from(output);
    expect(fixture.calls).toContain("permission.reply:once");
    // b.ts is admitted by this connection's own one-use answer; a.ts fails
    // because the remembered grant stayed with the first generation.
    expect(events.filter((event) => event.kind === "file-change")).toEqual([
      expect.objectContaining({ path: "/tmp/project/b.ts" }),
    ]);
    const failed = events.find((event) => event.kind === "failed");
    expect(failed && "failure" in failed ? failed.failure.message : "").toContain(
      "no approval or setting allowed",
    );
  });

  it("answers once an always approval whose files the process's ledger cannot hold", async () => {
    const asked = (id: string, files: ReadonlyArray<string>) =>
      ({
        type: "permission.v2.asked",
        properties: { id, sessionID: "provider-session", action: "edit", resources: files },
      }) as unknown as Event;
    const fixture = launchDriver({
      permissionPersistence: "project-default",
      events: [
        asked(
          "perm-fill",
          Array.from({ length: 1024 }, (_, index) => `/tmp/project/f${index}.ts`),
        ),
        asked("perm-one", ["/tmp/project/extra.ts"]),
      ],
    });
    await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              yield* connection.start({
                sessionId,
                modelId,
                executionPolicy: "approval-gated",
                nativeSetup: {
                  subagents: false,
                  webTools: true,
                  skills: true,
                  toolServers: true,
                  hooks: true,
                  projectCode: false,
                },
              });
              yield* Effect.sleep("20 millis");
              yield* connection.answerApproval({
                sessionId,
                requestId: "perm-fill",
                approved: true,
              });
              yield* connection.answerApproval({
                sessionId,
                requestId: "perm-one",
                approved: true,
              });
            }),
          ),
        ),
      ),
    );
    // The first batch fills the ledger, so the second's whole grant is refused
    // rather than half-remembered: the answer degrades to a one-use grant.
    expect(fixture.calls.filter((call) => call.startsWith("permission.reply:"))).toEqual([
      "permission.reply:always",
      "permission.reply:once",
    ]);
  });

  it("does not reply to an approval-gated 2.x write until the user approves it", async () => {
    const fixture = launchDriver({
      events: [
        {
          type: "permission.v2.asked",
          properties: {
            id: "perm-held",
            sessionID: "provider-session",
            action: "edit",
            resources: ["*"],
          },
        } as unknown as Event,
      ],
    });
    await Effect.runPromise(
      Effect.scoped(
        fixture.driver
          .acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" })
          .pipe(
            Effect.flatMap((connection) =>
              connection
                .start({ sessionId, modelId, executionPolicy: "approval-gated" })
                .pipe(
                  Effect.tap(() =>
                    connection.send({ sessionId, prompt: "edit", attachments: [], tools: [] }),
                  ),
                ),
            ),
          ),
      ),
    );
    expect(fixture.calls.some((call) => call.startsWith("permission.reply:"))).toBe(false);
  });

  it("rejects a 2.x request the posture denies without asking the user", async () => {
    const fixture = launchDriver({
      events: [
        {
          type: "permission.v2.asked",
          properties: {
            id: "perm-skill",
            sessionID: "provider-session",
            action: "skill",
            resources: ["review"],
          },
        } as unknown as Event,
        {
          type: "session.idle",
          properties: { sessionID: "provider-session" },
        } as unknown as Event,
      ],
    });
    const output = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const stream = yield* connection.subscribe;
              const collector = yield* Effect.forkChild(
                Stream.runCollect(
                  stream.pipe(Stream.takeUntil((event) => event.kind === "completed")),
                ),
              );
              yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
              return yield* Fiber.join(collector);
            }),
          ),
        ),
      ),
    );
    expect(fixture.calls).toContain("permission.reply:reject");
    expect(Array.from(output).some((event) => event.kind === "approval-request")).toBe(false);
  });

  it("offers a 2.x checkout turn under Plan, whose jail serves Git through the stand-in", async () => {
    const fixture = launchDriver();
    await Effect.runPromise(
      Effect.scoped(
        fixture.driver
          .acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" })
          .pipe(
            Effect.flatMap((connection) =>
              connection.start({ sessionId, modelId, executionPolicy: "plan" }),
            ),
          ),
      ),
    );
    expect(fixture.calls).toContain("session.create:ask");
  });

  it("forgets a 2.x approval that OpenCode settled when it rejected another request", async () => {
    const fixture = launchDriver({
      events: [
        {
          type: "permission.v2.asked",
          properties: {
            id: "perm-edit",
            sessionID: "provider-session",
            action: "edit",
            resources: ["/tmp/project/a.ts"],
          },
        } as unknown as Event,
        {
          type: "permission.v2.replied",
          properties: { sessionID: "provider-session", requestID: "perm-edit", reply: "reject" },
        } as unknown as Event,
      ],
    });
    const answer = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const stream = yield* connection.subscribe;
              const collector = yield* Effect.forkChild(
                Stream.runCollect(
                  stream.pipe(Stream.takeUntil((event) => event.kind === "approval-request")),
                ),
              );
              yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
              yield* Fiber.join(collector);
              yield* Effect.sleep("20 millis");
              return yield* Effect.exit(
                connection.answerApproval({ sessionId, requestId: "perm-edit", approved: true }),
              );
            }),
          ),
        ),
      ),
    );
    expect(String(answer)).toContain("not pending");
    expect(fixture.calls.some((call) => call.startsWith("permission.reply:"))).toBe(false);
  });

  it("allows a 2.x edit under auto-accept without asking, and reports the file change", async () => {
    const fixture = launchDriver({
      events: [
        {
          type: "permission.v2.asked",
          properties: {
            id: "perm-auto",
            sessionID: "provider-session",
            action: "edit",
            resources: ["*"],
          },
        } as unknown as Event,
        {
          type: "file.edited",
          properties: { sessionID: "provider-session", file: "/tmp/project/src/index.ts" },
        } as unknown as Event,
        {
          type: "session.idle",
          properties: { sessionID: "provider-session" },
        } as unknown as Event,
      ],
    });
    const output = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const stream = yield* connection.subscribe;
              const collector = yield* Effect.forkChild(
                Stream.runCollect(
                  stream.pipe(
                    Stream.takeUntil((event) =>
                      ["completed", "failed", "interrupted"].includes(event.kind),
                    ),
                  ),
                ),
              );
              yield* connection.start({
                sessionId,
                modelId,
                executionPolicy: "auto-accept-edits",
              });
              return yield* Fiber.join(collector);
            }),
          ),
        ),
      ),
    );
    const events = Array.from(output);
    expect(fixture.calls).toContain("permission.reply:once");
    expect(events.some((event) => event.kind === "approval-request")).toBe(false);
    expect(events.some((event) => event.kind === "file-change")).toBe(true);
    expect(events.some((event) => event.kind === "failed")).toBe(false);
  });

  it("puts a 2.x permission request that names no action to the person as an approval", async () => {
    const fixture = launchDriver({
      events: [
        {
          type: "permission.v2.asked",
          properties: { id: "perm-bare", sessionID: "provider-session" },
        } as unknown as Event,
        idleEvent("provider-session"),
      ],
    });
    const events = await runTurn(fixture, { executionPolicy: "full-access" });
    // Full access allows every named action; an unnamed one is still asked.
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: "approval-request",
        requestId: "perm-bare",
        action: "unknown",
      }),
    );
    expect(events.some((event) => event.kind === "failed")).toBe(false);
    expect(events.at(-1)).toMatchObject({ kind: "completed" });
    expect(fixture.calls.some((call) => call.startsWith("permission.reply:"))).toBe(false);
  });

  it("asks a 2.x question form through the questionnaire and answers OpenCode at the form", async () => {
    // The shape 2.0.22's question tool publishes: the session sits inside the
    // form, and each question is a field keyed by its position.
    const fixture = launchDriver({
      events: [
        {
          type: "form.created",
          properties: {
            form: {
              id: "frm_1",
              sessionID: "provider-session",
              title: "Questions",
              metadata: { kind: "question", tool: { messageID: "msg_1", id: "call_1" } },
              fields: [
                {
                  key: "q0",
                  title: "Continue",
                  description: "Continue with the migration?",
                  type: "string",
                  options: [
                    { value: "Yes", label: "Yes", description: "Run it now" },
                    { value: "No", label: "No", description: "Stop here" },
                  ],
                  custom: true,
                },
              ],
            },
          },
        } as unknown as Event,
      ],
    });
    const { events, answer } = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const stream = yield* connection.subscribe;
              const collector = yield* Effect.forkChild(
                Stream.runCollect(
                  stream.pipe(
                    Stream.takeUntil((event) =>
                      ["user-input-request", "completed", "failed"].includes(event.kind),
                    ),
                  ),
                ),
              );
              yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
              const events = Array.from(yield* Fiber.join(collector));
              const question = events.find((event) => event.kind === "user-input-request");
              if (question?.kind !== "user-input-request") return { events, answer: undefined };
              const answer = yield* Effect.exit(
                connection.answerUserInput({
                  sessionId,
                  requestId: question.requestId,
                  answer: "Yes",
                }),
              );
              return { events, answer };
            }),
          ),
        ),
      ),
    );
    expect(events.some((event) => event.kind === "failed")).toBe(false);
    expect(events.find((event) => event.kind === "user-input-request")).toMatchObject({
      prompt: "Continue with the migration?",
      questionnaire: {
        questions: [
          {
            header: "Continue",
            options: [
              { id: "o0", label: "Yes", description: "Run it now" },
              { id: "o1", label: "No", description: "Stop here" },
            ],
          },
        ],
      },
    });
    expect(answer?._tag).toBe("Success");
    expect(fixture.calls).toContain("question.reply:Yes");
  });

  it("asks a 2.x question form with several fields as one questionnaire and answers every field in one reply", async () => {
    const fixture = launchDriver({
      events: [
        {
          type: "form.created",
          properties: {
            form: {
              id: "frm_set",
              sessionID: "provider-session",
              title: "Questions",
              metadata: { kind: "question" },
              fields: [
                {
                  key: "q0",
                  title: "Migration",
                  description: "Continue with the migration?",
                  type: "string",
                  options: [
                    { value: "Yes (Recommended)", label: "Yes (Recommended)" },
                    { value: "No", label: "No" },
                  ],
                  custom: true,
                },
                {
                  key: "q1",
                  title: "Checks",
                  description: "Which checks should run?",
                  type: "multiselect",
                  options: [
                    { value: "Unit", label: "Unit", description: "Fast" },
                    { value: "Visual", label: "Visual" },
                    { value: "Smoke", label: "Smoke" },
                  ],
                  custom: false,
                },
              ],
            },
          },
        } as unknown as Event,
      ],
    });
    const { events, answer } = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const stream = yield* connection.subscribe;
              const collector = yield* Effect.forkChild(
                Stream.runCollect(
                  stream.pipe(
                    Stream.takeUntil((event) =>
                      ["user-input-request", "completed", "failed"].includes(event.kind),
                    ),
                  ),
                ),
              );
              yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
              const events = Array.from(yield* Fiber.join(collector));
              const question = events.find((event) => event.kind === "user-input-request");
              if (question?.kind !== "user-input-request") return { events, answer: undefined };
              const answer = yield* Effect.exit(
                connection.answerUserInput({
                  sessionId,
                  requestId: question.requestId,
                  answer: JSON.stringify({
                    version: 1,
                    answers: [
                      { questionId: "q0", selectedOptionIds: ["o0"] },
                      { questionId: "q1", selectedOptionIds: ["o0", "o2"] },
                    ],
                  }),
                }),
              );
              return { events, answer };
            }),
          ),
        ),
      ),
    );
    const asked = events.filter((event) => event.kind === "user-input-request");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      prompt: "Migration · Checks",
      questionnaire: {
        questions: [
          { selection: "single", options: [{ label: "Yes", recommended: true }, { label: "No" }] },
          { selection: "multiple", allowCustom: false },
        ],
      },
    });
    expect(answer?._tag).toBe("Success");
    expect(fixture.questionReplyAnswers).toEqual([["Yes (Recommended)", ["Unit", "Smoke"]]]);
  });

  it("asks a 2.x subagent's question form and answers it in the subagent's own session", async () => {
    // The root's own read is allowed and answered by the host, after which
    // OpenCode delegates; the child then asks through a form.
    const fixture = launchDriver({
      events: [
        {
          type: "permission.v2.asked",
          properties: {
            id: "perm-read",
            sessionID: "provider-session",
            action: "read",
            resources: ["/tmp/project/a.ts"],
          },
        } as unknown as Event,
      ],
      eventsOnReply: [
        {
          type: "session.created",
          properties: {
            sessionID: "child-session",
            info: { id: "child-session", parentID: "provider-session", title: "Plan it" },
          },
        } as unknown as Event,
        {
          type: "form.created",
          properties: {
            form: {
              id: "frm_child",
              sessionID: "child-session",
              title: "Questions",
              metadata: { kind: "question" },
              fields: [
                {
                  key: "q0",
                  title: "Scope",
                  description: "Include the tests?",
                  type: "string",
                  options: [{ value: "Yes", label: "Yes" }],
                },
              ],
            },
          },
        } as unknown as Event,
      ],
    });
    const { events, answer } = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const stream = yield* connection.subscribe;
              const collector = yield* Effect.forkChild(
                Stream.runCollect(
                  stream.pipe(
                    Stream.takeUntil((event) =>
                      ["user-input-request", "completed", "failed"].includes(event.kind),
                    ),
                  ),
                ),
              );
              yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
              const events = Array.from(yield* Fiber.join(collector));
              const question = events.find((event) => event.kind === "user-input-request");
              if (question?.kind !== "user-input-request") return { events, answer: undefined };
              const answer = yield* Effect.exit(
                connection.answerUserInput({
                  sessionId,
                  requestId: question.requestId,
                  answer: "Yes",
                }),
              );
              return { events, answer };
            }),
          ),
        ),
      ),
    );
    expect(events.find((event) => event.kind === "user-input-request")).toMatchObject({
      prompt: "Include the tests?",
    });
    expect(answer?._tag).toBe("Success");
    expect(fixture.questionReplies).toEqual(["child-session:frm_child"]);
  });

  it("refuses a 2.x question form that asks for a secret and never shows or journals it", async () => {
    const fixture = launchDriver({
      events: [
        {
          type: "form.created",
          properties: {
            form: {
              id: "frm_secret",
              sessionID: "provider-session",
              title: "Questions",
              metadata: { kind: "question" },
              fields: [
                {
                  key: "q0",
                  title: "Region",
                  description: "Which region should the deploy use?",
                  type: "string",
                  options: [{ value: "eu", label: "eu", description: "Europe" }],
                },
                {
                  key: "q1",
                  title: "Credentials",
                  description: "Paste the API key for the deploy account.",
                  type: "string",
                  options: [],
                },
              ],
            },
          },
        } as unknown as Event,
        idleEvent("provider-session"),
      ],
    });
    const output = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const stream = yield* connection.subscribe;
              const collector = yield* Effect.forkChild(
                Stream.runCollect(
                  stream.pipe(
                    Stream.takeUntil((event) =>
                      ["completed", "failed", "interrupted"].includes(event.kind),
                    ),
                  ),
                ),
              );
              yield* connection.start({ sessionId, modelId, executionPolicy: "plan" });
              return yield* Fiber.join(collector);
            }),
          ),
        ),
      ),
    );
    const events = Array.from(output);
    expect(events.some((event) => event.kind === "user-input-request")).toBe(false);
    expect(events.some((event) => event.kind === "failed")).toBe(false);
    expect(JSON.stringify(events)).not.toContain("API key");
    await vi.waitFor(() =>
      expect(fixture.calls.filter((call) => call.startsWith("question.reply:"))).toEqual([
        `question.reply:${SECRET_QUESTION_REFUSAL}|${SECRET_QUESTION_REFUSAL}`,
      ]),
    );
  });

  it("ends a 2.x turn OpenCode's shutdown cut off as held for recovery, and sends nothing again", async () => {
    const shutdown = adaptOpenCodeEvent({
      type: "session.execution.interrupted",
      data: { sessionID: "provider-session", reason: "shutdown" },
    });
    if (shutdown === undefined) throw new Error("Expected the shutdown to be adapted.");
    const fixture = launchDriver({ events: [shutdown, idleEvent("provider-session")] });
    const output = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const stream = yield* connection.subscribe;
              const collector = yield* Effect.forkChild(
                Stream.runCollect(
                  stream.pipe(
                    Stream.takeUntil((event) =>
                      ["completed", "failed", "interrupted", "waiting"].includes(event.kind),
                    ),
                  ),
                ),
              );
              yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
              const events = yield* Fiber.join(collector);
              expect(fixture.registry.activeSessionCount(instanceId)).toBe(0);
              // The held session is retired, so nothing can be sent on it again.
              const late = yield* connection
                .send({
                  sessionId,
                  prompt: "again",
                  attachments: [],
                  tools: [],
                })
                .pipe(Effect.flip);
              return { events, late };
            }),
          ),
        ),
      ),
    );
    expect(Array.from(output.events).at(-1)).toMatchObject({
      kind: "waiting",
      message: expect.stringContaining("OpenCode stopped before it finished."),
    });
    expect(output.late).toMatchObject({ category: "protocol" });
    expect(fixture.calls).not.toContain("session.promptAsync");
  });

  it("registers app-managed MCP tools over the 2.x API in Code mode", async () => {
    const fixture = launchDriver();
    await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({
              sessionId,
              modelId,
              executionPolicy: "approval-gated",
              tools: [{ name: "octant_browser", inputSchema: { type: "object" } }],
            }),
          ),
        ),
      ),
    );
    expect(fixture.calls.some((call) => call.startsWith("mcp.add:"))).toBe(true);
  });

  it("delivers answer files only to the OpenCode session that owns the question", async () => {
    const fixture = launchDriver();
    const outcome = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const stream = yield* connection.subscribe;
              const toolRequest = yield* Effect.forkChild(
                Stream.runHead(
                  stream.pipe(Stream.filter((event) => event.kind === "tool-request")),
                ),
              );
              yield* connection.start({
                sessionId,
                modelId,
                executionPolicy: "approval-gated",
                tools: [questionTool],
              });
              const bridge = fixture.mcpBridges[0];
              if (bridge === undefined) throw new Error("Expected a registered bridge.");
              // 2.0.22 names the calling session in `ai.opencode/sessionID`.
              const foreign = yield* Effect.promise(() =>
                callBridgeTool(bridge, questionTool.name, { "ai.opencode/sessionID": "ses_other" }),
              );
              const response = callBridgeTool(bridge, questionTool.name, {
                "ai.opencode/sessionID": "provider-session",
              });
              const owned = yield* Fiber.join(toolRequest);
              if (owned._tag !== "Some" || owned.value.kind !== "tool-request")
                throw new Error("Expected an app tool request.");
              yield* connection.answerTool({
                sessionId,
                requestId: owned.value.requestId,
                ...fileAnswer,
              });
              return { foreign, reply: yield* Effect.promise(() => response) };
            }),
          ),
        ),
      ),
    );
    expect(outcome.foreign).toContain("tool-unavailable");
    expect(outcome.reply).toContain(JSON.stringify(fileAnswer.resultJson));
    expect(outcome.reply).toContain(JSON.stringify(JSON.stringify(fileAnswer.questionFiles[0])));
    expect(outcome.reply).toContain(fileAnswer.images[0].data);
  });

  it("keeps the turn open between goal rounds and preserves the provider's other tasks", async () => {
    const goal = (status: string) => {
      const event = adaptOpenCodeEvent({
        type: "rpc.opencode.goal.changed",
        data: {
          sessionID: "provider-session",
          goal: { id: "target", objective: "Fix tests", status, rounds: 1, maxRounds: 12 },
        },
      });
      if (event === undefined) throw new Error("Missing goal event");
      return event;
    };
    const events = await runTurn(
      driverFixture({
        events: [
          goal("active"),
          todoEvent("provider-session", ["Run checks"]),
          idleEvent("provider-session"),
          textEvent("provider-session", "A second round"),
          goal("complete"),
          idleEvent("provider-session"),
        ],
      }),
    );
    expect(events.map((event) => event.kind)).toEqual([
      "task-progress",
      "task-progress",
      "task-list",
      "text-delta",
      "task-progress",
      "completed",
    ]);
    expect(events[0]).toMatchObject({
      taskId: "native-goal",
      status: "in-progress",
      summary: expect.stringContaining("Fix tests"),
    });
    expect(events[2]).toMatchObject({ taskIds: ["native-goal", "task-1"] });
    expect(events[4]).toMatchObject({ taskId: "native-goal", status: "completed" });
  });

  it("ignores unreadable native goal updates and completes a waiting turn when a goal is cleared", async () => {
    const changed = (goal: unknown) =>
      adaptOpenCodeEvent({
        type: "rpc.opencode.goal.changed",
        data: { sessionID: "provider-session", goal },
      });
    expect(changed({ status: "active" })).toBeUndefined();
    const active = changed({
      id: "g",
      objective: "Fix tests",
      status: "active",
      rounds: 0,
      maxRounds: 10,
    });
    const cleared = changed(null);
    if (active === undefined || cleared === undefined) throw new Error("Missing goal event");
    const events = await runTurn(
      driverFixture({
        events: [
          todoEvent("provider-session", ["First"]),
          active,
          idleEvent("provider-session"),
          cleared,
        ],
      }),
    );
    expect(events.slice(-2)).toMatchObject([
      { kind: "task-list", taskIds: ["task-1"] },
      { kind: "completed" },
    ]);
  });

  it("keeps a 2.x turn running past an event it does not know", async () => {
    const fixture = launchDriver({
      events: [
        {
          type: "session.future.event",
          properties: { sessionID: "provider-session" },
        } as unknown as Event,
        textEvent("provider-session", "still here"),
        idleEvent("provider-session"),
      ],
    });
    const events = await runTurn(fixture);
    expect(events.map((event) => event.kind)).toEqual(["text-delta", "completed"]);
  });

  it("keeps a turn, and the event stream every session shares, running past an event and a status it does not know", async () => {
    const fixture = driverFixture({
      events: [
        {
          type: "session.future.event",
          properties: { sessionID: "provider-session" },
        } as unknown as Event,
        {
          type: "session.status",
          properties: { sessionID: "provider-session", status: { type: "future-status" } },
        } as unknown as Event,
        textEvent("provider-session", "still here"),
        idleEvent("provider-session"),
      ],
    });
    const events = await runTurn(fixture);
    expect(events.map((event) => event.kind)).toEqual(["text-delta", "completed"]);
  });

  it("ends only the turn whose event arrived in a shape Octant cannot read", async () => {
    const fixture = driverFixture({
      events: [
        {
          type: "session.next.step.ended",
          properties: { sessionID: "provider-session" },
        } as unknown as Event,
      ],
    });
    const events = await runTurn(fixture);
    expect(events.at(-1)).toMatchObject({
      kind: "failed",
      failure: {
        category: "protocol",
        message: "OpenCode sent an event Octant could not read: session.next.step.ended.",
      },
    });
  });

  it("declines a 2.x form that is not a question, and the turn goes on", async () => {
    const fixture = launchDriver({
      events: [
        {
          type: "form.created",
          properties: {
            form: { id: "frm_signin", sessionID: "provider-session", title: "Sign in", fields: [] },
          },
        } as unknown as Event,
        textEvent("provider-session", "carried on"),
        idleEvent("provider-session"),
      ],
    });
    const events = await runTurn(fixture);
    expect(fixture.calls).toContain("form.cancel:provider-session:frm_signin");
    expect(events.map((event) => event.kind)).toEqual(["text-delta", "completed"]);
  });

  it("ends the turn when a 2.x form it cannot show could not be declined either", async () => {
    const fixture = launchDriver({
      formCancel: "refused",
      events: [
        {
          type: "form.created",
          properties: {
            form: { id: "frm_signin", sessionID: "provider-session", title: "Sign in", fields: [] },
          },
        } as unknown as Event,
      ],
    });
    const events = await runTurn(fixture);
    expect(events.at(-1)).toMatchObject({
      kind: "failed",
      failure: { category: "unsupported" },
    });
  });

  it("records a 2.x file change no grant covers and carries on, outside Strict", async () => {
    const fixture = launchDriver({
      events: [
        {
          type: "file.edited",
          properties: { sessionID: "provider-session", file: "/tmp/project/src/index.ts" },
        } as unknown as Event,
        idleEvent("provider-session"),
      ],
    });
    const events = await runTurn(fixture, { strict: false });
    expect(events.map((event) => event.kind)).toEqual(["file-change", "completed"]);
  });

  it("steers a running 2.x turn, and refuses a note when no turn is running", async () => {
    const fixture = launchDriver();
    const outcomes = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              yield* connection.start({ sessionId, modelId, executionPolicy: "approval-gated" });
              const steer = connection.steer;
              if (steer === undefined) return [];
              const idle = yield* steer({ sessionId, message: "too early" });
              yield* connection.send({ sessionId, prompt: "hello", attachments: [], tools: [] });
              const running = yield* steer({ sessionId, message: "use the other file" });
              return [idle, running];
            }),
          ),
        ),
      ),
    );
    expect(outcomes).toEqual(["unsupported", "steered"]);
    expect(fixture.calls.filter((call) => call.startsWith("session.steer:"))).toEqual([
      "session.steer:provider-session:use the other file",
    ]);
  });

  it("fails a 2.x file-change event closed in Code mode", async () => {
    const fixture = launchDriver({
      events: [
        {
          type: "file.edited",
          properties: { sessionID: "provider-session", file: "/tmp/project/src/index.ts" },
        } as unknown as Event,
      ],
    });
    const output = await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            Effect.gen(function* () {
              const stream = yield* connection.subscribe;
              const collector = yield* Effect.forkChild(
                Stream.runCollect(
                  stream.pipe(
                    Stream.takeUntil((event) =>
                      ["completed", "failed", "interrupted"].includes(event.kind),
                    ),
                  ),
                ),
              );
              yield* connection.start({
                sessionId,
                modelId,
                executionPolicy: "approval-gated",
              });
              return yield* Fiber.join(collector);
            }),
          ),
        ),
      ),
    );
    const events = Array.from(output);
    expect(events.some((event) => event.kind === "file-change")).toBe(false);
    expect(
      events.some((event) => event.kind === "failed" && event.failure.category === "unsupported"),
    ).toBe(true);
  });

  it.each([
    ["plan", "edit", "deny"],
    ["plan", "bash", "deny"],
    ["plan", "task", "deny"],
    ["plan", "shell", "deny"],
    ["plan", "subagent", "deny"],
    ["plan", "external_directory", "deny"],
    ["plan", "todowrite", "allow"],
    ["plan", "todoread", "allow"],
    ["plan", "codesearch", "allow"],
    ["plan", "lsp", "allow"],
    ["plan", "list", "allow"],
    ["plan", "webfetch", "allow"],
    ["plan", "websearch", "allow"],
    ["plan", "read", "allow"],
    ["approval-gated", "read", "allow"],
    ["approval-gated", "list", "allow"],
    ["approval-gated", "edit", "ask"],
    ["approval-gated", "bash", "ask"],
    ["approval-gated", "shell", "ask"],
    ["approval-gated", "task", "allow"],
    ["approval-gated", "subagent", "allow"],
    ["auto-accept-edits", "subagent", "allow"],
    ["approval-gated", "external_directory", "ask"],
    ["auto-accept-edits", "edit", "allow"],
    ["auto-accept-edits", "bash", "ask"],
    ["auto-accept-edits", "external_directory", "ask"],
    ["full-access", "edit", "allow"],
    ["full-access", "bash", "allow"],
    ["full-access", "external_directory", "allow"],
  ] as const)("maps 2.x agent permission rules for %s %s as %s", (policy, action, effect) => {
    const rules = agentPermissionRules(policy, "code");
    expect(evaluatePermission(rules, action)).toBe(effect);
  });

  it("reads a Project file without asking at Guarded and in Plan and still refuses a protected file", () => {
    const projectFile = "/work/project/src/index.ts";
    const key = join(homedir(), ".ssh", "id_ed25519");
    const credentials = join(homedir(), ".aws", "credentials");
    const protectedPaths = {
      belowFullAccess: [join(homedir(), ".ssh"), credentials],
      atFullAccess: [],
    };
    for (const policy of ["approval-gated", "plan"] as const) {
      const sessionRules = sessionPermissionRules(
        policy,
        "code",
        undefined,
        [],
        false,
        undefined,
        protectedPaths,
      );
      const agentRules = agentPermissionRules(policy, "code", [], [], protectedPaths);
      for (const rules of [sessionRules, agentRules]) {
        expect(lastMatch(rules, "read", projectFile), policy).toBe("allow");
        expect(lastMatch(rules, "grep", "TODO"), policy).toBe("allow");
        expect(lastMatch(rules, "read", key), policy).toBe("deny");
        expect(lastMatch(rules, "read", credentials), policy).toBe("deny");
        expect(lastMatch(rules, "list", join(homedir(), ".ssh")), policy).toBe("deny");
        // OpenCode's own `.env` refusal is kept under the read allow.
        expect(lastMatch(rules, "read", "/work/project/.env"), policy).toBe("deny");
        expect(lastMatch(rules, "read", "/work/project/.env.example"), policy).toBe("allow");
        // Below Full access an outside folder asks; Plan cannot approve, so it refuses.
        expect(lastMatch(rules, "external_directory", "/elsewhere/a.ts"), policy).toBe(
          policy === "plan" ? "deny" : "ask",
        );
      }
    }
  });

  it("keeps a person's own read deny of an env example over OpenCode's exception and protected files last", () => {
    const own = {
      rules: [
        { action: "read", resource: "*", effect: "allow" },
        { action: "read", resource: "*.env.example", effect: "deny" },
      ],
      toolServers: false,
      webTools: true,
    } as const;
    const key = join(homedir(), ".ssh", "id_ed25519");
    const protectedPaths = { belowFullAccess: [join(homedir(), ".ssh")], atFullAccess: [] };
    for (const policy of ["approval-gated", "plan"] as const) {
      const sessionRules = sessionPermissionRules(
        policy,
        "code",
        undefined,
        [],
        false,
        own,
        protectedPaths,
      );
      const agentRules = agentPermissionRules(policy, "code", [], own.rules, protectedPaths);
      for (const rules of [sessionRules, agentRules]) {
        expect(lastMatch(rules, "read", "/work/project/.env.example"), policy).toBe("deny");
        // The person's own allow-everything never reopens a protected file.
        expect(lastMatch(rules, "read", key), policy).toBe("deny");
      }
    }
  });

  it("holds a person's catch-all deny and their outside-folder deny at every level, Full access included", () => {
    // An allowlist-style configuration: refuse everything, then open reads,
    // one command, and one shared folder outside the Project.
    const own = {
      rules: [
        { action: "*", resource: "*", effect: "deny" },
        { action: "read", resource: "*", effect: "allow" },
        { action: "shell", resource: "git status", effect: "allow" },
      ],
      outsideFolderRules: [
        { action: "external_directory", resource: "*", effect: "deny" },
        { action: "external_directory", resource: "/work/shared/*", effect: "allow" },
      ],
      toolServers: true,
      webTools: true,
    } as const;
    for (const policy of ["full-access", "auto-accept-edits", "approval-gated", "plan"] as const) {
      const rules = sessionPermissionRules(
        policy,
        "code",
        "octant-bridge",
        ["/work/notes"],
        false,
        own,
        undefined,
        [],
        "darwin",
        false,
      );
      // What the person did not allow stays refused, whatever the level allows.
      expect(lastMatch(rules, "edit", "/tmp/project/a.ts"), policy).toBe("deny");
      expect(lastMatch(rules, "shell", "rm -rf build"), policy).toBe("deny");
      expect(lastMatch(rules, "webfetch", "https://example.invalid"), policy).toBe("deny");
      expect(lastMatch(rules, "other-server_tool", "*"), policy).toBe("deny");
      // What they allowed still runs as it does in OpenCode itself.
      expect(lastMatch(rules, "read", "/tmp/project/a.ts"), policy).toBe("allow");
      expect(lastMatch(rules, "shell", "git status"), policy).toBe(
        policy === "plan" ? "deny" : "allow",
      );
      // Their refusal of outside folders wins over the level's ask or allow,
      // and over a Project's extra folder.
      expect(lastMatch(rules, "external_directory", "/elsewhere/a.ts"), policy).toBe("deny");
      expect(lastMatch(rules, "external_directory", "/work/notes/a.md"), policy).toBe("deny");
      // The folder they carved out gets the level's own answer, never more.
      expect(lastMatch(rules, "external_directory", "/work/shared/a.ts"), policy).toBe(
        policy === "full-access" ? "allow" : policy === "plan" ? "deny" : "ask",
      );
      // Octant's own tools and the question tool are Octant's to decide.
      expect(lastMatch(rules, "octant-bridge_octant_browser", "*"), policy).toBe("allow");
      expect(lastMatch(rules, "question", "*"), policy).toBe("allow");
    }
  });

  it("never lets a person's allow of an outside folder open one the level asks about or refuses", () => {
    const own = {
      rules: [],
      // No deny among them, so nothing is restated.
      outsideFolderRules: [{ action: "external_directory", resource: "*", effect: "allow" }],
      toolServers: true,
      webTools: true,
    } as const;
    for (const [policy, effect] of [
      ["approval-gated", "ask"],
      ["plan", "deny"],
      ["full-access", "allow"],
    ] as const) {
      const rules = sessionPermissionRules(policy, "code", undefined, [], false, own);
      expect(lastMatch(rules, "external_directory", "/elsewhere/a.ts"), policy).toBe(effect);
    }
  });

  it("carries the person's catch-all deny and outside-folder deny into a Full access launch that runs as itself", async () => {
    const fixture = launchDriver({
      ownConfiguration: true,
      readOwnSetup: () => ({
        rules: [
          { action: "*", resource: "*", effect: "deny" },
          { action: "read", resource: "*", effect: "allow" },
        ],
        outsideFolderRules: [{ action: "external_directory", resource: "*", effect: "deny" }],
        mcp: {},
      }),
    });
    await Effect.runPromise(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({
              sessionId,
              modelId,
              executionPolicy: "full-access",
              strict: false,
              nativeSetup: {
                subagents: true,
                webTools: true,
                skills: true,
                toolServers: true,
                hooks: false,
                projectCode: false,
              },
            }),
          ),
        ),
      ),
    );
    const launched = [...(fixture.processInputs.at(-1)?.permissions ?? [])];
    expect(lastMatch(launched, "edit", "/tmp/project/a.ts")).toBe("deny");
    expect(lastMatch(launched, "read", "/tmp/project/a.ts")).toBe("allow");
    expect(lastMatch(launched, "external_directory", "/elsewhere/a.ts")).toBe("deny");
    // The same rules are set on the session, which OpenCode reads last.
    const onSession = [...(fixture.sessionPermissions.at(-1) ?? [])];
    expect(lastMatch(onSession, "edit", "/tmp/project/a.ts")).toBe("deny");
    expect(lastMatch(onSession, "external_directory", "/elsewhere/a.ts")).toBe("deny");
  });

  it("keeps a person's own web-fetch deny in Plan while Plan's edits stay denied over their allow", () => {
    const own = {
      rules: [
        { action: "webfetch", resource: "*", effect: "deny" },
        { action: "edit", resource: "*", effect: "allow" },
      ],
      toolServers: false,
      webTools: true,
    } as const;
    const sessionRules = sessionPermissionRules("plan", "code", undefined, [], false, own);
    expect(evaluatePermission(sessionRules, "webfetch")).toBe("deny");
    expect(evaluatePermission(sessionRules, "websearch")).toBe("allow");
    expect(evaluatePermission(sessionRules, "edit")).toBe("deny");
    const agentRules = agentPermissionRules("plan", "code", [], own.rules);
    expect(evaluatePermission(agentRules, "webfetch")).toBe("deny");
    expect(evaluatePermission(agentRules, "edit")).toBe("deny");
  });

  it("asks in Plan for the tools of a server the person marked and keeps every other server's tools denied", () => {
    const own = {
      rules: [],
      toolServers: false,
      planServers: ["docs-search"],
      webTools: true,
    } as const;
    const sessionRules = sessionPermissionRules("plan", "code", undefined, [], false, own);
    expect(evaluatePermission(sessionRules, "docs-search_query")).toBe("ask");
    expect(evaluatePermission(sessionRules, "writer_save")).toBe("deny");
    const agentRules = sessionPermissionRules("plan", "code", undefined, [], false, own);
    expect(evaluatePermission(agentRules, "docs-search_query")).toBe("ask");
    expect(evaluatePermission(agentRules, "writer_save")).toBe("deny");
    // With nothing marked, every server stays withheld as before.
    const unmarked = sessionPermissionRules("plan", "code", undefined, [], false, {
      ...own,
      planServers: [],
    });
    expect(evaluatePermission(unmarked, "docs-search_query")).toBe("deny");
  });

  it("lets a session reach a Project's extra folder, asks for every other outside folder, and denies them in Plan", () => {
    for (const policy of ["plan", "approval-gated", "auto-accept-edits"] as const) {
      const outsideRule = policy === "plan" ? "deny" : "ask";
      const agentRules = agentPermissionRules(policy, "code", ["/work/notes"]);
      const allowed = agentRules.filter(
        (rule) => rule.action === "external_directory" && rule.effect === "allow",
      );
      expect(allowed.map((rule) => rule.resource)).toEqual(["/work/notes", "/work/notes/*"]);
      // The rule for every other outside path comes first, so only the folder
      // is reopened; the posture's edit rule is unchanged.
      const otherIndex = agentRules.findIndex(
        (rule) =>
          rule.action === "external_directory" &&
          rule.resource === "*" &&
          rule.effect === outsideRule,
      );
      expect(otherIndex).toBeGreaterThanOrEqual(0);
      expect(otherIndex).toBeLessThan(agentRules.indexOf(allowed[0]!));
      expect(evaluatePermission(agentRules, "edit")).toBe(
        evaluatePermission(agentPermissionRules(policy, "code"), "edit"),
      );
    }
  });

  it("denies OpenCode's own web search and fetch at every level unless the setup has web tools on", () => {
    const allowedOwn = {
      rules: [
        { action: "websearch", resource: "*", effect: "allow" },
        { action: "webfetch", resource: "*", effect: "allow" },
      ],
      toolServers: false,
    } as const;
    for (const policy of ["plan", "approval-gated", "auto-accept-edits", "full-access"] as const) {
      for (const action of ["websearch", "webfetch"]) {
        // Off: denied, the person's own allow included.
        expect(
          evaluatePermission(
            sessionPermissionRules(policy, "code", undefined, [], false, {
              ...allowedOwn,
              webTools: false,
            }),
            action,
          ),
        ).toBe("deny");
        expect(evaluatePermission(sessionPermissionRules(policy, "code"), action)).toBe("deny");
        expect(
          evaluatePermission(
            sessionPermissionRules(policy, "code", undefined, [], false, {
              ...allowedOwn,
              webTools: false,
            }),
            action,
          ),
        ).toBe("deny");
        expect(evaluatePermission(sessionPermissionRules(policy, "code"), action)).toBe("deny");
      }
    }
    // On, Full access lets them run as the level allows, and Plan allows them
    // as it allows every other read.
    const on = { rules: [], toolServers: false, webTools: true } as const;
    expect(
      evaluatePermission(
        sessionPermissionRules("full-access", "code", undefined, [], false, on),
        "websearch",
      ),
    ).toBe("allow");
    expect(
      evaluatePermission(
        sessionPermissionRules("full-access", "code", undefined, [], false, on),
        "websearch",
      ),
    ).toBe("allow");
    expect(
      evaluatePermission(
        sessionPermissionRules("plan", "code", undefined, [], false, on),
        "websearch",
      ),
    ).toBe("allow");
  });

  it("denies a tool the person blocked at every level, after every allow", () => {
    const blockedTools = openCodeBlockedToolNames(["webfetch", "docs__search"]);
    expect(blockedTools).toEqual(["webfetch", "docs_search"]);
    // Web tools and tool servers on, so only the block stands in the way.
    const own = { rules: [], toolServers: true, webTools: true, blockedTools } as const;
    for (const policy of ["plan", "approval-gated", "auto-accept-edits", "full-access"] as const) {
      for (const action of blockedTools) {
        expect(
          evaluatePermission(
            sessionPermissionRules(policy, "code", "octant", [], false, own),
            action,
          ),
        ).toBe("deny");
        expect(
          evaluatePermission(
            sessionPermissionRules(policy, "code", "octant", [], false, own),
            action,
          ),
        ).toBe("deny");
      }
    }
    // Without the block, Full access runs the same tools.
    const unblocked = { rules: [], toolServers: true, webTools: true } as const;
    expect(
      evaluatePermission(
        sessionPermissionRules("full-access", "code", undefined, [], false, unblocked),
        "webfetch",
      ),
    ).toBe("allow");
  });

  it("asks for a folder outside the Project at Guarded, reaches it at Full access, refuses it in Plan, and still refuses a protected file there below Full access", () => {
    const outside = "/elsewhere/notes/a.ts";
    const key = join(homedir(), ".ssh", "id_ed25519");
    const signIn = join(homedir(), ".codex", "auth.json");
    const protectedPaths = {
      belowFullAccess: [join(homedir(), ".ssh"), signIn],
      atFullAccess: [signIn],
    };
    const rulesFor = (policy: "full-access" | "approval-gated" | "plan") => [
      sessionPermissionRules(
        policy,
        "code",
        undefined,
        ["/work/notes"],
        false,
        undefined,
        protectedPaths,
      ),
      agentPermissionRules(policy, "code", ["/work/notes"], [], protectedPaths),
    ];
    for (const rules of rulesFor("full-access")) {
      expect(lastMatch(rules, "external_directory", outside)).toBe("allow");
      expect(lastMatch(rules, "read", signIn)).toBe("deny");
    }
    for (const rules of rulesFor("approval-gated")) {
      expect(lastMatch(rules, "external_directory", outside)).toBe("ask");
      // A protected file outside the Project is refused, not asked.
      expect(lastMatch(rules, "read", key)).toBe("deny");
      // The Project's extra folder stays reachable below Full access.
      expect(lastMatch(rules, "external_directory", "/work/notes/todo.md")).toBe("allow");
    }
    for (const rules of rulesFor("plan")) {
      expect(lastMatch(rules, "external_directory", outside)).toBe("deny");
    }
  });

  it("refuses only provider sign-ins at Full access and every protected file below it, the person's own deny still over the env exception", () => {
    const cloud = join(homedir(), ".aws", "credentials");
    const added = "/opt/vault/token";
    const codexSignIn = join(homedir(), ".codex", "auth.json");
    const claudeSignIn = join(homedir(), ".claude", ".credentials.json");
    // The host resolves both lists; the driver only chooses one by level.
    const protectedPaths = {
      belowFullAccess: [cloud, added, codexSignIn, claudeSignIn],
      atFullAccess: [codexSignIn, claudeSignIn],
    };
    const own = {
      rules: [{ action: "read", resource: "*.env.example", effect: "deny" }],
      toolServers: false,
      webTools: true,
    } as const;
    const rulesFor = (policy: "full-access" | "approval-gated" | "auto-accept-edits" | "plan") => [
      sessionPermissionRules(policy, "code", undefined, [], false, own, protectedPaths),
      agentPermissionRules(policy, "code", [], own.rules, protectedPaths),
    ];
    for (const rules of rulesFor("full-access")) {
      expect(lastMatch(rules, "read", cloud)).toBe("allow");
      expect(lastMatch(rules, "list", added)).toBe("allow");
      expect(lastMatch(rules, "read", codexSignIn)).toBe("deny");
      expect(lastMatch(rules, "read", claudeSignIn)).toBe("deny");
      expect(lastMatch(rules, "read", "/work/project/.env.example")).toBe("deny");
      // Provider sign-ins stay the last file rules, so no allow reopens them.
      expect(rules.findLast((rule) => rule.action === "read" || rule.action === "list")).toEqual({
        action: "list",
        resource: `${claudeSignIn}/*`,
        effect: "deny",
      });
    }
    for (const policy of ["approval-gated", "auto-accept-edits", "plan"] as const) {
      for (const rules of rulesFor(policy)) {
        expect(lastMatch(rules, "read", cloud), policy).toBe("deny");
        expect(lastMatch(rules, "list", added), policy).toBe("deny");
        expect(lastMatch(rules, "read", codexSignIn), policy).toBe("deny");
      }
    }
  });

  it.each([
    ["allows", false, "allow"],
    ["refuses", true, "deny"],
  ] as const)(
    "%s OpenCode's own read of a protected file below Full access when Strict is %s, and always refuses another provider's sign-in",
    async (_verb, strict, cloudRead) => {
      const cloud = join(homedir(), ".aws", "credentials");
      const codexSignIn = join(homedir(), ".codex", "auth.json");
      const fixture = driverFixture({
        protectedPaths: { belowFullAccess: [cloud, codexSignIn], atFullAccess: [codexSignIn] },
      });
      await Effect.runPromise(
        Effect.scoped(
          fixture.driver
            .acquire({ instanceId, projectRoot: "/tmp/project" })
            .pipe(
              Effect.flatMap((connection) =>
                connection.start({ sessionId, modelId, executionPolicy: "approval-gated", strict }),
              ),
            ),
        ),
      );
      const rules = fixture.createdPermissions[0]!;
      expect(lastMatch(rules, "read", cloud)).toBe(cloudRead);
      expect(lastMatch(rules, "read", codexSignIn)).toBe("deny");
      expect(fixture.processInputs[0]?.strict).toBe(strict ? undefined : false);
    },
  );

  it("refuses a session outside Strict on an OpenCode process that started Strict", async () => {
    const fixture = driverFixture();
    const exit = await Effect.runPromiseExit(
      Effect.scoped(
        fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project" }).pipe(
          Effect.flatMap((connection) =>
            connection.start({ sessionId, modelId, executionPolicy: "approval-gated" }).pipe(
              Effect.flatMap(() => connection.stop(sessionId)),
              Effect.flatMap(() =>
                connection.start({
                  sessionId: otherSessionId,
                  modelId,
                  executionPolicy: "approval-gated",
                  strict: false,
                }),
              ),
            ),
          ),
        ),
      ),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    expect(JSON.stringify(exit)).toContain("cannot be widened");
    expect(fixture.processInputs).toHaveLength(1);
  });

  it("gives 2.x Work mode the shell and child-agent rules Code mode gets at each level", () => {
    for (const policy of ["approval-gated", "auto-accept-edits", "full-access"] as const) {
      expect(agentPermissionRules(policy, "work")).toEqual(agentPermissionRules(policy, "code"));
    }
    const rules = agentPermissionRules("approval-gated", "work");
    expect(evaluatePermission(rules, "bash")).toBe("ask");
    expect(evaluatePermission(rules, "subagent")).toBe("allow");
  });

  it("keeps a person's own deny of OpenCode subagents over the unasked start outside Plan", () => {
    const own = [{ action: "task", resource: "*", effect: "deny" as const }];
    expect(
      evaluatePermission(agentPermissionRules("approval-gated", "code", [], own), "task"),
    ).toBe("deny");
    expect(evaluatePermission(agentPermissionRules("plan", "code"), "subagent")).toBe("deny");
  });

  it("launches a 2.x Code session with its posture and only its own app tool bridge allowed", async () => {
    const fixture = launchDriver();
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* fixture.driver.acquire({
            instanceId,
            projectRoot: "/tmp/project",
            mode: "code",
          });
          yield* connection.start({
            sessionId,
            modelId,
            executionPolicy: "approval-gated",
            tools: [{ name: "octant_browser", inputSchema: { type: "object" } }],
          });
        }),
      ),
    );
    const launched = fixture.processInputs.at(-1)?.permissions;
    expect(launched).toBeDefined();
    const rules = [...(launched ?? [])];
    const bridge = fixture.calls.find((call) => call.startsWith("mcp.add:"))?.slice(8);
    expect(bridge).toBeDefined();
    expect(evaluatePermission(rules, "edit")).toBe("ask");
    expect(evaluatePermission(rules, "shell")).toBe("ask");
    expect(evaluatePermission(rules, "external_directory")).toBe("ask");
    expect(evaluatePermission(rules, "skill")).toBe("deny");
    expect(evaluatePermission(rules, "question")).toBe("allow");
    expect(evaluatePermission(rules, "other-server_tool")).toBe("deny");
    expect(evaluatePermission(rules, `${bridge}_octant_browser`)).toBe("allow");
  });

  it("launches with OpenCode's own skills only for a session that carries the person's setup", async () => {
    const launch = async (nativeSetup: boolean) => {
      const fixture = launchDriver();
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* fixture.driver.acquire({
              instanceId,
              projectRoot: "/tmp/project",
              mode: "code",
            });
            yield* connection.start({
              sessionId,
              modelId,
              executionPolicy: "approval-gated",
              ...(nativeSetup
                ? {
                    nativeSetup: {
                      subagents: true,
                      webTools: true,
                      skills: true,
                      toolServers: true,
                      hooks: true,
                      projectCode: false,
                    },
                  }
                : {}),
            });
          }),
        ),
      );
      return fixture.processInputs.at(-1);
    };
    const own = await launch(true);
    expect(own?.ownSkills).toBe(true);
    // Running as itself, a launch outside Strict also finds the person's global AGENTS.md.
    expect(own?.runsAsItself).toBe(true);
    expect(evaluatePermission([...(own?.permissions ?? [])], "skill")).toBe("ask");
    // The person's tool servers follow the level, and shell still asks.
    expect(evaluatePermission([...(own?.permissions ?? [])], "other-server_tool")).toBe("ask");
    expect(evaluatePermission([...(own?.permissions ?? [])], "shell")).toBe("ask");

    const locked = await launch(false);
    expect(locked).not.toHaveProperty("ownSkills");
    expect(locked).not.toHaveProperty("runsAsItself");
    expect(evaluatePermission([...(locked?.permissions ?? [])], "skill")).toBe("deny");
  });

  it("applies the person's own rules over the level and under Plan's denials, and loads their tool servers", async () => {
    const own: OpenCodeOwnSetup = {
      rules: [
        { action: "bash", resource: "git status", effect: "allow" },
        { action: "shell", resource: "*", effect: "allow" },
        { action: "edit", resource: "*", effect: "allow" },
      ],
      mcp: { docs: { type: "local", command: ["docs-server"] } },
    };
    const launch = async (executionPolicy: "approval-gated" | "plan", toolServers: boolean) => {
      const fixture = launchDriver({ readOwnSetup: () => own });
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* fixture.driver.acquire({
              instanceId,
              projectRoot: "/tmp/project",
              mode: "code",
            });
            yield* connection.start({
              sessionId,
              modelId,
              executionPolicy,
              nativeSetup: {
                subagents: true,
                webTools: true,
                skills: true,
                toolServers,
                hooks: false,
                projectCode: false,
              },
            });
          }),
        ),
      );
      return fixture.processInputs.at(-1);
    };
    const gated = await launch("approval-gated", true);
    const gatedRules = [...(gated?.permissions ?? [])];
    expect(evaluatePermission(gatedRules, "shell")).toBe("allow");
    expect(evaluatePermission(gatedRules, "edit")).toBe("allow");
    expect(evaluatePermission(gatedRules, "external_directory")).toBe("ask");
    expect(gated?.ownToolServers).toEqual(own.mcp);

    const plan = await launch("plan", false);
    const planRules = [...(plan?.permissions ?? [])];
    expect(evaluatePermission(planRules, "shell")).toBe("deny");
    expect(evaluatePermission(planRules, "edit")).toBe("deny");
    expect(evaluatePermission(planRules, "other-server_tool")).toBe("deny");
    expect(plan).not.toHaveProperty("ownToolServers");
  });

  it("loads a skill the person's own rules allow without asking outside Strict, and keeps asking under Strict or denying with skills off", async () => {
    const own: OpenCodeOwnSetup = {
      rules: [],
      skillRules: [
        { action: "skill", resource: "*", effect: "allow" },
        { action: "skill", resource: "release-notes", effect: "deny" },
      ],
      mcp: {},
    };
    const launch = async (strict: boolean, skills: boolean) => {
      const fixture = launchDriver({ readOwnSetup: () => own });
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* fixture.driver.acquire({
              instanceId,
              projectRoot: "/tmp/project",
              mode: "code",
            });
            yield* connection.start({
              sessionId,
              modelId,
              executionPolicy: "approval-gated",
              ...(strict ? {} : { strict: false }),
              nativeSetup: {
                subagents: true,
                webTools: true,
                skills,
                toolServers: true,
                hooks: false,
                projectCode: false,
              },
            });
          }),
        ),
      );
      return [...(fixture.processInputs.at(-1)?.permissions ?? [])];
    };
    const outsideStrict = await launch(false, true);
    expect(evaluatePermission(outsideStrict, "skill")).toBe("allow");
    expect(
      outsideStrict.findLast((rule) => rule.action === "skill" && rule.resource !== "*"),
    ).toEqual({ action: "skill", resource: "release-notes", effect: "deny" });
    // The level's rules for edits and commands are untouched by a skill rule.
    expect(evaluatePermission(outsideStrict, "edit")).toBe("ask");
    expect(evaluatePermission(await launch(true, true), "skill")).toBe("ask");
    expect(evaluatePermission(await launch(false, false), "skill")).toBe("deny");
  });

  it("asks for the person's own configuration with their tool servers held off, unless a policy of theirs allows one", async () => {
    const launch = async (own: OpenCodeOwnSetup, toolServers: boolean) => {
      const fixture = launchDriver({ readOwnSetup: () => own });
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* fixture.driver.acquire({
              instanceId,
              projectRoot: "/tmp/project",
              mode: "code",
            });
            yield* connection.start({
              sessionId,
              modelId,
              executionPolicy: "approval-gated",
              strict: false,
              nativeSetup: {
                subagents: true,
                webTools: true,
                skills: true,
                toolServers,
                hooks: false,
                projectCode: false,
              },
            });
          }),
        ),
      );
      return fixture.processInputs.at(-1);
    };
    const mcp = { docs: { type: "local", command: ["docs-server"] } };
    const off = await launch({ rules: [], mcp }, false);
    expect(off?.ownToolServersOff).toBe(true);
    expect(off).not.toHaveProperty("ownToolServers");
    // Whatever a server of theirs offered would still be refused by rule.
    expect(evaluatePermission([...(off?.permissions ?? [])], "docs_search")).toBe("deny");
    expect(
      await launch({ rules: [], mcp, allowsToolServerByPolicy: true }, false),
    ).not.toHaveProperty("ownToolServersOff");
    const on = await launch({ rules: [], mcp }, true);
    expect(on).not.toHaveProperty("ownToolServersOff");
    expect(on?.ownToolServers).toEqual(mcp);
  });

  it("admits a verified Project model without changing the account observation", () => {
    const health = { version: "opencode v2.4.1" };
    const account = normalizeOpenCodeProbe(instanceId, health, { all: [], connected: [] }, now);
    const model = normalizeOpenCodeProbe(instanceId, health, providerList(), now).models[0]!;
    const scoped = withVerifiedProjectModel(account, [model], modelId);
    expect(scoped).toMatchObject({ readiness: "ready", models: [model] });
    expect(scoped.message).toBeUndefined();
    expect(account).toMatchObject({ readiness: "unauthenticated", models: [] });
    expect(
      withVerifiedProjectModel(
        account,
        [{ ...model, source: "manual", verification: "unverified" }],
        modelId,
      ),
    ).toBe(account);
    expect(withVerifiedProjectModel(account, [], modelId)).toBe(account);
    expect(withVerifiedProjectModel(account, [model], "other/id" as ProviderModelId)).toBe(account);
    const incompatible = { ...account, readiness: "incompatible" as const };
    expect(withVerifiedProjectModel(incompatible, [model], modelId)).toBe(incompatible);
  });
  it.each([
    ["win32", false, false],
    ["win32", true, true],
    ["darwin", false, true],
  ] as const)(
    "checks a selected Project model under the supported launch on %s (Strict %s)",
    async (platform, strict, expected) => {
      const f = driverFixture({ platform });
      const projectRoot = launchScratchDirectory();
      try {
        writeFileSync(
          join(projectRoot, "opencode.json"),
          JSON.stringify({ provider: { anthropic: { models: { "claude-sonnet": {} } } } }),
        );
        const list = f.driver.listProjectModels;
        if (!list) throw new Error("Missing project model listing");
        const models = await Effect.runPromise(
          list({
            instanceId,
            projectRoot,
            strict,
            verifyModelId: modelId,
            nativeSetup: {
              skills: true,
              projectCode: true,
              subagents: true,
              hooks: true,
              toolServers: true,
              webTools: true,
            },
          }),
        );
        expect(f.processInputs).toMatchObject([
          {
            cwd: projectRoot,
            strict: expected,
            mode: "work",
            executionPolicy: "approval-gated",
            projectConfig: true,
          },
        ]);
        expect(f.processInputs[0]?.permissions).toBeUndefined();
        expect(models).toMatchObject([{ id: modelId, verification: "verified" }]);
      } finally {
        rmSync(projectRoot, { recursive: true, force: true });
      }
    },
  );

  it("lets OpenCode load a trusted Project's own configuration outside Plan, and keeps it off while untrusted or in Plan", async () => {
    const launch = async (executionPolicy: "approval-gated" | "plan", projectCode: boolean) => {
      const fixture = launchDriver({ readOwnSetup: () => NO_OPENCODE_OWN_SETUP });
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const connection = yield* fixture.driver.acquire({
              instanceId,
              projectRoot: "/tmp/project",
              mode: "code",
            });
            yield* connection.start({
              sessionId,
              modelId,
              executionPolicy,
              nativeSetup: {
                subagents: true,
                webTools: true,
                skills: true,
                toolServers: executionPolicy !== "plan",
                hooks: executionPolicy !== "plan",
                projectCode,
              },
            });
          }),
        ),
      );
      return fixture.processInputs.at(-1);
    };

    expect((await launch("approval-gated", true))?.projectConfig).toBe(true);
    expect(await launch("approval-gated", false)).not.toHaveProperty("projectConfig");
    expect(await launch("plan", false)).not.toHaveProperty("projectConfig");
  });

  it("keeps Plan's denials and the outside-folder refusal over a Project rule that allows them", () => {
    const own = {
      rules: [
        { action: "edit", resource: "*", effect: "allow" as const },
        { action: "shell", resource: "*", effect: "allow" as const },
      ],
      toolServers: false,
      webTools: true,
    };
    const plan = sessionPermissionRules("plan", "code", undefined, [], true, own);
    expect(evaluatePermission([...plan], "edit")).toBe("deny");
    expect(evaluatePermission([...plan], "shell")).toBe("deny");
    expect(evaluatePermission([...plan], "external_directory")).toBe("deny");
  });

  it("adapts a 2.x event from data when properties is not an object", () => {
    expect(
      adaptOpenCodeEvent({
        type: "session.next.text.delta",
        properties: "not-an-object",
        data: {
          sessionID: "provider-session",
          messageID: "m",
          partID: "p",
          delta: "hello",
        },
      }),
    ).toEqual({
      type: "session.next.text.delta",
      properties: {
        sessionID: "provider-session",
        messageID: "m",
        partID: "p",
        delta: "hello",
      },
    });
  });

  it("reuses a retained OpenCode server and its tool bridge across consecutive turns with matching posture, and reaps it on close", async () => {
    let closedScopes = 0;
    const tool = { name: "octant_browser", inputSchema: { type: "object" } } as const;
    const fixture = driverFixture({
      events: [textEvent("provider-session", "ok"), idleEvent("provider-session")],
      process: {
        start: () =>
          Effect.acquireRelease(
            Effect.succeed({
              url: new URL("http://127.0.0.1:4096"),
              authorization: "Basic redacted",
              pid: process.pid,
              version: "2.4.1",
              isolatedConfiguration: true,
            }),
            () =>
              Effect.sync(() => {
                closedScopes += 1;
              }),
          ),
      },
    });
    try {
      const resumeCursor = await Effect.runPromise(
        Effect.scoped(
          fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
            Effect.flatMap((connection) =>
              Effect.gen(function* () {
                const stream = yield* connection.subscribe;
                const done = yield* Effect.forkChild(
                  Stream.runCollect(
                    stream.pipe(Stream.takeUntil((event) => event.kind === "completed")),
                  ),
                );
                const handle = yield* connection.start({
                  sessionId,
                  modelId,
                  executionPolicy: "approval-gated",
                  tools: [tool],
                });
                yield* connection.send({
                  sessionId,
                  prompt: "first turn",
                  attachments: [],
                  tools: [tool],
                });
                yield* Fiber.join(done);
                return handle.resumeCursor;
              }),
            ),
          ),
        ),
      );
      expect(resumeCursor).toBeDefined();
      expect(fixture.processInputs).toHaveLength(1);
      expect(closedScopes).toBe(0);
      expect(fixture.calls.filter((call) => call.startsWith("mcp.add:"))).toHaveLength(1);
      expect(fixture.calls.filter((call) => call.startsWith("mcp.disconnect:"))).toHaveLength(0);

      await Effect.runPromise(
        Effect.scoped(
          fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
            Effect.flatMap((connection) =>
              Effect.gen(function* () {
                const stream = yield* connection.subscribe;
                const done = yield* Effect.forkChild(
                  Stream.runCollect(
                    stream.pipe(Stream.takeUntil((event) => event.kind === "completed")),
                  ),
                );
                yield* connection.resume({
                  sessionId,
                  resumeCursor: resumeCursor ?? {
                    driverKind: "opencode",
                    value: "provider-session",
                  },
                  executionPolicy: "approval-gated",
                  tools: [tool],
                });
                yield* connection.send({
                  sessionId,
                  prompt: "second turn",
                  attachments: [],
                  tools: [tool],
                });
                yield* Fiber.join(done);
              }),
            ),
          ),
        ),
      );

      // Consecutive turn with identical posture reuses the exact warm server and tool bridge.
      expect(fixture.processInputs).toHaveLength(1);
      expect(closedScopes).toBe(0);
      expect(fixture.calls.filter((call) => call.startsWith("mcp.add:"))).toHaveLength(1);

      await fixture.registry.closeAll();
      expect(closedScopes).toBe(1);
      expect(fixture.calls.filter((call) => call.startsWith("mcp.disconnect:"))).toHaveLength(1);
    } finally {
      await fixture.registry.closeAll();
    }
  });

  it("tears down and respawns immediately when confinement posture, folder, or tool catalog changes on resume", async () => {
    let closedScopes = 0;
    const toolA = { name: "octant_browser", inputSchema: { type: "object" } } as const;
    const toolB = { name: "octant_canvas", inputSchema: { type: "object" } } as const;
    const fixture = driverFixture({
      events: [textEvent("provider-session", "ok"), idleEvent("provider-session")],
      process: {
        start: () =>
          Effect.acquireRelease(
            Effect.succeed({
              url: new URL("http://127.0.0.1:4096"),
              authorization: "Basic redacted",
              pid: process.pid,
              version: "2.4.1",
              isolatedConfiguration: true,
            }),
            () =>
              Effect.sync(() => {
                closedScopes += 1;
              }),
          ),
      },
    });
    try {
      const runTurn = (input: {
        readonly cursor?: ProviderResumeCursor;
        readonly executionPolicy: "approval-gated" | "plan";
        readonly tools: ReadonlyArray<typeof toolA | typeof toolB>;
      }) =>
        Effect.runPromise(
          Effect.scoped(
            fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
              Effect.flatMap((connection) =>
                Effect.gen(function* () {
                  const stream = yield* connection.subscribe;
                  const done = yield* Effect.forkChild(
                    Stream.runCollect(
                      stream.pipe(Stream.takeUntil((event) => event.kind === "completed")),
                    ),
                  );
                  const handle =
                    input.cursor === undefined
                      ? yield* connection.start({
                          sessionId,
                          modelId,
                          executionPolicy: input.executionPolicy,
                          tools: input.tools,
                        })
                      : yield* connection.resume({
                          sessionId,
                          resumeCursor: input.cursor,
                          executionPolicy: input.executionPolicy,
                          tools: input.tools,
                        });
                  yield* connection.send({
                    sessionId,
                    prompt: "turn",
                    attachments: [],
                    tools: input.tools,
                  });
                  yield* Fiber.join(done);
                  return handle.resumeCursor;
                }),
              ),
            ),
          ),
        );

      const cursor = await runTurn({ executionPolicy: "approval-gated", tools: [toolA] });
      expect(fixture.processInputs).toHaveLength(1);
      expect(closedScopes).toBe(0);

      // Narrowing executionPolicy to plan forces immediate teardown of the old server and a fresh launch.
      await runTurn({
        ...(cursor === undefined ? {} : { cursor }),
        executionPolicy: "plan",
        tools: [toolA],
      });
      expect(closedScopes).toBe(1);
      expect(fixture.processInputs).toHaveLength(2);

      // Changing tool catalog also tears down and respawns cleanly.
      await runTurn({
        ...(cursor === undefined ? {} : { cursor }),
        executionPolicy: "plan",
        tools: [toolB],
      });
      expect(closedScopes).toBe(2);
      expect(fixture.processInputs).toHaveLength(3);

      // Idle release (e.g. thread archive) reaps the remaining parked server immediately.
      await fixture.registry.releaseIdle();
      expect(closedScopes).toBe(3);
    } finally {
      await fixture.registry.closeAll();
    }
  });

  it("reaps a real spawned OpenCode server cleanly across reuse, posture change, and host shutdown", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-opencode-warm-real-")));
    const pidFile = join(root, ".fake-opencode-pids");
    const readPids = () =>
      existsSync(pidFile)
        ? readFileSync(pidFile, "utf8")
            .trim()
            .split("\n")
            .filter(Boolean)
            .map((line) => Number(line))
        : [];
    const alive = (pid: number) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    const binaryPath = join(root, "opencode-fixture");
    writeFileSync(binaryPath, `#!/bin/sh\nexec '${fakeCliPath}' "$@"\n`);
    chmodSync(binaryPath, 0o755);
    const live = makeOpenCodeProcessLive({
      platform: "win32",
      runtimeConfigResolver: async () => undefined,
      startupTimeoutMs: 10_000,
      windowsCatalogUnconfined: () => true,
    });
    const fixture = driverFixture({
      platform: "win32",
      sessionDirectory: root,
      events: [textEvent("provider-session", "ok"), idleEvent("provider-session")],
      process: { start: (input) => live.start({ ...input, binaryPath }) },
    });
    try {
      const runTurn = (input: {
        readonly cursor?: ProviderResumeCursor;
        readonly executionPolicy: "approval-gated" | "plan";
      }) =>
        Effect.runPromise(
          Effect.scoped(
            fixture.driver.acquire({ instanceId, projectRoot: root, mode: "code" }).pipe(
              Effect.flatMap((connection) =>
                Effect.gen(function* () {
                  const stream = yield* connection.subscribe;
                  const done = yield* Effect.forkChild(
                    Stream.runCollect(
                      stream.pipe(Stream.takeUntil((event) => event.kind === "completed")),
                    ),
                  );
                  const handle =
                    input.cursor === undefined
                      ? yield* connection.start({
                          sessionId,
                          modelId,
                          executionPolicy: input.executionPolicy,
                          strict: false,
                        })
                      : yield* connection.resume({
                          sessionId,
                          resumeCursor: input.cursor,
                          executionPolicy: input.executionPolicy,
                          strict: false,
                        });
                  yield* connection.send({
                    sessionId,
                    prompt: "turn",
                    attachments: [],
                    tools: [],
                  });
                  yield* Fiber.join(done);
                  return handle.resumeCursor;
                }),
              ),
            ),
          ),
        );

      const cursor = await runTurn({ executionPolicy: "approval-gated" });
      const afterFirst = readPids();
      expect(afterFirst).toHaveLength(1);
      const firstPid = afterFirst[0];
      expect(firstPid).toBeDefined();
      if (firstPid !== undefined) expect(alive(firstPid)).toBe(true);

      // Same posture reuses the same live child PID.
      await runTurn({
        ...(cursor === undefined ? {} : { cursor }),
        executionPolicy: "approval-gated",
      });
      expect(readPids()).toEqual(afterFirst);

      // Changing executionPolicy kills the first PID and starts a second PID.
      await runTurn({
        ...(cursor === undefined ? {} : { cursor }),
        executionPolicy: "plan",
      });
      const afterSwitch = readPids();
      expect(afterSwitch).toHaveLength(2);
      if (firstPid !== undefined) {
        await expect.poll(() => alive(firstPid), { timeout: 3_000 }).toBe(false);
      }

      // Host shutdown reaps the second PID cleanly.
      await fixture.registry.closeAll();
      for (const pid of afterSwitch) {
        await expect.poll(() => alive(pid), { timeout: 3_000 }).toBe(false);
      }
    } finally {
      await fixture.registry.closeAll();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

/** Calls one tool on a bridge's existing MCP session, as OpenCode would mid-turn. */
async function callBridgeTool(
  bridge: { readonly url: string; readonly session: string | null },
  name: string,
  meta: Readonly<Record<string, unknown>>,
): Promise<string> {
  const called = await fetch(bridge.url, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      ...(bridge.session === null ? {} : { "mcp-session-id": bridge.session }),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name, arguments: {}, _meta: meta },
    }),
  });
  return called.text();
}

type FixtureCommands =
  | ReadonlyArray<{ readonly name: string; readonly description?: string }>
  | ((root: string) => ReadonlyArray<{ readonly name: string; readonly description?: string }>);

function commandsAt(
  commands: FixtureCommands | undefined,
  root: string,
): ReadonlyArray<{ readonly name: string; readonly description?: string }> {
  return typeof commands === "function" ? commands(root) : (commands ?? []);
}

function launchDriver(
  options: {
    readonly worktreeProviders?: "refused";
    readonly worktreeSessionCreate?: "refused";
    readonly sessionDelete?: "refused";
    readonly events?: ReadonlyArray<OpenCodeEvent>;
    readonly launchScratch?: "unreported";
    readonly permissionPersistence?: "current-session" | "project-default";
    readonly eventsOnReply?: ReadonlyArray<Event> | ((requestId: string) => ReadonlyArray<Event>);
    readonly readOwnSetup?: () => OpenCodeOwnSetup;
    readonly commands?: FixtureCommands;
    readonly commandFailure?: "context-queued";
    readonly formCancel?: "refused";
    /** The launch reads the person's own OpenCode configuration. */
    readonly ownConfiguration?: true;
    readonly sessionPermissionsRefused?: ReadonlyArray<string>;
    readonly childSessions?: Readonly<
      Record<string, ReadonlyArray<{ readonly id: string; readonly permissions: unknown }>>
    >;
  } = {},
) {
  const launchScratch = launchScratchDirectory();
  const processInputs: OpenCodeProcessStartInput[] = [];
  const fixture = driverFixture({
    ...options,
    process: {
      start: (input) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            processInputs.push(input);
            return {
              ...(options.ownConfiguration === true
                ? { ownConfiguration: true as const }
                : { isolatedConfiguration: true as const }),
              authorization: "Basic redacted",
              pid: process.pid,
              version: options.ownConfiguration === true ? "opencode v2.4.1" : "opencode v2.0.22",
              ...(options.launchScratch === "unreported"
                ? {}
                : { temporaryDirectory: launchScratch }),
              url: new URL("http://127.0.0.1:1/"),
            };
          }),
          () => Effect.void,
        ),
    },
  });
  return { ...fixture, launchScratch, processInputs };
}

/** Starts one session and collects its events up to the turn's end. */
async function runTurn(
  fixture: Pick<ReturnType<typeof driverFixture>, "driver">,
  start: {
    readonly executionPolicy?: "approval-gated" | "full-access";
    readonly strict?: false;
  } = {},
) {
  const output = await Effect.runPromise(
    Effect.scoped(
      fixture.driver.acquire({ instanceId, projectRoot: "/tmp/project", mode: "code" }).pipe(
        Effect.flatMap((connection) =>
          Effect.gen(function* () {
            const stream = yield* connection.subscribe;
            const collector = yield* Effect.forkChild(
              Stream.runCollect(
                stream.pipe(
                  Stream.takeUntil((event) =>
                    ["completed", "failed", "interrupted"].includes(event.kind),
                  ),
                ),
              ),
            );
            yield* connection.start({
              sessionId,
              modelId,
              executionPolicy: start.executionPolicy ?? "approval-gated",
              ...(start.strict === false ? { strict: false } : {}),
            });
            return yield* Fiber.join(collector);
          }),
        ),
      ),
    ),
  );
  return Array.from(output);
}

function launchScratchDirectory(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), "octant-opencode-launch-")));
}

function driverFixture(
  options: {
    readonly isolatedConfiguration?: boolean;
    /** The launch ran with no Octant sandbox on Octant's private configuration. */
    readonly privateConfiguration?: true;
    /** The launch reads the person's own OpenCode configuration. */
    readonly ownConfiguration?: true;
    /** The launch ran outside Strict with no Octant sandbox, in Work or Code outside Plan. */
    readonly unsandboxed?: true;
    readonly process?: OpenCodeProcessPort;
    readonly events?: ReadonlyArray<OpenCodeEvent>;
    readonly permissionPersistence?:
      | "current-session"
      | "project-default"
      | (() => "current-session" | "project-default");
    readonly sessionDirectory?: string;
    readonly resumedSessionId?: string;
    /** OpenCode holds no session of the resumed id. */
    readonly sessionMissing?: true;
    readonly processFailure?: {
      readonly category: "invalid-configuration";
      readonly message: string;
    };
    readonly mcpSupported?: boolean;
    readonly streamEnd?: "hang" | "eof" | "throw";
    /** The confined server answers 500 for a directory inside a Git work tree. */
    readonly worktreeProviders?: "refused";
    /** The confined server refuses session create for a directory inside a Git work tree. */
    readonly worktreeSessionCreate?: "refused";
    /** The server refuses to delete a session. */
    readonly sessionDelete?: "refused";
    /** Streamed after an approval reply is sent and before that reply resolves. */
    readonly eventsOnReply?: ReadonlyArray<Event> | ((requestId: string) => ReadonlyArray<Event>);
    readonly readOwnSetup?: () => OpenCodeOwnSetup;
    /** The version a 2.x client reports: its process's, never a health route's. */
    readonly healthVersion?: string;
    /** OpenCode's own commands, as a runtime with the command routes lists them. */
    readonly commands?: FixtureCommands;
    /** The command route fails after the turn's context was queued. */
    readonly commandFailure?: "context-queued";
    /** The server refuses to cancel a form. */
    readonly formCancel?: "refused";
    /** The sessions whose rules the server refuses to set. */
    readonly sessionPermissionsRefused?: ReadonlyArray<string>;
    /** The subagent sessions the server holds under each session, with the rules each carries. */
    readonly childSessions?: Readonly<
      Record<string, ReadonlyArray<{ readonly id: string; readonly permissions: unknown }>>
    >;
    readonly protectedPaths?: { belowFullAccess: string[]; atFullAccess: string[] };
    readonly platform?: NodeJS.Platform;
    /** The driver reaches a server Octant did not start. */
    readonly external?: true;
  } = {},
) {
  const calls: string[] = [];
  const late = lateEvents();
  const catalogueRoots: string[] = [];
  const processInputs: OpenCodeProcessStartInput[] = [];
  /** The rules the launch carried when each session was created. */
  const createdPermissions: PermissionV2Ruleset[] = [];
  const launchScratch = launchScratchDirectory();
  const sessionPermissions: Array<ReadonlyArray<PermissionV2Ruleset[number]>> = [];
  const mcpBridges: Array<{ readonly url: string; readonly session: string | null }> = [];
  const permissionReplies: string[] = [];
  const questionReplies: string[] = [];
  const questionReplyAnswers: Array<ReadonlyArray<string | ReadonlyArray<string>>> = [];
  const abortedSessions: string[] = [];
  const registry = new ProviderRuntimeRegistry();
  const processPort = {
    start: () =>
      options.processFailure === undefined
        ? Effect.acquireRelease(
            Effect.sync(() => {
              calls.push("process.start");
              return {
                ...(options.isolatedConfiguration === false
                  ? {}
                  : { isolatedConfiguration: true as const }),
                ...(options.privateConfiguration === true
                  ? { privateConfiguration: true as const }
                  : {}),
                ...(options.ownConfiguration === true ? { ownConfiguration: true as const } : {}),
                ...(options.unsandboxed === true ? { unsandboxed: true as const } : {}),
                authorization: "Basic redacted",
                pid: process.pid,
                version: "opencode v2.0.22",
                temporaryDirectory: launchScratch,
                url: new URL("http://127.0.0.1:1/"),
              };
            }),
            () => Effect.void,
          )
        : Effect.fail(options.processFailure),
  };
  const session = providerSession(options.sessionDirectory ?? "/tmp/project");
  const sessionRoots: string[] = [];
  const promptModels: string[] = [];
  const client: OpenCodeClientPort = {
    predictNextMessage: async (id) => {
      calls.push("predict:" + id);
      return "Run the tests";
    },
    health: async () => ({ healthy: true, version: options.healthVersion ?? "opencode v2.0.22" }),
    providers: async () => providerList(),
    subscribe: async (signal) => {
      calls.push("event.subscribe");
      return options.eventsOnReply === undefined
        ? asyncIterable(options.events ?? [], signal, options.streamEnd ?? "hang")
        : lateIterable(options.events ?? [], signal, late);
    },
    createSession: async () => {
      const rules = [...(processInputs[processInputs.length - 1]?.permissions ?? [])];
      createdPermissions.push(rules);
      calls.push(`session.create:${rules[0]?.effect}`);
      const root = sessionRoots[sessionRoots.length - 1];
      if (
        options.worktreeSessionCreate === "refused" &&
        root !== undefined &&
        existsSync(join(root, ".git"))
      ) {
        throw new Error("opencode server POST /api/session -> 500");
      }
      return session;
    },
    getSession: async () => {
      if (options.sessionMissing === true) throw new Error("GET /api/session -> 404");
      return { ...session, id: options.resumedSessionId ?? session.id };
    },
    prompt: async ({ providerId, modelId: promptModel }) => {
      calls.push("session.promptAsync");
      promptModels.push(`${providerId}/${promptModel}`);
    },
    addMcpServer: async ({ name, url }) => {
      if (options.mcpSupported === false) throw new Error("MCP transport is unavailable");
      calls.push(`mcp.add:${name}`);
      const initialize = await fetch(url, {
        method: "POST",
        headers: {
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "probe-initialize",
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "fixture", version: "1" },
          },
        }),
      });
      if (!initialize.ok) throw new Error("MCP initialize failed");
      const session = initialize.headers.get("mcp-session-id");
      mcpBridges.push({ url, session });
      const listed = await fetch(url, {
        method: "POST",
        headers: {
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
          ...(session === null ? {} : { "mcp-session-id": session }),
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "probe-tools",
          method: "tools/list",
          params: {},
        }),
      });
      if (!listed.ok) throw new Error("MCP tools/list failed");
    },
    disconnectMcpServer: async (name) => {
      calls.push(`mcp.disconnect:${name}`);
    },
    abort: async (abortedSession) => {
      calls.push("session.abort");
      abortedSessions.push(abortedSession);
    },
    replyPermission: async (replySession, id, reply) => {
      calls.push(`permission.reply:${reply}`);
      permissionReplies.push(`${replySession}:${id}`);
      if (options.eventsOnReply === undefined) return;
      late.push(
        typeof options.eventsOnReply === "function"
          ? options.eventsOnReply(id)
          : options.eventsOnReply,
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    },
    replyQuestion: async (replySession, id, answers) => {
      calls.push(`question.reply:${answers.join("|")}`);
      questionReplyAnswers.push(answers);
      questionReplies.push(`${replySession}:${id}`);
    },
    setSessionPermissions: async (permissionSession, rules) => {
      if (options.sessionPermissionsRefused?.includes(permissionSession) === true) {
        throw new Error("session permissions -> 500");
      }
      calls.push(`session.permissions:${permissionSession}:${rules.length}`);
      sessionPermissions.push(rules);
    },
    childSessions: async (parent) => ({
      sessions: options.childSessions?.[parent] ?? [],
      complete: true,
    }),
    cancelForm: async (formSession, id) => {
      if (options.formCancel === "refused") throw new Error("form cancel -> 404");
      calls.push(`form.cancel:${formSession}:${id}`);
    },
    steer: async (steeredSession, message) => {
      calls.push(`session.steer:${steeredSession}:${message}`);
    },
    deleteSession: async (id) => {
      calls.push(`session.delete:${id}`);
      if (options.sessionDelete === "refused") throw new Error("session delete -> 500");
    },
    ...(options.commands === undefined
      ? {}
      : {
          commands: async () => {
            calls.push("command.list");
            return commandsAt(options.commands, "/tmp/project");
          },
          command: async ({ name, arguments: text, context }) => {
            calls.push(`session.command:${name}:${text}:${context === undefined ? "" : "context"}`);
            if (options.commandFailure === "context-queued") {
              throw new OpenCodeCommandNotRun("OpenCode 2 command failed with status 500.", true);
            }
          },
        }),
  };
  return {
    calls,
    promptModels,
    catalogueRoots,
    sessionRoots,
    processInputs,
    createdPermissions,
    sessionPermissions,
    permissionReplies,
    questionReplies,
    questionReplyAnswers,
    abortedSessions,
    /** Streams more events to a fixture started with `eventsOnReply`. */
    push: (events: ReadonlyArray<Event>) => late.push(events),
    mcpBridges,
    registry,
    driver: makeOpenCodeDriver({
      instanceId,
      binaryPath: "/opt/homebrew/bin/opencode",
      ...(options.platform === undefined ? {} : { platform: options.platform }),
      ...(options.external === undefined ? {} : { external: true }),
      process: {
        start: (input) => {
          processInputs.push(input);
          return (options.process ?? processPort).start(input);
        },
      },
      runtimeRegistry: registry,
      clientFactory: (runtime, root) => {
        sessionRoots.push(root);
        // Like the launch profile, which denies the host temporary directory
        // beneath `/private`: a 2.x server cannot read a probe marker outside
        // its own scratch directory.
        const scratch = runtime.temporaryDirectory;
        const unreadable =
          root.includes("octant-opencode-probe-") &&
          (scratch === undefined || !root.startsWith(`${scratch}/`));
        return {
          ...client,
          ...(client.commands === undefined
            ? {}
            : {
                commands: async () => {
                  calls.push(`command.list:${root}`);
                  return commandsAt(options.commands, root);
                },
              }),
          providers: async () => {
            catalogueRoots.push(root);
            if (options.worktreeProviders === "refused" && existsSync(join(root, ".git"))) {
              throw new Error("opencode server GET /api/provider -> 500");
            }
            if (unreadable) throw new Error("opencode server GET /api/provider -> 500");
            return client.providers();
          },
          createSession: unreadable
            ? async () => {
                throw new Error("opencode server POST /api/session -> 500");
              }
            : client.createSession,
        };
      },
      ...(options.readOwnSetup === undefined ? {} : { readOwnSetup: options.readOwnSetup }),
      ...(options.protectedPaths === undefined
        ? {}
        : {
            protectedPaths: () =>
              options.protectedPaths ?? { belowFullAccess: [], atFullAccess: [] },
          }),
      permissionPersistence: () =>
        typeof options.permissionPersistence === "function"
          ? options.permissionPersistence()
          : (options.permissionPersistence ?? "current-session"),
      clock: () => now,
      correlationId: () => "80000000-0000-4000-8000-000000000103",
      idleLeaseMs: 0,
    }),
  };
}

function providerList() {
  const model = {
    id: "claude-sonnet",
    providerID: "anthropic",
    name: "Claude Sonnet",
    api: { id: "x", url: "https://example.invalid", npm: "x" },
    capabilities: {
      temperature: true,
      reasoning: true,
      attachment: true,
      toolcall: true,
      input: { text: true, audio: false, image: true, video: false, pdf: true },
      output: { text: true, audio: false, image: false, video: false, pdf: false },
      interleaved: true,
    },
    cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
    limit: { context: 200000, output: 8192 },
    status: "active",
    options: {},
    headers: {},
    release_date: "2026-01-01",
    variants: { low: {}, high: {} },
  } as const;
  const provider: Provider = {
    id: "anthropic",
    name: "Anthropic",
    source: "config",
    env: [],
    options: {},
    models: { [model.id]: model },
  };
  return { all: [provider], connected: ["anthropic"] };
}

function providerSession(directory: string): Session {
  return {
    id: "provider-session",
    slug: "s",
    projectID: "p",
    directory,
    title: "t",
    version: "1",
    time: { created: 1, updated: 1 },
  };
}
function lateEvents() {
  const queued: Event[] = [];
  let wake: (() => void) | undefined;
  return {
    push: (events: ReadonlyArray<Event>) => {
      queued.push(...events);
      wake?.();
    },
    take: () => queued.splice(0),
    next: () => new Promise<void>((resolve) => (wake = resolve)),
  };
}

async function* lateIterable(
  events: ReadonlyArray<OpenCodeEvent>,
  signal: AbortSignal,
  late: ReturnType<typeof lateEvents>,
) {
  for (const event of events) yield event;
  const aborted = new Promise<void>((resolve) =>
    signal.addEventListener("abort", () => resolve(), { once: true }),
  );
  while (!signal.aborted) {
    for (const event of late.take()) yield event;
    await Promise.race([late.next(), aborted]);
  }
}

async function* asyncIterable(
  events: ReadonlyArray<OpenCodeEvent>,
  signal: AbortSignal,
  streamEnd: "hang" | "eof" | "throw",
) {
  for (const event of events) yield event;
  if (streamEnd !== "hang") {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  if (streamEnd === "throw") throw new Error("private stream detail");
  if (streamEnd === "eof") return;
  await new Promise<void>((resolve) =>
    signal.addEventListener("abort", () => resolve(), { once: true }),
  );
}

/** OpenCode's last-match rule over action and resource, `*` matching anything. */
function lastMatch(
  rules: ReadonlyArray<{
    readonly action: string;
    readonly resource: string;
    readonly effect: string;
  }>,
  action: string,
  resource: string,
): string | undefined {
  const matches = (pattern: string, value: string) =>
    new RegExp(
      `^${pattern
        .split("*")
        .map((part) => part.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"))
        .join(".*")}$`,
    ).test(value);
  let effect: string | undefined;
  for (const rule of rules) {
    if (matches(rule.action, action) && matches(rule.resource, resource)) effect = rule.effect;
  }
  return effect;
}

function evaluatePermission(
  rules: PermissionV2Ruleset,
  action: string,
): "allow" | "deny" | "ask" | undefined {
  return permissionEffect(rules, action);
}
function textEvent(id: string, delta: string): Event {
  return {
    type: "session.next.text.delta",
    properties: { id: "e", sessionID: id, messageID: "m", partID: "p", delta },
  } as unknown as Event;
}
function todoEvent(id: string, contents: ReadonlyArray<string>): Event {
  return {
    type: "todo.updated",
    properties: {
      sessionID: id,
      todos: contents.map((content) => ({ content, status: "pending", priority: "medium" })),
    },
  } as Event;
}
function idleEvent(id: string): Event {
  return { type: "session.idle", properties: { sessionID: id } } as Event;
}
function stepEndedEvent(
  sessionID: string,
  assistantMessageID: string,
  usage: {
    readonly input: number;
    readonly output: number;
    readonly reasoning: number;
    readonly cache: { readonly read: number; readonly write: number };
    readonly cost: number;
  },
): Event {
  return {
    id: `step-ended-${assistantMessageID}`,
    type: "session.next.step.ended",
    properties: {
      timestamp: 1,
      sessionID,
      assistantMessageID,
      finish: "stop",
      cost: usage.cost,
      tokens: {
        input: usage.input,
        output: usage.output,
        reasoning: usage.reasoning,
        cache: usage.cache,
      },
    },
  };
}
function permissionEvent(id: string, requestId: string): Event {
  return {
    type: "permission.v2.asked",
    properties: { id: requestId, sessionID: id, action: "edit", resources: ["*"] },
  } as unknown as Event;
}
function questionFormEvent(
  id: string,
  requestId: string,
  questions: ReadonlyArray<{
    readonly question: string;
    readonly options: ReadonlyArray<{ readonly label: string; readonly description?: string }>;
  }>,
): Event {
  // OpenCode asks through a form with one field per question.
  return {
    type: "form.created",
    properties: {
      form: {
        id: requestId,
        sessionID: id,
        metadata: { kind: "question" },
        fields: questions.map((question, index) => ({
          key: `q${index}`,
          type: "string",
          description: question.question,
          options: question.options,
        })),
      },
    },
  } as unknown as Event;
}
