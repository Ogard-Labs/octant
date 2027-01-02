import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeFolderlessThreadCommandResult, decodeFolderlessThreadView } from "@octant/contracts";
import { DEFAULT_FOLDER_ENVIRONMENT } from "@octant/host-runtime";
import { expect, it, onTestFinished, vi } from "vitest";
import { turnOnOctantHarness, withLocalWindow } from "../localWindow.test-support";

const modelId = "gpt-4o";
const commands = "/api/chat/commands";
const providers = "/api/providers/commands";

// Discovery and generation use real HTTP. Only the second answer asks to use a tool.
async function listenForText() {
  const calls: Array<{ path: string | undefined; body: string }> = [];
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.headers.authorization || request.headers["x-api-key"]) {
      response.writeHead(400).end();
      return;
    }
    if (request.method === "GET" && request.url?.endsWith("/models")) {
      response.end(JSON.stringify({ data: [{ id: modelId }] }));
      return;
    }
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      calls.push({ path: request.url, body });
      const message =
        calls.length === 2
          ? {
              role: "assistant",
              content: "Withhold this text",
              tool_calls: [{ type: "function", function: { name: "read", arguments: "{}" } }],
            }
          : { role: "assistant", content: "Take the train" };
      response.end(
        JSON.stringify({
          object: "chat.completion",
          choices: [{ index: 0, finish_reason: "stop", message }],
          usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
        }),
      );
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing loopback address.");
  const origin = `http://127.0.0.1:${address.port}`;
  const send = globalThis.fetch;
  const guard = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== origin) throw new Error("Outside the test provider.");
    return send(input, { ...init, redirect: "manual" });
  });
  onTestFinished(() => {
    guard.mockRestore();
  });
  return { baseUrl: origin + "/v1", calls };
}

it(
  "keeps Tools off history on its original text endpoint across a host restart",
  { timeout: 30_000 },
  async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "octant-tools-off-http-")));
    const directory = join(home, "data");
    vi.stubEnv("HOME", home);
    vi.stubEnv("OCTANT_DATA_DIR", directory);
    vi.stubEnv(DEFAULT_FOLDER_ENVIRONMENT, join(home, "Octant"));
    onTestFinished(() => {
      vi.unstubAllEnvs();
      rmSync(home, { recursive: true, force: true });
    });
    const { baseUrl, calls } = await listenForText();
    const instanceId = randomUUID();
    const probe = `/api/providers/${instanceId}/probe`;
    const configuration = {
      kind: "openai-compatible-http",
      baseUrl,
      authentication: "none",
      protocol: "chat-completions",
      manualModelIds: [],
    };
    const first = await withLocalWindow(directory, async ({ json }) => {
      await turnOnOctantHarness(json);
      await json(providers, "POST", {
        kind: "create-openai-compatible-provider",
        displayName: "Local text",
        instanceId,
        expectedVersion: 0,
        configuration,
      });
      await json(probe, "POST", {});
      const result = decodeFolderlessThreadCommandResult(
        await json(commands, "POST", {
          kind: THREAD_COMMAND.text.createToolsOff,
          title: "Plan a trip",
          providerInstanceId: instanceId,
          modelId,
          toolsOff: true,
        }),
      );
      if (result.kind !== "thread-created") throw new Error("Expected a text conversation.");
      const send = {
        kind: THREAD_COMMAND.text.sendToolsOffTurn,
        threadId: result.thread.id,
        expectedVersion: result.thread.version,
        prompt: "How should I travel?",
        submissionId: randomUUID(),
      };
      const reply = await json(commands, "POST", send);
      expect(reply).toMatchObject({
        kind: "turn-created",
        turn: { attempts: [{ outcome: "completed" }] },
      });
      return { send, reply };
    });

    await withLocalWindow(directory, async ({ json }) => {
      const { threadId } = first.send;
      const read = async () =>
        decodeFolderlessThreadView(await json(`/api/chat/threads/${threadId}`));
      const { thread } = await read();
      expect(thread).toMatchObject({ toolsOff: true, modelId, providerInstanceId: instanceId });
      expect(await json(commands, "POST", first.send)).toEqual(first.reply);
      await json(commands, "POST", { ...first.send, submissionId: randomUUID() }, 409);
      const next = {
        ...first.send,
        submissionId: randomUUID(),
        expectedVersion: thread.version,
        prompt: "When?",
      };
      await json(commands, "POST", { ...next, kind: THREAD_COMMAND.text.sendTurn }, 401);
      expect(calls).toHaveLength(1);
      expect(await json(commands, "POST", next)).toMatchObject({
        turn: {
          attempts: [
            { outcome: "failed", responseRefs: [], usage: { inputTokens: 4, outputTokens: 2 } },
          ],
        },
      });
      const after = await read();
      // Content bodies are keyed by random IDs. Their order is not turn order.
      expect(after.contents.map(({ body }) => body).sort()).toEqual(
        [first.send.prompt, "Take the train", next.prompt].sort(),
      );
      const followUp = {
        ...next,
        prompt: "Where?",
        submissionId: randomUUID(),
        expectedVersion: after.thread.version,
      };
      expect(await json(commands, "POST", followUp)).toMatchObject({
        turn: { attempts: [{ outcome: "completed" }] },
      });

      // The same account and a fresh catalogue at a new path cannot inherit the conversation.
      await json(providers, "POST", {
        kind: "change-openai-compatible-configuration",
        instanceId,
        expectedVersion: 1,
        configuration: { ...configuration, baseUrl: baseUrl + "/other" },
      });
      await json(probe, "POST", {});
      expect(
        await json(
          commands,
          "POST",
          {
            ...next,
            submissionId: randomUUID(),
            expectedVersion: (await read()).thread.version,
          },
          400,
        ),
      ).toMatchObject({
        category: "unsupported",
        message: expect.stringContaining("destination changed"),
      });
    });

    const user = (content: string) => ({ role: "user", content });
    const history = [user(first.send.prompt), { role: "assistant", content: "Take the train" }];
    expect(calls.map(({ path, body }) => ({ path, body: JSON.parse(body) }))).toEqual(
      [[user(first.send.prompt)], [...history, user("When?")], [...history, user("Where?")]].map(
        (messages) => ({
          path: "/v1/chat/completions",
          body: { model: modelId, messages, stream: false, max_completion_tokens: 1_024 },
        }),
      ),
    );
  },
);
