import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import {
  createMobileCheckoutThreadWithFirstTurn,
  createMobileScratchProject,
  followMobileCodeOperation,
  loadMobileCheckoutConversation,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { CodeOperationStreamFrame } from "@octant/contracts";
import { DEFAULT_FOLDER_ENVIRONMENT } from "@octant/host-runtime";
import { makePersistenceLive } from "../persistence/persistenceService";
import {
  FIXTURE_MODEL,
  startFixtureProvider,
} from "../scriptedWorkflows/scriptedWorkflowRealHost.test-support";
import { startPairedTestHost } from "./pairedTestHost.test-support";
import { turnOnOctantHarness } from "../localWindow.test-support";

/** A reply the test writes piece by piece. */
function writtenReply() {
  const pieces: string[] = [];
  let finished = false;
  let wake = (): void => undefined;
  const changed = () => wake();
  return {
    say: (piece: string) => {
      pieces.push(piece);
      changed();
    },
    finish: () => {
      finished = true;
      changed();
    },
    async *[Symbol.asyncIterator]() {
      for (;;) {
        const piece = pieces.shift();
        if (piece !== undefined) yield piece;
        else if (finished) return;
        else await new Promise<void>((resolve) => (wake = resolve));
      }
    },
  };
}

it(
  "sends a paired phone each word of a running checkout turn on the one stream it opened, until the phone may no longer read",
  { timeout: 90_000 },
  async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "octant-paired-follow-")));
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
    let reply = writtenReply();
    provider.respond = () => ({ kind: "stream", pieces: reply });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const host = yield* startPairedTestHost(directory);
          yield* Effect.promise(async () => {
            const paired = await host.pair("phone", "full");
            const session = host.session(paired);
            await session.connect();
            const phone: MobileRemoteTransport = {
              hostId: paired.approval.hostId,
              authenticatedFetch(request) {
                const connection = session.bridge.connection();
                if (connection === undefined) throw new Error("Phone disconnected");
                return connection.authenticatedFetch(request);
              },
            };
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

            /** A turn that has written its first words, followed from there. */
            const startAndFollow = async (prompt: string) => {
              const created = await createMobileScratchProject(phone, {
                title: prompt,
                projectType: "code",
              });
              if (created.status !== "created") throw new Error(created.message);
              if (!("root" in created.project)) throw new Error("Expected a private Code folder");
              const row = await createMobileCheckoutThreadWithFirstTurn({
                project: created.project,
                providerInstanceId,
                modelId: FIXTURE_MODEL,
                prompt,
                transport: phone,
              });
              reply.say("One");
              const operationId = await vi.waitFor(
                async () => {
                  const turn = (await loadMobileCheckoutConversation(phone, row.threadId)).turns.at(
                    -1,
                  );
                  if (turn?.reply !== "One") throw new Error("Nothing was written yet.");
                  return String(turn.operationId);
                },
                { timeout: 20_000, interval: 50 },
              );
              const frames: CodeOperationStreamFrame[] = [];
              const followed = followMobileCodeOperation({
                transport: phone,
                threadId: row.threadId,
                operationId,
                afterCursor: 0,
                onFrames: (batch) => frames.push(...batch),
              });
              const written = () => frames.map((frame) => frame.displayText ?? "").join("");
              const brings = (text: string) =>
                vi.waitFor(() => expect(written()).toBe(text), { timeout: 4_000, interval: 5 });
              await brings("One");
              return { followed, brings };
            };

            const first = await startAndFollow("Count to four.");
            // Written after the request that opened the stream returned.
            reply.say(", two");
            await first.brings("One, two");
            // Longer than the computer waits for a frame at a time.
            await new Promise((resolve) => setTimeout(resolve, 5_500));
            reply.say(", three");
            await first.brings("One, two, three");
            reply.say(", four.");
            reply.finish();
            await first.brings("One, two, three, four.");
            expect(await first.followed).toEqual({ status: "closed" });

            reply = writtenReply();
            const second = await startAndFollow("Count again.");
            const revoked = await host.admin("devices/revoke", {
              deviceId: paired.approval.deviceId,
            });
            expect(revoked.ok).toBe(true);
            await second.followed.catch(() => undefined);
            reply.say(", two");
            await expect(second.brings("One, two")).rejects.toThrow();
            reply.finish();
            session.bridge.disconnect();
          });
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
    );
    expect(provider.errors).toEqual([]);
  },
);
