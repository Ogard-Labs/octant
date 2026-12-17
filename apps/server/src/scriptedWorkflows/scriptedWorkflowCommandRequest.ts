import {
  ScriptedWorkflowThreadRef,
  scriptedWorkflowJsonBytes,
} from "@octant/contracts/scripted-workflows";
import {
  isScriptedWorkflowRefIssued,
  readScriptedWorkflowDuration,
  type ScriptedWorkflowFoldedRun,
} from "@octant/domain/scripted-workflow-policy";
import { Schema } from "effect";
import type { ScriptedWorkflowRevisionState } from "./scriptedWorkflowProjection";
import { scriptedWorkflowJsonHoldsSecret } from "./scriptedWorkflowRedaction";
import type {
  ScriptedWorkflowCommandInput,
  ScriptedWorkflowCommandPreparation,
} from "./scriptedWorkflowCommandTypes";

function record(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type CommandRequest = {
  readonly key: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly thread?: ScriptedWorkflowThreadRef;
};

type CommandRead =
  | { readonly status: "refused"; readonly message: string }
  | {
      readonly status: "read";
      readonly request: CommandRequest;
      readonly command: string;
      readonly folder: string;
      readonly timeoutMs: number;
    };

const isThread = Schema.is(ScriptedWorkflowThreadRef);

/** The script never supplies command text, a folder, a timeout or a checkout path. */
export function readScriptedWorkflowCommand(
  run: ScriptedWorkflowFoldedRun,
  revision: ScriptedWorkflowRevisionState | undefined,
  args: unknown,
): CommandRead {
  const refused = (message: string) => ({ status: "refused" as const, message });
  if (
    !record(args) ||
    typeof args.key !== "string" ||
    Object.keys(args).some((key) => !["key", "env", "thread"].includes(key))
  )
    return refused("A command needs a key and accepts only env and thread.");
  if (run.started.runLevel !== "auto" && run.started.runLevel !== "full-access")
    return refused("Commands require Auto or Full access.");
  const declaration = revision?.declaration;
  if (
    !revision?.commandsReviewed ||
    !record(declaration) ||
    !record(declaration.commands) ||
    !Object.hasOwn(declaration.commands, args.key)
  )
    return refused("This command was not reviewed for the enabled revision.");
  const entry = declaration.commands[args.key];
  if (
    !record(entry) ||
    typeof entry.run !== "string" ||
    ("folder" in entry && typeof entry.folder !== "string")
  )
    return refused("The reviewed command cannot be read.");
  if (scriptedWorkflowJsonHoldsSecret(args))
    return refused("The command arguments contain a secret.");
  if ("env" in args && !record(args.env)) return refused("Command env must be a map of strings.");
  const environment: Record<string, string> = {};
  for (const [key, value] of Object.entries(args.env ?? {})) {
    if (!Array.isArray(entry.env) || !entry.env.includes(key))
      return refused("This command did not declare an environment variable it was given.");
    if (typeof value !== "string" || value.includes("\0") || Buffer.byteLength(value) > 4096)
      return refused("A command environment value must be text of at most 4 KiB without NUL.");
    environment[key] = value;
  }
  const thread = args.thread;
  if (entry.where === "agent-checkout") {
    if (
      !isThread(thread) ||
      Object.keys(thread).length !== 1 ||
      !isScriptedWorkflowRefIssued(run, thread)
    )
      return refused("This command needs a completed agent step's checkout in this run.");
  } else if ("thread" in args) return refused("A Project command cannot name an agent checkout.");
  const duration = readScriptedWorkflowDuration(
    typeof entry.timeout === "string" ? entry.timeout : "10 minutes",
  );
  if (duration.status !== "read") return refused("The reviewed timeout cannot be read.");
  return {
    status: "read",
    command: entry.run,
    folder: typeof entry.folder === "string" ? entry.folder : ".",
    timeoutMs: duration.ms,
    request: {
      key: args.key,
      ...("env" in args ? { env: environment } : {}),
      ...(isThread(thread) ? { thread } : {}),
    },
  };
}

export function publicScriptedWorkflowCommandRequest(request: unknown): unknown {
  if (!record(request)) return {};
  const { env, ...rest } = request;
  return record(env)
    ? { ...rest, env: Object.fromEntries(Object.keys(env).map((key) => [key, "[redacted]"])) }
    : rest;
}

export function scriptedWorkflowCommandConfirmation(
  input: ScriptedWorkflowCommandInput,
  prepared: Extract<ScriptedWorkflowCommandPreparation, { status: "ready" }>,
): string | undefined {
  const detail = [
    "This run holds outside content. Run the reviewed command once against the current code?",
    `Folder: ${prepared.cwd}`,
    `Timeout: ${input.timeoutMs / 1000} seconds`,
    `Environment names: ${Object.keys(input.environment).join(", ") || "none"}`,
    `Network: ${prepared.destinations.join(", ") || "no destinations"}`,
    "",
    input.command,
  ].join("\n");
  return scriptedWorkflowJsonBytes(detail) <= 48 * 1024 ? detail : undefined;
}
