import type {
  CanvasBlock,
  CanvasFlowBlock,
  CanvasFlowEdge,
  CanvasFlowScenario,
  CanvasMockupBlock,
  CanvasMockupFieldValidation,
} from "@octant/contracts/canvas";

export interface FlowPendingAsync {
  readonly edgeId: string;
  readonly toScreenId: string;
  readonly loadingScreenId?: string;
  readonly failureScreenId?: string;
  readonly delayMs: number;
  readonly outcome: "success" | "failure";
}

export interface FlowRuntimeState {
  readonly currentScreenId: string;
  readonly overlayStack: ReadonlyArray<string>;
  readonly formValues: Readonly<Record<string, string | boolean>>;
  readonly validationErrors: Readonly<Record<string, string>>;
  readonly pendingAsync?: FlowPendingAsync;
  readonly scenarioId?: string;
  readonly edgeCallCounts: Readonly<Record<string, number>>;
  readonly history: ReadonlyArray<string>;
  readonly statusMessage?: string;
}

const VALIDATION_PATTERNS: Readonly<
  Record<NonNullable<CanvasMockupFieldValidation["pattern"]>, RegExp>
> = {
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  number: /^-?\d+(?:\.\d+)?$/,
  currency: /^\$?\d+(?:,\d{3})*(?:\.\d{1,2})?$/,
  url: /^https?:\/\/[^\s/$.?#].[^\s]*$/i,
  date: /^\d{4}-\d{2}-\d{2}$/,
};

/**
 * Initialize a deterministic FlowPlayer state from the flow's first screen or
 * a named `CanvasFlowScenario`.
 */
export function createFlowRuntimeState(
  block: CanvasFlowBlock,
  scenarioId?: string,
): FlowRuntimeState {
  const scenario: CanvasFlowScenario | undefined =
    scenarioId === undefined
      ? undefined
      : block.scenarios?.find((candidate) => String(candidate.scenarioId) === scenarioId);
  const startScreenId = String(scenario?.startScreenId ?? block.screens[0]?.screenId ?? "");
  return {
    currentScreenId: startScreenId,
    overlayStack: [],
    formValues: scenario?.initialValues === undefined ? {} : { ...scenario.initialValues },
    validationErrors: {},
    ...(scenario === undefined ? {} : { scenarioId: String(scenario.scenarioId) }),
    edgeCallCounts: {},
    history: startScreenId === "" ? [] : [startScreenId],
  };
}

/**
 * Evaluate closed-pattern declarative field validation rules on a mockup screen.
 */
export function validateFlowMockupScreen(
  mockup: CanvasMockupBlock,
  formValues: Readonly<Record<string, string | boolean>>,
): Readonly<Record<string, string>> {
  const errors: Record<string, string> = {};
  for (const node of mockup.nodes) {
    const rule = node.validation;
    if (rule === undefined) continue;
    const key = String(node.nodeId);
    const rawVal = formValues[key] ?? (node.component === "checkbox" || node.component === "toggle" ? node.on : node.value);
    if (typeof rawVal === "boolean") {
      if (rule.required === true && !rawVal) {
        errors[key] = rule.errorMessage;
      }
      continue;
    }
    const text = (rawVal ?? "").trim();
    if (rule.required === true && text.length === 0) {
      errors[key] = rule.errorMessage;
      continue;
    }
    if (text.length === 0) continue;
    if (rule.minLength !== undefined && text.length < rule.minLength) {
      errors[key] = rule.errorMessage;
      continue;
    }
    if (rule.maxLength !== undefined && text.length > rule.maxLength) {
      errors[key] = rule.errorMessage;
      continue;
    }
    if (rule.pattern !== undefined && !VALIDATION_PATTERNS[rule.pattern].test(text)) {
      errors[key] = rule.errorMessage;
    }
  }
  return errors;
}

function findScreenMockup(
  block: CanvasFlowBlock,
  blocks: ReadonlyArray<CanvasBlock>,
  screenId: string,
): CanvasMockupBlock | undefined {
  const screen = block.screens.find((s) => String(s.screenId) === screenId);
  if (screen === undefined) return undefined;
  const source = blocks.find(
    (b): b is CanvasMockupBlock =>
      b.kind === "mockup" && String(b.blockId) === String(screen.blockId),
  );
  return source;
}

export function setFlowFormValue(
  state: FlowRuntimeState,
  nodeId: string,
  value: string | boolean,
): FlowRuntimeState {
  const nextErrors = { ...state.validationErrors };
  delete nextErrors[nodeId];
  return {
    ...state,
    formValues: { ...state.formValues, [nodeId]: value },
    validationErrors: nextErrors,
  };
}

export function dismissCanvasFlowOverlay(state: FlowRuntimeState): FlowRuntimeState {
  if (state.overlayStack.length === 0) return state;
  return {
    ...state,
    overlayStack: state.overlayStack.slice(0, -1),
    validationErrors: {},
  };
}

/**
 * Advance a declarative UX prototype along one named edge, enforcing form
 * validation, overlay stack pushes/dismissals, and async loading/failure states.
 */
export function stepCanvasFlowPrototype(input: {
  readonly block: CanvasFlowBlock;
  readonly blocks: ReadonlyArray<CanvasBlock>;
  readonly state: FlowRuntimeState;
  readonly edgeId: string;
}): FlowRuntimeState {
  const { block, blocks, state, edgeId } = input;
  const edge: CanvasFlowEdge | undefined = block.edges.find(
    (candidate) => String(candidate.edgeId) === edgeId,
  );
  if (edge === undefined) return state;

  const action = edge.action ?? "navigate";
  const activeScreenId = state.overlayStack.at(-1) ?? state.currentScreenId;

  if (edge.validateScreen === true || action === "submit-form") {
    const mockup = findScreenMockup(block, blocks, activeScreenId);
    if (mockup !== undefined) {
      const errors = validateFlowMockupScreen(mockup, state.formValues);
      if (Object.keys(errors).length > 0) {
        return {
          ...state,
          validationErrors: errors,
          statusMessage: "Please fix the highlighted fields before continuing.",
        };
      }
    }
  }

  const prevCount = state.edgeCallCounts[edgeId] ?? 0;
  const nextCounts = { ...state.edgeCallCounts, [edgeId]: prevCount + 1 };

  if (action === "dismiss-overlay") {
    return {
      ...dismissCanvasFlowOverlay(state),
      edgeCallCounts: nextCounts,
    };
  }

  if (edge.asyncOutcome !== undefined) {
    const scenario =
      state.scenarioId === undefined
        ? undefined
        : block.scenarios?.find((s) => String(s.scenarioId) === state.scenarioId);
    const scripted = scenario?.edgeOutcomes?.[edgeId];
    const outcome =
      scripted?.[prevCount] ??
      scripted?.at(-1) ??
      edge.asyncOutcome.defaultOutcome;
    return {
      ...state,
      validationErrors: {},
      edgeCallCounts: nextCounts,
      pendingAsync: {
        edgeId,
        toScreenId: String(edge.toScreenId),
        ...(edge.asyncOutcome.loadingScreenId === undefined
          ? {}
          : { loadingScreenId: String(edge.asyncOutcome.loadingScreenId) }),
        ...(edge.asyncOutcome.failureScreenId === undefined
          ? {}
          : { failureScreenId: String(edge.asyncOutcome.failureScreenId) }),
        delayMs: edge.asyncOutcome.delayMs ?? 600,
        outcome,
      },
      statusMessage: "Loading…",
    };
  }

  if (action === "open-overlay") {
    const overlayId = String(edge.toScreenId);
    return {
      ...state,
      overlayStack: [...state.overlayStack, overlayId],
      validationErrors: {},
      edgeCallCounts: nextCounts,
      history: [...state.history, overlayId],
    };
  }

  const nextScreenId = String(edge.toScreenId);
  return {
    ...state,
    currentScreenId: nextScreenId,
    overlayStack: [],
    validationErrors: {},
    edgeCallCounts: nextCounts,
    history: [...state.history, nextScreenId],
  };
}

/**
 * Settle an in-flight async transition to either its success target screen or
 * its failure/recovery state.
 */
export function settleCanvasFlowAsync(state: FlowRuntimeState): FlowRuntimeState {
  const pending = state.pendingAsync;
  if (pending === undefined) return state;
  const { pendingAsync: _cleared, ...rest } = state;
  if (pending.outcome === "failure") {
    if (pending.failureScreenId !== undefined) {
      return {
        ...rest,
        currentScreenId: pending.failureScreenId,
        overlayStack: [],
        history: [...state.history, pending.failureScreenId],
        statusMessage: "Action failed. You can retry from here.",
      };
    }
    return {
      ...rest,
      statusMessage: "Action failed. Retry to try again.",
    };
  }
  return {
    ...rest,
    currentScreenId: pending.toScreenId,
    overlayStack: [],
    history: [...state.history, pending.toScreenId],
    statusMessage: "Completed.",
  };
}

/**
 * Deterministically replay a scenario through a sequence of edge triggers,
 * automatically settling async transitions between steps.
 */
export function replayCanvasFlowScenario(input: {
  readonly block: CanvasFlowBlock;
  readonly blocks: ReadonlyArray<CanvasBlock>;
  readonly scenarioId?: string;
  readonly edgeIds: ReadonlyArray<string>;
}): FlowRuntimeState {
  let state = createFlowRuntimeState(input.block, input.scenarioId);
  for (const edgeId of input.edgeIds) {
    state = stepCanvasFlowPrototype({
      block: input.block,
      blocks: input.blocks,
      state,
      edgeId,
    });
    if (state.pendingAsync !== undefined) {
      state = settleCanvasFlowAsync(state);
    }
  }
  return state;
}
