import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createMobileScratchProject,
  createMobileFolderThreadWithFirstTurn,
  executeMobileGoalLoopCommand,
  executeMobileThreadGoalCommand,
  loadMobileFolderlessThread,
  loadMobileFolderThread,
  loadMobileFolderTurns,
  mobileTextMessages,
  openMobileSideChat,
  prepareMobileSideChatReply,
  readMobileGoalLoop,
  readMobileThreadGoal,
  sendMobileFolderlessTurn,
  sendMobileFolderTurn,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { decodeThreadGoalCommand } from "@octant/contracts";
import { WORK_GOAL_LOOP_CEILING } from "@octant/domain";
import { DEFAULT_FOLDER_ENVIRONMENT } from "@octant/host-runtime";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { makePersistenceLive, Persistence } from "../persistence/persistenceService";
import {
  FIXTURE_MODEL,
  startFixtureProvider,
} from "../scriptedWorkflows/scriptedWorkflowRealHost.test-support";
import { startPairedTestHost } from "./pairedTestHost.test-support";
import { turnOnOctantHarness } from "../localWindow.test-support";

/*
 * The phone's own clients over signed sessions with a running host: the
 * listener, both route gates, the handlers, the journal and a provider that
 * answers, so neither a goal nor a Side Chat rests on a stand-in.
 */
it(
  "gives the host's person goals and a Side Chat on their phone, and a lower device neither",
  { timeout: 90_000 },
  async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "octant-paired-goals-")));
    const directory = join(home, "data");
    vi.stubEnv("HOME", home);
    vi.stubEnv("OCTANT_DATA_DIR", directory);
    vi.stubEnv(DEFAULT_FOLDER_ENVIRONMENT, join(home, "Octant"));
    onTestFinished(() => {
      vi.unstubAllEnvs();
      rmSync(home, { recursive: true, force: true });
    });
    const provider = await startFixtureProvider();
    onTestFinished(() => provider.close());
    provider.respond = (request) => ({
      kind: "text",
      text: request.userMessages.some((message) => message.includes("Which entrance"))
        ? "Use the north entrance."
        : "The plan is ready.",
    });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { journal } = yield* Persistence;
          const host = yield* startPairedTestHost(directory);
          yield* Effect.promise(async () => {
            const open = async (accessLevel: "full" | "approve-and-steer") => {
              const device = await host.pair("phone", accessLevel);
              const session = host.session(device);
              await session.connect();
              const transport: MobileRemoteTransport = {
                hostId: String(device.approval.hostId),
                authenticatedFetch(request) {
                  const connection = session.bridge.connection();
                  if (connection === undefined) throw new Error("Phone disconnected");
                  return connection.authenticatedFetch(request);
                },
              };
              return { transport, disconnect: () => session.bridge.disconnect() };
            };
            const person = await open("full");
            const lower = await open("approve-and-steer");
            const phone = person.transport;
            try {
              const providerInstanceId = randomUUID();
              await turnOnOctantHarness(host.json);
              await host.json("/api/providers/commands", "POST", {
                kind: "create-ollama-provider",
                instanceId: providerInstanceId,
                expectedVersion: 0,
                displayName: "Local fixture",
                configuration: { kind: "ollama-native-http", baseUrl: provider.baseUrl },
              });
              await host.json(`/api/providers/${providerInstanceId}/probe`, "POST", {});
              // A Side Chat is a Chat, which a computer makes only once it has a
              // default model for one, whoever asks.
              await host.json("/api/chat/commands", "POST", {
                kind: THREAD_COMMAND.text.updateSettings,
                expectedVersion: 0,
                defaultProviderInstanceId: providerInstanceId,
                defaultModelId: FIXTURE_MODEL,
                defaultResearchEnabled: false,
                defaultResearchRouting: "automatic",
                defaultPersonalityInstructions: "Be direct.",
              });
              const made = await createMobileScratchProject(phone, { title: "Museum visit" });
              if (made.status !== "created") throw new Error(made.message);
              const { threadId } = await createMobileFolderThreadWithFirstTurn({
                transport: phone,
                prompt: "Plan the museum visit.",
                projectId: made.project.projectId,
                bindingRevisionId: made.project.bindingRevisionId,
                providerInstanceId,
                modelId: FIXTURE_MODEL,
              });
              const workFinished = (turns: number) =>
                vi.waitFor(
                  async () => {
                    const read = await loadMobileFolderTurns(phone, threadId);
                    expect(read.turns).toHaveLength(turns);
                    expect(read.turns.at(-1)?.status).toBe("completed");
                  },
                  { timeout: 20_000 },
                );
              await workFinished(1);

              expect(await readMobileThreadGoal(phone, threadId)).toMatchObject({
                status: "ready",
                projection: { goal: null },
              });
              const created = await executeMobileThreadGoalCommand(
                phone,
                decodeThreadGoalCommand({
                  kind: "create-thread-goal",
                  threadId,
                  expectedVersion: 0,
                  goalId: randomUUID(),
                  revisionId: randomUUID(),
                  objective: "Finish the visit plan",
                  budget: {},
                }),
              );
              if (created.status !== "updated") throw new Error(created.message);
              const { goal } = created.projection;
              expect(
                journal
                  .replayAggregateType({
                    aggregateType: "thread-goal",
                    afterSequence: 0,
                    limit: 10,
                  })
                  .at(-1)?.actor.kind,
              ).toBe("remote-device");
              // Without a budget the host refuses a loop, and says so.
              expect(
                await executeMobileGoalLoopCommand(phone, {
                  kind: "start-goal-loop",
                  threadId: goal.threadId,
                  expectedVersion: 0 as never,
                  loopId: randomUUID() as never,
                  goalId: goal.id,
                  ceiling: WORK_GOAL_LOOP_CEILING,
                  trigger: { kind: "continuous" },
                }),
              ).toMatchObject({ status: "refused", stale: false });
              expect(await readMobileGoalLoop(phone, threadId)).toMatchObject({
                status: "ready",
                projection: { loop: null },
              });

              const opened = await openMobileSideChat(phone, threadId);
              if (opened.status !== "opened") throw new Error(`Side Chat ${opened.status}`);
              expect(await openMobileSideChat(phone, threadId)).toEqual(opened);
              const sidecarThreadId = String(opened.sidecar.sidecarThreadId);
              const empty = await loadMobileFolderlessThread(phone, sidecarThreadId);
              await sendMobileFolderlessTurn({
                transport: phone,
                threadId: sidecarThreadId,
                expectedVersion: empty.thread.version,
                prompt: "Which entrance?",
              });
              const reply = await vi.waitFor(
                async () => {
                  const view = await loadMobileFolderlessThread(phone, sidecarThreadId);
                  const found = mobileTextMessages(view).find(
                    (message) => message.targets?.reply !== undefined,
                  );
                  expect(found?.content.body).toBe("Use the north entrance.");
                  return found?.targets?.reply;
                },
                { timeout: 20_000 },
              );
              if (reply === undefined) throw new Error("The Side Chat gave no reply.");
              const prepared = await prepareMobileSideChatReply(phone, {
                sidecarThreadId,
                sourceThreadId: threadId,
                ...reply,
              });
              if (prepared.status !== "prepared") throw new Error("The reply was not prepared.");
              expect(prepared.prepared.text).toContain("Use the north entrance.");
              // Preparing sent nothing to the source; the person's own send carries it.
              expect((await loadMobileFolderTurns(phone, threadId)).turns).toHaveLength(1);
              await sendMobileFolderTurn({
                transport: phone,
                thread: await loadMobileFolderThread(phone, threadId),
                prompt: prepared.prepared.text,
                sideChatReturns: [prepared.prepared.reference],
              });
              await workFinished(2);

              expect((await readMobileThreadGoal(lower.transport, threadId)).status).toBe(
                "refused",
              );
              expect((await readMobileGoalLoop(lower.transport, threadId)).status).toBe("refused");
              expect((await openMobileSideChat(lower.transport, threadId)).status).toBe(
                "unavailable",
              );
            } finally {
              person.disconnect();
              lower.disconnect();
            }
          });
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
  },
);
