import { summarizeStepArgument } from "@octant/domain/live-turn-policy";

/** What a failed call's row says when nothing safe to show says more. */
export const TOOL_FAILED = "Tool failed.";

/** One sentence in a step's row; the call's record keeps the whole result. */
const REASON_MAX_CHARACTERS = 240;

/** Octant names every tool of its own this way; a connector's tool never is. */
const OCTANT_OWN_TOOL = /^(?:mcp__octant__)?octant_/;

const EXIT_CODE_LINE = /^Exit code (\d{1,3})\s*$/;

const TOOL_USE_ERROR = /^<tool_use_error>([\s\S]*?)(?:<\/tool_use_error>|$)/;

function sentence(text: string): string | undefined {
  return summarizeStepArgument(text.trim(), REASON_MAX_CHARACTERS);
}

export function exitCodeReason(exitCode: number): string {
  return `The command exited with code ${exitCode}.`;
}

/**
 * Why one of Octant's own tools refused or failed, from the answer Octant
 * wrote. A code such as `tool-unavailable` is for the model, so an answer that
 * holds only codes names nothing here.
 */
export function octantToolReason(toolName: string, resultJson: string): string | undefined {
  if (!OCTANT_OWN_TOOL.test(toolName)) return undefined;
  let answer: unknown;
  try {
    // The answer is one line of JSON; a file the call returned follows on the next.
    answer = JSON.parse(resultJson.split("\n", 1)[0] ?? "");
  } catch {
    return undefined;
  }
  if (typeof answer !== "object" || answer === null) return undefined;
  const { message, error, reason } = answer as Readonly<Record<string, unknown>>;
  const said = [message, error, reason].find(
    (value): value is string => typeof value === "string" && /\S\s+\S/.test(value),
  );
  return said === undefined ? undefined : sentence(said);
}

/**
 * Why a Claude call failed, in words Octant or Claude's runtime wrote: Octant's
 * own answer, a command's exit code, or the runtime's refusal of the call. What
 * a command printed or another server answered is the call's output, which a
 * step never shows, so those say only that the tool failed.
 */
export function claudeToolFailure(input: {
  readonly toolName: string;
  readonly text: string | undefined;
  /** Whether the tool is one of the runtime's file tools, whose errors are its own words. */
  readonly fileTool: boolean;
}): string {
  if (input.text === undefined) return TOOL_FAILED;
  const text = input.text.trim();
  const octant = octantToolReason(input.toolName, text);
  if (octant !== undefined) return octant;
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const exitCode = EXIT_CODE_LINE.exec(firstLine)?.[1];
  if (exitCode !== undefined) return exitCodeReason(Number(exitCode));
  const refused = TOOL_USE_ERROR.exec(text)?.[1] ?? (input.fileTool ? text : undefined);
  return (refused === undefined ? undefined : sentence(refused)) ?? TOOL_FAILED;
}
