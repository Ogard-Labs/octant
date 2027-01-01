import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeFolderlessThreadCommandResult, decodeFolderlessThreadView } from "@octant/contracts";
import { DEFAULT_FOLDER_ENVIRONMENT } from "@octant/host-runtime";
import { expect, it, onTestFinished, vi } from "vitest";
import { turnOnOctantHarness, withLocalWindow } from "../localWindow.test-support";

const baseUrl = "http://127.0.0.1:11434";
const commands = "/api/chat/commands";

// Requires a local, installed text model. Never pull a model or choose one by default.
it.skipIf(process.env.OCTANT_OLLAMA_TOOLS_OFF_SMOKE !== "1")(
  "keeps a local model text-only through a host restart and a retried send",
  async () => {
    const modelId = process.env.OCTANT_OLLAMA_MODEL;
    if (!modelId || !/^[a-z0-9._-]+:[a-z0-9._-]+$/i.test(modelId) || /cloud/i.test(modelId))
      throw new Error("Set OCTANT_OLLAMA_MODEL to an installed local model with a tag.");
    const home = realpathSync(mkdtempSync(join(tmpdir(), "octant-tools-off-ollama-")));
    const directory = join(home, "data");
    vi.stubEnv("HOME", home);
    vi.stubEnv("OCTANT_DATA_DIR", directory);
    vi.stubEnv(DEFAULT_FOLDER_ENVIRONMENT, join(home, "Octant"));
    const send = globalThis.fetch;
    const requests: unknown[] = [];
    const guard = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (
        url.origin !== baseUrl ||
        !["/api/version", "/api/tags", "/api/show", "/api/chat"].includes(url.pathname)
      )
        throw new Error("Unexpected request outside local model discovery and chat.");
      expect(new Headers(init?.headers).has("authorization")).toBe(false);
      if (url.pathname === "/api/chat") {
        const request: unknown = JSON.parse(String(init?.body));
        requests.push(request);
        const user = { role: "user", content: expect.any(String) };
        expect(request).toEqual({
          model: modelId,
          stream: true,
          options: { num_ctx: expect.any(Number), num_predict: expect.any(Number) },
          messages:
            requests.length === 1
              ? [user]
              : [user, { role: "assistant", content: expect.any(String) }, user],
        });
      }
      return send(input, { ...init, redirect: "manual" });
    });
    onTestFinished(() => {
      guard.mockRestore();
      vi.unstubAllEnvs();
      rmSync(home, { recursive: true, force: true });
    });

    const instanceId = randomUUID();
    const first = await withLocalWindow(directory, async ({ json }) => {
      await turnOnOctantHarness(json);
      await json("/api/providers/commands", "POST", {
        kind: "create-ollama-provider",
        instanceId,
        expectedVersion: 0,
        displayName: "Local text",
        configuration: { kind: "ollama-native-http", baseUrl },
      });
      await json(`/api/providers/${instanceId}/probe`, "POST", {});
      const result = decodeFolderlessThreadCommandResult(
        await json(commands, "POST", {
          kind: THREAD_COMMAND.text.createToolsOff,
          title: "A trip by train",
          providerInstanceId: instanceId,
          modelId,
          toolsOff: true,
        }),
      );
      if (result.kind !== "thread-created") throw new Error("Expected a text conversation.");
      const turn = {
        kind: THREAD_COMMAND.text.sendToolsOffTurn,
        threadId: result.thread.id,
        expectedVersion: result.thread.version,
        submissionId: randomUUID(),
        prompt: "Name one European city to visit by train. Reply with its name only.",
      };
      const reply = await json(commands, "POST", turn);
      expect(reply).toMatchObject({ turn: { attempts: [{ outcome: "completed" }] } });
      return { turn, reply };
    });

    await withLocalWindow(directory, async ({ json }) => {
      const view = decodeFolderlessThreadView(
        await json(`/api/chat/threads/${first.turn.threadId}`),
      );
      expect(view.thread).toMatchObject({
        toolsOff: true,
        modelId,
        providerInstanceId: instanceId,
      });
      expect(await json(commands, "POST", first.turn)).toEqual(first.reply);
      const next = {
        ...first.turn,
        expectedVersion: view.thread.version,
        submissionId: randomUUID(),
        prompt: "Which country is it in? Reply with its name only.",
      };
      await json(commands, "POST", { ...next, kind: THREAD_COMMAND.text.sendTurn }, 401);
      expect(requests).toHaveLength(1);
      expect(await json(commands, "POST", next)).toMatchObject({
        turn: { attempts: [{ outcome: "completed" }] },
      });
      const question = { role: "user", content: first.turn.prompt };
      expect(requests).toMatchObject([
        { messages: [question] },
        {
          messages: [
            question,
            { role: "assistant", content: expect.stringMatching(/\S/) },
            { role: "user", content: next.prompt },
          ],
        },
      ]);
    });
  },
  300_000,
);
