import {
  decodeProviderSessionId,
  type ProviderInstanceId,
  type OctantMode,
} from "@octant/contracts";
import { importCanvasHtmlPage } from "@octant/domain";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import { Effect, Fiber, Stream } from "effect";
import { expect } from "vitest";
import { budgetVisualHtml } from "../canvas/htmlVisualFixture.test-support";
import { createHtmlVisualTools, HTML_VISUAL_TOOL_NAME } from "../canvas/htmlVisualTools";
import { isTerminalTurnEvent, subscribeThenSend } from "./providerEventDelivery";

// One live request with an in-memory publication target. The Chromium suites
// cover preview and interaction independently, without a provider account.
export async function verifyVisualReply(
  driver: ProviderDriver,
  instanceId: ProviderInstanceId,
  projectRoot: string,
  mode: OctantMode,
) {
  const sessionId = decodeProviderSessionId(crypto.randomUUID());
  const published: string[] = [];
  const replies: string[] = [];
  const tools = createHtmlVisualTools({
    mode,
    previewHtml: async () => ({
      status: "unavailable",
      message: "Browser checks run separately. Render the supplied self-contained HTML.",
    }),
    renderInlineHtml: async ({ html }) => {
      const imported = importCanvasHtmlPage(html, {
        blockId: "inline-visual",
        theme: "workspace",
      });
      if (imported.status !== "imported")
        return { status: "refused", message: "Invalid inline HTML" };
      published.push(html);
      return { status: "rendered", canvasId: crypto.randomUUID() };
    },
  });

  try {
    const outcome = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const probe = yield* driver.probe({ instanceId });
          const model = probe.models[0];
          if (probe.readiness !== "ready" || !model)
            throw new Error("An authenticated provider with a model is required");
          const connection = yield* driver.acquire({ instanceId, projectRoot, mode });
          yield* connection.start({
            sessionId,
            modelId: model.id,
            executionPolicy: "approval-gated",
            singleUse: true,
            tools: tools.definitions,
          });
          const events = yield* subscribeThenSend({
            connection,
            consume: (stream) =>
              stream.pipe(
                Stream.tap((event) =>
                  Effect.gen(function* () {
                    if (event.kind !== "tool-request") return;
                    const execution = yield* Effect.promise((signal) =>
                      tools.execute({ name: event.toolName, inputJson: event.inputJson, signal }),
                    );
                    replies.push(execution.isError ? "refused" : "answered");
                    yield* connection.answerTool({
                      sessionId,
                      requestId: event.requestId,
                      resultJson: JSON.stringify(execution.result),
                      isError: execution.isError === true,
                    });
                  }),
                ),
                Stream.takeUntil(isTerminalTurnEvent),
                Stream.map((event) => event.kind),
                Stream.runCollect,
              ),
            send: connection.send({
              sessionId,
              attachments: [],
              tools: tools.definitions,
              prompt: `Use only ${HTML_VISUAL_TOOL_NAME} to render an interactive budget control above your reply. Publish it once. Browser preview is unavailable for this test. Use this self-contained HTML exactly: ${budgetVisualHtml} Then reply: Published.`,
            }),
          });
          return yield* Fiber.join(events);
        }),
      ).pipe(Effect.timeout("120 seconds")),
    );
    expect(outcome.at(-1)).toBe("completed");
    // A provider can finish a text answer even when it never used the tool.
    // Report only event kinds and dispositions, never prompts or reply text.
    expect(published, JSON.stringify({ events: [...new Set(outcome)], replies })).toHaveLength(1);
    expect(published[0]).toContain("<button");
    expect(published[0]).toContain("75");
  } finally {
    await tools.close?.();
  }
}
