import { describe, expect, it } from "vitest";
import { CANVAS_SCHEMA_VERSION, decodeCanvasBlock } from "@octant/contracts/canvas";
import {
  createFlowRuntimeState,
  dismissCanvasFlowOverlay,
  replayCanvasFlowScenario,
  setFlowFormValue,
  settleCanvasFlowAsync,
  stepCanvasFlowPrototype,
} from "./canvasFlowRuntime";

function samplePrototype() {
  const formMockup = decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "screen-form",
    kind: "mockup",
    device: "phone",
    title: "Sign up",
    nodes: [
      {
        nodeId: "email",
        component: "form-field",
        label: "Email",
        validation: {
          required: true,
          pattern: "email",
          errorMessage: "Enter a valid email address.",
        },
      },
      { nodeId: "submit", component: "button", label: "Submit" },
      { nodeId: "help", component: "button", label: "Help" },
    ],
  });
  const modalMockup = decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "screen-help",
    kind: "mockup",
    device: "phone",
    title: "Help modal",
    nodes: [{ nodeId: "close", component: "button", label: "Close" }],
  });
  const doneMockup = decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "screen-done",
    kind: "mockup",
    device: "phone",
    title: "Done",
    nodes: [{ nodeId: "ok", component: "heading", label: "Welcome!" }],
  });
  const failMockup = decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "screen-fail",
    kind: "mockup",
    device: "phone",
    title: "Error",
    nodes: [{ nodeId: "retry", component: "button", label: "Retry" }],
  });
  const flow = decodeCanvasBlock({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    blockId: "flow-1",
    kind: "flow",
    title: "Signup Flow",
    screens: [
      { screenId: "form", blockId: "screen-form" },
      { screenId: "help", blockId: "screen-help" },
      { screenId: "done", blockId: "screen-done" },
      { screenId: "fail", blockId: "screen-fail" },
    ],
    edges: [
      {
        edgeId: "open-help",
        fromScreenId: "form",
        toScreenId: "help",
        fromNodeId: "help",
        action: "open-overlay",
      },
      {
        edgeId: "submit-edge",
        fromScreenId: "form",
        toScreenId: "done",
        fromNodeId: "submit",
        action: "submit-form",
        validateScreen: true,
        asyncOutcome: {
          defaultOutcome: "success",
          failureScreenId: "fail",
          delayMs: 300,
        },
      },
      {
        edgeId: "retry-edge",
        fromScreenId: "fail",
        toScreenId: "form",
        fromNodeId: "retry",
        action: "navigate",
      },
    ],
    scenarios: [
      {
        scenarioId: "flaky-submit",
        name: "Fail then succeed",
        startScreenId: "form",
        initialValues: { email: "person@example.com" },
        edgeOutcomes: { "submit-edge": ["failure", "success"] },
      },
    ],
  });
  if (flow.kind !== "flow") throw new Error("expected flow");
  return { flow, blocks: [formMockup, modalMockup, doneMockup, failMockup, flow] };
}

describe("canvasFlowRuntime", () => {
  it("blocks form submission on validation errors, supports overlays with dismiss, and settles async transitions", () => {
    const { flow, blocks } = samplePrototype();
    let state = createFlowRuntimeState(flow);

    // Invalid empty email stays on form with inline validation error
    state = stepCanvasFlowPrototype({ block: flow, blocks, state, edgeId: "submit-edge" });
    expect(state.currentScreenId).toBe("form");
    expect(state.validationErrors["email"]).toBe("Enter a valid email address.");

    // Open and dismiss overlay stack
    state = stepCanvasFlowPrototype({ block: flow, blocks, state, edgeId: "open-help" });
    expect(state.overlayStack).toEqual(["help"]);
    state = dismissCanvasFlowOverlay(state);
    expect(state.overlayStack).toEqual([]);

    // Fill valid email, trigger async submit, and settle to done
    state = setFlowFormValue(state, "email", "ada@example.com");
    state = stepCanvasFlowPrototype({ block: flow, blocks, state, edgeId: "submit-edge" });
    expect(state.pendingAsync?.outcome).toBe("success");
    state = settleCanvasFlowAsync(state);
    expect(state.currentScreenId).toBe("done");
  });

  it("deterministically replays a scripted failure-then-retry recovery scenario", () => {
    const { flow, blocks } = samplePrototype();
    const afterFirstFailure = replayCanvasFlowScenario({
      block: flow,
      blocks,
      scenarioId: "flaky-submit",
      edgeIds: ["submit-edge"],
    });
    expect(afterFirstFailure.currentScreenId).toBe("fail");

    const afterRetry = replayCanvasFlowScenario({
      block: flow,
      blocks,
      scenarioId: "flaky-submit",
      edgeIds: ["submit-edge", "retry-edge", "submit-edge"],
    });
    expect(afterRetry.currentScreenId).toBe("done");
  });
});
