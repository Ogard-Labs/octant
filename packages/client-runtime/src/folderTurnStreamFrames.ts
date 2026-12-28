import type { FolderTurnState, FolderTurnStreamFrame } from "@octant/contracts";

/**
 * The turns a Work view holds, with one live frame put in them. Only the turn
 * the frame is about becomes a new object, so the rows of the others stay as
 * they are. A frame for a turn the view does not hold, or one that changes no
 * turn, gives `turns` itself back; only a settled turn can add itself.
 */
export function applyFolderTurnStreamFrame(
  turns: ReadonlyArray<FolderTurnState>,
  frame: FolderTurnStreamFrame,
): ReadonlyArray<FolderTurnState> {
  if (frame.kind === "snapshot-required" || frame.kind === "compaction-settled") return turns;
  const index = turns.findIndex(
    (turn) =>
      String(turn.requestId) ===
      String(frame.kind === "turn-settled" ? frame.turn.requestId : frame.requestId),
  );
  if (frame.kind === "turn-settled") {
    if (index === -1) return [...turns, frame.turn];
    const next = turns.slice();
    next[index] = frame.turn;
    return next;
  }
  if (frame.kind === "turn-tasks") {
    if (index === -1) return turns;
    const current = turns[index];
    if (current === undefined) return turns;
    const next = turns.slice();
    next[index] = { ...current, tasks: frame.tasks };
    return next;
  }
  if (frame.kind === "turn-tools") {
    if (index === -1) return turns;
    const current = turns[index];
    if (current === undefined) return turns;
    const next = turns.slice();
    next[index] = {
      ...current,
      toolSteps: frame.toolSteps,
      ...(frame.toolStepsTruncated ? { toolStepsTruncated: true } : {}),
      ...(frame.toolStepsSkipped === undefined ? {} : { toolStepsSkipped: frame.toolStepsSkipped }),
    };
    return next;
  }
  if (frame.kind === "turn-tool-step") {
    if (index === -1) return turns;
    const current = turns[index];
    if (current === undefined) return turns;
    // One step a frame, put in the turn's list by its tool call id.
    const toolSteps = (current.toolSteps ?? []).slice();
    const changed = frame.toolStep;
    if (changed !== undefined) {
      const stepIndex = toolSteps.findIndex((step) => step.toolCallId === changed.toolCallId);
      if (stepIndex === -1) toolSteps.push(changed);
      else toolSteps[stepIndex] = changed;
    }
    const next = turns.slice();
    next[index] = {
      ...current,
      ...(toolSteps.length === 0 ? {} : { toolSteps }),
      ...(frame.toolStepsTruncated ? { toolStepsTruncated: true } : {}),
      ...(frame.toolStepsSkipped === undefined ? {} : { toolStepsSkipped: frame.toolStepsSkipped }),
      ...(frame.reasoningMs === undefined ? {} : { reasoningMs: frame.reasoningMs }),
    };
    return next;
  }
  if (frame.kind === "turn-loop-noticed" || frame.kind === "turn-loop-stopped") {
    if (index === -1) return turns;
    const current = turns[index];
    if (current === undefined) return turns;
    const next = turns.slice();
    next[index] = { ...current, loopNotice: frame.notice };
    return next;
  }
  if (frame.kind === "turn-stall-noticed") {
    if (index === -1) return turns;
    const current = turns[index];
    if (current === undefined) return turns;
    const next = turns.slice();
    next[index] = { ...current, stallNotice: frame.notice };
    return next;
  }
  if (frame.kind === "provider-retry" || frame.kind === "provider-retry-cleared") return turns;
  if (index === -1) return turns;
  const current = turns[index];
  if (current === undefined) return turns;
  const assistantIndex = current.transcript.findIndex((entry) => entry.role === "assistant");
  const previousText = current.transcript[assistantIndex]?.text ?? current.response ?? "";
  const text = previousText + frame.text;
  const transcript = current.transcript.slice();
  const assistant = { role: "assistant" as const, text, status: "running" as const };
  if (assistantIndex === -1) transcript.push(assistant);
  else transcript[assistantIndex] = assistant;
  const next = turns.slice();
  next[index] = { ...current, status: "running", response: text, transcript };
  return next;
}
