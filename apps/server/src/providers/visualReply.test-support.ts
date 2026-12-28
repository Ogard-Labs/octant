import {
  decodeProviderSessionId,
  type CanvasDesignBlock,
  type ProviderInstanceId,
  type ThreadRoute,
} from "@octant/contracts";
import { importCanvasHtmlPage } from "@octant/domain";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import { Effect, Fiber, Stream } from "effect";
import { expect } from "vitest";
import { reopenSavedVisual } from "../canvas/savedVisual.test-support";
import { createHtmlVisualTools } from "../canvas/htmlVisualTools";
import { isTerminalTurnEvent, subscribeThenSend } from "./providerEventDelivery";

export const seatmeterVisual = {
  operation: "render",
  title: "Seatmeter",
  height: 320,
  html:
    '<label>Seats<input type="range" id="seats" value="5"></label><output id="cost"></output>' +
    '<script>const compare=()=>cost.textContent=[12*seats.value,40+5*seats.value].join(" vs ");seats.oninput=compare;compare()</script>',
} as const;

// The scripted native endpoint and the opt-in live providers use the same
// prompt and saving path. Browser interaction is covered separately.
async function runVisualTurn(
  driver: ProviderDriver,
  instanceId: ProviderInstanceId,
  projectRoot: string,
  mode: ThreadRoute,
  publish: (title: string, block: CanvasDesignBlock) => string,
) {
  const sessionId = decodeProviderSessionId(crypto.randomUUID());
  let published = 0;
  const replies: string[] = [];
  const tools = createHtmlVisualTools({
    mode,
    previewHtml: async () => ({
      status: "unavailable",
      message: "Browser checks run separately. Render a self-contained visual.",
    }),
    renderInlineHtml: async ({ html, title }) => {
      const imported = importCanvasHtmlPage(html, {
        blockId: "inline-visual",
        title,
        theme: "workspace",
      });
      if (imported.status !== "imported")
        return { status: "refused", message: "Invalid inline HTML" };
      const canvasId = publish(title, imported.block);
      published += 1;
      return { status: "rendered", canvasId };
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
              prompt,
            }),
          });
          return yield* Fiber.join(events);
        }),
      ).pipe(Effect.timeout("120 seconds")),
    );
    expect(outcome.at(-1)).toBe("completed");
    // A provider can finish a text answer even when it never used the tool.
    // Report only event kinds and dispositions, never prompts or reply text.
    expect(published, JSON.stringify({ events: [...new Set(outcome)], replies })).toBe(1);
  } finally {
    await tools.close?.();
  }
}

const prompt =
  "Show me an interactive cost comparison called Seatmeter right here in this reply. Plan A is $12 per seat per month. Plan B is $40 per month plus $5 per seat. Include a slider that updates both totals as I move it. Keep it small, self-contained and usable offline. Publish it once, even if preview is unavailable. No files or external data.";

export async function verifySavedVisualReply(
  driver: ProviderDriver,
  instanceId: ProviderInstanceId,
  projectRoot: string,
  mode: ThreadRoute,
  executable?: string,
) {
  const block = await reopenSavedVisual(mode, "Seatmeter", (publish) =>
    runVisualTurn(driver, instanceId, projectRoot, mode, publish),
  );
  // Use the isolated browser for the opt-in live check. The ordinary scripted
  // provider tests do not depend on Chromium.
  if (executable) {
    const { exerciseSavedSlider } = await import("../canvas/savedVisualInteraction.test-support");
    await exerciseSavedSlider(block, executable);
  }

  expect(
    block.frames.some(
      (frame) => /type\s*=\s*["']?range/i.test(frame.html) && /input/i.test(frame.html),
    ),
  ).toBe(true);
}
