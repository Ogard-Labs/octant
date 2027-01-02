import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import {
  decodeBindingReceiptId,
  decodeProjectCommandResult,
  decodeProjectHookResults,
  decodeShellBootstrap,
  decodeFolderThreadCommandResult,
  decodeFolderThreadTranscript,
  decodeFolderTurnLookupResult,
  LOCAL_HOST_ID,
  PROJECT_HOOK_RESULTS_PATH,
} from "@octant/contracts";
import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { makePersistenceLive, Persistence } from "../persistence/persistenceService";
import { OCTANT_CAPABILITY_ECHO_TOOL_NAME } from "../providers/openAiToolEncoding";
import { startOctantServer, type ServeOptions } from "../server";
import { liveWorkFileWatchPort } from "../folder/workFileWatchPort";
import { turnOnOctantHarness } from "../localWindow.test-support";

const modelId = "hook-fixture:latest";
const personPrompt = "Start the Project hook test.";
const hookPrompt = "Follow up on the observed Project file change.";
const reply = "The fixture turn completed.";

async function startProvider(onTurn: (ordinal: number) => Promise<void>) {
  const prompts: Array<ReadonlyArray<string>> = [];
  const errors: Array<unknown> = [];
  const server = createServer(async (request, response) => {
    const json = (data: unknown) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(data));
    };
    try {
      if (request.method === "GET" && request.url === "/api/version") {
        return json({ version: "0.1.0" });
      }
      if (request.method === "GET" && request.url === "/api/tags") {
        return json({ models: [{ name: modelId, model: modelId }] });
      }
      if (request.method === "POST" && request.url === "/api/show") {
        request.resume();
        return json({
          capabilities: ["completion", "tools"],
          model_info: { "test.context_length": 65536 },
        });
      }
      if (request.method === "POST" && request.url === "/api/chat") {
        const body = JSON.parse(await text(request)) as {
          readonly messages: ReadonlyArray<{ readonly role: string; readonly content: string }>;
        };
        const userMessages = body.messages
          .filter(({ role }) => role === "user")
          .map(({ content }) => content);
        let message;
        if (userMessages.some((content) => content.includes(OCTANT_CAPABILITY_ECHO_TOOL_NAME))) {
          message = {
            role: "assistant",
            content: "",
            tool_calls: [
              {
                function: { name: OCTANT_CAPABILITY_ECHO_TOOL_NAME, arguments: { echo: "ready" } },
              },
            ],
          };
        } else {
          prompts.push(userMessages);
          await onTurn(prompts.length);
          message = { role: "assistant", content: reply };
        }
        response.setHeader("content-type", "application/x-ndjson");
        response.end(
          `${JSON.stringify({ model: modelId, message, done: true, done_reason: "stop" })}\n`,
        );
        return;
      }
      response.writeHead(404).end();
    } catch (error) {
      errors.push(error);
      response.writeHead(500).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") {
    server.close();
    throw new Error("The fixture provider did not bind to loopback.");
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    prompts,
    errors,
    close: () => {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      return closed;
    },
  };
}

it("starts two host follow-up turns for observed Work file changes and reports the limit", async () => {
  const directory = await mkdtemp(join(tmpdir(), "octant-hook-follow-ups-"));
  const root = join(directory, "project");
  const hostUrl = "http://127.0.0.1:13773";
  const windowId = randomUUID();
  const projectId = randomUUID();
  const threadId = randomUUID();
  const providerInstanceId = randomUUID();
  const requestId = randomUUID();
  const hookId = randomUUID();
  const desktopSecret = randomBytes(32).toString("base64url");
  const capability = randomBytes(32).toString("base64url");
  const rendererIdentity = randomBytes(32).toString("base64url");
  let dispatch: ServeOptions["fetch"] | undefined;
  const request = (path: string, method: "GET" | "POST", body?: unknown) => {
    if (dispatch === undefined) throw new Error("The test host has not started.");
    return dispatch(
      new Request(`${hostUrl}${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          ...(path.startsWith("/api/desktop/")
            ? { "x-octant-desktop-secret": desktopSecret }
            : {
                "x-octant-window-capability": capability,
                "x-octant-renderer-identity": rendererIdentity,
              }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  };
  const json = async (path: string, method: "GET" | "POST", body?: unknown): Promise<unknown> => {
    const response = await request(path, method, body);
    const result: unknown = await response.json();
    expect(response.ok, `${path}: ${JSON.stringify(result)}`).toBe(true);
    return result;
  };

  // Wait for the host's real watcher to receive the change before replying.
  // File notifications can arrive after writeFile resolves.
  const observed = new Set<string>();
  const watch = liveWorkFileWatchPort.watch;
  const watchSpy = vi
    .spyOn(liveWorkFileWatchPort, "watch")
    .mockImplementation((folder, change, fail) =>
      watch(
        folder,
        (path) => {
          change(path);
          if (path !== undefined) observed.add(path);
        },
        fail,
      ),
    );
  let provider: Awaited<ReturnType<typeof startProvider>> | undefined;
  try {
    await mkdir(root);
    const fixture = await startProvider(async (ordinal) => {
      if (ordinal > 3) return;
      const path = `change-${ordinal}.txt`;
      await writeFile(join(root, path), `Change during provider turn ${ordinal}\n`);
      await vi.waitFor(() => expect(observed.has(path)).toBe(true), { timeout: 3000 });
    });
    provider = fixture;
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { journal } = yield* Persistence;
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 0,
            desktopBridgeSecret: desktopSecret,
            serve: ({ fetch }) => {
              dispatch = fetch;
              return { url: new URL(hostUrl), stop: () => undefined };
            },
          });
          yield* Effect.promise(async () => {
            const registration = await request("/api/desktop/window-authorities", "POST", {
              windowId,
              capability,
              rendererIdentity,
            });
            expect(registration.status).toBe(204);
            const receipt = await json("/api/desktop/project-binding-receipts", "POST", {
              windowId,
              projectType: "work",
              path: root,
            });
            if (typeof receipt !== "object" || receipt === null || !("receiptId" in receipt)) {
              throw new Error("The Project binding receipt is unavailable.");
            }
            const created = decodeProjectCommandResult(
              await json("/api/projects/commands", "POST", {
                kind: "create-work-project",
                projectId,
                expectedVersion: 0,
                hostId: LOCAL_HOST_ID,
                name: "Hook test",
                receiptId: decodeBindingReceiptId(receipt.receiptId),
              }),
            );
            if (created.kind !== "work-project-created")
              throw new Error("Work Project creation failed.");
            const { project } = created;
            const bindingRevisionId = project.bindingHistory.at(-1)?.revisionId;
            if (bindingRevisionId === undefined)
              throw new Error("The Work Project has no binding.");
            const shell = decodeShellBootstrap(await json("/api/shell/bootstrap", "POST"));
            await json("/api/shell/commands", "POST", {
              kind: "apply-workspace-operation",
              windowId,
              expectedVersion: shell.workspaceVersion,
              operation: {
                kind: "switch-project-surface",
                mode: "work",
                surface: {
                  kind: "project",
                  id: randomUUID(),
                  projectId,
                  mode: "work",
                  title: project.name,
                },
              },
            });
            expect(
              await json("/api/projects/commands", "POST", {
                kind: "set-project-hooks",
                projectId,
                expectedVersion: project.version,
                hooks: [
                  {
                    id: hookId,
                    name: "Review changes",
                    enabled: true,
                    event: "after-turn",
                    action: { kind: "prompt", text: hookPrompt },
                    onFailure: "report",
                  },
                ],
              }),
            ).toMatchObject({ kind: "project-hooks-changed" });
            await turnOnOctantHarness(json);
            expect(
              await json("/api/providers/commands", "POST", {
                kind: "create-ollama-provider",
                instanceId: providerInstanceId,
                expectedVersion: 0,
                displayName: "Loopback fixture",
                configuration: { kind: "ollama-native-http", baseUrl: fixture.baseUrl },
              }),
            ).toMatchObject({ kind: "provider-created" });
            const thread = decodeFolderThreadCommandResult(
              await json("/api/work/threads/commands", "POST", {
                kind: THREAD_COMMAND.folder.create,
                threadId,
                projectId,
                title: "Review file changes",
                providerInstanceId,
                modelId,
                hostId: LOCAL_HOST_ID,
                bindingRevisionId,
                workingDirectory: ".",
                access: "ask-first",
                strict: false,
              }),
            );
            expect(thread).toMatchObject({ kind: "thread-created", thread: { id: threadId } });

            const turn = decodeFolderTurnLookupResult(
              await json("/api/work/turns", "POST", {
                kind: THREAD_COMMAND.folder.startTurn,
                requestId,
                threadId,
                turnId: randomUUID(),
                prompt: personPrompt,
                authority: {
                  hostId: LOCAL_HOST_ID,
                  projectId,
                  bindingRevisionId,
                  workingDirectory: ".",
                  confinementPosture: "project-root-confined",
                  providerInstanceId,
                  modelId,
                },
              }),
            );
            if (turn.kind !== "accepted") throw new Error(`The person turn was ${turn.kind}.`);

            const resultsPath = `${PROJECT_HOOK_RESULTS_PATH}?mode=work&threadId=${threadId}`;
            const readRuns = async () =>
              decodeProjectHookResults(await json(resultsPath, "GET")).runs;
            await vi.waitFor(
              async () => {
                expect(fixture.errors).toEqual([]);
                const runs = await readRuns();
                expect(runs.map((run) => run.followUp)).toContain("limit-reached");
              },
              { timeout: 10_000 },
            );
            const { turns } = decodeFolderThreadTranscript(
              await json(`/api/work/turns/transcript/${threadId}`, "GET"),
            );
            const runs = await readRuns();
            expect(turns.map((entry) => entry.prompt)).toEqual([
              personPrompt,
              hookPrompt,
              hookPrompt,
            ]);
            expect(turns[0]?.requestId).toBe(requestId);
            expect(runs).toHaveLength(3);
            turns.forEach((entry, index) => {
              expect(entry).toMatchObject({
                status: "completed",
                authority: turn.turn.authority,
                capabilities: turn.turn.capabilities,
                wroteFiles: { paths: [`change-${index + 1}.txt`] },
              });
              expect(runs.find((run) => run.operationId === entry.requestId)).toMatchObject({
                hookId,
                followUp: index < 2 ? "started" : "limit-reached",
              });
            });
            expect(fixture.prompts).toEqual([
              expect.arrayContaining([expect.stringContaining(personPrompt)]),
              expect.arrayContaining([expect.stringContaining(hookPrompt)]),
              expect.arrayContaining([expect.stringContaining(hookPrompt)]),
            ]);
            const admissions = journal
              .replayAggregateTypeForThread({
                aggregateType: "work-turn",
                threadId,
                afterSequence: 0,
                limit: 100,
              })
              .filter((event) => event.eventName === "thread.folder.turn-accepted@1");
            expect(admissions.map((event) => event.actor.kind)).toEqual([
              "local-user",
              "system",
              "system",
            ]);
          });
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
  } finally {
    watchSpy.mockRestore();
    try {
      await provider?.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}, 30_000);
