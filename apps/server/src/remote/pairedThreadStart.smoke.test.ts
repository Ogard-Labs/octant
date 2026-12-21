import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import {
  createMobileCodeFromPrompt,
  createMobileScratchProject,
  createRemoteProductFetch,
  fetchMobileCodeProjects,
  loadMobileCodeConversation,
  MobileCodeCreationFailure,
  type MobileCodeDeliveryTargetProposal,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { createCodeClient } from "@octant/client-runtime/code-client";
import { decodeCodeDeliveryTarget, decodeCodeThreadId } from "@octant/contracts";
import { DEFAULT_FOLDER_ENVIRONMENT } from "@octant/host-runtime";
import { makePersistenceLive } from "../persistence/persistenceService";
import {
  FIXTURE_MODEL,
  startFixtureProvider,
} from "../scriptedWorkflows/scriptedWorkflowRealHost.test-support";
import { startPairedTestHost } from "./pairedTestHost.test-support";

type Host = Effect.Success<ReturnType<typeof startPairedTestHost>>;
type Device = Awaited<ReturnType<Host["pair"]>>;
type Devices = { readonly phone: Device; readonly browser: Device };

function withHost<T>(
  directory: string,
  devices: Devices | undefined,
  run: (
    host: Host,
    devices: Devices,
    phone: MobileRemoteTransport,
    browser: ReturnType<typeof createCodeClient>,
  ) => Promise<T>,
) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const host = yield* startPairedTestHost(directory);
        return yield* Effect.promise(async () => {
          const paired = devices ?? {
            phone: await host.pair("phone", "full"),
            browser: await host.pair("browser", "full"),
          };
          const phone = host.session(paired.phone);
          const browser = host.session(paired.browser);
          try {
            await phone.connect();
            await browser.connect();
            return await run(
              host,
              paired,
              {
                hostId: paired.phone.approval.hostId,
                authenticatedFetch(request) {
                  const connection = phone.bridge.connection();
                  if (connection === undefined) throw new Error("Phone disconnected");
                  return connection.authenticatedFetch(request);
                },
              },
              createCodeClient({
                baseUrl: "http://127.0.0.1",
                windowCapability: "",
                threadEvents: "poll",
                fetch: createRemoteProductFetch({ bridge: browser.bridge }),
              }),
            );
          } finally {
            phone.bridge.disconnect();
            browser.bridge.disconnect();
          }
        });
      }),
    ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
  );
}

it(
  "reconciles a phone's first send with the browser and desktop after a host restart",
  { timeout: 90_000 },
  async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "octant-paired-start-")));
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
    const prompt = "Plan a day in Bergen by train.";
    const answer = "Start at Bergen station.";
    provider.respond = () => ({ kind: "text", text: answer });
    const providerInstanceId = randomUUID();
    const first = await withHost(
      directory,
      undefined,
      async ({ json }, devices, phone, browser) => {
        await json("/api/providers/commands", "POST", {
          kind: "create-ollama-provider",
          instanceId: providerInstanceId,
          expectedVersion: 0,
          displayName: "Local itinerary fixture",
          configuration: { kind: "ollama-native-http", baseUrl: provider.baseUrl },
        });
        await json(`/api/providers/${providerInstanceId}/probe`, "POST", {});
        const created = await createMobileScratchProject(phone, {
          title: prompt,
          projectType: "code",
        });
        if (created.status !== "created") throw new Error(created.message);
        if (!("root" in created.project)) throw new Error("Expected a private Code folder");
        const draft = {
          project: created.project,
          providerInstanceId,
          modelId: FIXTURE_MODEL,
          prompt,
          confirmDeliveryTarget: async (proposal: MobileCodeDeliveryTargetProposal) =>
            decodeCodeDeliveryTarget({
              branchIntent: proposal.branchIntent,
              remoteName: proposal.remoteName,
              proposedBaseRepository: proposal.proposedBaseRepository,
              proposedBaseBranch: proposal.proposedBaseBranch,
              outcomeKind: proposal.suggestedOutcomeKind,
              confirmedAt: new Date().toISOString(),
            }),
        };
        // Lose only the successful reply. The real host has already accepted the turn.
        let lost = false;
        const transport: MobileRemoteTransport = {
          hostId: phone.hostId,
          async authenticatedFetch(request) {
            const response = await phone.authenticatedFetch(request);
            if (
              !response.ok ||
              request.path !== "/api/code/commands" ||
              typeof request.body !== "string"
            ) {
              return response;
            }
            // The route accepts both setup commands and provider operations.
            const command: unknown = JSON.parse(request.body);
            if (
              command &&
              typeof command === "object" &&
              "kind" in command &&
              command.kind === "start-provider-turn"
            ) {
              lost = true;
              await response.body?.cancel();
              throw new Error("Reply lost");
            }
            return response;
          },
        };
        const retry = await createMobileCodeFromPrompt({ ...draft, transport }).then(
          () => {
            throw new Error("Expected the first reply to be lost");
          },
          (cause: unknown) => {
            if (!(cause instanceof MobileCodeCreationFailure)) throw cause;
            return cause.retry;
          },
        );
        expect(lost).toBe(true);
        const threadId = decodeCodeThreadId(retry.threadId);
        await vi.waitFor(
          async () => {
            const history = await browser.conversationWindow?.(threadId, { limit: 10 });
            expect(history?.turns).toMatchObject([
              { operationId: retry.operationId, status: "completed" },
            ]);
          },
          { timeout: 20_000, interval: 250 },
        );
        const view = await browser.thread(threadId);
        expect(view.thread.projectId).toBe(created.project.projectId);
        expect(view.checkout.kind).toBe("plain-folder");
        return { devices, draft, retry, threadId, checkoutId: view.checkout.id };
      },
    );
    await withHost(directory, first.devices, async ({ json, admin }, devices, phone, browser) => {
      const { draft, retry, threadId, checkoutId } = first;
      const row = await createMobileCodeFromPrompt({ ...draft, transport: phone, retry });
      expect(row.threadId).toBe(threadId);
      const history = await loadMobileCodeConversation(phone, threadId);
      expect(history.turns).toMatchObject([
        { operationId: retry.operationId, prompt, assistant: [answer] },
      ]);
      expect((await browser.thread(threadId)).checkout.id).toBe(checkoutId);
      expect(await json("/api/code/bootstrap")).toMatchObject({
        threads: [{ id: threadId, projectId: draft.project.projectId }],
        checkouts: [{ id: checkoutId, kind: "plain-folder" }],
      });
      const lowered = await admin("devices/access-level", {
        deviceId: devices.phone.approval.deviceId,
        accessLevel: "read-only",
      });
      expect(lowered.status).toBe(201);
      expect(
        await createMobileScratchProject(phone, { title: "Second trip", projectType: "code" }),
      ).toMatchObject({ status: "refused", reason: "unauthorized" });
      // A refused write must leave an authenticated reader and exactly one folder.
      expect(await fetchMobileCodeProjects(phone, [], { includeScratch: true })).toMatchObject([
        { projectId: draft.project.projectId },
      ]);
      expect((await browser.conversationWindow?.(threadId, { limit: 10 }))?.turns).toMatchObject([
        { operationId: retry.operationId, status: "completed" },
      ]);
    });
    expect(provider.requestsMarked(prompt)).toHaveLength(1);
    expect(provider.errors).toEqual([]);
  },
);
